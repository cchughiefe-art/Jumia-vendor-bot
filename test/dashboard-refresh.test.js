import test from 'node:test';
import assert from 'node:assert/strict';
import { createDashboardRefreshScheduler } from '../src/telegram/dashboard-refresh.js';

function fakeTimers() {
  let next = 0;
  const pending = new Map();
  return {
    pending,
    setTimer(fn, delay) { const id = ++next; pending.set(id, { fn, delay }); return id; },
    clearTimer(id) { pending.delete(id); },
    run(id) { const timer = pending.get(id); if (!timer) return; pending.delete(id); timer.fn(); }
  };
}

test('dashboard refresh debounces independently per chat', () => {
  const clock = fakeTimers(), calls = [];
  const scheduler = createDashboardRefreshScheduler({ delayMs: 30000, setTimer: clock.setTimer, clearTimer: clock.clearTimer, onRefresh: chat => calls.push(chat) });
  scheduler.schedule(10); const first = [...clock.pending.keys()][0];
  scheduler.schedule(10); const latest = [...clock.pending.keys()][0];
  scheduler.schedule(20);
  assert.equal(clock.pending.size, 2);
  assert.equal(clock.pending.has(first), false);
  clock.run(latest);
  assert.deepEqual(calls, ['10']);
  assert.equal(scheduler.size, 1);
  scheduler.close();
  assert.equal(clock.pending.size, 0);
});
test('dashboard refresh skips stopped applications and can cancel one chat', () => {
  const clock = fakeTimers(); let stopped = true; const calls = [];
  const scheduler = createDashboardRefreshScheduler({ setTimer: clock.setTimer, clearTimer: clock.clearTimer, isStopped: () => stopped, onRefresh: chat => calls.push(chat) });
  scheduler.schedule('a'); clock.run(1);
  assert.deepEqual(calls, []);
  scheduler.schedule('b');
  assert.equal(scheduler.cancel('b'), true);
  assert.equal(scheduler.cancel('b'), false);
  stopped = false; scheduler.schedule('c'); clock.run(3);
  assert.deepEqual(calls, ['c']);
  scheduler.close();
});
test('dashboard refresh validates its dependencies', () => {
  assert.throws(() => createDashboardRefreshScheduler({ onRefresh: null }), TypeError);
});
