const auth = require('./auth');
const config = require('../config');
const http = require('./http');
const storage = require('./storage');

const path = '/ClientTelemetry/events';
const ttl = 24 * 60 * 60 * 1000;
let queue = [], account = '', timer = null, sending = false, failures = 0, context = null;
const key = () => storage.scoped(account, 'telemetry:' + config.apiBase);
const field = (value, pattern) => typeof value === 'string' && pattern.test(value) ? value : undefined;
const businessId = value => field(value, /^[0-9]{1,19}$/);
const label = value => field(value, /^[a-zA-Z0-9_-]{1,48}$/);
const version = value => field(value, /^[0-9.]{1,24}$/);
const numeric = value => Number.isSafeInteger(value) && Math.abs(value) <= 2147483647 ? value : undefined;
function fingerprint(error) {
  const text = String(error && (error.stack || error.message) || error || '').slice(0, 1500);
  if (!text) return undefined;
  let hash = 2166136261;
  for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index), 16777619);
  return (hash >>> 0).toString(16);
}

function persist() {
  try { if (queue.length) storage.write(key(), queue); else storage.remove(key()); } catch (_) {}
}
function schedule() {
  if (timer || sending || !queue.length) return;
  timer = setTimeout(() => { timer = null; flush(); }, failures ? Math.min(300000, 5000 * Math.pow(2, failures)) : 5000);
  if (timer && timer.unref) timer.unref();
}
function restore() {
  const next = (auth.current() || {}).userId || '';
  if (next === account) return;
  clearTimeout(timer); timer = null;
  account = next; failures = 0;
  const saved = account ? storage.read(key()) : null;
  queue = Array.isArray(saved) ? saved.filter(item => item && Date.parse(item.at) > Date.now() - ttl).slice(-50) : [];
  schedule();
}
function record(kind, values = {}, error) {
  if (!context || !config.telemetry || !auth.current() || error && error.cancelled) return;
  try {
    restore();
    const details = Object.assign({}, context(), values);
    const info = my.getSystemInfoSync();
    const sessionId = field(details.sessionId, /^[a-f0-9]{32}$/i);
    const now = Date.now();
    const event = {
      id: now.toString(36) + '-' + Math.random().toString(36).slice(2, 13),
      at: new Date(now).toISOString(), kind, platform: /ios|iphone|ipad/i.test(info.platform) ? 'ios' : /android/i.test(info.platform) ? 'android' : 'other',
      client: version(info.version), sdk: version(info.SDKVersion), build: config.telemetryBuild,
      roomId: businessId(details.roomId), routeId: businessId(details.routeId), visitId: businessId(details.visitId),
      stageId: businessId(details.stageId), sessionId, language: label(details.language), roomLanguage: label(details.roomLanguage),
      scheduler: label(details.scheduler), arrival: label(details.arrival), reason: label(details.reason),
      status: numeric(error && error.status), code: numeric(error && (error.code || error.cause && error.cause.error)),
      signature: fingerprint(error), epochId: businessId(details.epochId)
    };
    for (const name of ['elapsedMs', 'audibleMs', 'silenceMs', 'stallMs', 'stallCount', 'sessionCount', 'missingCount', 'sequence']) {
      if (numeric(details[name]) >= 0) event[name] = details[name];
    }
    const last = queue[queue.length - 1];
    if (last && now - Date.parse(last.at) < 1000 && ['kind','signature','language','roomLanguage','sessionId','roomId','reason','scheduler','stageId','epochId','sequence','visitId'].every(name => last[name] === event[name])) return;
    queue.push(event);
    if (queue.length > 50) queue.shift();
    persist(); schedule();
  } catch (_) {}
}
async function flush() {
  if (!config.telemetry || !context || sending || !auth.current()) return;
  restore();
  if (!queue.length) return;
  clearTimeout(timer); timer = null;
  const owner = account, batch = queue.slice(0, 10);
  sending = true;
  try {
    const response = await http.raw(path, { method: 'POST', timeout: 5000,
      headers: { Authorization: 'Bearer ' + auth.current().accessToken }, data: { events: batch } });
    if (owner !== account) return;
    if (response.status !== 400 && response.status !== 413) http.decode(response);
    const ids = new Set(batch.map(event => event.id));
    queue = queue.filter(event => !ids.has(event.id));
    failures = 0; persist();
  } catch (_) {
    if (owner === account) failures++;
  } finally { sending = false; schedule(); }
}
function init(getContext) {
  if (!config.telemetry || context) return;
  context = getContext;
  auth.subscribe(restore);
  restore();
  http.onFailure((endpoint, error) => {
    const area = ['TranslationRooms','ClientCatalog','RouteVisits','TourAudioSessions','ExhibitChat'].find(name => endpoint.startsWith('/' + name));
    record('http_error', { reason: area || 'other' }, error);
  });
}
module.exports = { init, record, flush };
