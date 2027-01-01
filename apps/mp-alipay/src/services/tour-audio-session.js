const auth = require('./auth');
const http = require('./http');
const telemetry = require('./telemetry');
const playbackMetrics = require('./tour-playback-metrics');
const audio = require('./audio');
const backgroundListening = require('./background-listening');
const interruption = require('./audio-interruption');
const config = require('../config');
const { diag } = require('./diag');
const { createCommandQueue } = require('./audio-command-queue');
const { audibleAt, validClock } = require('./tour-audio-timeline');
const checkpoint = require('./tour-playback-checkpoint');
let session = null, pending = null, creation = null, generation = 0, foreground = true, timer = null, request = null;
let lastNativeControl = '', lastAckAt = 0, failure = '', playbackFailure = '';
let cooldown = null;
let detachedLifecycle = [];
let diagnosticUser = '', diagnosticAuthVersion = 0;
const listeners = new Set();
const STARTUP_TIMEOUT_MS = 15000;
const IOS_STARTUP_TIMEOUT_MS = 35000;
const PROGRESS_TIMEOUT_MS = 10000;
const HLS_PROGRESS_TIMEOUT_MS = 15000;
const HLS_REBUFFER_TIMEOUT_MS = 18000;
const validId = value => typeof value === 'string' && value.length > 0;
const supported = () => !!(config.serverTourAudio && config.background && config.backgroundAudio && /^https:\/\//i.test(config.apiBase) && typeof my.getBackgroundAudioManager === 'function');
const currentUser = () => auth.current() && auth.current().userId;
const active = () => !!session || !!pending;
const activeForRoom = roomId => !!(session && session.options.roomId === roomId || pending && pending.options.roomId === roomId);
const path = id => '/TourAudioSessions/' + encodeURIComponent(id);
const cancelled = () => Object.assign(Error('讲解会话已变更'), { cancelled: true });
function api(owner, endpoint, options = {}) {
  let activeRequest, aborted = false;
  const result = (async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (aborted) throw cancelled();
      if (owner.userId === currentUser() && owner.authVersion === auth.version()) owner.token = auth.current().accessToken;
      activeRequest = http.request(endpoint, Object.assign({}, options, { public: true, headers: { Authorization: 'Bearer ' + owner.token } }));
      try { return await activeRequest; }
      catch (error) {
        if (attempt || !(error.status === 401 || error.code === 10002) || owner.userId !== currentUser() || owner.authVersion !== auth.version()) throw error;
        await auth.refresh();
      }
    }
  })();
  result.abort = () => { aborted = true; if (activeRequest) activeRequest.abort(); };
  return result;
}
function visitFinished(state) {
  return !!state && (state.playbackFinished || !!state.visit && [2, 3].includes(state.visit.status));
}
function needsMp3Retry(owner, playback) {
  return !!(owner && owner.protocol === 'hls' && owner.options.following && !owner.progressed
    && (owner.stalled || playback.failed) && !owner.pausedIntent && !owner.heldIntent && !interruption.blocked());
}
function snapshot() {
  const owner = session || pending, state = session && session.state || null, playback = audio.snapshot();
  // 原生播放器在 Ended / Error 时可能把 currentTime 清零。只能沿用同一条流已实际播放的时间。
  if (session && playback.failed && playback.live && playback.item && playback.item.id === session.id
    && session.playbackGeneration === playback.generation && session.mediaTime > playback.time) playback.time = session.mediaTime;
  return { active: active(), creating: !!pending, sessionId: session && session.id || '', roomId: owner && owner.options.roomId || '', state, visitFinished: visitFinished(state),
  context: owner ? { visitId: owner.options.visitId, routeId: owner.options.routeId, guideId: owner.options.guideId,
    language: owner.options.language, startStageId: owner.options.startStageId } : null,
  audible: session && !validClock(session, playback) ? null : audibleAt(state, playback, !!session && !session.reconnecting && state.streamId !== session.previousStreamId),
  retryWithMp3: needsMp3Retry(session, playback),
  canReconnectAfterReturn: !!(owner && owner.canReconnectAfterReturn), retrySeconds: pending && pending.retrySeconds || 0,
  recovering: !!(session && session.recovering), lagSeconds: state && playback.live ? Math.max(0, state.mediaTimeSeconds - playback.time) : 0,
  pausedIntent: !!(owner && owner.pausedIntent), heldIntent: !!(owner && owner.heldIntent), stalled: !!(session && session.stalled), interruption: interruption.snapshot(), error: playbackFailure || owner && owner.controlFailure && owner.controlFailure.message || failure }; }
function diagnostics() {
  const value = snapshot(), state = value.state, playback = audio.snapshot();
  const playing = session && validClock(session, playback) && playback.live && playback.item && playback.item.id === session.id && playback.playing && !playback.failed && playback.time > 0;
  const phase = value.active && interruption.blocked() ? 'interrupted' : value.creating ? 'creating' : value.recovering ? 'recovering' : value.error ? 'failed' : value.pausedIntent ? 'paused' : value.heldIntent ? 'held' : value.active ? (playing ? 'playing' : 'connecting') : 'idle';
  return { version: 'tour-audio-catchup-20261217', build: config.telemetryBuild, capturedAt: new Date().toISOString(),
    active: value.active, creating: value.creating, foreground, sessionId: value.sessionId, roomId: value.roomId,
    phase, error: safeError(value.error), interruption: value.interruption,
    stalled: value.stalled, hasPlaybackError: !!playbackFailure,
    lagSeconds: value.lagSeconds, audible: value.audible, recovering: value.recovering,
    recoveryAttempts: session && session.recoveryAttempts || 0,
    player: { owner: playback.owner, live: playback.live, playing: playback.playing, requested: playback.requested,
      protocol: session && session.protocol || '', timelineChanged: !!(session && session.timelineChanged),
      failed: playback.failed, nativePaused: playback.nativePaused, nativeControl: playback.nativeControl, time: playback.time, duration: playback.duration,
      connectionVersion: session && session.connectionVersion || 0, startup: session && session.startup ? { ...session.startup } : null },
    nativeError: playback.lastError ? { code: playback.lastError.code, at: playback.lastError.at, message: safeError(playback.lastError.message) } : null,
    server: state ? { status: state.status, streamId: state.streamId, stageId: state.stageId, itemId: state.itemId,
      startup: state.transport && state.transport.startup || null, catchUpAtSeconds: state.catchUpAtSeconds,
      paused: state.paused, held: state.held, roomAudioPlaying: state.roomAudioPlaying,
      sentBytes: state.sentBytes, mediaTimeSeconds: state.mediaTimeSeconds, driverSampledAt: state.driverSampledAt,
      itemTimeSeconds: state.itemTimeSeconds, itemDurationSeconds: state.itemDurationSeconds, hasError: !!state.error,
      schedulerStatus: state.schedulerStatus || '', resume: state.resume || null, arrival: state.arrival || null, stageTimings: state.stageTimings || [],
      transport: state.transport || null,
      completedStageIds: state.visit && state.visit.completedStageIds || [],
      queue: (state.queue || []).slice(-12).map(item => ({ stageId: item.stageId, status: item.status })) } : null,
    lifecycle: detachedLifecycle.slice() };
}
function safeError(error) {
  return String(error && error.message || error || '').replace(/https?:\/\/[^\s]+/gi, '[media-url]').replace(/(?:Authorization:\s*)?Bearer\s+\S+/gi, '[credential]').replace(/(?:ticket|accessToken|refreshToken|token)\s*[=:]\s*[^\s&,]+/gi, '[credential]').slice(0, 240);
}
function recordLifecycle(owner, event) {
  const playback = audio.snapshot(), state = owner.state;
  detachedLifecycle.push({ event, at: new Date().toISOString(), streamId: state && state.streamId || '',
    lastKnownServerStatus: state && state.status || '', lastKnownServerMediaSeconds: state && state.mediaTimeSeconds || 0,
    playerTime: playback.time, playing: playback.playing, failed: playback.failed, nativePaused: playback.nativePaused,
    pausedIntent: !!owner.pausedIntent, heldIntent: !!owner.heldIntent });
  if (detachedLifecycle.length > 12) detachedLifecycle.shift();
}
function recordDetached(event, owner, error = '') {
  const options = owner && owner.options || {};
  detachedLifecycle.push({ event, at: new Date().toISOString(), roomId: options.roomId || '', visitId: options.visitId || '', routeId: options.routeId || '', language: options.language || '', error: safeError(error),
    status: typeof error.status === 'number' ? error.status : null, code: typeof error.code === 'number' ? error.code : null });
  if (detachedLifecycle.length > 12) detachedLifecycle.shift();
}
function publish(lostSession = null) { const value = snapshot(); if (lostSession) value.lostSession = lostSession; listeners.forEach(listener => listener(value)); }
function subscribe(listener) { listeners.add(listener); listener(snapshot()); return () => listeners.delete(listener); }
function owns(owner) { return session === owner && owner.generation === generation && owner.userId === currentUser() && owner.authVersion === auth.version(); }
function current(owner) { return (session || pending) === owner && owner.generation === generation && owner.userId === currentUser() && owner.authVersion === auth.version(); }
function captureIntent() {
  const owner = session || pending, intent = owner && owner.intent;
  return () => !!owner && current(owner) && owner.intent === intent;
}
function revoke(owner) { return api(owner, path(owner.id), { method: 'DELETE' }).catch(() => {}); }
function invalidSession(owner, error, polling = false) {
  if (!owns(owner) || !(error.status === 404 || error.code === 10004
    || error.status === 400 && error.message === '讲解会话已结束，请重新开始')) return false;
  const recover = polling && error.status === 404 && foreground && owner.options.following && !owner.pausedIntent
    && !owner.heldIntent && !audio.snapshot().nativePaused && !interruption.blocked() && !owner.reconnecting;
  stop('讲解连接已失效，请点击重试重新连接', { lostSession: recover ? owner.key : null, revokeSession: false });
  return true;
}
function schedule() {
  clearTimeout(timer); timer = null;
  if (!foreground || !session) return;
  timer = setTimeout(() => { timer = null; refresh().catch(() => {}); }, 2000);
  if (timer && timer.unref) timer.unref();
}
function accept(owner, value) {
  if (!owns(owner) || !value || value.sessionId !== owner.id) return false;
  if (owner.state && Number(value.revision) < Number(owner.state.revision)) return false;
  const prior = owner.state && owner.state.streamId;
  if (owner.protocol === 'hls' && !owner.reconnecting && validId(prior) && prior !== owner.previousStreamId
    && validId(value.streamId) && value.streamId !== prior && (owner.mediaTime > 0 || owner.startup?.progressMs != null) && !owner.timelineChanged) {
    owner.timelineChanged = true;
    recordLifecycle(owner, 'hls-stream-changed');
  }
  if (owner.protocol === 'hls' && value.streamId && value.streamId === prior && value.streamId !== owner.previousStreamId
    && Number(value.sentBytes) > Number(owner.state.sentBytes)) owner.lastDeliveryAt = Date.now();
  owner.state = value;
  const waiting = value.schedulerStatus === 'waiting-next-arrival' || value.schedulerStatus === 'waiting-arrival';
  const reason = waiting && (value.resume && value.resume.reason || value.arrival && value.arrival.status || 'waiting');
  if (waiting && owner.waiting !== reason) telemetry.record('audio_waiting', { reason });
  owner.waiting = reason;
  checkpoint.save(owner, audio.snapshot(), true);
  failure = value.error || '';
  checkProgress(owner);
  const audible = snapshot().audible;
  recordRouteProgress(owner, audible);
  audio.updateLive({ title: audible && audible.title || '寻迹 · 城市漫游' });
  if (visitFinished(value) || ['closed', 'ended', 'expired'].includes(value.status)) {
    if (!owner.endReason) owner.endReason = value.error ? 'error' : value.visit?.status === 3 ? 'abandoned' : visitFinished(value) ? 'completed' : value.status;
    publish(); if (owns(owner)) stop(value.error || ''); return false;
  }
  publish(); return true;
}
function mediaUrl(value) {
  if (typeof value !== 'string') throw Error('持续讲解地址无效');
  const result = /^https:\/\//i.test(value) ? value : value.startsWith('/TourAudioSessions/') ? config.apiBase.replace(/\/$/, '') + value : '';
  if (!/^https:\/\//i.test(result)) throw Error('持续讲解需要 HTTPS 音频地址');
  return result;
}
function recordRouteProgress(owner, span) {
  const timing = owner.startup;
  if (!timing || timing.progressMs == null || timing.routeProgressMs != null || !span || span.kind !== 'route'
    || !Array.isArray(owner.state.timeline)) return;
  const playback = audio.snapshot();
  if (!playback.playing || !(playback.time > 0)) return;
  // 仅代表播放器进度首次落入讲解时间段。时间轴依赖状态轮询，无法据此断定扬声器出声时刻。
  timing.routeProgressMs = Math.max(0, Date.now() - owner.sourceAt);
  timing.routeStageId = span.stageId;
}
function acceptsHlsProgress(owner, time) {
  const state = owner.state;
  const startup = state.transport?.startup;
  if (owner.timelineChanged) return false;
  if (startup && (startup.streamId !== state.streamId || state.streamId === owner.previousStreamId
    || startup.firstFlushMs == null)) return false;
  if (state.status === 'ready') return false;
  return !Number.isFinite(state.mediaTimeSeconds) || time <= state.mediaTimeSeconds + 2;
}
function play(owner) {
  if (!owns(owner) || interruption.blocked() || owner.state.playbackFinished) return;
  const previous = audio.snapshot();
  if (previous.live && previous.item && previous.item.id === owner.id) audio.stop('tour');
  playbackFailure = '';
  owner.previousStreamId = owner.playbackGeneration === undefined ? '' : owner.state.streamId;
  owner.timelineChanged = false;
  owner.stalled = false; owner.progressAt = Date.now(); owner.mediaTime = 0;
  owner.metrics.resetClock();
  owner.connectionVersion = (owner.connectionVersion || 0) + 1;
  owner.startup = null;
  owner.lastDeliveryAt = null;
  lastNativeControl = '';
  audio.playLive('tour', { id: owner.id, url: owner.url + '&connection=' + Date.now() + '-' + owner.connectionVersion, title: owner.state && owner.state.itemTitle || '寻迹 · 城市漫游' }, {
    liveEvent(name, time) {
      if (!owns(owner)) return;
      if (name === 'source') {
        owner.sourceAt = Date.now();
        owner.startup = { sourceAt: new Date(owner.sourceAt).toISOString(), timeoutMs: owner.startupTimeout };
        return;
      }
      const timing = owner.startup, key = name + 'Ms';
      if (!timing || timing[key] != null) return;
      if (name === 'progress' && owner.protocol === 'hls' && !acceptsHlsProgress(owner, time)) return false;
      timing[key] = Math.max(0, Date.now() - owner.sourceAt);
      if (name === 'progress') { timing.firstTimeSeconds = time; owner.progressed = true; }
    },
    change(value) {
      if (!owns(owner)) return;
      checkpoint.save(owner, value);
      if (value.playing && !value.failed && value.time > 0 && !owner.stalled) playbackFailure = '';
      checkProgress(owner);
      const audible = snapshot().audible;
      recordRouteProgress(owner, audible);
      if (audible && audible.title) audio.updateLive({ title: audible.title });
      if (value.nativeControl && value.nativeControl !== lastNativeControl) {
        lastNativeControl = value.nativeControl;
        (value.nativeControl === 'pause' ? control('pause') : setPaused(false)).catch(() => {});
      } else if (!value.nativeControl) lastNativeControl = '';
      publish();
    },
    error(error) {
      if (!owns(owner) || owner.reconnecting && audio.snapshot().generation === owner.reconnectingGeneration) return;
      playbackFailure = error.message;
      const nativeCode = /\((-?\d+)\)/.exec(error.message);
      if (nativeCode) error.code = Number(nativeCode[1]);
      telemetry.record('player_error', {}, error);
      diag('tour-audio-error', diagnostics());
      publish();
    },
    interrupted() { if (owns(owner) && !owner.heldIntent) control('hold').catch(() => {}); }
  }, { paused: owner.pausedIntent || owner.heldIntent, restoreMediaVolume: owner.options.following && interruption.isIOS() });
  owner.playbackGeneration = audio.snapshot().generation;
  diag('tour-audio-start', diagnostics());
}
function checkProgress(owner) {
  const playback = audio.snapshot(), now = Date.now();
  if (playback.live && playback.item?.id === owner.id && playback.playing && !playback.failed && !playback.nativePaused
    && !owner.pausedIntent && !owner.heldIntent && !owner.reconnecting && !interruption.blocked()
    && owner.state.streamId !== owner.previousStreamId && validClock(owner, playback)) {
    owner.metrics.progress(playback.time, owner.state.timeline);
  }
  if (!foreground || owner.reconnecting || owner.timelineChanged || owner.pausedIntent || owner.heldIntent || interruption.blocked()
    || playback.nativePaused || playback.failed || owner.state.paused || owner.state.held
    || !backgroundListening.allowed() || !owner.connectionVersion) { owner.progressAt = now; return; }
  const current = playback.live && playback.item && playback.item.id === owner.id;
  if (!current && playback.owner) { owner.progressAt = now; return; }
  let timeout = owner.startupTimeout;
  if (!current || !playback.requested || (owner.state.status === 'ready' && owner.protocol !== 'hls')) timeout = 6000;
  else if (owner.mediaTime > 0) {
    timeout = PROGRESS_TIMEOUT_MS;
    if (owner.protocol === 'hls' && owner.state.status === 'streaming') {
      timeout = owner.lastDeliveryAt > owner.progressAt ? HLS_REBUFFER_TIMEOUT_MS : HLS_PROGRESS_TIMEOUT_MS;
    }
  }
  if (current && validClock(owner, playback) && Number.isFinite(playback.time) && playback.time > owner.mediaTime) {
    if (owner.focusRetryGeneration != null && playback.generation > owner.focusRetryGeneration) owner.focusRetryGeneration = null;
    owner.mediaTime = playback.time; owner.progressAt = now; owner.progressed = true;
    if (owner.stalled) { owner.stalled = false; playbackFailure = ''; }
    if (owner.mediaTime >= 20) { owner.recoveryAttempts = 0; owner.nextRecoveryAt = 0; }
  } else if (now - owner.progressAt >= timeout && !owner.stalled) {
    owner.stalled = true;
    playbackFailure = '音频连接未开始播放或已卡住，请点击重试；仍无声时请复制诊断记录';
    owner.metrics.stalled(owner.mediaTime > 0 ? 'progress_timeout' : 'startup_timeout', owner.progressAt);
    diag('tour-audio-stalled', diagnostics());
  }
}
async function waitForCapacity(owner) {
  while (cooldown && cooldown.userId === owner.userId && cooldown.until > Date.now()) {
    if (!current(owner)) throw cancelled();
    const remaining = cooldown.until - Date.now();
    owner.retrySeconds = Math.ceil(remaining / 1000);
    await new Promise((resolve, reject) => {
      const timerId = setTimeout(resolve, Math.min(1000, remaining));
      owner.cancelWait = () => { clearTimeout(timerId); reject(cancelled()); };
      publish();
    });
    owner.cancelWait = null;
  }
  if (!current(owner)) throw cancelled();
  owner.retrySeconds = 0;
  publish();
}
async function createSession(owner, options) {
  for (let attempt = 0; ; attempt++) {
    if (cooldown && cooldown.userId === owner.userId && cooldown.until > Date.now()) await waitForCapacity(owner);
    if (!current(owner)) throw cancelled();
    try { return await api(owner, '/TourAudioSessions', { method: 'POST', data: options }); }
    catch (error) {
      if (error.status !== 429 || !current(owner)) throw error;
      const seconds = error.retryAfter || 6;
      cooldown = { userId: owner.userId, until: Date.now() + seconds * 1000 };
      telemetry.record('session_failed', Object.assign({}, options, { reason: 'rate_limited' }), error);
      if (attempt || seconds > 60) {
        error.message = options.language === 'en' ? 'Too many requests. Please try again in ' + seconds + 's.' : '连接请求较多，请在' + seconds + '秒后重试';
        throw error;
      }
    }
  }
}
async function start(options, { rebuildForRetry = false } = {}) {
  if (!backgroundListening.allowed() || interruption.blocked()) options = Object.assign({}, options, { paused: true });
  if (!supported()) throw Error('当前支付宝版本不支持后台持续讲解，请更新客户端');
  if (!['roomId', 'visitId', 'routeId'].every(key => validId(options[key]))) throw Error('请先加入房间并开始行程');
  const key = [options.roomId, options.visitId, options.routeId, options.guideId || '', options.language].join('|');
  if (!rebuildForRetry && session && session.key === key && owns(session)) return session.state;
  if (pending && pending.key === key) return pending.promise;
  if (rebuildForRetry && session && session.key === key && owns(session)
    && (session.options.preferMp3 || needsMp3Retry(session, audio.snapshot()))) {
    options = Object.assign({}, options, { preferMp3: true });
  }
  const release = stop('', { waitForPlayer: rebuildForRetry, reason: rebuildForRetry ? 'retry' : 'replaced' });
  if (!options.startStageId) {
    const saved = checkpoint.read(currentUser(), options);
    if (saved) options = Object.assign({}, options, { checkpoint: saved });
  }
  const account = auth.current();
  if (!account) throw Error('请先登录');
  diagnosticUser = account.userId; diagnosticAuthVersion = auth.version();
  const owner = { generation, userId: account.userId, authVersion: auth.version(), token: account.accessToken, options: Object.assign({}, options), key,
    intent: 0, pausedIntent: !!options.paused, heldIntent: false, controls: createCommandQueue(cancelled),
    startupTimeout: options.following && interruption.isIOS() ? IOS_STARTUP_TIMEOUT_MS : STARTUP_TIMEOUT_MS,
    focusRetryGeneration: rebuildForRetry ? audio.snapshot().generation : null, canReconnectAfterReturn: rebuildForRetry };
  const previousCreation = creation;
  pending = owner; failure = '';
  recordDetached('create-start', owner);
  owner.promise = (async () => {
    try {
      if (rebuildForRetry) {
        const nativeEvent = await release;
        if (nativeEvent && current(owner)) recordDetached(nativeEvent, owner);
      }
      if (previousCreation) await previousCreation.catch(() => {});
      if (pending !== owner || owner.generation !== generation || owner.userId !== currentUser() || owner.authVersion !== auth.version()) throw cancelled();
      const result = await createSession(owner, options);
      if (!result || !validId(result.sessionId)) throw Error('持续讲解会话返回无效');
      owner.id = result.sessionId;
      if (pending !== owner || owner.generation !== generation || owner.userId !== currentUser() || owner.authVersion !== auth.version()) throw cancelled();
      owner.url = mediaUrl(result.mediaUrl); owner.state = result.state;
      owner.protocol = /\.m3u8(?:\?|$)/i.test(owner.url) ? 'hls' : 'mp3';
      if (!owner.state || owner.state.sessionId !== owner.id) throw Error('持续讲解状态返回无效');
      recordDetached('create-success', owner);
      owner.metrics = playbackMetrics.create(owner);
      pending = null; session = owner;
      telemetry.record('session_ready', options);
      if (visitFinished(owner.state)) { accept(owner, owner.state); return owner.state; }
      checkpoint.save(owner, audio.snapshot(), true);
      if (!rebuildForRetry) play(owner);
      publish(); schedule();
      return owner.state;
    } catch (error) {
      const obsolete = !current(owner);
      if (!obsolete && !error.cancelled && error.status !== 429) telemetry.record('session_failed', Object.assign({}, options, {
        reason: error.message === '收听语言与房间订阅不一致，请先切换房间语言' ? 'language_mismatch' : 'create'
      }), error);
      if (session === owner) { stop(error.message); recordDetached('create-failed', owner, error); publish(); }
      if (owner.id && session !== owner) revoke(owner);
      if (pending === owner) { pending = null; failure = error.message; recordDetached(error.cancelled ? 'create-cancelled' : 'create-failed', owner, error); publish(); }
      throw obsolete ? cancelled() : error;
    }
  })();
  creation = owner.promise;
  const settled = () => { if (creation === owner.promise) creation = null; };
  owner.promise.then(settled, settled);
  publish();
  return owner.promise;
}
function recordIntent(owner, command) {
  const previous = owner.pausedIntent + ':' + owner.heldIntent;
  if (command === 'pause') owner.pausedIntent = true;
  if (command === 'resume') owner.pausedIntent = false;
  if (['hold', 'video-hold'].includes(command)) owner.heldIntent = true;
  if (['release', 'video-resume'].includes(command)) owner.heldIntent = false;
  const selecting = ['select', 'preview', 'replay', 'realign'].includes(command);
  if (selecting) { owner.pausedIntent = false; owner.heldIntent = false; }
  if (selecting || previous !== owner.pausedIntent + ':' + owner.heldIntent) owner.intent++;
  const playback = audio.snapshot();
  if (['pause', 'hold', 'video-hold'].includes(command) && playback.live && playback.item && playback.item.id === owner.id && !(command === 'pause' && playback.nativePaused)) audio.pause();
}
function control(command, values = {}, expectedSessionId = '') {
  if (interruption.blocked() && ['resume', 'release', 'video-resume', 'select', 'preview', 'replay', 'realign', 'reconnect', 'play-waiting'].includes(command)) return Promise.reject(cancelled());
  const owner = session || pending;
  if (expectedSessionId && (!owner || owner.id !== expectedSessionId)) return Promise.reject(cancelled());
  if (!owner || !current(owner)) return Promise.resolve(null);
  const playback = audio.snapshot();
  if (['pause', 'hold', 'video-hold', 'reconnect'].includes(command)) {
    checkpoint.save(owner, playback, true);
    if (command === 'reconnect' && owner.state && validId(owner.state.streamId)) {
      values = Object.assign({}, values, { streamId: owner.state.streamId });
    }
    if (owner.state && !owner.reconnecting && validClock(owner, playback) && owner.state.streamId !== owner.previousStreamId
      && playback.live && playback.item && playback.item.id === owner.id && Number.isFinite(playback.time) && playback.time >= 0) {
      values = Object.assign({}, values, { streamId: owner.state.streamId, mediaTimeSeconds: playback.time });
    }
  }
  recordIntent(owner, command);
  const intent = owner.intent, playbackGeneration = audio.snapshot().generation;
  const input = Object.assign({}, values, { command, requestId: 'mp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 12) });
  const run = async () => {
    if (pending === owner) await owner.promise;
    if (!owns(owner)) throw cancelled();
    if (interruption.blocked() && ['resume', 'release', 'video-resume', 'select', 'preview', 'replay', 'realign', 'reconnect', 'play-waiting'].includes(command)) throw cancelled();
    if (command === 'play-waiting' && (owner.intent !== intent || owner.pausedIntent || owner.heldIntent
      || !foreground || !owner.options.following || owner.state.streamId !== input.streamId || owner.state.replayableStageId !== input.stageId)) throw cancelled();
    if (command === 'ack' && (owner.reconnecting || owner.timelineChanged || audio.snapshot().generation !== playbackGeneration || owner.state.streamId !== input.streamId)) throw cancelled();
    let state;
    try { state = await api(owner, path(owner.id) + '/control', { method: 'POST', data: input }); }
    catch (error) {
      if (owns(owner)) telemetry.record('control_failed', { reason: command }, error);
      if (invalidSession(owner, error)) throw error;
      throw owns(owner) ? error : cancelled();
    }
    if (!owns(owner)) throw cancelled();
    if (owner.controlFailure && (owner.controlFailure.command === command || !['ack', 'preferences'].includes(command))) owner.controlFailure = null;
    accept(owner, state);
    if (['select', 'preview', 'replay', 'realign', 'seek'].includes(command)) owner.needsReconnect = true;
    if (command === 'preferences') Object.assign(owner.options, values);
    if (!owns(owner) || ['select', 'preview', 'replay', 'realign', 'hold', 'video-hold'].includes(command) && owner.intent !== intent) throw cancelled();
    return owner.state;
  };
  const result = owner.controls.enqueue(run);
  result.catch(error => { if (current(owner) && !error.cancelled) { owner.controlFailure = { command, message: error.message }; publish(); } });
  return result;
}
async function refresh({ timelineOnly = false } = {}) {
  const owner = session;
  if (!owner || !owns(owner)) { schedule(); return null; }
  // 切换语言只等本次时间线更新，不必等后续的进度确认或重连指令。
  if (request) return timelineOnly ? request : null;
  const pendingRequest = request = api(owner, path(owner.id));
  const playbackGeneration = audio.snapshot().generation;
  try {
    const state = await pendingRequest;
    if (!accept(owner, state)) return owns(owner) ? owner.state : null;
    if (timelineOnly) return state;
    const playback = audio.snapshot(), now = Date.now();
    if (owner.focusRetryGeneration != null && owner.sourceAt != null && now - owner.sourceAt >= STARTUP_TIMEOUT_MS)
      owner.focusRetryGeneration = null;
    const waitingForReplacement = owner.protocol === 'hls' && validId(owner.previousStreamId)
      && state.streamId === owner.previousStreamId && owner.mediaTime === 0 && now - owner.sourceAt < owner.startupTimeout;
    const disconnected = state.status === 'disconnected' && !waitingForReplacement;
    if (foreground && playback.generation === playbackGeneration && !owner.reconnecting && !interruption.blocked() && owner.focusRetryGeneration == null
      && owner.options.following && !owner.pausedIntent && !owner.heldIntent && !playback.nativePaused && !owner.recovering
      && (playback.failed || owner.stalled || owner.timelineChanged || disconnected) && (owner.recoveryAttempts || 0) < 3 && now >= (owner.nextRecoveryAt || 0)) {
      recordLifecycle(owner, 'foreground-recovery');
      owner.recoveryAttempts = (owner.recoveryAttempts || 0) + 1; owner.nextRecoveryAt = now + 10000 * owner.recoveryAttempts;
      owner.recovering = true; publish();
      try { await setPaused(false, owner.id); } finally { owner.recovering = false; if (owns(owner)) publish(); }
      return owner.state;
    }
    if (owns(owner) && foreground && !interruption.blocked() && !owner.reconnecting && validClock(owner, playback) && state.status === 'streaming' && state.streamId !== owner.previousStreamId
      && playback.generation === playbackGeneration && playback.generation === owner.playbackGeneration
      && playback.live && playback.item && playback.item.id === owner.id && !playback.failed && now - lastAckAt >= 2000 && Number.isFinite(playback.time) && playback.time > 0) {
      lastAckAt = now;
      if (validId(state.streamId)) await control('ack', { mediaTimeSeconds: playback.time, streamId: state.streamId });
    }
    return state;
  } catch (error) {
    if (owns(owner)) telemetry.record('poll_failed', {}, error);
    if (!invalidSession(owner, error, true) && owns(owner) && !error.cancelled) { failure = error.message; publish(); }
    throw error;
  }
  finally { if (request === pendingRequest) request = null; schedule(); }
}
function setForeground(value) {
  if (!value && session) {
    checkpoint.save(session, audio.snapshot(), true);
    const playback = audio.snapshot();
    if (!session.reconnecting && validClock(session, playback) && session.state.streamId !== session.previousStreamId && playback.live && playback.item && playback.item.id === session.id && Number.isFinite(playback.time) && playback.time > 0)
      control('ack', { streamId: session.state.streamId, mediaTimeSeconds: playback.time }).catch(() => {});
  }
  const next = !!value;
  if (session && foreground !== next) {
    recordLifecycle(session, next ? 'foreground-before-refresh' : 'background');
    session.progressAt = Date.now();
  }
  foreground = next;
  if (foreground) refresh().catch(() => {}); else { clearTimeout(timer); timer = null; }
}
async function setPaused(value, expectedSessionId = '') {
  if (!value && (!backgroundListening.allowed() || interruption.blocked())) return;
  const owner = session || pending;
  if (expectedSessionId && (!owner || owner.id !== expectedSessionId)) throw cancelled();
  if (!owner || !current(owner)) return;
  const wasPaused = !!(owner.state && owner.state.paused) || !audio.snapshot().playing;
  if (!value && (owner.heldIntent || owner.state && owner.state.held)) {
    const released = control('release'), releaseIntent = owner.intent;
    await released;
    if (!owns(owner) || owner.intent !== releaseIntent) return;
  }
  if (!current(owner)) return;
  const controlled = control(value ? 'pause' : 'resume'), intent = owner.intent;
  const state = await controlled;
  if (!value && owns(owner) && owner.intent === intent && !owner.pausedIntent && !owner.heldIntent) {
    const playback = audio.snapshot();
    if (!wasPaused && !owner.needsReconnect && !owner.timelineChanged && !owner.stalled && playback.live && playback.item && playback.item.id === owner.id && !playback.failed && state.status !== 'disconnected') audio.resume('tour');
    else await reconnect(owner);
  }
  return state;
}
async function release(expectedSessionId = '') {
  if (!backgroundListening.allowed() || interruption.blocked()) return;
  const owner = session || pending;
  if (expectedSessionId && (!owner || owner.id !== expectedSessionId)) throw cancelled();
  if (!owner || !current(owner)) return;
  const controlled = control('release'), intent = owner.intent;
  const state = await controlled;
  if (!owns(owner) || owner.intent !== intent || owner.pausedIntent || owner.heldIntent) return;
  const playback = audio.snapshot();
  if (playback.playing && !owner.timelineChanged && !owner.stalled && playback.live && playback.item && playback.item.id === owner.id && !playback.failed && state.status !== 'disconnected') { if (!playback.nativePaused) audio.resume('tour'); }
  else await reconnect(owner);
}
async function resumeVideo(expectedSessionId) {
  if (!backgroundListening.allowed() || interruption.blocked()) throw cancelled();
  const owner = session;
  if (!owner || owner.id !== expectedSessionId || !owns(owner)) throw cancelled();
  const controlled = control('video-resume', {}, expectedSessionId), intent = owner.intent;
  const state = await controlled;
  if (!owns(owner) || owner.intent !== intent || owner.pausedIntent || owner.heldIntent) return;
  // 后端已为正常插播保留一次断点恢复；再发 reconnect 会把它误当成断网恢复。
  owner.needsReconnect = false;
  play(owner);
  return state;
}
function reconnect(owner) {
  owner.reconnectIntent = owner.intent;
  if (owner.reconnecting) return owner.reconnecting;
  owner.reconnectingGeneration = audio.snapshot().generation;
  owner.reconnecting = (async () => {
    try { await control('reconnect'); if (owns(owner) && owner.intent === owner.reconnectIntent && !owner.pausedIntent && !owner.heldIntent) { owner.needsReconnect = false; play(owner); } }
    finally { owner.reconnecting = null; }
  })();
  return owner.reconnecting;
}
function translationMissing(roomId, epochId, sequence) {
  if (session && owns(session) && session.options.roomId === roomId && !session.options.roomMuted)
    session.metrics.missingAudio(epochId, sequence);
}
function roomClosed(roomId) {
  if (session && session.options.roomId === roomId) session.endReason = 'room_closed';
}
function stop(error = '', { waitForPlayer = false, waitForServer = true, lostSession = null, revokeSession = true, reason } = {}) {
  const owner = session;
  if (owner && owner.userId === currentUser()) {
    owner.metrics.finish(owner.endReason || reason || (error || playbackFailure || owner.stalled ? 'error' : 'exit'));
  }
  if (owner) checkpoint.save(owner, audio.snapshot(), true);
  if (session || pending) recordDetached(pending ? 'create-cancelled' : 'stopped', session || pending, error);
  if (session) session.controls.close();
  if (pending && pending.cancelWait) pending.cancelWait();
  if (pending) pending.controls.close();
  generation++; session = null; pending = null; failure = error; playbackFailure = ''; lastAckAt = 0; lastNativeControl = '';
  clearTimeout(timer); timer = null;
  if (request) request.abort(); request = null;
  const playback = audio.snapshot();
  let released;
  if (playback.live && owner && playback.item && playback.item.id === owner.id) released = audio.stop('tour', waitForPlayer);
  if (owner && playback.owner === 'tour-extra') audio.stop('tour-extra');
  publish(lostSession);
  const revoked = owner && revokeSession ? revoke(owner) : Promise.resolve();
  if (!waitForServer) return released;
  return waitForPlayer ? Promise.all([released, revoked]).then(([event]) => event) : revoked;
}
interruption.subscribe((value, event) => {
  const owner = session || pending;
  if (owner) recordLifecycle(owner, 'audio-interruption-' + event);
  if (owner && owner.options.following && (event === 'ios-foreground' || event === 'foreground-interrupted')) owner.canReconnectAfterReturn = true;
  if (owner && event === 'manual-interruption-retry') owner.focusRetryGeneration = audio.snapshot().generation;
  if (owner && event === 'begin') control('pause').catch(() => {});
  publish();
});
auth.subscribe(() => {
  if (diagnosticUser && (diagnosticUser !== currentUser() || diagnosticAuthVersion !== auth.version())) {
    stop(); detachedLifecycle = []; failure = ''; diagnosticUser = ''; publish();
  }
});
module.exports = { supported, active, activeForRoom, snapshot, diagnostics, captureIntent, subscribe, start, control, refresh, setForeground, setPaused, release, resumeVideo, stop, translationMissing, roomClosed };
