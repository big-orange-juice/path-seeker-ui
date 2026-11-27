let initialized = false, supported = false, active = false, resumeRequired = false, version = 0;
let foreground = true, returnedDuringInterruption = false;
const listeners = new Set();
const blocked = () => active || resumeRequired;
const snapshot = () => ({ supported, active, resumeRequired, version });
function publish(event) { listeners.forEach(listener => listener(snapshot(), event)); }
function begin() {
  if (active) return;
  returnedDuringInterruption = false;
  active = true; resumeRequired = true; version++;
  publish('begin');
}
function end() {
  if (!active) return;
  active = false; version++;
  publish('end');
}
function init() {
  if (initialized) return supported;
  if (typeof my.onAudioInterruptionBegin !== 'function' || typeof my.onAudioInterruptionEnd !== 'function') return false;
  initialized = true;
  try {
    my.onAudioInterruptionBegin(() => { if (supported) begin(); });
    my.onAudioInterruptionEnd(() => { if (supported) end(); });
    supported = true;
  } catch (_) { supported = false; }
  return supported;
}
function isIOS() {
  try {
    const device = my.getSystemInfoSync();
    return /^ios$/i.test(device.platform) || /^iPhone/i.test(device.model) || /^iOS\b/i.test(device.system);
  } catch (_) { return false; }
}
function setForeground(value) {
  const returned = value && !foreground;
  foreground = value;
  if (returned && isIOS()) {
    returnedDuringInterruption = active;
    publish(active ? 'foreground-interrupted' : 'ios-foreground');
  }
}
const canRetryFollowing = () => active && foreground && returnedDuringInterruption;
function resumeManually(following = false) {
  const retryAfterReturn = active && following && canRetryFollowing();
  if (active && !retryAfterReturn) return false;
  if (resumeRequired) {
    active = false; resumeRequired = false; returnedDuringInterruption = false; version++;
    publish(retryAfterReturn ? 'manual-retry-after-return' : 'manual-resume');
  }
  return true;
}
function subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); }
init();
module.exports = { init, blocked, snapshot, isIOS, setForeground, canRetryFollowing, resumeManually, subscribe };
