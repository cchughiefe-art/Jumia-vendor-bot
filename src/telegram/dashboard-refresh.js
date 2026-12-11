export function createDashboardRefreshScheduler({
  delayMs = 30000,
  onRefresh,
  isStopped = () => false,
  setTimer = setTimeout,
  clearTimer = clearTimeout
} = {}) {
  if (!Number.isFinite(delayMs) || delayMs < 0) throw new TypeError('delayMs must be a non-negative number');
  if (typeof onRefresh !== 'function' || typeof setTimer !== 'function' || typeof clearTimer !== 'function') {
    throw new TypeError('onRefresh, setTimer and clearTimer are required');
  }
  const timers = new Map();
  function schedule(chat) {
    chat = String(chat);
    const previous = timers.get(chat);
    if (previous) clearTimer(previous);
    const timer = setTimer(() => {
      if (timers.get(chat) !== timer) return;
      timers.delete(chat);
      if (isStopped()) return;
      try {
        const result = onRefresh(chat);
        result?.catch?.(() => {});
      } catch {
        // The caller owns reporting for refresh failures.
      }
    }, delayMs);
    timer?.unref?.();
    timers.set(chat, timer);
  }
  function cancel(chat) {
    chat = String(chat);
    const timer = timers.get(chat);
    if (!timer) return false;
    clearTimer(timer);
    timers.delete(chat);
    return true;
  }
  function close() {
    for (const timer of timers.values()) clearTimer(timer);
    timers.clear();
  }
  return { schedule, cancel, close, get size() { return timers.size; } };
}
