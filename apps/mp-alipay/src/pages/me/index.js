const auth = require('../../services/auth');
const http = require('../../services/http');
const storage = require('../../services/storage');
const audio = require('../../services/audio');
const tourAudio = require('../../services/tour-audio-session');
const translation = require('../../services/translation-session');
const ui = require('../../core/ui');
const meMessages = require('../../core/me-messages');
const { locales, audioContinuityProbe } = require('../../config');
const capacityMessage = meMessages('zh').languageLimit;
Page({
  data: { user: {}, profile: {}, loading: false, busy: false, editing: false, nickname: '', country: '', localeIndex: 0, locales, voiceId: '', error: '', audioContinuityProbe,
    messages: meMessages('zh'), switching: false },
  onShow() {
    this._visible = true;
    this.applyLocale(storage.read('locale', 'zh'));
    // 从导览打开「我的」时小程序仍在前台，继续同步正在听的站点和播放确认。
    if (tourAudio.active()) tourAudio.setForeground(true);
    this.load();
  },
  applyLocale(locale) {
    if (this._unloaded) return;
    const localeIndex = Math.max(0, locales.findIndex(item => item.value === locale));
    const messages = meMessages(locales[localeIndex].value);
    this.setData({ localeIndex, messages });
    const brand = locale === 'zh' ? '寻迹' : locale === 'yue' ? '尋迹' : 'Path Seeker';
    if (this._visible && my.setNavigationBar) my.setNavigationBar({ title: brand + ' · ' + messages.me });
  },
  onUnload() {
    this._visible = false;
    this._unloaded = true;
  },
  onHide() {
    this._visible = false;
    if (tourAudio.active()) tourAudio.setForeground(false);
    this._seq = (this._seq || 0) + 1;
    this.setData({ busy: false });
  },
  async load() {
    const seq = this._seq = (this._seq || 0) + 1;
    const active = () => this._visible && seq === this._seq;
    this.setData({ loading: true, error: '' });
    try {
      const user = await auth.ensure(); if (!active()) return;
      this.setData({ user, profile: {}, voiceId: storage.read(storage.scoped(user.userId, 'voice'), ''), editing: false });
      const profile = await http.request('/AppUser/Profile');
      if (active() && ui.userId() === user.userId) this.setData({ profile: profile || {}, nickname: profile && profile.nickname || '', country: profile && profile.country || '' });
    } catch (e) { if (active()) ui.error(this, e); }
    finally { if (active()) this.setData({ loading: false }); }
  },
  login() { my.navigateTo({ url: '/pages/auth/index' }); },
  backToRoutes() { my.reLaunch({ url: '/pages/tour/index?view=routes' }); },
  postcards() { my.navigateTo({ url: '/pages/postcards/index' }); },
  privacy() { my.navigateTo({ url: '/pages/privacy/index' }); },
  audioProbe() { if (audioContinuityProbe) my.navigateTo({ url: '/pages/audio-probe/index' }); },
  edit() { this.setData({ editing: !this.data.editing }); },
  input(event) { const field = ui.dataset(event).field; if (['nickname', 'country', 'voiceId'].includes(field)) this.setData({ [field]: ui.value(event) }); },
  async locale(event) {
    const index = Number(ui.value(event)); if (!locales[index]) return;
    const language = locales[index].value;
    const selection = this._selection = {};
    const previousMessages = this.data.messages;
    const pages = getCurrentPages(), tour = pages[pages.length - 2];
    if (tour && tour.switchVisitLanguage && tour.data.visit && tour.data.visit.status === 1) {
      this.setData({ switching: true });
      try {
        await tour.switchVisitLanguage(language);
      } catch (error) {
        if (!error.cancelled && this._selection === selection)
          my.showToast({ content: error.message === capacityMessage ? previousMessages.languageLimit : error.message, type: 'none' });
      } finally {
        if (!this._unloaded && this._selection === selection) {
          this.applyLocale(tour.data.locale);
          this.setData({ switching: false });
        }
      }
      return;
    }
    storage.write('locale', language); storage.write('tour-locale', language);
    this.applyLocale(language);
    try {
      await translation.applyPreference(language);
    } catch (error) {
      if (error.cancelled || this._selection !== selection) return;
      if (error.message === capacityMessage) {
        const confirmed = translation.snapshot().language;
        const previous = locales.findIndex(item => item.value === (confirmed === 'zh-CN' ? 'zh' : confirmed));
        if (previous >= 0 && storage.read('locale') === language) {
          storage.write('locale', locales[previous].value); storage.write('tour-locale', locales[previous].value);
          this.applyLocale(locales[previous].value);
        }
        my.showToast({ content: previousMessages.languageLimit, type: 'none' });
        return;
      }
      my.showToast({ content: this.data.messages.syncFailed, type: 'none' });
    }
  },
  saveVoice() { if (!this.data.user.userId || this.data.user.userId !== ui.userId()) return; storage.write(storage.scoped(this.data.user.userId, 'voice'), this.data.voiceId.trim()); my.showToast({ content: this.data.messages.voiceSaved, type: 'success' }); },
  async save() {
    if (this.data.busy || this.data.loading || !this.data.profile.id) return;
    this.setData({ busy: true, error: '' }); const user = ui.userId(), profile = this.data.profile, seq = this._seq;
    const active = () => this._visible && seq === this._seq && user === ui.userId();
    try {
      await http.post('/AppUser/UpdateProfile', { nickname: this.data.nickname.trim() || null, avatarUrl: profile.avatarUrl || null, gender: profile.gender || 0, birthday: profile.birthday || null, country: this.data.country.trim() || null, preferredLang: locales[this.data.localeIndex].value });
      if (!active()) return; this.setData({ busy: false }); await this.load(); if (this._visible && user === ui.userId()) my.showToast({ content: this.data.messages.saved, type: 'success' });
    } catch (e) { if (active()) ui.error(this, e); } finally { if (active()) this.setData({ busy: false }); }
  },
  async logout() {
    const user = ui.userId(), seq = this._seq;
    const messages = this.data.messages;
    if (!await ui.confirm(messages.logout, messages.logoutPrompt, messages)) return;
    if (!this._visible || seq !== this._seq || user !== ui.userId()) return;
    audio.stop(); auth.logout(); getApp().globalData.chatContext = null; getApp().globalData.selectedRoute = ''; this.setData({ profile: {}, user: {}, editing: false }); await this.load();
  },
  async clearHistory() {
    const user = ui.userId(), seq = this._seq;
    const messages = this.data.messages;
    if (!await ui.confirm(messages.clear, messages.clearPrompt, messages)) return;
    if (!this._visible || seq !== this._seq || user !== ui.userId()) return;
    if (user) ['visits', 'checkpoint', 'route', 'sequence'].forEach(key => storage.remove(storage.scoped(user, key))); my.showToast({ content: messages.cleared, type: 'success' });
  }
});
