// Headless tests for the focus timer: its state machine, reload catch-up and
// late-finish detection. Date.now is mocked per test so nothing waits on a clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { store, blank } from '../src/core/store.ts';
import { timer, clockText, MODES } from '../src/core/timer.ts';

const MIN = 60000;

/** Fresh workspace with a fixed start time; advance() moves it without real timers. */
function setup(t, start = new Date(2026, 10, 19, 10, 0).getTime()) {
  store.data = blank();
  let clock = start;
  t.mock.method(Date, 'now', () => clock);
  return {
    start,
    now: () => clock,
    advance(ms) { clock += ms; },
  };
}

/** Run to the end of whatever session is running, then tick. */
function runToEnd(c, events = null) {
  c.advance(timer.state.endsAt - c.now());
  if (events) events.length = 0;
  timer.tick();
}

test('timer: modes and clock formatting', (t) => {
  setup(t);
  assert.deepEqual(MODES, { work: 'Focus', short: 'Short break', long: 'Long break' });
  assert.equal(timer.total(), 25 * 60);
  assert.equal(clockText(timer.remaining()), '25:00');
  assert.equal(clockText(3661), '61:01');
  assert.equal(timer.progress(), 0);
  assert.equal(timer.begun(), false);
});

test('timer: start, tick, pause, resume and finish', (t) => {
  const c = setup(t);
  const events = [];
  const off = timer.on((type, detail) => events.push([type, detail]));

  timer.start();
  assert.equal(timer.state.running, true);
  assert.equal(timer.state.endsAt, c.start + 25 * 60 * 1000);
  assert.equal(timer.state.left, 0);
  assert.equal(timer.begun(), true);
  assert.deepEqual(events.map((e) => e[0]), ['start']);

  c.advance(60 * 1000);
  timer.tick();
  assert.equal(timer.remaining(), 24 * 60);
  assert.ok(Math.abs(timer.progress() - 0.04) < 1e-9);
  assert.equal(clockText(), '24:00');
  assert.equal(events.at(-1)[0], 'tick');

  timer.pause();
  assert.equal(timer.state.running, false);
  assert.equal(timer.state.left, 24 * 60);
  assert.equal(timer.remaining(), 24 * 60);
  const before = events.length;
  timer.tick();
  assert.equal(events.length, before); // a paused timer does not tick

  timer.start();
  assert.equal(timer.state.running, true);
  assert.equal(timer.state.endsAt, c.now() + 24 * 60 * 1000);
  assert.equal(timer.state.left, 0);

  runToEnd(c, events);
  assert.deepEqual(events.map((e) => e[0]), ['finish']);
  const detail = events[0][1];
  assert.equal(detail.mode, 'work');
  assert.equal(detail.late, false);
  assert.equal(detail.session.minutes, 25);
  assert.equal(detail.session.at, c.start + 25 * 60 * 1000);
  assert.equal(store.data.sessions.length, 1);
  assert.equal(store.data.profile.xp, 25);
  assert.equal(timer.state.running, false);
  assert.equal(timer.state.endsAt, 0);
  assert.equal(timer.state.left, 0);
  assert.equal(timer.state.round, 1);
  assert.equal(timer.state.mode, 'short');
  off();
});

test('timer: reset clears progress and reports giving up a focus session', (t) => {
  const c = setup(t);
  timer.start();
  c.advance(30 * 1000);
  assert.equal(timer.reset(), false);
  assert.equal(timer.remaining(), 25 * 60);
  assert.equal(timer.state.running, false);
  assert.equal(timer.state.endsAt, 0);
  assert.equal(store.data.sessions.length, 0);

  timer.start();
  c.advance(60 * 1000);
  assert.equal(timer.reset(), true);
  assert.equal(timer.remaining(), 25 * 60);
  assert.equal(store.data.sessions.length, 0);

  timer.start();
  c.advance(90 * 1000);
  timer.pause();
  assert.equal(timer.reset(), true);
  assert.equal(timer.state.left, 0);
  assert.equal(store.data.sessions.length, 0);
});

test('timer: reload catch-up via endsAt and late finish detection', (t) => {
  const c = setup(t);
  const events = [];
  timer.on((type, detail) => events.push([type, detail]));

  // The app was closed 3 seconds ago: one tick catches up without any earlier ticks.
  store.data.ui.timer = { mode: 'work', running: true, endsAt: c.start - 3000, left: 0, round: 0 };
  timer.tick();
  assert.equal(events[0][0], 'finish');
  assert.equal(events[0][1].late, false);
  assert.equal(store.data.sessions[0].at, c.start - 3000);
  assert.equal(timer.state.mode, 'short');

  // Exactly 5 seconds late is still not "late".
  store.data.ui.timer = { mode: 'work', running: true, endsAt: c.start - 5000, left: 0, round: 1 };
  timer.tick();
  assert.equal(events.at(-1)[1].late, false);

  // More than 5 seconds late is flagged, and the session is stamped when it ended.
  store.data.ui.timer = { mode: 'work', running: true, endsAt: c.start - 5001, left: 0, round: 2 };
  timer.tick();
  assert.equal(events.at(-1)[1].late, true);
  assert.equal(store.data.sessions.at(-1).at, c.start - 5001);
  assert.equal(store.data.sessions.length, 3);
});

test('timer: round switching to a long break every N focus sessions', (t) => {
  const c = setup(t);
  store.data.settings.focus.every = 4;
  const modes = [];
  for (let i = 1; i <= 4; i++) {
    timer.setMode('work');
    timer.start();
    runToEnd(c);
    assert.equal(timer.state.round, i);
    modes.push(timer.state.mode);
  }
  assert.deepEqual(modes, ['short', 'short', 'short', 'long']);
  assert.equal(store.data.sessions.length, 4);

  timer.start();
  runToEnd(c);
  assert.equal(timer.state.mode, 'work');
  assert.equal(timer.state.round, 4);
  assert.equal(store.data.sessions.length, 4); // breaks do not log focus sessions
});

test('timer: auto mode starts the next session straight away', (t) => {
  const c = setup(t);
  store.data.settings.focus.auto = true;
  const events = [];
  timer.on((type) => events.push(type));

  timer.start();
  runToEnd(c, events);
  assert.deepEqual(events, ['finish', 'start']);
  assert.equal(timer.state.mode, 'short');
  assert.equal(timer.state.running, true);
  assert.equal(timer.state.endsAt, c.now() + 5 * 60 * 1000);
  assert.equal(timer.remaining(), 5 * 60);

  runToEnd(c, events);
  assert.deepEqual(events, ['finish', 'start']);
  assert.equal(timer.state.mode, 'work');
  assert.equal(timer.state.running, true);
  assert.equal(timer.remaining(), 25 * 60);
  assert.equal(store.data.sessions.length, 1);
});

test('timer: setMode, skip and listener unsubscribe', (t) => {
  setup(t);
  const events = [];
  const off = timer.on((type) => events.push(type));

  timer.start();
  timer.setMode('long');
  assert.deepEqual([timer.state.mode, timer.state.running, timer.state.endsAt, timer.state.left], ['long', false, 0, 0]);
  timer.setMode('bogus');
  assert.equal(timer.state.mode, 'long');
  timer.skip();
  assert.equal(timer.state.mode, 'work');
  timer.skip();
  assert.equal(timer.state.mode, 'short');
  assert.deepEqual(events, ['start', 'mode', 'mode', 'mode']);

  off();
  timer.setMode('work');
  assert.equal(events.length, 4);
});
