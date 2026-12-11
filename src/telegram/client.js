import { editFailure } from '../telegram-panels.js';

export function createTelegramClient({ token, stopSignal, fetchImpl = fetch, wait = (ms, value, options) => new Promise((resolve, reject) => {
  const timer = setTimeout(resolve, ms, value);
  options?.signal?.addEventListener('abort', () => {
    clearTimeout(timer);
    reject(options.signal.reason || new Error('Aborted'));
  }, { once: true });
}), now = () => Date.now() }) {
  let retryAt = 0;

  async function call(method, body) {
    if (!token) throw new Error('Telegram bot token is not configured');
    if (retryAt > now()) await wait(retryAt - now(), undefined, { signal: stopSignal });
    const response = await fetchImpl('https://api.telegram.org/bot' + token + '/' + method, {
      method: 'POST',
      headers: body instanceof FormData ? {} : { 'Content-Type': 'application/json' },
      body: body instanceof FormData ? body : JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.any([stopSignal, AbortSignal.timeout(60000)])
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.ok) {
      const status = Number(data?.error_code || response.status) || response.status;
      const description = String(data?.description || 'Telegram rejected ' + method);
      const error = new Error('Telegram HTTP ' + status);
      error.status = status;
      error.telegramCode = ('HTTP_' + status + '_' + description)
        .toUpperCase().replace(/[^A-Z0-9]+/g, '_').slice(0, 100);
      if (method === 'editMessageText' && status === 400) {
        const reason = editFailure(description);
        if (reason === 'unchanged') return true;
        if (reason === 'unavailable') error.editUnavailable = true;
      }
      if (status === 429) {
        const retry = Number(data?.parameters?.retry_after);
        if (Number.isFinite(retry) && retry > 0) retryAt = now() + Math.min(retry, 86400) * 1000;
      }
      throw error;
    }
    return data.result;
  }

  return Object.freeze({ call });
}
