const zh = {
  connect: '正在连接讲解，请稍候', failed: '讲解未连接，请重试', reconnect: '重新连接',
  interrupted: '播放中断，请重新连接', recovering: '正在重新连接', paused: '已暂停，可重新连接继续',
  waiting: '已连接，到下一站自动讲解', arrival: '跟随中 · 到站自动讲解', checking: '正在确认续播位置',
  replay: '补听', hint: '到下一站时自动切换', loading: '正在加载讲解', manual: '关闭跟随车夫后可手动播放',
  retry: '秒后自动重试', route: '正在自动讲解', room: '车夫正在讲解', idle: '沿途趣事',
  delay: '距下一站较近，本段已暂停', waitingForLocation: '已连接，正在等待车夫定位'
};
const en = {
  connect: 'Connecting to audio…', failed: 'Could not connect. Please try again.', reconnect: 'Reconnect',
  interrupted: 'Audio interrupted. Please reconnect.', recovering: 'Reconnecting…', paused: 'Paused. Reconnect to listen.',
  waiting: 'Connected. Audio starts at the next stop.', arrival: 'Connected. Audio starts on arrival.', checking: 'Checking where to resume…',
  replay: 'Listen now', hint: 'Audio switches at the next stop.', loading: 'Loading audio…', manual: 'Turn off Follow Driver for manual playback.',
  retry: 's until automatic retry', route: 'Playing commentary', room: 'Driver speaking', idle: 'Along the way',
  delay: 'Paused because the next stop is near.', waitingForLocation: 'Connected. Waiting for the driver’s location.'
};
function copy(locale) { return locale === 'en' ? en : zh; }
function waitingStatus(state, messages) {
  if (state.schedulerStatus === 'waiting-next-arrival') {
    return state.resume && state.resume.reason === 'insufficient-time' && state.replayableStageId ? messages.delay : messages.waiting;
  }
  if (state.schedulerStatus === 'resume-evaluating') return messages.checking;
  if (state.schedulerStatus === 'decoding') return messages.loading;
  if (state.schedulerStatus === 'waiting-arrival' && state.arrival && state.arrival.status !== 'valid') return messages.waitingForLocation;
  return messages.arrival;
}
module.exports = { copy, waitingStatus };
