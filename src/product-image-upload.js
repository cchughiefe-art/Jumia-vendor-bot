import { createHmac } from 'node:crypto';

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const FOLDER = 'jumia-vendor-bot/products';

export function createProductImageUploader({ telegramClient, cloudName, apiKey, apiSecret, fetchImpl = fetch, now = () => Date.now() }) {
  const configured = Boolean(telegramClient && cloudName && apiKey && apiSecret);
  return async function uploadProductImage(fileId) {
    if (!configured) throw new Error('Product photo upload is not configured. Use a public HTTPS image link instead.');
    const image = await telegramClient.downloadFile(fileId);
    if (!image?.buffer?.length || image.buffer.length > MAX_IMAGE_BYTES) throw new Error('The photo must be smaller than 10 MB.');
    if (!/^image\/(jpeg|png|webp|tiff)$/.test(image.mimeType || '')) throw new Error('Send a JPG, PNG, WEBP or TIFF product photo.');
    const timestamp = Math.floor(now() / 1000);
    const signatureBase = 'folder=' + FOLDER + '&timestamp=' + timestamp;
    const signature = createHmac('sha1', apiSecret).update(signatureBase).digest('hex');
    const form = new FormData();
    form.append('file', new Blob([image.buffer], { type: image.mimeType }), 'product-image');
    form.append('api_key', apiKey);
    form.append('timestamp', String(timestamp));
    form.append('folder', FOLDER);
    form.append('signature', signature);
    const response = await fetchImpl('https://api.cloudinary.com/v1_1/' + encodeURIComponent(cloudName) + '/image/upload', {
      method: 'POST', body: form, redirect: 'error', signal: AbortSignal.timeout(60000)
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.secure_url) throw new Error('Cloudinary could not save the photo. Try again or use an HTTPS image link.');
    let url;
    try { url = new URL(result.secure_url); } catch { throw new Error('Cloudinary returned an invalid image address.'); }
    if (url.protocol !== 'https:' || url.hostname !== 'res.cloudinary.com' || url.username || url.password || url.port) {
      throw new Error('Cloudinary returned an unsafe image address.');
    }
    return url.toString();
  };
}
