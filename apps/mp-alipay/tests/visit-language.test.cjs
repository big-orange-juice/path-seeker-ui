const test = require('node:test');
const assert = require('node:assert/strict');
const { harness, tick, userId } = require('./harness.cjs');

const routeId = '9223372036854775801', visitId = '9223372036854775802', roomId = '9223372036854775803';
const ids = ['9223372036854775804', '9223372036854775805', '9223372036854775806'];
const detail = locale => ({
  route: { id: routeId, familyCode: 'A', destinationId: '81', title: 'A-' + locale, locale },
  coordinateSystem: 1, stops: ids.map((id, i) => ({
    id, order: i + 1, name: locale + i, placeId: '80' + i, images: [], extraAudios: [],
    guideNarrations: [{ guideId: '11', locale, chapters: [{ id: locale + i, audioUrl: '/' + locale + i + '.mp3' }] }]
  }))
});
const card = locale => ({ ...detail(locale).route, id: locale === 'zh' ? routeId : '9223372036854775807' });
async function setup(t, follow = false, waiting = false) {
  const h = harness(), p = h.page('tour'), me = h.page('me'), storage = h.load('services/storage');
  h.my.pages = [p, me];
  h.load('config').diagnostics = false;
  const tr = h.load('services/translation-session'), service = h.load('services/tour-audio-session');
  const audio = h.load('services/audio');
  const visit = { visitId, routeId, status: 1, currentStageId: ids[1], visitedStageIds: ids.slice(0, 2), completedStageIds: [ids[0]] };
  const cn = detail('zh');
  Object.assign(p, { _rev: 1, _visible: true, _user: userId, _detail: cn, _places: [], _routes: [cn.route] });
  storage.write('locale', 'zh');
  const req = endpoint => {
    const r = h.requests.find(r => !r.used && r.options.url.includes(endpoint));
    assert.ok(r, 'missing ' + endpoint + ' among ' + h.requests.map(r => r.options.url));
    r.used = true;
    return r;
  };
  const stream = (id, locale) => ({ sessionId: id, mediaUrl: '/TourAudioSessions/' + id + '/media.mp3?ticket=test',
    state: { sessionId: id, streamId: 'stream' + id, revision: 1, status: 'streaming', visitId, routeId, visit,
      stageId: ids[1], itemId: locale + '1', itemTimeSeconds: 6, itemDurationSeconds: 40, queue: [] } });
  if (follow) {
    const manager = h.my.createInnerAudioContext();
    Object.defineProperty(manager, 'src', { set(value) { this.url = value; this.currentTime = 0; this.play(); } });
    h.my.getBackgroundAudioManager = () => manager;
    h.load('services/translation-room').connect = () => ({ close() {}, yieldToTour() {} });
    h.load('services/location').watch = () => () => {};
    const room = { roomId, code: '12345678', status: 'live', isHost: false };
    tr.attach(room, 'zh-CN');
    tr.event({ type: 'subscription.ready', targetLanguage: 'zh-CN', payload: { room } });
  }
  p.setData({ route: cn.route, stops: cn.stops, visit, tourStage: 'navigation', autoplay: follow, locationEnabled: follow });
  p.showStop(1, false);
  if (follow) {
    p.startNextSequence();
    const initial = stream('1', 'zh');
    if (waiting) Object.assign(initial.state, { stageId: null, itemId: null, schedulerStatus: 'waiting-arrival' });
    req('/TourAudioSessions').ok(initial); await tick();
  } else p.play();
  assert.equal(audio.snapshot().playing, true);
  t.after(() => { p.onUnload(); tr.disconnect(); });
  const change = locale => me.locale({ detail: { value: me.data.locales.findIndex(l => l.value === locale) } });
  const prepare = async (locale, data = detail(locale)) => {
    const request = req('/ClientCatalog/Route');
    assert.match(request.options.url, /forVisit=true/);
    request.ok(data);
    req('/ClientCatalog/Catalog').ok({ routes: [card(locale)] });
    await tick();
  };
  const nextStream = () => {
    const requests = h.requests.filter(r => r.options.url.endsWith('/TourAudioSessions'));
    assert.equal(requests.length, 2);
    assert.equal(requests[1].options.data.language, 'en');
    assert.equal(requests[1].options.data.following, true);
    return requests[1];
  };
  const refreshStream = async values => {
    const refresh = service.refresh();
    const request = h.requests.at(-1);
    assert.ok(request.options.url.endsWith('/TourAudioSessions/1'));
    request.ok({ ...service.snapshot().state, revision: 2, ...values });
    await refresh;
  };
  return { h, p, me, storage, change, prepare, req, audio, tr, service, stream, visit, nextStream, refreshStream };
}

test('mid-tour language change keeps the visit and plays the same stop in the new language', async t => {
  const { h, p, change, prepare, audio, visit } = await setup(t);
  p.onHide();
  const switching = change('en');
  p.onShow();
  await prepare('en'); await switching;
  assert.equal(p.data.tourStage, 'navigation');
  assert.equal(p.data.stop.id, ids[1]);
  assert.equal(p.data.visit.visitId, visitId);
  assert.equal(p.data.visit.completedStageIds[0], ids[0]);
  assert.equal(audio.snapshot().item.id, 'en1');
  assert.ok(audio.snapshot().playing);
  assert.equal(h.confirms.length, 0);
  assert.equal(h.requests.some(r => r.options.url.includes('/RouteVisit/')), false);
  p.onUnload();
  const relaunch = harness();
  for (const [key, value] of h.storage) relaunch.storage.set(key, value);
  const fresh = relaunch.page('tour');
  fresh.onLoad(); await tick();
  relaunch.requests[0].ok({ routes: [card('en')] }); await tick();
  const next = relaunch.requests[1];
  assert.ok(next.options.url.includes(routeId));
  next.ok(detail('en')); await tick();
  relaunch.requests[2].ok(visit); await tick();
  assert.equal(fresh.data.tourStage, 'navigation');
  assert.equal(fresh.data.stop.id, ids[1]);
  assert.equal(fresh.data.locale, 'en');
  fresh.onUnload();
});

test('failed switch preparation keeps the previous subscription and audible stream', async context => {
  const { h: harnessState, p: page, change, req, service, audio } = await setup(context, true);
  const switching = change('en');
  const route = req('/ClientCatalog/RouteForSwitch?');
  assert.ok(route.options.url.includes('prepareStageId=' + ids[1]));
  req('/ClientCatalog/Catalog').ok({ routes: [card('en')] });
  route.options.success({ status: 400, data: { code: 10001, message: '目标语言音频暂未准备好' } });
  await switching;
  await tick();
  assert.equal(service.snapshot().sessionId, '1');
  assert.equal(service.snapshot().context.language, 'zh');
  assert.equal(page.data.locale, 'zh');
  assert.equal(audio.snapshot().playing, true);
  assert.equal(harnessState.requests.some(request => request.options.url.includes('/subscription')), false);
});

test('waiting for arrival never prepares the selected map stop as the audible stage', async context => {
  const { change, req } = await setup(context, true, true);
  const switching = change('en');
  const route = req('/ClientCatalog/Route?');
  assert.ok(!route.options.url.includes('prepareStageId'));
  route.ok(detail('en'));
  req('/ClientCatalog/Catalog').ok({ routes: [card('en')] });
  await tick();
  req('/subscription').ok();
  await switching;
});

test('following switches only the current listener and starts the new stream at the audible stage', async t => {
  const { h, p, me, change, prepare, req, stream, service, tr } = await setup(t, true);
  p.setData({ 'map.markers': [{ id: 0, title: '车夫位置', label: { content: '车夫位置' } }] });
  p.onHide();
  const switching = change('en');
  await prepare('en');
  const sub = req('/subscription');
  assert.equal(sub.options.data.targetLanguage, 'en');
  assert.equal(service.snapshot().context.language, 'zh');
  assert.equal(me.data.switching, true);
  assert.equal(me.data.messages.language, '讲解语言');
  sub.ok(); await switching; await tick();
  assert.equal(me.data.switching, false);
  assert.equal(me.data.messages.language, 'Tour language');
  assert.equal(p.data.map.markers[0].label.content, 'Driver location');
  assert.equal(p.data.destinations[0].name, 'All destinations');
  p.onShow(); await tick();
  const create = h.requests.filter(r => r.options.url.endsWith('/TourAudioSessions'));
  assert.equal(create.length, 2);
  const data = create[1].options.data;
  assert.equal(data.roomId, roomId);
  assert.equal(data.visitId, visitId);
  assert.equal(data.routeId, routeId);
  assert.equal(data.startStageId, ids[1]);
  assert.equal(data.language, 'en');
  assert.equal(data.following, true);
  const english = stream('2', 'en');
  Object.assign(english.state, { mediaTimeSeconds: 12, timeline: [
    { start: 0, end: 12, kind: 'route', stageId: ids[1], itemStart: 0, duration: 42 }
  ] });
  create[1].ok(english); await tick();
  assert.equal(service.snapshot().sessionId, '2');
  assert.equal(tr.snapshot().language, 'en');
  assert.equal(p.data.tourStage, 'navigation');
  assert.equal(p.data.messages.me, 'Me');
  assert.equal(p.data.followCopy.background, 'Background playback');
  assert.equal(p.data.followStatus, 'Playing commentary');
  assert.equal(p.data.audioLagText, undefined);
  assert.equal(service.diagnostics().lagSeconds, 12);
  assert.equal(p.data.playing, true);
  assert.equal(h.requests.some(r => /leave|join|RouteVisit/.test(r.options.url)), false);
});

for (const playbackFinished of [true, false]) test('switching language follows the next stop and releases the room on completion, playbackFinished=' + playbackFinished, async t => {
  const { h, p, change, prepare, req, stream, service, tr, visit } = await setup(t, true);
  p.onHide();
  const switching = change('en');
  await prepare('en');
  req('/subscription').ok();
  await switching;
  p.onShow(); await tick();
  const english = stream('2', 'en');
  const create = h.requests.filter(r => r.options.url.endsWith('/TourAudioSessions')).at(-1);
  assert.equal(create.options.data.language, 'en');
  assert.equal(create.options.data.startStageId, ids[1]);
  create.ok(english); await tick();
  assert.equal(service.snapshot().sessionId, '2');
  const next = { ...english.state, revision: 2, stageId: ids[2], itemId: 'en2',
    visit: { ...visit, currentStageId: ids[2], completedStageIds: ids.slice(0, 2), visitedStageIds: ids } };
  const refresh = async state => {
    const pending = service.refresh();
    const request = h.requests.at(-1);
    assert.ok(request.options.url.endsWith('/TourAudioSessions/2'), request.options.url);
    request.ok(state);
    await pending;
  };
  await refresh(next);
  assert.equal(p.data.visit.visitId, visitId);
  assert.equal(p.data.stop.name, 'en2');
  assert.equal(p.data.playingStopId, ids[2]);
  assert.equal(p.data.playing, true);
  assert.equal(tr.snapshot().room.roomId, roomId);
  assert.equal(tr.snapshot().language, 'en');
  assert.ok(!h.requests.some(r => /leave|join|RouteVisit/.test(r.options.url)));
  await refresh({ ...next, revision: 3, status: 'ended', playbackFinished,
    visit: { ...next.visit, status: 2, completedStageIds: ids } });
  await tick();
  assert.equal(p.data.visit.status, 2);
  assert.deepEqual([...p.data.visit.completedStageIds], ids);
  assert.equal(tr.snapshot().room, null);
  assert.equal(service.active(), false);
  assert.equal(p._heldVisit, null);
  assert.equal(p.data.tourStage, 'overview');
  assert.equal(h.load('services/room-recovery').read(), null);
  assert.equal(h.requests.filter(r => r.options.url.endsWith('/' + roomId + '/leave')).length, 1);
  assert.ok(!h.requests.some(r => /\/(close|end|join|Start|Abandon)$/.test(r.options.url)));
  assert.equal(h.requests.filter(r => r.options.url.endsWith('/TourAudioSessions')).length, 2);
});

test('switching while waiting for the driver does not start the selected map stop', async t => {
  const { h, p, change, prepare, req } = await setup(t, true, true);
  p.onHide();
  const switching = change('en');
  await prepare('en');
  req('/subscription').ok(); await switching; await tick();
  const create = h.requests.filter(r => r.options.url.endsWith('/TourAudioSessions')).at(-1);
  assert.equal(create.options.data.language, 'en');
  assert.equal(create.options.data.following, true);
  assert.equal(create.options.data.startStageId, null);
});

test('a preference changed during a subscription write still resumes the audible stop', async t => {
  const { h, p, change, prepare, req } = await setup(t, true);
  p.onHide();
  const first = change('en');
  await prepare('en');
  const last = change('ja');
  req('/subscription').ok(); await first; await tick();
  await prepare('ja');
  req('/subscription').ok(); await last; await tick();
  const create = h.requests.filter(r => r.options.url.endsWith('/TourAudioSessions'));
  assert.equal(create.length, 2);
  assert.equal(create[1].options.data.language, 'ja');
  assert.equal(create[1].options.data.startStageId, ids[1]);
});

test('switching again during stream creation keeps the original audible stop and discards the late stream', async context => {
  const { h: fixture, p: page, change, prepare, req, stream, service, nextStream } = await setup(context, true);
  page.onHide();
  const first = change('en');
  await prepare('en');
  req('/subscription').ok();
  await first;
  const english = nextStream();
  assert.equal(english.options.data.startStageId, ids[1]);
  const second = change('ja');
  await prepare('ja');
  req('/subscription').ok();
  await second;
  english.ok(stream('2', 'en'));
  await tick();
  const creates = fixture.requests.filter(request => request.options.url.endsWith('/TourAudioSessions'));
  assert.equal(creates.length, 3);
  assert.equal(creates[2].options.data.language, 'ja');
  assert.equal(creates[2].options.data.startStageId, ids[1]);
  creates[2].ok(stream('3', 'ja'));
  await tick();
  assert.equal(service.snapshot().sessionId, '3');
  assert.equal(page.data.playingStopId, ids[1]);
  assert.equal(page.data.stop.name, 'ja1');
});

for (const mode of ['route', 'room', 'waiting']) test('switching again before the first media timeline: ' + mode, async context => {
  const { h, p, change, prepare, req, stream, nextStream } = await setup(context, true, mode === 'waiting');
  p.onHide();
  const first = change('en');
  await prepare('en');
  req('/subscription').ok();
  await first;
  const english = stream('2', 'en');
  Object.assign(english.state, { status: 'ready', streamId: '', timeline: [], roomAudioPlaying: mode === 'room',
    itemTimeSeconds: 0, mediaTimeSeconds: 0, queue: [{ stageId: ids[1], status: 'playing' }] });
  const create = nextStream();
  assert.equal(create.options.data.startStageId, mode === 'waiting' ? null : ids[1]);
  create.ok(english);
  await tick();
  const second = change('ja');
  await prepare('ja');
  req('/subscription').ok();
  await second;
  await tick();
  const latest = h.requests.filter(r => r.options.url.endsWith('/TourAudioSessions')).at(-1);
  assert.equal(latest.options.data.language, 'ja');
  assert.equal(latest.options.data.startStageId, mode === 'route' ? ids[1] : null);
});

test('changing language during rejoin checks capacity before replacing the visit or its stream', async context => {
  const { h: fixture, p: page, change, prepare, req, tr: translation, service, storage } = await setup(context, true);
  const room = translation.snapshot().room;
  page.onHide();
  translation.suspend();
  const reconnect = translation.resume();
  const join = req('/join');
  const switching = change('en');
  await prepare('en');
  assert.equal(join.aborted, false);
  join.ok(room);
  await reconnect;
  translation.event({ type: 'subscription.ready', targetLanguage: 'zh-CN', payload: { room } });
  await tick();
  const subscription = req('/subscription');
  assert.equal(subscription.options.data.targetLanguage, 'en');
  subscription.options.success({ status: 400, data: { code: 10001, message: '每个房间最多同时收听三种语言' } });
  await switching;
  assert.equal(translation.snapshot().language, 'zh-CN');
  assert.equal(fixture.load('services/room-recovery').read().language, 'zh-CN');
  assert.equal(storage.read('locale'), 'zh');
  assert.equal(page.data.locale, 'zh');
  assert.equal(service.snapshot().sessionId, '1');
  assert.equal(fixture.requests.filter(request => request.options.url.endsWith('/join')).length, 1);
});

test('a delayed room handshake after language confirmation still resumes the same stop once', async context => {
  const { h, p, change, prepare, req, tr, service, nextStream, stream } = await setup(context, true);
  const room = tr.snapshot().room;
  p.onHide();
  tr.suspend();
  const reconnect = tr.resume();
  const switching = change('en');
  await prepare('en');
  req('/join').ok(room);
  await reconnect;
  await tick();
  req('/subscription').ok();
  await switching;
  p.onShow();
  tr.event({ type: 'subscription.ready', targetLanguage: 'zh-CN', payload: { room } });
  tr.event({ type: 'subscription.changed', targetLanguage: 'en', payload: { room } });
  await tick();
  const create = nextStream();
  assert.equal(create.options.data.startStageId, ids[1]);
  create.ok(stream('2', 'en'));
  await tick();
  assert.equal(tr.snapshot().language, 'en');
  assert.equal(service.snapshot().sessionId, '2');
  assert.equal(p.data.playingStopId, ids[1]);
  assert.equal(h.requests.filter(request => request.options.url.endsWith('/subscription')).length, 1);
});

for (const platform of ['iOS', 'Android']) test(platform + ' restores English on membership loss, follows the next arrival and leaves once', async context => {
  const { h, p, tr, change, prepare, req, service, stream, nextStream, visit } = await setup(context, true);
  h.my.getSystemInfoSync = () => ({ platform });
  const room = tr.snapshot().room;
  p.onHide();
  const switching = change('en');
  await prepare('en');
  req('/subscription').ok();
  await switching;
  p.onShow();
  nextStream().options.success({ status: 403, data: { code: 10003, message: '请使用已加入房间的游客账号开始收听' } });
  await tick();
  const join = req('/join');
  assert.equal(join.options.data.targetLanguage, 'en');
  assert.equal(join.options.data.code, room.code);
  join.ok(room);
  await tick();
  tr.event({ type: 'subscription.ready', targetLanguage: 'en', payload: { room } });
  await tick();
  const creates = h.requests.filter(r => r.options.url.endsWith('/TourAudioSessions'));
  assert.equal(creates.length, 3);
  const data = creates[2].options.data;
  assert.deepEqual([data.roomId, data.visitId, data.language, data.startStageId, data.following], [roomId, visitId, 'en', ids[1], true]);
  const english = stream('3', 'en');
  creates[2].ok(english);
  await tick();
  assert.equal(p.data.playingStopId, ids[1]);
  assert.equal(p.data.playing, true);
  assert.equal(p.data.audioError, '');
  const next = { ...english.state, revision: 2, stageId: ids[2], itemId: 'en2',
    visit: { ...visit, currentStageId: ids[2], completedStageIds: ids.slice(0, 2), visitedStageIds: ids } };
  const refresh = async state => {
    const pending = service.refresh();
    req('/TourAudioSessions/3').ok(state);
    await pending;
  };
  await refresh(next);
  assert.equal(p.data.stop.name, 'en2');
  assert.equal(p.data.playing, true);
  await refresh({ ...next, revision: 3, playbackFinished: true, visit: { ...next.visit, status: 2, completedStageIds: ids } });
  await tick();
  assert.equal(tr.snapshot().room, null);
  assert.equal(service.active(), false);
  assert.equal(h.requests.filter(r => r.options.url.endsWith('/join')).length, 1);
  assert.equal(h.requests.filter(r => r.options.url.endsWith('/leave')).length, 1);
});

test('a failed rejoin keeps the old tour and preferences while a later recovery can succeed', async context => {
  const { p, change, prepare, req, tr, service, storage } = await setup(context, true);
  const room = tr.snapshot().room;
  p.onHide();
  tr.suspend();
  const reconnect = tr.resume();
  const switching = change('en');
  await prepare('en');
  req('/join').reject({ errorMessage: 'offline' });
  await Promise.all([reconnect, switching]);
  assert.equal(p.data.locale, 'zh');
  assert.equal(storage.read('locale'), 'zh');
  assert.equal(p.data.loading, false);
  const retry = tr.resume();
  const join = req('/join');
  assert.equal(join.options.data.targetLanguage, 'zh-CN');
  join.ok(room);
  await retry;
  tr.event({ type: 'subscription.ready', targetLanguage: 'zh-CN', payload: { room } });
  assert.equal(service.snapshot().sessionId, '1');
  assert.equal(tr.snapshot().reconnecting, false);
});

test('late capacity refusal leaves the page, preference, active audio and room unchanged', async t => {
  const { p, me, change, prepare, req, service, tr, storage, audio } = await setup(t, true);
  p.onHide();
  const switching = change('en');
  await prepare('en'); p.onShow();
  req('/subscription').options.success({ status: 400, data: { code: 10001, message: '每个房间最多同时收听三种语言' } });
  await switching;
  assert.equal(p.data.locale, 'zh');
  assert.equal(me.data.switching, false);
  assert.equal(me.data.locales[me.data.localeIndex].value, 'zh');
  assert.equal(me.data.messages.language, '讲解语言');
  assert.equal(p.data.tourStage, 'navigation');
  assert.equal(storage.read('locale'), 'zh');
  assert.equal(tr.snapshot().language, 'zh-CN');
  assert.equal(service.snapshot().sessionId, '1');
  assert.equal(audio.snapshot().playing, true);
});

test('an incompatible route never changes the subscription or stops playback', async t => {
  const { h, change, prepare, service, p } = await setup(t, true);
  const switching = change('en'), bad = detail('en');
  bad.stops[1].id = '1';
  await prepare('en', bad); await switching;
  assert.equal(service.snapshot().sessionId, '1');
  assert.equal(p.data.locale, 'zh');
  assert.equal(h.requests.some(r => r.options.url.endsWith('subscription')), false);
});

test('rapid preferences use the last selection and preserve manual pause', async t => {
  const { change, prepare, audio, p } = await setup(t);
  p.togglePlay(); p.onHide();
  const first = change('en'), last = change('ja');
  await prepare('en'); await prepare('ja'); await Promise.all([first, last]);
  p.onShow();
  assert.equal(p.data.locale, 'ja');
  assert.equal(p.data.stop.id, ids[1]);
  assert.equal(audio.snapshot().playing, false);
  p.togglePlay();
  assert.equal(audio.snapshot().item.id, 'ja1');
});

test('a language switch during buffered old audio keeps the catch-up target and drops the old local checkpoint', async t => {
  const { h, p, change, prepare, req, service, nextStream, refreshStream } = await setup(t, true);
  const timeline = [{ start: 0, end: 10, kind: 'route', stageId: ids[1], itemId: 'zh1',
    itemStart: 0, duration: 40, contentKey: 'chapter-key' }];
  const saved = () => [...h.storage.keys()].some(key => key.includes('tour-audio-checkpoint'));
  await refreshStream({ timeline });
  assert.equal(saved(), true);
  const switching = change('en');
  await prepare('en');
  const subscription = req('/subscription');
  await refreshStream({ revision: 3, stageId: ids[2], itemId: 'zh2', catchUpAtSeconds: 10,
    queue: [{ stageId: ids[1], status: 'skipped' }, { stageId: ids[2], status: 'playing' }],
    timeline: [...timeline, { start: 10, end: 15, kind: 'route', stageId: ids[2], itemId: 'zh2', itemStart: 0, duration: 40 }] });
  assert.equal(service.snapshot().audible.superseded, true);
  assert.equal(saved(), false);
  subscription.ok();
  await switching; await tick();
  assert.equal(nextStream().options.data.startStageId, ids[2]);
  assert.equal(p.data.stop.id, ids[2]);
  assert.equal(saved(), false);
});

test('arrival during a language subscription resumes the newly audible stop', async t => {
  const { p, change, prepare, req, service, visit, nextStream, refreshStream } = await setup(t, true);
  p.onHide();
  const switching = change('en');
  await prepare('en');
  const subscription = req('/subscription');
  await refreshStream({ stageId: ids[2], itemId: 'zh2',
    timeline: [{ start: 0, end: 40, kind: 'route', stageId: ids[2], itemId: 'zh2', itemStart: 0, duration: 40 }],
    visit: { ...visit, currentStageId: ids[2], visitedStageIds: ids, completedStageIds: ids.slice(0, 2) } });
  assert.equal(service.snapshot().audible.stageId, ids[2]);
  subscription.ok();
  await switching; await tick();
  assert.equal(nextStream().options.data.startStageId, ids[2]);
  assert.equal(p.data.stop.id, ids[2]);
  assert.equal(p.data.visit.currentStageId, ids[2]);
});

test('My keeps the live timeline current and waits for a pending update before switching', async t => {
  const { h, p, me, change, prepare, req, service, nextStream, refreshStream } = await setup(t, true);
  const titles = [];
  h.my.setNavigationBar = options => titles.push(options.title);
  const first = { start: 0, end: 10, kind: 'route', stageId: ids[1], itemStart: 0, duration: 10 };
  await refreshStream({ timeline: [first] });
  const before = h.requests.length;
  p.onHide();
  me.onShow();
  await tick();
  req('/AppUser/Profile').ok({});
  const poll = h.requests.slice(before).find(r => r.options.url.endsWith('/TourAudioSessions/1') && r.options.method === 'GET');
  assert.ok(poll, 'no playback update while My is visible');
  const manager = h.my.getBackgroundAudioManager();
  manager.currentTime = 15;
  manager.emit('TimeUpdate');
  assert.equal(service.snapshot().audible, null);
  const switching = change('en');
  await prepare('en');
  assert.ok(!h.requests.some(r => r.options.url.endsWith('/subscription')));
  poll.ok({ ...service.snapshot().state, revision: 3, mediaTimeSeconds: 27, timeline: [first,
    { start: 10, end: 27, kind: 'route', stageId: ids[2], itemStart: 0, duration: 40 }] });
  await tick();
  req('/subscription').ok();
  await switching;
  assert.equal(titles.at(-1), 'Path Seeker · Me');
  me.onHide();
  p.onShow(); await tick();
  assert.equal(titles.at(-1), 'Path Seeker · Tour');
  assert.equal(nextStream().options.data.startStageId, ids[2]);
  assert.equal(p.data.stop.id, ids[2]);
});

test('immediately returning from My keeps the tour title and resumes the same stop only once', async t => {
  const { h, p, me, change, prepare, req, nextStream, stream, service } = await setup(t, true);
  const titles = [];
  h.my.setNavigationBar = options => titles.push(options.title);
  p.onHide(); me.onShow(); await tick();
  const switching = change('en');
  me.onUnload();
  h.my.pages = [p];
  p.onShow();
  await prepare('en');
  req('/subscription').ok(); await switching; await tick();
  const create = nextStream();
  assert.equal(create.options.data.startStageId, ids[1]);
  create.ok(stream('2', 'en'));
  req('/AppUser/Profile').ok({ nickname: 'Late response' });
  await tick();
  assert.equal(titles.at(-1), 'Path Seeker · Tour');
  assert.equal(me.data.profile.nickname, undefined);
  assert.equal(service.snapshot().context.language, 'en');
  assert.equal(p.data.playingStopId, ids[1]);
  assert.equal(p.data.playing, true);
});

test('an unresolved timeline never replaces a playing session with a guess', async t => {
  const { h, p, me, change, prepare, tr, storage, service, audio, refreshStream } = await setup(t, true);
  const timeline = [{ start: 0, end: 5, kind: 'route', stageId: ids[1], itemStart: 0, duration: 25 }];
  await refreshStream({ timeline });
  const manager = h.my.getBackgroundAudioManager();
  p.onHide();
  manager.currentTime = 16;
  manager.emit('TimeUpdate');
  let notice;
  h.my.showToast = options => { notice = options.content; };
  const switching = change('en');
  await prepare('en');
  const poll = h.requests.at(-1);
  assert.ok(poll.options.url.endsWith('/TourAudioSessions/1'));
  poll.ok({ ...service.snapshot().state, revision: 3, timeline });
  await switching;
  assert.match(notice, /重试/);
  assert.equal(me.data.switching, false);
  assert.equal(p.data.loading, false);
  assert.equal(storage.read('locale'), 'zh');
  assert.equal(tr.snapshot().language, 'zh-CN');
  assert.equal(service.snapshot().sessionId, '1');
  assert.equal(audio.snapshot().playing, true);
  assert.ok(!h.requests.some(r => r.options.url.endsWith('/subscription')));
});

test('switching again during initial buffered silence retains the requested stop, before its first frame is heard', async t => {
  const { h, p, change, prepare, req, stream, nextStream } = await setup(t, true);
  p.onHide();
  const first = change('en');
  await prepare('en');
  req('/subscription').ok(); await first;
  const english = stream('2', 'en');
  Object.assign(english.state, { schedulerStatus: 'route-playing', queue: [{ stageId: ids[1], status: 'playing' }],
    timeline: [{ start: 0, end: 2, kind: 'silence' },
      { start: 2, end: 12, kind: 'route', stageId: ids[1], itemStart: 0, duration: 40 }] });
  nextStream().ok(english); await tick();
  assert.equal(p.data.followStatus, 'Loading audio…');
  const second = change('ja');
  await prepare('ja');
  req('/subscription').ok(); await second; await tick();
  const latest = h.requests.filter(r => r.options.url.endsWith('/TourAudioSessions')).at(-1);
  assert.equal(latest.options.data.language, 'ja');
  assert.equal(latest.options.data.startStageId, ids[1]);
});

test('a native time reset on stream failure cannot send the replacement back to an earlier stop', async t => {
  const { h, p, change, prepare, req, service, nextStream, refreshStream } = await setup(t, true);
  await refreshStream({ timeline: [
    { start: 0, end: 20, kind: 'route', stageId: ids[1], itemStart: 0, duration: 20 },
    { start: 20, end: 40, kind: 'route', stageId: ids[2], itemStart: 0, duration: 40 }
  ] });
  const manager = h.my.getBackgroundAudioManager();
  manager.currentTime = 26;
  manager.emit('TimeUpdate');
  assert.equal(service.snapshot().audible.stageId, ids[2]);
  p.onHide();
  const switching = change('en');
  await prepare('en');
  manager.currentTime = 0;
  manager.emit('Ended');
  req('/subscription').ok();
  await switching; await tick();
  assert.equal(nextStream().options.data.startStageId, ids[2]);
  assert.equal(p.data.stop.id, ids[2]);
});

test('a delayed native Stop from the Chinese stream cannot pause the English stream', async t => {
  const { h, p, change, prepare, req, stream, service, nextStream, audio } = await setup(t, true);
  const manager = h.my.getBackgroundAudioManager();
  manager.stop = () => { manager.stopped = true; };
  p.onHide();
  const switching = change('en');
  await prepare('en');
  req('/subscription').ok(); await tick();
  assert.ok(manager.stopped);
  assert.equal(h.requests.filter(r => r.options.url.endsWith('/TourAudioSessions')).length, 1);
  manager.emit('Stop');
  await switching; await tick();
  nextStream().ok(stream('2', 'en')); await tick();
  p.onShow(); await tick();
  assert.equal(service.snapshot().sessionId, '2');
  assert.equal(service.snapshot().pausedIntent, false);
  assert.equal(audio.snapshot().playing, true);
  assert.equal(p.data.playingStopId, ids[1]);
});

test('switching while waiting picks up a stop that starts before subscription acknowledgement', async t => {
  const { p, change, prepare, req, service, nextStream, refreshStream } = await setup(t, true, true);
  p.onHide();
  const switching = change('en');
  await prepare('en');
  const subscription = req('/subscription');
  await refreshStream({ stageId: ids[1], itemId: 'zh1', schedulerStatus: 'playing' });
  assert.equal(service.snapshot().audible.stageId, ids[1]);
  subscription.ok();
  await switching; await tick();
  assert.equal(nextStream().options.data.startStageId, ids[1]);
});

for (const kind of ['room', 'silence']) test('a switch into ' + kind + ' during subscription does not replay the previous stop', async t => {
  const { p, change, prepare, req, nextStream, refreshStream } = await setup(t, true);
  p.onHide();
  const switching = change('en');
  await prepare('en');
  await refreshStream({ timeline: [{ start: 0, end: 15, kind, itemStart: 0, duration: 15 }] });
  req('/subscription').ok();
  await switching; await tick();
  assert.equal(nextStream().options.data.startStageId, null);
});

for (const event of ['Ended', 'Error']) test('old stream ' + event + ' during subscription preserves the audible stop', async t => {
  const { h, p, change, prepare, req, service, nextStream } = await setup(t, true);
  p.onHide();
  const switching = change('en');
  await prepare('en');
  const subscription = req('/subscription');
  h.my.getBackgroundAudioManager().emit(event, { errorMessage: 'stream closed' });
  await tick();
  assert.ok(service.snapshot().error);
  subscription.ok();
  await switching; await tick();
  const data = nextStream().options.data;
  assert.equal(data.startStageId, ids[1]);
  assert.equal(data.paused, false);
});

test('a lock screen pause during subscription keeps the replacement stream paused', async t => {
  const { h, p, change, prepare, req, service, audio, stream, nextStream } = await setup(t, true);
  p.onHide();
  const switching = change('en');
  await prepare('en');
  h.my.getBackgroundAudioManager().emit('Pause');
  await tick();
  assert.equal(service.snapshot().pausedIntent, true);
  req('/subscription').ok();
  await switching; await tick();
  const create = nextStream();
  assert.equal(create.options.data.paused, true);
  create.ok(stream('2', 'en')); await tick();
  assert.equal(service.snapshot().pausedIntent, true);
  assert.equal(audio.snapshot().playing, false);
});

test('a listener can cycle through all eight languages in one followed visit', async t => {
  const { h, p, change, prepare, req, service, tr, stream, storage } = await setup(t, true);
  p.onHide();
  let id = 1;
  for (const locale of ['en', 'ja', 'ko', 'fr', 'es', 'ru', 'yue', 'zh']) {
    const switching = change(locale);
    await prepare(locale);
    const sub = req('/subscription'), target = locale === 'zh' ? 'zh-CN' : locale;
    assert.equal(sub.options.data.targetLanguage, target);
    sub.ok(); await switching; await tick();
    const creates = h.requests.filter(r => r.options.url.endsWith('/TourAudioSessions'));
    const create = creates.at(-1);
    assert.equal(creates.length, ++id);
    const data = create.options.data;
    assert.deepEqual([data.roomId, data.visitId, data.routeId, data.following, data.startStageId, data.language],
      [roomId, visitId, routeId, true, ids[1], locale]);
    create.ok(stream(String(id), locale)); await tick();
    assert.equal(service.snapshot().context.language, locale);
    assert.equal(tr.snapshot().language, target);
    assert.equal(storage.read('locale'), locale);
    assert.equal(p.data.stop.name, locale + '1');
    assert.equal(p.data.playing, true);
  }
  p.onShow(); await tick();
  assert.equal(p.data.tourStage, 'navigation');
  assert.ok(!h.requests.some(r => /leave|join|RouteVisit/.test(r.options.url)));
});
