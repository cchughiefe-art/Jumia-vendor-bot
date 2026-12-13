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

  async function downloadFile(fileId) {
    if (typeof fileId !== 'string' || !fileId) throw new Error('Telegram photo is missing its file ID');
    const file = await call('getFile', { file_id: fileId });
    if (!file?.file_path || file.file_path.startsWith('/') || file.file_path.includes('..')) throw new Error('Telegram did not return a valid photo file');
    if (Number(file.file_size) > 10 * 1024 * 1024) throw new Error('The photo must be smaller than 10 MB.');
    let response;
    try {
      response = await fetchImpl('https://api.telegram.org/file/bot' + token + '/' + file.file_path, {
        method: 'GET', redirect: 'error',
        signal: AbortSignal.any([stopSignal, AbortSignal.timeout(60000)])
      });
    } catch { throw new Error('Telegram photo download failed. Try sending the photo again.'); }
    if (!response.ok) throw new Error('Telegram photo download failed. Try sending the photo again.');
    const length = Number(response.headers.get('content-length'));
    if (Number.isFinite(length) && length > 10 * 1024 * 1024) throw new Error('The photo must be smaller than 10 MB.');
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!buffer.length || buffer.length > 10 * 1024 * 1024) throw new Error('The photo must be smaller than 10 MB.');
    return { buffer, mimeType: response.headers.get('content-type')?.split(';')[0]?.toLowerCase() || 'image/jpeg' };
  }

  return Object.freeze({ call, downloadFile });
}
