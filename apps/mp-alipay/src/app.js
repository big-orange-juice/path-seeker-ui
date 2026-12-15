const auth = require('./services/auth');
const audio = require('./services/audio');
const interruption = require('./services/audio-interruption');
const backgroundListening = require('./services/background-listening');
const tourAudio = require('./services/tour-audio-session');
const translation = require('./services/translation-session');
const location = require('./services/location');
const invitation = require('./services/room-invitation');
const telemetry = require('./services/telemetry');
App({
  globalData: { chatContext: null, selectedRoute: '', foreground: true },
  onLaunch(options = {}) {
    this._coldStart = true; this.globalData.roomInvitation = invitation.entry(options.query); auth.restore();
    telemetry.init(() => {
      const room = translation.snapshot(), audioState = tourAudio.snapshot(), state = audioState.state || {};
      return Object.assign({}, audioState.context, { roomId: room.room && room.room.roomId, roomLanguage: room.language,
        sessionId: audioState.sessionId, stageId: state.stageId, scheduler: state.schedulerStatus, arrival: state.arrival && state.arrival.status });
    });
    location.reportCapabilities();
  },
  onError(error) { telemetry.record('runtime_error', {}, error); },
  onUnhandledRejection(event) { telemetry.record('unhandled_rejection', {}, event && event.reason); },
  onShow(options = {}) {
    backgroundListening.setForeground(true);
    interruption.setForeground(true);
    const coldStart = this._coldStart; this._coldStart = false;
    this.globalData.foreground = true; location.setForeground(true);
    const entry = invitation.entry(options.query);
    const code = entry && entry.roomCode;
    const invitationUrl = entry && invitation.url(code, entry);
    if (coldStart && entry) this.globalData.roomInvitation = entry;
    const newInvitation = entry && this._lastInvitationUrl !== invitationUrl;
    this._lastInvitationUrl = invitationUrl;
    if (code) {
      if (translation.snapshot().room && translation.snapshot().room.code === code) translation.resume();
      if (!coldStart && newInvitation) my.reLaunch({ url: invitationUrl });
    } else translation.resume();
  },
  onHide() {
    telemetry.flush();
    interruption.setForeground(false);
    this.globalData.foreground = false; backgroundListening.setForeground(false); location.setForeground(false);
    this.globalData.backgroundAudio = audio.snapshot();
    tourAudio.setForeground(false);
    translation.suspend({ preserveConnection: backgroundListening.enabled() });
    if (this.globalData.cancelVoiceInput) this.globalData.cancelVoiceInput();
    if (!backgroundListening.enabled()) {
      audio.pause();
      if (tourAudio.active()) tourAudio.setPaused(true).catch(() => {});
    }
  }
});
