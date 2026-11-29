let initialized = false, supported = false, active = false, resumeRequired = false, version = 0;
let foreground = true;
const listeners = new Set();
const blocked = () => active || resumeRequired;
const snapshot = () => ({ supported, active, resumeRequired, version });
function publish(event) { listeners.forEach(listener => listener(snapshot(), event)); }
function begin() {
  if (active) return;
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
    return /^(iOS|iPadOS)$/i.test(device.platform) || /^(iPhone|iPad)/i.test(device.model) || /^(iOS|iPadOS)\b/i.test(device.system);
  } catch (_) { return false; }
}
function setForeground(value) {
  const returned = value && !foreground;
  foreground = value;
  if (returned && isIOS()) {
    publish(active ? 'foreground-interrupted' : 'ios-foreground');
  }
}
const canRetryFollowing = () => active && foreground && isIOS();
function resumeManually(following = false) {
  if (following && !foreground) return false;
  const retryWhileInterrupted = active && following && canRetryFollowing();
  if (active && !retryWhileInterrupted) return false;
  if (resumeRequired) {
    active = false; resumeRequired = false; version++;
    publish(retryWhileInterrupted ? 'manual-interruption-retry' : 'manual-resume');
  }
  return true;
}
function subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); }
init();
module.exports = { init, blocked, snapshot, isIOS, setForeground, canRetryFollowing, resumeManually, subscribe };
