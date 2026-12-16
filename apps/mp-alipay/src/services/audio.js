// 按 owner 排他使用；每段重建上下文，迟到的旧段事件不可推进新队列。
const config = require('../config');
const backgroundListening = require('./background-listening');
const interruption = require('./audio-interruption');
let context = null, owner = '', queue = [], index = 0, hooks = {}, generation = 0, failed = false, playing = false;
let backgroundContext = false, contextVersion = 0, nativePaused = false, nativeControl = '';
let accepting = false, finished = false, paused = false, prepared = null;
let video = null;
let pauseRequested = false;
let completedItemIds = [];
let livePlayback = false;
let lastError = null, failureTime = 0;
const isExtra = item => item && ['before', 'after', 'interlude-audio', 'interlude-video'].includes(item.kind);
const listeners = {};
function discardPrepared() {
  if (!prepared) return;
  const old = prepared; prepared = null;
  old.context.offError(old.error);
  old.context.stop(); old.context.destroy();
}
function prepareNext(token) {
  const item = queue[index + 1];
  if (token !== generation || !context || livePlayback || backgroundContext || !item || item.kind === 'interlude-video' || !item.url || prepared) return;
  let warm;
  try {
    warm = my.createInnerAudioContext();
    const error = () => { if (prepared && prepared.context === warm) discardPrepared(); };
    prepared = { context: warm, item, error };
    warm.autoplay = false; warm.obeyMuteSwitch = false;
    warm.onError(error);
    warm.src = item.url;
  } catch (_) { if (prepared && prepared.context === warm) discardPrepared(); }
}
let nativeStop = null;
async function stopBackgroundAndWait(player, signal, listener) {
  let timeout;
  const stopped = new Promise(resolve => {
    signal.done = () => resolve('native-stop');
    // 已暂停的支付宝播放器可能不再回送 Stop，避免重连一直等待。
    timeout = setTimeout(() => resolve('native-stop-timeout'), 1000);
  });
  try {
    player.stop();
    return await stopped;
  } finally {
    clearTimeout(timeout);
    signal.done = null;
    if (player.offStop) player.offStop(listener);
  }
}
function dispose(waitForStop = false) {
  contextVersion++;
  const old = context; context = null;
  if (!old) return;
  const background = backgroundContext, signal = nativeStop, listener = listeners.Stop;
  backgroundContext = false;
  nativeStop = null;
  const wait = waitForStop && background && signal;
  Object.keys(listeners).forEach(name => {
    if ((!wait || name !== 'Stop') && old['off' + name]) old['off' + name](listeners[name]);
  });
  if (wait) return stopBackgroundAndWait(old, signal, listener);
  old.stop(); if (!background) old.destroy();
}
function prepareBackgroundPlayer() {
  try {
    const manager = my.getBackgroundAudioManager();
    const required = ['play', 'pause', 'stop', 'onPlay', 'onPause', 'onStop', 'onError', 'onTimeUpdate', 'onEnded', 'onCanPlay'];
    if (manager && required.every(name => typeof manager[name] === 'function')) return manager;
  } catch (_) {}
  throw Error('支付宝音频播放器暂未就绪，请稍后重新连接');
}
function create(token, { restoreMediaVolume }) {
  const useBackground = config.background && config.backgroundAudio && ['tour', 'audio-probe'].includes(owner) && /^https:\/\//i.test(queue[index].url) && typeof my.getBackgroundAudioManager === 'function';
  if (!useBackground && !my.createInnerAudioContext) throw Error('当前支付宝版本不支持音频，请更新客户端');
  const warm = !useBackground && prepared && prepared.item === queue[index] ? prepared : null;
  if (warm) { prepared = null; warm.context.offError(warm.error); }
  else discardPrepared();
  context = useBackground ? prepareBackgroundPlayer() : warm ? warm.context : my.createInnerAudioContext();
  backgroundContext = useBackground;
  const active = context;
  const revision = ++contextVersion;
  let progressTime = null;
  let reportedProgress = false;
  const valid = () => token === generation && active === context && revision === contextVersion;
  if (useBackground) { context.title = queue[index].title || '寻迹 · 城市漫游'; context.singer = ''; context.startTime = pendingSeek || 0; }
  else { context.autoplay = false; context.obeyMuteSwitch = false; }
  if (useBackground && restoreMediaVolume) {
    try { context.volume = 1; } catch (_) {}
  }
  listeners.Play = () => {
    if (!valid()) return;
    if (!backgroundListening.allowed() || interruption.blocked()) { pause(); return; }
    if (paused && !nativePaused) { active.pause(); return; }
    if (nativePaused) { paused = false; pauseRequested = false; nativePaused = false; nativeControl = 'play'; }
    if (failed) { playing = false; notify(); return; }
    if (livePlayback && hooks.liveEvent) hooks.liveEvent('play');
    playing = true; notify();
  };
  const stopped = () => {
    if (!valid()) return;
    if (useBackground && !paused && active.paused === false) return;
    if (!paused) { paused = true; pauseRequested = true; nativePaused = true; nativeControl = 'pause'; }
    playing = false; notify();
  };
  listeners.Pause = stopped;
  const signal = nativeStop = {};
  listeners.Stop = () => { if (signal.done) signal.done(); else stopped(); };
  listeners.TimeUpdate = () => {
    if (!valid()) return;
    if (!backgroundListening.allowed() || interruption.blocked()) { pause(); return; }
    const time = Number(active.currentTime), finite = Number.isFinite(time);
    const advancing = finite && progressTime !== null && time > progressTime + .1;
    if (!paused && active.paused !== true && (failed ? finite && time > failureTime + .1 : advancing && active.paused === false)) { failed = false; playing = true; }
    if (finite && (progressTime === null || playing || paused || active.paused === true || time < progressTime)) progressTime = time;
    if (!reportedProgress && livePlayback && hooks.liveEvent && !paused && active.paused !== true && !failed && finite && time > 0) {
      reportedProgress = true;
      hooks.liveEvent('progress', time);
    }
    notify();
  };
  listeners.CanPlay = () => {
    if (valid() && livePlayback && hooks.liveEvent) hooks.liveEvent('canPlay');
    if (valid() && pendingSeek !== null) { active.seek(pendingSeek); pendingSeek = null; }
  };
  listeners.Ended = () => {
    if (!valid() || failed || paused) return;
    playing = false;
    if (livePlayback) { failed = true; if (hooks.error) hooks.error(Error('持续讲解连接已结束，请重新连接')); notify(); return; }
    completedItemIds.push(queue[index].id);
    if (hooks.itemEnded) hooks.itemEnded(queue[index]);
    if (!valid()) return;
    index++;
    next(token);
  };
  listeners.Error = error => {
    if (!valid()) return;
    if (interruption.blocked()) { pause(); return; }
    playing = false;
    const extra = isExtra(queue[index]);
    failed = !extra;
    failureTime = Number(active.currentTime) || 0;
    lastError = { code: error && (error.error || error.errorCode || error.errCode) || '', message: error && (error.errorMessage || error.errMsg || error.message) || '音频播放失败', at: new Date().toISOString() };
    if (hooks.error) hooks.error(Error(error && (error.errorMessage || error.errMsg || error.message) || '音频播放失败，可重试或阅读讲解'));
    if (!valid()) return;
    if (extra) { index++; next(token); return; }
    notify();
  };
  Object.keys(listeners).forEach(name => context['on' + name](listeners[name]));
  return context;
}
let pendingSeek = null;
function snapshot() {
  return { owner, playing: playing && !failed, requested: !!queue[index] && !paused && !failed, nativePaused, nativeControl, live: livePlayback, index, item: queue[index] || null, time: video ? video.time : pendingSeek !== null ? pendingSeek : context ? context.currentTime || 0 : 0, duration: video ? video.duration : context ? context.duration || 0 : 0, failed, generation, lastError };
}
function notify() { if (hooks.change) hooks.change(snapshot()); }
function next(token, options = {}) {
  if (token !== generation) return;
  if (!backgroundListening.allowed()) { paused = true; pauseRequested = true; }
  dispose();
  if (video && hooks.video) hooks.video(null, token);
  video = null;
  playing = false;
  const item = queue[index];
  if (!item) {
    notify();
    if (!accepting && !finished) { finished = true; if (hooks.finished) hooks.finished({ failed, completedItemIds: completedItemIds.slice() }); }
    return;
  }
  if (!item.url) {
    const extra = isExtra(item);
    failed = !extra;
    if (hooks.error) hooks.error(Error('本段暂无录音，请阅读内容后手动完成'));
    if (token !== generation) return;
    if (extra) { index++; next(token); return; }
    notify();
    return;
  }
  if (interruption.blocked()) { paused = true; pauseRequested = true; notify(); return; }
  if (item.kind === 'interlude-video') {
    discardPrepared(); video = { time: pendingSeek || 0, duration: 0 }; pendingSeek = null;
    if (!hooks.video) { if (hooks.error) hooks.error(Error('此页面暂不支持段间视频')); video = null; index++; next(token); return; }
    hooks.video(Object.assign({}, item, { startTime: video.time, paused }), token); notify(); return;
  }
  create(token, options);
  if (livePlayback && hooks.liveEvent) hooks.liveEvent('source');
  if (backgroundContext || context.src !== item.url) context.src = item.url;
  if (paused) context.pause();
  if (!paused && !backgroundContext) context.play();
  prepareNext(token);
  notify();
}
function playQueue(nextOwner, items, nextHooks = {}, checkpoint = {}) {
  stop();
  owner = nextOwner; queue = items; hooks = nextHooks;
  index = Math.max(0, Math.min(checkpoint.index || 0, Math.max(0, items.length - 1)));
  failed = false;
  pendingSeek = checkpoint.time > 0 ? checkpoint.time : null;
  next(generation);
}
function playLive(nextOwner, item, nextHooks = {}, options = {}) {
  stop();
  owner = nextOwner; queue = [Object.assign({}, item, { kind: 'live' })]; hooks = nextHooks;
  livePlayback = true; paused = !!options.paused; pauseRequested = paused;
  next(generation, options);
}
function updateLive(item) {
  if (!livePlayback || !queue[index]) return;
  const titleChanged = item.title && queue[index].title !== item.title;
  queue[index] = Object.assign({}, queue[index], item);
  if (backgroundContext && context && titleChanged) context.title = item.title;
}
function pause() { paused = true; pauseRequested = true; nativePaused = false; nativeControl = ''; if (context) context.pause(); if (video && hooks.videoControl) hooks.videoControl('pause'); playing = false; notify(); }
function resume(expectedOwner) {
  if (owner !== expectedOwner) return;
  if (!backgroundListening.allowed() || interruption.blocked()) return;
  paused = false;
  pauseRequested = false;
  nativePaused = false; nativeControl = '';
  if (!queue[index]) return;
  if (video) { if (hooks.videoControl) hooks.videoControl('play'); return; }
  if (failed || !context) { failed = false; next(generation); } else context.play();
}
function stop(expectedOwner, waitForStop = false) {
  if (expectedOwner && owner !== expectedOwner) return;
  const interrupted = !expectedOwner && hooks.interrupted;
  generation++;
  if (video && hooks.video) hooks.video(null, generation);
  video = null;
  hooks = {}; playing = false; pendingSeek = null; accepting = false; finished = false; paused = false; pauseRequested = false; nativePaused = false; nativeControl = ''; completedItemIds = []; livePlayback = false;
  discardPrepared();
  const released = dispose(waitForStop);
  queue = []; index = 0; owner = ''; failed = false; lastError = null; failureTime = 0;
  if (interrupted) interrupted();
  return released;
}
function seek(seconds, expectedOwner) {
  if (livePlayback) return;
  if (video && owner === expectedOwner) { video.time = Math.max(0, seconds); if (hooks.videoControl) hooks.videoControl('seek', video.time); notify(); return; }
  if (context && owner === expectedOwner) context.seek(Math.max(0, Math.min(seconds, context.duration || seconds)));
}
function videoEvent(kind, token, id, detail = {}) {
  if (!video || Number(token) !== generation || !queue[index] || queue[index].id !== id) return;
  if (kind === 'play' && interruption.blocked()) { pause(); return; }
  if (kind === 'time') { video.time = Number(detail.currentTime) || 0; video.duration = Number(detail.duration) || 0; }
  if (kind === 'play') { playing = true; paused = false; pauseRequested = false; }
  if (kind === 'pause') { playing = false; paused = true; }
  if (kind === 'ended' || kind === 'skip' || kind === 'error') {
    if (kind === 'ended') completedItemIds.push(queue[index].id);
    if (kind === 'error' && hooks.error) hooks.error(Error('段间视频播放失败，已继续讲解'));
    if (Number(token) !== generation) return;
    if (hooks.itemEnded) hooks.itemEnded(queue[index]);
    if (Number(token) !== generation) return;
    if (kind === 'skip') pauseRequested = false;
    paused = pauseRequested; index++; next(generation); return;
  }
  notify();
}
function destroy() {
  stop();
}
function beginStream(nextOwner, nextHooks) {
  stop(); owner = nextOwner; hooks = nextHooks || {}; accepting = true;
  return generation;
}
function appendStream(token, item) {
  if (token !== generation || !accepting || failed) return;
  queue.push(item);
  if (!context && index === queue.length - 1) next(token);
  else prepareNext(token);
}
function finishStream(token) {
  if (token !== generation) return;
  accepting = false;
  if (index >= queue.length) next(token);
}
interruption.subscribe(() => { if (interruption.blocked() && (context || video || queue[index])) pause(); });
module.exports = { prepareBackgroundPlayer, playQueue, playLive, updateLive, pause, resume, stop, seek, snapshot, destroy, beginStream, appendStream, finishStream, videoEvent };
