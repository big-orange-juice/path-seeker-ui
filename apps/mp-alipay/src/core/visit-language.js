const auth = require('../services/auth');
const http = require('../services/http');
const storage = require('../services/storage');
const visits = require('../services/visits');
const audio = require('../services/audio');
const sessions = require('../services/tour-audio-session');
const translation = require('../services/translation-session');
const postcards = require('../services/postcards');
const tour = require('./tour');

// 目录按语言列出不同路线。重新打开时，用本机进行中记录找到原路线，再向服务端核实行程。
function restoreCards(cards, user) {
  const selected = storage.read(storage.scoped(user, 'route'));
  const active = visits.list().find(v => v.status === 1 && v.familyCode && v.destinationId && v.routeId === selected);
  if (!active || cards.some(card => card.id === selected)
    || cards.filter(card => card.familyCode === active.familyCode && card.destinationId === active.destinationId).length !== 1) return cards;
  return cards.map(card => card.familyCode === active.familyCode && card.destinationId === active.destinationId
    ? { ...card, id: active.routeId, localizedId: card.id, activeVisitId: active.visitId } : card);
}

function expiredCard(cards, id, visit) {
  const card = cards && cards.find(item => item.id === id && item.localizedId);
  if (!card || visit && visit.status === 1 && card.activeVisitId === visit.visitId) return null;
  card.id = card.localizedId;
  delete card.localizedId;
  delete card.activeVisitId;
  return card;
}

async function prepare(route, locale, stops, unavailable, prepareStageId) {
  const endpoint = prepareStageId ? '/ClientCatalog/RouteForSwitch' : '/ClientCatalog/Route';
  const [detail, catalog] = await Promise.all([
    http.request(http.query(endpoint, { routeId: route.id, locale, forVisit: true, prepareStageId })),
    http.post('/ClientCatalog/Catalog', { locale, destinationId: '', scene: 'rickshaw' })
  ]);
  const target = detail && detail.route;
  if (!target || target.id !== route.id || target.locale !== locale || target.familyCode !== route.familyCode
    || target.destinationId !== route.destinationId || !Array.isArray(detail.stops) || detail.stops.length !== stops.length)
    throw Error(unavailable);
  const ordered = tour.sorted(detail.stops);
  const experiences = [];
  ordered.forEach((stop, index) => {
    const old = stops[index];
    if (typeof stop.id !== 'string' || stop.id !== old.id || stop.placeId !== old.placeId || stop.order !== old.order) throw Error(unavailable);
    if (old.experience) experiences.push(old.experience);
    stop.images = (stop.images || []).filter(image => image && image.url);
    stop.displayOrder = String(index + 1).padStart(2, '0');
  });
  postcards.decorate(detail, experiences);
  const cards = (catalog.routes || []).filter(card => card.locale === locale);
  const siblings = cards.filter(card => card.id === route.id || route.familyCode && card.familyCode === route.familyCode
    && card.destinationId === route.destinationId);
  if (siblings.length !== 1) throw Error(unavailable);
  return { detail, ordered, cards, sibling: siblings[0], destinations: catalog.destinations || [] };
}

function resumeKey(page) {
  const readiness = page.serverAudioReadiness();
  return ['ready', 'room-reconnecting'].includes(readiness.code) ? page.serverAudioKey() : '';
}

function startingStage(stream, time) {
  const { state, context, audible } = stream;
  if (!state || !context || !context.startStageId || context.startStageId !== state.stageId
    || state.roomAudioPlaying || state.held || state.paused || state.preview || stream.heldIntent || stream.recovering) return '';
  if (state.status === 'ready' && !state.streamId && !audible) return state.stageId;
  // 播放器先收到静音帧时，只沿用明确请求且尚未听到首帧的站点。中途静音或车夫讲话不回播。
  if (audible?.kind !== 'silence' || !['decoding', 'route-playing'].includes(state.schedulerStatus)) return '';
  const first = (state.timeline || []).find(span => span.kind !== 'silence');
  return !first || first.kind === 'route' && first.stageId === state.stageId && first.start > time ? state.stageId : '';
}

function playbackTarget(page, ordered, locale) {
  const stream = sessions.snapshot(), local = audio.snapshot();
  const paused = !!(page._userPaused || stream.pausedIntent || page.data.paused);
  // 等车夫定位或播实时翻译时播放器也在运行，不能把地图选中站当成正在讲解的站。
  const pending = page._languageResume;
  const starting = startingStage(stream, local.time);
  const carried = starting || pending && pending.key === resumeKey(page) && pending.stageId;
  const playing = !paused && (carried || local.owner === 'tour' && local.playing);
  const selected = page.data.stop && page.data.stop.id;
  const { state, audible } = stream;
  // 追赶刚完成时，后台播放器可能还在消费旧站的缓冲，切语言不能把它重新排到队首。
  const routeStage = audible && audible.kind === 'route' && (audible.superseded
    ? state && !state.roomAudioPlaying && !state.held && !state.preview && !stream.heldIntent
      && (state.queue || []).some(entry => entry.stageId === state.stageId && entry.status === 'playing') && state.stageId
    : audible.stageId);
  const stage = stream.creating || starting ? carried
    : stream.active ? routeStage
    : carried || playing && selected;
  const index = ordered.findIndex(stop => stop.id === (stage || selected));
  const available = index >= 0 && (!stage || tour.narrations(ordered[index], locale).some(n => (n.chapters || []).some(c => c.audioUrl)));
  return { stream, paused, playing, stage, index, available };
}

function needsTimeline(target) {
  const { stream, playing } = target;
  return playing && !stream.audible && stream.state && stream.state.streamId
    && Array.isArray(stream.state.timeline) && !stream.heldIntent && !stream.recovering;
}

function switchLanguage(page, locale) {
  const previous = page._languageSwitch;
  if (previous && previous.locale === locale) return previous.promise;
  if (!previous && locale === page.data.locale) return Promise.resolve();
  if (page.data.busy || page.data.loading && !previous || page._asking || page._serverExtraRequest || page.data.videoItem)
    return Promise.reject(Error('请在当前操作结束后切换语言'));
  const operation = { locale };
  page._languageSwitch = operation;
  page.setData({ loading: true });
  const { route, visit } = page.data;
  const version = auth.version(), rev = page._rev, room = translation.snapshot().room;
  const valid = () => page._rev === rev && auth.version() === version && auth.current() && auth.current().userId === page._user
    && page.data.visit && page.data.visit.status === 1 && page.data.visit.visitId === visit.visitId
    && page.data.route && page.data.route.id === route.id;
  const check = () => {
    const current = translation.snapshot().room;
    if (!valid() || (room && room.roomId) !== (current && current.roomId)) throw Object.assign(Error('游览已变更'), { cancelled: true });
  };
  operation.promise = (async () => {
    // 已发出的订阅写入按顺序完成。在准备内容期间被更新的选择直接丢弃。
    if (previous) await previous.promise.catch(() => {});
    check();
    if (page._languageSwitch !== operation || page.data.locale === locale) return;
    const initial = playbackTarget(page, page.data.stops, page.data.locale);
    const prepareStageId = initial.stream.active && initial.playing && initial.stage ? initial.stage : undefined;
    const { detail, ordered, cards, sibling, destinations } = await prepare(route, locale, page.data.stops,
      page.data.messages.routeUnavailable, prepareStageId);
    check();
    if (page._languageSwitch !== operation) return;
    let target = playbackTarget(page, ordered, locale);
    // 播放器可能已越过上一次轮询的时间线。先核实实际听到的内容，再变更订阅，避免误用地图选中站。
    if (needsTimeline(target)) {
      await sessions.refresh({ timelineOnly: true });
      check();
      if (page._languageSwitch !== operation) return;
      target = playbackTarget(page, ordered, locale);
      if (needsTimeline(target)) throw Error(page.data.followCopy.positionUnavailable);
    }
    if (!target.available) throw Error(page.data.messages.noNarration);
    if (room && !room.isHost && !['closed','draining'].includes(room.status)) {
      // 订阅等待期间可能到站、进入静音或被用户暂停。停掉旧流前再读取一次实际播放状态。
      await translation.applyPreference(locale, { deferAudioStop: true });
      check();
      if (sessions.active()) {
        const latest = playbackTarget(page, ordered, locale);
        // 服务端切换订阅会关闭旧流，播放器可能先于 HTTP 响应收到结束事件。
        // 仅接续原本在播且仍指向同一站的讲解，不能覆盖暂停、车夫讲话或等待到站。
        if (target.playing && target.stage && !latest.paused && latest.stage === target.stage
          && latest.stream.sessionId === target.stream.sessionId && !latest.stream.heldIntent && audio.snapshot().failed) {
          latest.playing = true;
        }
        target = latest;
      }
    }
    const { stream, paused, playing, stage, index, available } = target;
    const current = page.data.visit;
    page.saveCheckpoint();
    // 支付宝复用同一后台播放器。等旧源 Stop 完成再绑定新源，避免迟到的事件暂停新语言。
    if (sessions.active()) await sessions.stop('', { waitForPlayer: true, waitForServer: false });
    else await audio.stop('tour', true);
    check();
    page._userPaused = paused;
    page._serverFailedKey = '';
    page._languageResume = null;
    page._roomResume = null;
    page._detail = detail;
    page._heldVisit = { visit: current, route: detail.route };
    page._routes = cards.map(card => card === sibling && card.id !== route.id
      ? { ...card, id: route.id, localizedId: card.id, activeVisitId: visit.visitId } : card);
    page.applyLocale(locale);
    const { allDestinations, currentLocation } = page.data.messages;
    const previousDestination = page.data.destinations[page.data.destinationIndex];
    const choices = [{ id: '', name: allDestinations }, ...destinations];
    const destination = destinations.find(item => item.id === detail.route.destinationId);
    page.setData({ route: detail.route, stops: ordered, search: '', error: '',
      destinations: choices, destinationName: destination?.name || '',
      destinationIndex: Math.max(0, choices.findIndex(item => item.id === previousDestination?.id)),
      sequence: page.data.sequence.map(item => ({ ...item, name: ordered[item.index]?.name || item.name })),
      'map.markers': page.data.map.markers.map(marker => {
        if (marker.id === 0) return { ...marker, title: currentLocation, label: { ...marker.label, content: currentLocation } };
        return ordered[marker.id - 1] ? { ...marker, title: ordered[marker.id - 1].name } : marker;
      }) });
    page.filterRoutes();
    page.showStop(index >= 0 ? index : page.data.stopIndex, page.data.browsing);
    if (paused) page.setData({ paused: true });
    storage.write('locale', locale);
    storage.write('tour-locale', locale);
    storage.write(storage.scoped(page._user, 'route'), route.id);
    visits.remember(current, detail.route);
    if (page.data.tourStage === 'navigation' && available && playing && stage && !(current.completedStageIds || []).includes(stage)) {
      const key = resumeKey(page);
      if (key) page._languageResume = { key, stageId: stage };
      else if (!stream.active) page._pendingPlayback = { key: page.contextKey(), automatic: false };
    }
  })().finally(() => {
    if (page._languageSwitch !== operation) return;
    page._languageSwitch = null;
    if (page._rev !== rev) return;
    page.setData({ loading: false });
    if (valid()) {
      page.flushFinished();
      page.startNextSequence();
    }
  });
  return operation.promise;
}

module.exports = { switchLanguage, restoreCards, expiredCard };
