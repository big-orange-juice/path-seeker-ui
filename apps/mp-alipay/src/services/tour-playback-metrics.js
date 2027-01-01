const telemetry = require('./telemetry');
const storage = require('./storage');
const config = require('../config');

const disabled = { resetClock() {}, progress() {}, stalled() {}, missingAudio() {}, finish() {} };

function create(owner) {
  if (!config.telemetry) return disabled;
  const { roomId, routeId, visitId, language } = owner.options;
  const context = { roomId, routeId, visitId, language, sessionId: owner.id };
  const started = Date.now();
  const totals = { audibleMs: 0, silenceMs: 0, stallMs: 0, stallCount: 0, missingCount: 0 };
  const missing = new Set();
  let first = false, stall = null, ended = false, cursor = 0, lastAt = started;
  function emit(kind, fields) {
    telemetry.record(kind, Object.assign({}, context, fields));
  }
  function resetClock() {
    cursor = 0;
    lastAt = Date.now();
  }
  function progress(time, timeline) {
    if (ended || !Number.isFinite(time) || time <= cursor) return;
    const now = Date.now();
    const from = Math.max(cursor, time - (Math.max(0, now - lastAt) + 500) / 1000);
    cursor = time;
    lastAt = now;
    if (stall) {
      const stallMs = Math.max(0, now - stall.at);
      totals.stallMs += stallMs;
      emit('audio_stall_recovered', { reason: stall.reason, stallMs });
      stall = null;
    }
    if (!Array.isArray(timeline)) return;
    for (const span of timeline) {
      const duration = Math.round(Math.min(time, span.end) * 1000) - Math.round(Math.max(from, span.start) * 1000);
      if (!(duration > 0)) continue;
      if (span.kind === 'silence') totals.silenceMs += duration;
      if (['route', 'room', 'idle'].includes(span.kind)) {
        totals.audibleMs += duration;
        if (!first) {
          first = true;
          emit('audio_first_audible', { reason: span.kind, stageId: span.stageId, elapsedMs: Math.max(0, now - started) });
        }
      }
    }
  }
  function stalled(reason, at) {
    if (ended || stall) return;
    stall = { at: Math.max(started, at), reason };
    totals.stallCount++;
    emit('audio_stalled', { reason });
  }
  function missingAudio(epochId, sequence) {
    const segment = epochId + ':' + sequence;
    if (ended || missing.has(segment)) return;
    missing.add(segment);
    totals.missingCount++;
    emit('translation_audio_missing', { epochId, sequence, reason: 'no_audio' });
  }
  function finish(reason) {
    if (ended || !config.telemetry) return;
    ended = true;
    const now = Date.now();
    if (stall) totals.stallMs += Math.max(0, now - stall.at);
    const elapsedMs = Math.max(0, now - started);
    emit('audio_play_summary', Object.assign({ elapsedMs }, totals));
    emit('session_end', { reason, elapsedMs });
    const key = storage.scoped(owner.userId, 'playback-visits:' + config.apiBase);
    const saved = storage.read(key);
    const recent = Array.isArray(saved) ? saved.filter(item => item && now - item.at < 86400000) : [];
    const id = visitId + ':' + roomId;
    const previous = recent.find(item => item.id === id);
    const last = previous && previous.summary || {};
    const summary = { reason, sessionCount: (last.sessionCount || 0) + 1, elapsedMs: (last.elapsedMs || 0) + elapsedMs };
    for (const field of Object.keys(totals)) summary[field] = (last[field] || 0) + totals[field];
    emit('visit_summary', summary);
    try { storage.write(key, [{ id, at: now, summary }, ...recent.filter(item => item.id !== id)].slice(0, 20)); } catch (_) {}
  }
  return { resetClock, progress, stalled, missingAudio, finish };
}
module.exports = { create };
