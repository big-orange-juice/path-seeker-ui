const auth = require('./auth');
const rooms = require('./translation-room');
const tourAudio = require('./tour-audio-session');
const interruption = require('./audio-interruption');
const recovery = require('./room-recovery');
const telemetry = require('./telemetry');
const { createQuestions } = require('./room-questions');
const { RoomTextFeed } = require('../shared/translation-room');
const { localizeRoomNotice, roomLocale, roomMessages } = require('../shared/translation-room-messages');
const listeners = new Set();
const feed = new RoomTextFeed();
const empty = (language = 'zh-CN') => ({ language, room: null, source: '', translated: '', feed: [], questions: [], questionRecording: false, questionUploading: false, questionPlaying: false, questionError: '', speaking: false, paused: false, audioPlaying: false, audioPending: false, inputDraining: false, translationPending: false, following: true, reconnecting: false, audioReceived: false, audioError: '', disconnected: false, notice: '', error: '' });
let state = empty(), connection = null, userId = '', userVersion = 0, version = 0;
let foreground = true, desired = null, retryTimer = null, retryCount = 0, pendingJoin = null, recoveryEnabled = false;
let languageChange = null, awaitingLanguage = '';
const pendingTranslations = new Set();
function usesDoubaoTranslation(source, target) {
  const normalize = value => typeof value === 'string' ? /^zh/i.test(value) ? 'zh' : value : '';
  const from = normalize(source), to = normalize(target);
  return !!from && !!to && from !== 'yue' && to !== 'yue' && from !== to
    && (['zh', 'en'].includes(from) || ['zh', 'en'].includes(to));
}
function remember() {
  if (!recoveryEnabled) return;
  const language = languageChange ? languageChange.target
    : state.reconnecting && desired ? desired.language : state.language;
  const saved = recovery.write(state.room, language, state.paused, state.following);
  if (saved) desired = saved;
}
function cancelRecovery() {
  clearTimeout(retryTimer); retryTimer = null;
  const previous = pendingJoin; pendingJoin = null;
  if (previous && previous.abort) previous.abort();
}
function forget() { recoveryEnabled = false; desired = null; retryCount = 0; cancelRecovery(); recovery.remove(userId || (auth.current() || {}).userId); }
function finishRoom(room = state.room) {
  if (room) tourAudio.roomClosed(room.roomId);
  languageChange = null;
  const previous = connection; connection = null; version++;
  state = Object.assign({}, state, { room: Object.assign({}, room, { status: 'closed' }), following: false,
    disconnected: true, reconnecting: false, speaking: false, audioPlaying: false, audioPending: false,
    inputDraining: false, translationPending: false, audioError: '', error: '', notice: '车夫已解散房间' });
  forget(); pendingTranslations.clear();
  if (previous) previous.close(true);
  tourAudio.stop();
  questions.reset(false);
  update({});
}
function scheduleRecovery() {
  if (!foreground || !desired || retryTimer || pendingJoin) return;
  const delay = Math.min(30000, 1000 * Math.pow(2, Math.min(retryCount++, 5)));
  retryTimer = setTimeout(() => { retryTimer = null; resume(false); }, delay);
  if (retryTimer && retryTimer.unref) retryTimer.unref();
}
async function resume(immediate = true) {
  foreground = true;
  if (connection && connection.refresh) connection.refresh();
  if (connection || pendingJoin) return;
  if (!desired) desired = recovery.read();
  const session = auth.current(), saved = desired;
  if (!saved || !session || saved.userId !== session.userId) return;
  recoveryEnabled = true;
  clearTimeout(retryTimer); retryTimer = null;
  if (immediate) retryCount = 0;
  if (saved.expiresAt && !(Date.parse(saved.expiresAt) > Date.now())) {
    forget(); update({ reconnecting: false, disconnected: true, notice: '房间已结束，请重新加入' }); return;
  }
  userId = session.userId; userVersion = auth.version();
  const current = version, accountVersion = userVersion;
  update({ reconnecting: true, disconnected: true, following: saved.following, notice: '正在恢复讲解连接…' });
  const request = rooms.api('/join', { code: saved.code, targetLanguage: saved.language });
  pendingJoin = request;
  try {
    const room = await request;
    if (pendingJoin !== request || current !== version || accountVersion !== auth.version() || !foreground || !desired || desired.roomId !== saved.roomId) return;
    pendingJoin = null;
    if (!room || room.roomId !== saved.roomId || room.isHost || ['closed', 'draining'].includes(room.status)) {
      finishRoom(state.room || { roomId: saved.roomId, code: saved.code, isHost: false }); return;
    }
    attach(room, desired.language, desired);
  } catch (error) {
    if (pendingJoin !== request || current !== version || accountVersion !== auth.version() || error.cancelled) return;
    pendingJoin = null;
    if (error.status === 400 && ['房间码无效或房间已结束', '房间已结束或服务已重启，请重新加入', '房间已结束，不能继续加入或输入'].includes(error.message)) {
      finishRoom(state.room || { roomId: saved.roomId, code: saved.code, isHost: false });
    } else if ([400, 401, 403, 404].includes(error.status)) {
      forget(); update({ reconnecting: false, disconnected: true, error: error.message });
    } else {
      update({ reconnecting: true, disconnected: true, notice: '连接中断，正在重连；这段时间的讲话不会补传' }); scheduleRecovery();
    }
  }
}
async function recoverRoom(roomId) {
  if (!state.room || state.room.roomId !== roomId || state.room.isHost || ['closed', 'draining'].includes(state.room.status)) return;
  if (pendingJoin) { await pendingJoin.catch(() => {}); return; }
  remember();
  if (!desired) return;
  disconnect(true);
  await resume();
}
function snapshot() {
  const messages = roomMessages(state.language);
  const audioNotice = state.audioError ? localizeRoomNotice(state.audioError, state.language, 'unavailableAudio') : state.paused ? messages.muted : state.audioPlaying ? messages.playing : state.audioReceived ? messages.received : messages.waitingAudio;
  return Object.assign({}, state, { messages, audioNotice, displayNotice: localizeRoomNotice(state.notice, state.language), displayError: localizeRoomNotice(state.error, state.language) });
}
function update(values) {
  const keys = Object.keys(values);
  if (keys.length && keys.every(key => state[key] === values[key])) return;
  state = Object.assign({}, state, values);
  listeners.forEach(listener => listener(snapshot()));
}
function subscribe(listener) { listeners.add(listener); listener(snapshot()); return () => listeners.delete(listener); }
function driverRoomAvailable(value) {
  const room = value.room;
  return !!(room && typeof room.roomId === 'string' && room.roomId && !room.isHost && !['closed', 'draining'].includes(room.status)
    && (value.openingJoinedRoom || !value.disconnected || tourAudio.activeForRoom(room.roomId)));
}
const questions = createQuestions({ state: () => state, update, connection: () => connection });
function setLanguage(language) { update({ language: roomLocale(language) }); }
function prepareEntry(language) { if (!state.room) setLanguage(language); }
function syncLanguage(roomId, language, force = false) {
  if (!state.room || state.room.roomId !== roomId || state.room.isHost || ['closed', 'draining'].includes(state.room.status)) return null;
  const target = roomLocale(language);
  const previous = languageChange;
  if (previous && previous.target === target) return previous.promise;
  if (!previous && !force && state.language === target) return null;
  const operation = { target, version, account: auth.version() };
  const current = () => languageChange === operation && operation.version === version && operation.account === auth.version()
    && state.room && state.room.roomId === roomId && !['closed', 'draining'].includes(state.room.status);
  languageChange = operation;
  remember();
  operation.promise = (async () => {
    try {
      if (previous) await previous.promise.catch(() => {});
      if (!current()) throw Object.assign(Error('订阅已变更'), { cancelled: true });
      telemetry.record('language_sync', { roomId, language: target, roomLanguage: state.language, reason: force ? 'repair' : 'preference' });
      operation.sent = true;
      try {
        await rooms.api('/' + roomId + '/subscription', { targetLanguage: target });
      } catch (error) {
        if (!operation.acknowledged || error.status || error.cancelled || !error.cause) throw error;
      }
      if (!current()) throw Object.assign(Error('订阅已变更'), { cancelled: true });
      awaitingLanguage = operation.acknowledged ? '' : target;
      pendingTranslations.clear();
      feed.clear();
      update({ language: target, translated: '', feed: [], translationPending: false, audioError: '', error: '' });
      remember();
      telemetry.record('language_ready', { roomId, language: target, roomLanguage: target });
    } catch (error) {
      if (!current()) throw Object.assign(Error('订阅已变更'), { cancelled: true });
      languageChange = null;
      const saved = recovery.write(state.room, state.language, state.paused, state.following);
      if (saved) desired = saved;
      const reason = error.message === '每个房间最多同时收听三种语言' ? 'language_capacity' : 'subscription';
      telemetry.record('language_failed', { roomId, language: target, roomLanguage: state.language, reason }, error);
      throw error;
    } finally {
      if (languageChange === operation) languageChange = null;
    }
  })();
  return operation.promise;
}
function disconnect(preserveRecovery = false) {
  languageChange = null; awaitingLanguage = '';
  if (!preserveRecovery) forget();
  cancelRecovery();
  version++;
  const previous = connection; connection = null;
  questions.reset(false);
  if (previous) previous.close(true);
  pendingTranslations.clear();
  if (state.room) update({ openingJoinedRoom: false, disconnected: true, reconnecting: !!desired, speaking: false, audioPlaying: false, audioPending: false, inputDraining: false, translationPending: false });
}
async function applyPreference(language, { deferAudioStop = false } = {}) {
  if (!state.room || state.room.isHost) return;
  const target = roomLocale(language);
  if (deferAudioStop && state.reconnecting && desired && !connection) {
    const roomId = state.room.roomId, account = auth.version();
    if (foreground) await (pendingJoin || resume(false));
    if (account !== auth.version() || !state.room || state.room.roomId !== roomId || ['closed', 'draining'].includes(state.room.status))
      throw Object.assign(Error('订阅已变更'), { cancelled: true });
    if (!connection) throw Error('正在恢复讲解连接，请连接后再切换语言');
  }
  if (state.reconnecting && desired && !connection) {
    if (!deferAudioStop && target !== state.language) tourAudio.stop();
    desired = Object.assign({}, desired, { language: target });
    recovery.write(state.room, target, state.paused, state.following);
    if (pendingJoin) {
      cancelRecovery();
      if (foreground) await resume();
    }
    return;
  }
  await syncLanguage(state.room.roomId, target);
  if (deferAudioStop) return;
  const audioState = tourAudio.snapshot();
  if (audioState.context && roomLocale(audioState.context.language) !== target && state.language === target) tourAudio.stop();
}
function reset(preserveLanguage = false) {
  state = empty(preserveLanguage ? state.language : 'zh-CN');
  tourAudio.stop();
  disconnect(); questions.reset(); feed.clear(); userId = ''; update({});
}
auth.subscribe(session => { if (userId && (!session || session.userId !== userId || userVersion !== auth.version())) reset(true); });
function event(message) {
  if (message.roomId && state.room && message.roomId !== state.room.roomId) return;
  if (questions.event(message)) return;
  const payload = message.payload || {}, values = { feed: feed.accept(message) };
  if (message.type === 'subscription.ready' || message.type === 'subscription.changed') {
    values.room = payload.room; values.notice = '已加入，等待下一段讲解'; values.disconnected = false; values.reconnecting = false; values.openingJoinedRoom = false;
    values.inputDraining = !!(payload.room && payload.room.inputDraining);
    retryCount = 0;
    if (payload.room && !payload.room.isHost && message.targetLanguage) {
      const confirmed = roomLocale(message.targetLanguage);
      if (languageChange) {
        if (languageChange.sent && message.type === 'subscription.changed') {
          languageChange.acknowledged = confirmed === languageChange.target;
        }
      } else if (!awaitingLanguage || awaitingLanguage === confirmed) {
        awaitingLanguage = '';
        values.language = confirmed;
      }
    }
  }
  if (message.type === 'room.snapshot' || message.type === 'room.members.changed') { values.room = payload; values.inputDraining = !!payload.inputDraining; }
  const segment = (message.epochId || '') + ':' + (message.sequence || 0);
  if (message.type === 'transcript.final') {
    values.source = payload.text || '';
    // 仅豆包支持的翻译方向使用独立译文序号；同语种、粤语等回退任务仍从原文开始等待。
    if (payload.provider !== 'doubao' || !usesDoubaoTranslation(state.room && state.room.sourceLanguage, state.language)) pendingTranslations.add(segment);
  }
  if (message.type === 'translation.committed') pendingTranslations.add(segment);
  if (message.type === 'translation.final' || message.type === 'language.error') pendingTranslations.delete(segment);
  values.translationPending = pendingTranslations.size > 0;
  if (message.type === 'translation.committed') { values.translated = ''; values.audioReceived = false; }
  if (message.type === 'text.delta') values.translated = state.translated + (payload.content || '');
  if (message.type === 'translation.final') {
    values.translated = payload.text || '';
    if (state.room && !state.room.isHost && payload.audioMissing === true && values.translated.trim()) {
      tourAudio.translationMissing(state.room.roomId, message.epochId, message.sequence);
    }
    if (state.room && !state.room.isHost && values.translated.trim() && !state.audioReceived && !state.audioError) values.audioError = '本段只收到译文，未收到语音，请等待下一段讲解';
  }
  if (message.type === 'audio.started') values.audioError = '';
  if (message.type === 'audio.delta' && payload.audio) { values.audioReceived = true; values.audioError = ''; }
  if (message.type === 'language.error' || message.type === 'audio.error' || message.type === 'segment.error') values.error = payload.message || '本段语音不可用，请阅读字幕';
  if (message.type === 'audio.error' || message.type === 'language.error') values.audioError = values.error;
  if (message.type === 'room.paused') { values.inputDraining = true; values.notice = payload.reason === 'host_paused' ? '等待讲解' : '车夫暂时离线，讲解暂停'; values.room = Object.assign({}, state.room, { status: 'paused' }); }
  const drainedEpoch = typeof payload.epochId === 'string' ? payload.epochId : message.epochId;
  if (message.type === 'room.input.drained' && (!drainedEpoch || !state.room || !state.room.epochId || drainedEpoch === state.room.epochId)) values.inputDraining = false;
  if (message.type === 'room.started') { values.inputDraining = false; values.notice = '讲解中'; values.room = Object.assign({}, state.room, { status: 'live', epochId: message.epochId || (state.room || {}).epochId }); }
  if (message.type === 'room.draining') { questions.reset(false); values.room = Object.assign({}, state.room, { status: 'draining' }); values.notice = '讲解即将结束，正在接收剩余语音'; }
  if (message.type === 'room.closed' && state.room) tourAudio.roomClosed(state.room.roomId);
  if (message.type === 'room.closed' && payload.mode === 'immediate') { finishRoom(); return; }
  if (message.type === 'room.closed') { state = Object.assign({}, state, { room: Object.assign({}, state.room, { status: 'closed' }) }); forget(); questions.reset(false); values.reconnecting = false; values.following = false; values.error = ''; values.audioError = ''; values.inputDraining = false; values.translationPending = false; pendingTranslations.clear(); values.room = state.room; values.speaking = false; values.notice = '讲解已结束，剩余语音将继续播放'; }
  if (message.type === 'room.draining') forget();
  update(values);
  if (['subscription.ready', 'subscription.changed', 'room.snapshot'].includes(message.type)) remember();
}
function attach(room, language, restored = null) {
  const session = auth.current();
  if (!session) throw Error('请先登录');
  const selectedLanguage = roomLocale(language || (room.isHost ? room.sourceLanguage : '') || state.language);
  const changedRoom = !state.room || state.room.roomId !== room.roomId;
  if (changedRoom || room.isHost || selectedLanguage !== state.language) {
    state = empty(selectedLanguage);
    tourAudio.stop();
  }
  disconnect(true);
  if (changedRoom) { questions.reset(); feed.clear(); state = empty(selectedLanguage); }
  userId = session.userId;
  userVersion = auth.version();
  foreground = true;
  recoveryEnabled = !room.isHost;
  recovery.remove(userId);
  const current = version;
  desired = null;
  update({ room, language: selectedLanguage, openingJoinedRoom: !room.isHost && !restored, speaking: false, paused: restored ? restored.paused : false, following: restored ? restored.following : true,
    audioPlaying: false, audioPending: false, inputDraining: false, translationPending: false, reconnecting: !!restored, disconnected: !room.isHost, error: '', notice: room.isHost ? '房间已创建，可返回导航；开始讲解后保持麦克风开启' : '正在连接…' });
  remember();
  let disconnectedDuringConnect = false;
  try {
    const next = rooms.connect(room, {
      open: () => { if (current === version && !restored) update({ disconnected: false, openingJoinedRoom: false }); },
      event: message => { if (current === version) event(message); },
      error: error => { if (current === version) { telemetry.record('room_error', { roomId: room.roomId }, error); update({ error: error.message }); } },
      playback: value => { if (current === version) update({ audioPlaying: value.playing, audioPending: value.pending === undefined ? !!value.requested : value.pending }); },
      playbackError: error => { if (current === version) update({ audioPlaying: false, audioError: '译音播放失败：' + error.message }); },
      interrupted: () => { if (current === version) { update({ paused: true, audioPending: false, audioPlaying: false, notice: '其他内容正在播放，回到房间可恢复收听' }); remember(); } },
      disconnected: () => { if (current === version) { disconnectedDuringConnect = true; questions.reset(false); connection = null; pendingTranslations.clear(); update({ disconnected: true, openingJoinedRoom: false, reconnecting: !!desired, speaking: false, inputDraining: false, translationPending: false, notice: '连接中断，正在重连；这段时间的讲话不会补传' }); scheduleRecovery(); } },
    });
    if (current !== version || disconnectedDuringConnect) { next.close(true); return; }
    connection = next;
    if (state.paused) connection.pause(true);
  } catch (error) { update({ disconnected: true, openingJoinedRoom: false, reconnecting: !!desired }); scheduleRecovery(); throw error; }
}
async function startSpeaking() {
  if (!connection || !state.room || !state.room.isHost) throw Error('请先返回讲解房间');
  const current = version;
  questions.stopPlayback();
  await connection.startRecording();
  if (current === version) update({ speaking: true, notice: '正在讲解，可返回导航继续游览' });
}
function togglePause() {
  if (!connection || !state.room || state.room.isHost) return;
  if (!interruption.resumeManually()) return;
  const paused = state.audioError ? false : !state.paused;
  connection.pause(paused); update({ paused, audioError: '' }); remember();
}
async function end(immediate) {
  if (!state.room || !state.room.isHost) return;
  const current = version;
  if (connection) await connection.end(immediate);
  else await rooms.api('/' + state.room.roomId + '/' + (immediate ? 'close' : 'end'), {});
  if (current !== version) return;
  update({ speaking: false });
  if (immediate) update({ room: Object.assign({}, state.room, { status: 'closed' }), disconnected: true, notice: '房间已关闭' });
}
async function changeLanguage() {
  const previous = state.room;
  reset(true);
  update({ notice: '当前语音已停止，请选择语言并重新收听' });
  if (previous && !previous.isHost) await rooms.api('/' + previous.roomId + '/leave', {}).catch(() => {});
}
async function leave() {
  const previous = state.room;
  reset(true);
  if (previous && !previous.isHost) await rooms.api('/' + previous.roomId + '/leave', {}).catch(() => {});
}
function suspend({ preserveConnection = false } = {}) {
  foreground = false;
  if (!state.room) return;
  if (state.room.status === 'closed') return;
  remember();
  cancelRecovery();
  questions.stop(true);
  if (preserveConnection && connection && !state.disconnected && !state.room.isHost) return;
  disconnect(true);
  update({ notice: '讲解已暂停，返回前台将恢复连接' });
}
function setFollowing(value) { if (state.following === !!value) return; update({ following: !!value }); remember(); }
tourAudio.subscribe(value => {
  if (!value.visitFinished || !state.room || state.room.isHost || state.room.roomId !== value.roomId) return;
  const current = version, roomId = state.room.roomId;
  Promise.resolve().then(() => {
    if (current !== version || !state.room || state.room.roomId !== roomId || tourAudio.active()) return;
    setFollowing(false);
    leave();
  });
});
function yieldToTour() { if (connection) connection.yieldToTour(); }
interruption.subscribe((value, event) => {
  if (event !== 'begin' || !state.room || state.room.isHost || state.room.status === 'closed') return;
  questions.stop(true);
  const continuous = tourAudio.activeForRoom(state.room.roomId);
  if (!continuous && connection) connection.pause(true);
  update({ paused: continuous ? state.paused : true, audioPlaying: false, audioPending: false, notice: '其他内容正在播放，回到房间可恢复收听' });
  remember();
});
module.exports = { snapshot, subscribe, driverRoomAvailable, attach, event, prepareEntry, setLanguage, syncLanguage, applyPreference, disconnect, startSpeaking, togglePause, end, changeLanguage, leave, suspend, resume, recoverRoom, setFollowing, yieldToTour,
  startQuestion: questions.start, stopQuestion: () => questions.stop(), cancelQuestion: () => questions.stop(true), listenQuestions: questions.listen, stopQuestions: questions.stopPlayback };
