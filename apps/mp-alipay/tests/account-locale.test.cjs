const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { harness, tick, session, userId } = require('./harness.cjs');

test('Alipay navigation and room selectors share all eight languages', () => {
  const h = harness(), { locales } = h.load('config');
  const expected = ['zh', 'en', 'ru', 'es', 'fr', 'ja', 'ko', 'yue'];
  assert.deepEqual(Array.from(locales, language => language.value), expected);
  assert.deepEqual(Array.from(h.load('shared/translation-room').ROOM_LANGUAGES, language => language.value === 'zh-CN' ? 'zh' : language.value), expected);
  for (const locale of ['ko', 'yue']) {
    const baseline = h.load('core/driver-messages')('zh');
    const dictionary = h.load('core/driver-messages')(locale);
    assert.deepEqual(Object.keys(dictionary).sort(), Object.keys(baseline).sort());
    assert.notEqual(dictionary.driverRoomRequired, baseline.driverRoomRequired);
    assert.notEqual(h.load('core/arrival-messages')(locale).locationNetwork, h.load('core/arrival-messages')('zh').locationNetwork);
  }
});

test('My and the tour player use the selected language for all eight choices', () => {
  const h = harness(), tour = h.page('tour'), me = h.page('me');
  const template = name => fs.readFileSync(path.resolve(__dirname, '../dist/pages/' + name + '/index.axml'), 'utf8');
  const player = template('tour'), settings = template('me');
  assert.match(player, /onTap="me">{{messages\.me}}/);
  assert.match(player, /a:if="{{audioLag > 5}}"[^>]*>{{audioLagText}}/);
  assert.doesNotMatch(player, /我的|后台播放|播放缓冲约|讲解尚未连接|重新连接|复制诊断记录/);
  assert.match(settings, /{{messages\.language}}/);
  const follow = h.load('core/follow-audio'), profile = h.load('core/me-messages');
  for (const { value } of h.load('config').locales) {
    tour.applyLocale(value);
    me.applyLocale(value);
    assert.equal(me.data.locales[me.data.localeIndex].value, value);
    assert.equal(tour.data.messages.me, me.data.messages.me);
    for (const [dictionary, baseline] of [[tour.data.followCopy, follow.copy('zh')], [me.data.messages, profile('zh')]]) {
      assert.deepEqual(Object.keys(dictionary).sort(), Object.keys(baseline).sort());
      for (const [key, message] of Object.entries(dictionary)) assert.ok(message, value + '.' + key);
    }
    if (value !== 'zh') {
      assert.notEqual(tour.data.followCopy.route, follow.copy('zh').route);
      assert.notEqual(me.data.messages.language, profile('zh').language);
    }
    assert.match(tour.data.followCopy.buffer, /\{seconds\}/);
  }
});

test('language gate selects Korean and Cantonese and retains each choice on reopening', async () => {
  for (const locale of ['ko', 'yue']) {
    const h = harness(), page = h.page('tour');
    page.onLoad(); await tick();
    assert.equal(page.data.tourStage, 'language');
    const index = page.data.locales.findIndex(language => language.value === locale);
    assert.ok(index >= 0);
    const selecting = page.chooseLanguage({ currentTarget: { dataset: { index } } }); await tick();
    assert.equal(h.requests[0].options.data.locale, locale);
    h.requests[0].ok({ routes: [], destinations: [], places: [] }); await selecting;
    assert.equal(page.data.locale, locale);
    assert.equal(page.data.localeIndex, index);
    assert.equal(page.data.tourStage, 'overview');
    assert.equal(h.load('services/storage').read('tour-locale'), locale);
    page.onUnload();
    const reopened = h.page('tour'); reopened.onLoad(); await tick();
    assert.equal(h.requests[1].options.data.locale, locale);
    h.requests[1].ok({ routes: [], destinations: [], places: [] }); await tick();
    assert.equal(reopened.data.locale, locale);
    assert.equal(reopened.data.tourStage, 'overview');
    reopened.onUnload();
  }
});

test('empty Korean and Cantonese catalogs can return to language selection and load Chinese routes', async () => {
  for (const locale of ['ko', 'yue']) {
    const h = harness(), page = h.page('tour');
    h.load('services/storage').write('locale', locale);
    page.onLoad(); await tick();
    h.requests[0].ok({ routes: [], destinations: [], places: [] }); await tick();
    assert.equal(page.data.tourStage, 'overview');
    assert.equal(page.data.loading, false);
    assert.equal(page.data.busy, false);
    page.showLanguage();
    assert.equal(page.data.tourStage, 'language');
    const index = page.data.locales.findIndex(language => language.value === 'zh');
    const switching = page.chooseLanguage({ currentTarget: { dataset: { index } } }); await tick();
    assert.equal(h.requests[1].options.data.locale, 'zh');
    const route = { id: 'chinese-route', locale: 'zh', title: '中文路线' };
    h.requests[1].ok({ routes: [route], destinations: [], places: [] }); await tick();
    h.requests[2].ok({ route, stops: [] }); await tick();
    h.requests[3].ok(null); await switching;
    assert.equal(page.data.locale, 'zh');
    assert.equal(page.data.tourStage, 'overview');
    assert.equal(page.data.route.id, route.id);
    assert.equal(page.data.routes.length, 1);
    assert.equal(h.load('services/storage').read('locale'), 'zh');
    page.onUnload();
  }
});

test('navigation startup waits for password login instead of returning the old guest', async () => {
  const h = harness();
  const login = h.auth.login({ account: 'host', password: 'secret' });
  let initialized = false;
  const startup = h.auth.ensure().then(value => { initialized = true; return value; });
  await tick();
  assert.equal(initialized, false);
  assert.equal(h.requests.length, 1);
  h.requests[0].ok({ ...session(userId, 'host-token'), isGuest: false });
  await login;
  assert.equal((await startup).isGuest, false);
  assert.equal(h.auth.restore().accessToken, 'host-token');
});

test('cancelled native login lets waiting navigation retain its existing guest', async () => {
  const h = harness(); let authorization;
  h.my.getAuthCode = options => { authorization = options; };
  const login = h.auth.loginAlipay();
  const rejected = assert.rejects(login, /未完成支付宝授权/);
  let initialized = false;
  const startup = h.auth.ensure().then(value => { initialized = true; return value; });
  await tick();
  assert.equal(initialized, false);
  authorization.fail({}); await rejected;
  assert.equal((await startup).isGuest, true);
  assert.equal(h.requests.length, 0);
});

test('same-ID account upgrade clears the old room while token refresh preserves it and its language', async () => {
  const h = harness(); let closed = 0;
  h.load('services/translation-room').connect = () => ({ close() { closed++; } });
  const roomSession = h.load('services/translation-session');
  roomSession.attach({ roomId: '9223372036854775805', isHost: false }, 'en');
  const refresh = h.auth.refresh();
  h.requests[0].ok({ accessToken: 'refreshed', refreshToken: 'new-refresh' }); await refresh;
  assert.equal(roomSession.snapshot().room.roomId, '9223372036854775805');
  const login = h.auth.login({ account: 'host', password: 'secret' });
  h.requests[1].ok({ ...session(userId, 'host-token'), isGuest: false }); await login;
  assert.equal(roomSession.snapshot().room, null);
  assert.equal(roomSession.snapshot().language, 'en');
  assert.equal(closed, 1);
});

test('returning room page refreshes host permission after same-ID login', async () => {
  const h = harness(), page = h.page('translation-room');
  h.load('config').driverHostInApp = false;
  page.onLoad(); page.onShow(); await tick();
  assert.equal(h.requests.length, 1);
  h.requests[0].ok({ canHost: false }); await tick(); page.onHide();
  const login = h.auth.login({ account: 'host', password: 'secret' });
  h.requests[1].ok({ ...session(userId, 'host-token'), isGuest: false }); await login;
  page.onShow(); await tick();
  assert.equal(h.requests.length, 3);
  assert.match(h.requests[2].options.url, /host-permission$/);
  h.requests[2].ok({ canHost: true }); await tick();
  assert.equal(page.data.canHost, true);
  assert.equal(page.data.permissionPending, false); page.onUnload();
});

test('returning navigation reinitializes for a same-ID account upgrade', async () => {
  const h = harness(), page = h.page('tour');
  h.load('services/storage').write('locale', 'en');
  page.onLoad(); await tick(); h.requests[0].ok({ routes: [], places: [], destinations: [] }); await tick();
  page.onHide();
  const login = h.auth.login({ account: 'host', password: 'secret' });
  h.requests[1].ok({ ...session(userId, 'host-token'), isGuest: false }); await login;
  page.onShow(); await tick();
  assert.equal(h.requests.length, 3);
  assert.match(h.requests[2].options.url, /ClientCatalog\/Catalog$/);
  h.requests[2].ok({ routes: [], places: [], destinations: [] }); await tick(); page.onUnload();
});

test('My language preference takes precedence over an older tour preference on relaunch', async () => {
  const h = harness(), storage = h.load('services/storage'), titles = [];
  h.my.setNavigationBar = value => titles.push(value.title);
  storage.write('tour-locale', 'zh');
  h.page('me').locale({ detail: { value: 1 } });
  const page = h.page('tour'); page.onLoad(); await tick();
  assert.equal(h.requests[0].options.data.locale, 'en');
  h.requests[0].ok({ routes: [], places: [], destinations: [] }); await tick();
  assert.equal(page.data.locale, 'en');
  assert.equal(storage.read('tour-locale'), 'en');
  assert.equal(page.data.destinations[0].name, 'All destinations');
  assert.equal(page.data.locationNote, page.data.messages.locationHint);
  assert.equal(titles.at(-1), 'Path Seeker · Tour'); page.onUnload();
});

test('direct room entry inherits saved language while an active subscription keeps its own language', async () => {
  const h = harness(), storage = h.load('services/storage');
  storage.write('locale', 'en');
  const page = h.page('translation-room'); page.onLoad({ roomCode: '12345678' }); await tick();
  assert.equal(page.data.language, 'en');
  assert.equal(page.data.messages.joinTitle, 'Join a commentary room');
  h.requests[0].ok({ canHost: false }); await tick(); page.onUnload();
  h.load('services/translation-room').connect = () => ({ close() {} });
  const roomSession = h.load('services/translation-session');
  roomSession.attach({ roomId: '9223372036854775805', isHost: false }, 'ja');
  const reopened = h.page('translation-room'); reopened.onLoad(); await tick();
  assert.equal(reopened.data.language, 'ja'); reopened.onUnload(); h.auth.logout();
});

test('navigation confirmation content and native buttons follow the selected language', async () => {
  const h = harness(), page = h.page('tour');
  const messages = h.load('shared/tourMessages').tourMessages('en');
  page._rev = 0; page._user = userId;
  page.setData({ messages, locale: 'en', visit: { visitId: '9223372036854775805' } });
  const ending = page.endVisit();
  assert.equal(h.confirms[0].title, 'End journey');
  assert.equal(h.confirms[0].content, 'End this journey and keep completed stops?');
  assert.equal(h.confirms[0].confirmButtonText, 'Confirm');
  assert.equal(h.confirms[0].cancelButtonText, 'Cancel');
  h.confirms[0].success({ confirm: false }); await ending;
});

test('a stale guest permission response cannot restore tourist controls after host login', async () => {
  const h = harness(), page = h.page('translation-room');
  h.load('config').driverHostInApp = false;
  page.onLoad(); await tick(); page.onHide();
  const login = h.auth.login({ account: 'host', password: 'secret' });
  h.requests[1].ok({ ...session(userId, 'host-token'), isGuest: false }); await login;
  page.onShow(); await tick();
  h.requests[2].ok({ canHost: true }); await tick();
  h.requests[0].ok({ canHost: false }); await tick();
  assert.equal(page.data.canHost, true);
  assert.equal(page.data.error, ''); page.onUnload();
});

test('stale guest authentication errors cannot refresh or log out the formal account', async () => {
  for (const failedRefresh of [false, true]) {
    const h = harness(), http = h.load('services/http');
    const old = failedRefresh ? h.auth.refresh() : http.request('/AppUser/Profile');
    const rejected = assert.rejects(old);
    const login = h.auth.login({ account: 'host', password: 'secret' });
    h.requests[1].ok({ ...session(userId, 'host-token'), isGuest: false }); await login;
    h.requests[0].ok({ message: 'expired' }, 401); await rejected;
    assert.equal(h.requests.length, 2);
    assert.equal(h.auth.current().accessToken, 'host-token');
    assert.equal(h.auth.current().isGuest, false);
  }
});

test('a late guest bootstrap cannot overwrite same-ID formal login', async () => {
  const h = harness(null), startup = h.auth.ensure(), rejected = assert.rejects(startup, /账号已切换/);
  const login = h.auth.login({ account: 'host', password: 'secret' });
  h.requests[1].ok({ ...session(userId, 'host-token'), isGuest: false }); await login;
  h.requests[0].ok(session()); await rejected;
  assert.equal(h.auth.current().accessToken, 'host-token');
});

test('logout invalidates both a pending formal login and navigation waiting for it', async () => {
  const h = harness(), login = h.auth.login({ account: 'host', password: 'secret' });
  const startup = h.auth.ensure(), rejectedLogin = assert.rejects(login, /账号已切换/), rejectedStartup = assert.rejects(startup, /账号已切换/);
  h.auth.logout(); h.requests[0].ok({ ...session(), isGuest: false });
  await Promise.all([rejectedLogin, rejectedStartup]); assert.equal(h.auth.current(), null);
});

test('all eight room languages localize direct-entry permissions, title, playback and failures', async () => {
  for (const language of ['zh-CN', 'en', 'ru', 'es', 'fr', 'ja', 'ko', 'yue']) {
    const h = harness(), titles = [];
    h.my.setNavigationBar = value => titles.push(value.title);
    h.load('services/storage').write('locale', language);
    const page = h.page('translation-room'); page.onLoad({ roomCode: '12345678' }); await tick();
    const messages = h.load('shared/translation-room-messages').roomMessages(language);
    assert.equal(page.data.language, language);
    assert.equal(page.data.notice, messages.checking);
    assert.equal(titles.at(-1), messages.title);
    h.requests[0].ok({ canHost: false }); await tick();
    assert.equal(page.data.notice, messages.touristReady);
    assert.equal(page.data.audioNotice, messages.waitingAudio);
    page.setData({ code: 'invalid' }); page.join(); await tick();
    assert.equal(page.data.error, messages.invalidCode);
    const roomSession = h.load('services/translation-session');
    roomSession.event({ type: 'room.paused', payload: {} });
    assert.equal(page.data.notice, messages.pausedHost);
    roomSession.event({ type: 'segment.error', payload: { message: '本段识别失败，请车夫重复讲解' } });
    assert.equal(page.data.error, messages.recognitionFailed);
    page.onUnload();
  }
});

test('all navigation languages update native title, location hints and confirmation labels', async () => {
  for (const locale of ['zh', 'en', 'ru', 'es', 'fr', 'ja', 'ko', 'yue']) {
    const h = harness(), page = h.page('tour'), titles = [];
    h.my.setNavigationBar = value => titles.push(value.title);
    page.applyLocale(locale);
    const messages = h.load('shared/tourMessages').tourMessages(locale);
    assert.equal(titles.at(-1), messages.tourTitle);
    assert.equal(page.data.locationNote, h.load('core/driver-messages')(locale).locationHint);
    page._rev = 0; page._user = userId;
    page.setData({ visit: { visitId: '9223372036854775805' } });
    const ending = page.endVisit();
    assert.equal(h.confirms[0].content, messages.endJourneyConfirm);
    assert.equal(h.confirms[0].confirmButtonText, messages.confirm);
    assert.equal(h.confirms[0].cancelButtonText, messages.cancel);
    h.confirms[0].success({ confirm: false }); await ending;
  }
});
