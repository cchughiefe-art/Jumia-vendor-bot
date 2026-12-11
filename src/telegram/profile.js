import { createHash } from 'node:crypto';

export const telegramProfile = Object.freeze({
  description: "For Jumia store administration only.\n\n• Telegram & WhatsApp order alerts\n• Automatic status and cancellation updates\n• Order filters, packing and shipping labels\n• Stock, prices and multiple shops\n\n20 free alerts for eligible new vendors. Then ₦20/order, ₦500/30 or ₦1,000/60. Manual payments only.\n\nYou can disconnect your shop in this bot or revoke API access through the Jumia Vendor Center website.\n\nIndependent tool, not an official Jumia service. Tap Start to connect or try the demo.",
  short_description: "Jumia store administration only. Order alerts and seller tools. Revoke access in the bot or Jumia Vendor Center."
});

export async function publishTelegramProfile({ telegram, store }) {
  const hash = createHash('sha256').update(JSON.stringify(telegramProfile)).digest('hex');
  if (store.get('telegramProfilePublished')?.hash === hash) return false;
  if (telegramProfile.description.length > 512 || telegramProfile.short_description.length > 120) {
    throw new Error('Telegram profile exceeds its text limits');
  }
  for (const language_code of ['', 'en']) {
    await telegram('setMyDescription', { description: telegramProfile.description, language_code });
    await telegram('setMyShortDescription', { short_description: telegramProfile.short_description, language_code });
    const description = await telegram('getMyDescription', { language_code });
    const about = await telegram('getMyShortDescription', { language_code });
    if (description?.description !== telegramProfile.description || about?.short_description !== telegramProfile.short_description) {
      throw new Error('Telegram profile readback did not match');
    }
  }
  store.set('telegramProfilePublished', { hash, verifiedAt: Date.now() });
  console.log('Telegram bot description and About verified');
  return true;
}
