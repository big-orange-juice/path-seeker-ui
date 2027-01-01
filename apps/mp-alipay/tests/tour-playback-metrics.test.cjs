const test = require('node:test');
const assert = require('node:assert/strict');
const { harness, userId } = require('./harness.cjs');

function setup() {
  const fixture = harness();
  const events = [];
  fixture.load('services/telemetry').record = (kind, data) => events.push({ kind, ...data });
  const metrics = fixture.load('services/tour-playback-metrics');
  const start = (id, roomId = '17') => metrics.create({ id, userId, options: { roomId, routeId: '2', visitId: '3' } });
  return { events, start };
}

test('silence, stalls, reconnects and mixed spans are accounted once', context => {
  context.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { events, start } = setup();
  const session = start('one');
  const timeline = [{ start: 0, end: 1, kind: 'silence' }, { start: 1, end: 4, kind: 'route', stageId: '45' }];
  context.mock.timers.tick(1000);
  session.progress(1, timeline);
  assert.equal(events.length, 0);
  const at = Date.now();
  context.mock.timers.tick(15000);
  session.stalled('progress_timeout', at);
  session.progress(1, timeline);
  session.resetClock();
  context.mock.timers.tick(2000);
  session.progress(2, timeline);
  session.progress(2, timeline);
  session.missingAudio('77', 1);
  session.missingAudio('77', 1);
  session.finish('room_closed');
  session.finish('exit');
  assert.deepEqual(events.map(e => e.kind), ['audio_stalled','audio_stall_recovered','audio_first_audible',
    'translation_audio_missing','audio_play_summary','session_end','visit_summary']);
  assert.ok(events[1].stallMs >= 17000);
  assert.equal(events[2].stageId, '45');
  assert.equal(events[4].audibleMs, 1000);
  assert.equal(events[4].silenceMs, 2000);
  assert.equal(events[5].reason, 'room_closed');
  assert.equal(events[6].missingCount, 1);
  start('two').finish('exit');
  assert.equal(events.at(-1).sessionCount, 2);
  assert.equal(events.at(-1).audibleMs, 1000);
  start('three', '18').finish('exit');
  assert.equal(events.at(-1).sessionCount, 1);
});

test('unresolved stalls and missing timelines never imply audible playback', () => {
  const { events, start } = setup();
  const session = start('one');
  session.progress(1, null);
  session.stalled('progress_timeout', Date.now());
  session.finish('error');
  assert.deepEqual(events.map(e => e.kind), ['audio_stalled', 'audio_play_summary', 'session_end', 'visit_summary']);
  assert.equal(events[1].audibleMs, 0);
  assert.equal(events[1].stallCount, 1);
});
