const test = require('node:test');
const assert = require('node:assert/strict');
const { harness, tick } = require('./harness.cjs');

function setup() {
  const fixture = harness();
  fixture.load('app');
  fixture.app.onLaunch();
  const telemetry = fixture.load('services/telemetry');
  const reports = () => fixture.requests.filter(call => call.options.url.endsWith('/ClientTelemetry/events'));
  return { ...fixture, telemetry, reports };
}

test('telemetry drops raw exceptions and retries the same event after a failed delivery', async () => {
  const { telemetry, app, reports } = setup();
  app.onError('fake-user@example.test ?ticket=private');
  app.onUnhandledRejection({ reason: Error('example private data') });
  const first = telemetry.flush();
  const request = reports()[0];
  const events = request.options.data.events;
  assert.equal(events.length, 2);
  assert.equal(events[0].kind, 'runtime_error');
  assert.equal(events[1].kind, 'unhandled_rejection');
  assert.ok(events[0].signature);
  assert.doesNotMatch(JSON.stringify(events), /ticket|private|example|Bearer|access/);
  request.reject({ errorMessage: 'offline' });
  await first;
  const retry = telemetry.flush();
  assert.equal(reports()[1].options.data.events[0].id, events[0].id);
  reports()[1].ok();
  await retry;
  await telemetry.flush();
  assert.equal(reports().length, 2);
});

test('user-specific telemetry is bounded and contains only approved context', async () => {
  const { telemetry, reports, auth } = setup();
  for (let index = 0; index < 65; index++) {
    telemetry.record('audio_waiting', { reason: 'event-' + index, roomId: '9223372036854775806', language: 'en',
      roomLanguage: 'zh-CN', routeId: 123, latitude: 34, token: 'private' });
  }
  const pending = telemetry.flush();
  const events = reports()[0].options.data.events;
  assert.equal(events.length, 10);
  assert.equal(events[0].roomId, '9223372036854775806');
  assert.equal(events[0].reason, 'event-15');
  assert.equal(events[0].language, 'en');
  assert.equal(events[0].roomLanguage, 'zh-CN');
  assert.doesNotMatch(JSON.stringify(events), /routeId|latitude|private/);
  auth.logout();
  reports()[0].ok();
  await pending;
  telemetry.record('session_ready');
  await telemetry.flush();
  assert.equal(reports().length, 1);
});

test('a failed business request reports a category without the request URL or payload', async () => {
  const { telemetry, load, requests, reports } = setup();
  const attempt = load('services/http').post('/TranslationRooms/123/subscription', { code: '12345678' });
  requests.at(-1).reject({ error: 12, errorMessage: 'offline' });
  await assert.rejects(attempt);
  await tick();
  const delivery = telemetry.flush();
  const event = reports()[0].options.data.events[0];
  assert.equal(event.kind, 'http_error');
  assert.equal(event.reason, 'TranslationRooms');
  assert.doesNotMatch(JSON.stringify(event), /subscription|12345678|offline/);
  reports()[0].ok(); await delivery;
});
