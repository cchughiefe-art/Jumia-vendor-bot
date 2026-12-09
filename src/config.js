import 'dotenv/config';
import db from './db.js';

function required(name) {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env var: ${name}`);
  return v;
}

export const config = {
  jumia: {
    apiBase: process.env.JUMIA_API_BASE_URL || 'https://vendor-api.jumia.com',
    countryBases: {
      ng: 'https://vendor-api.jumia.com', ke: 'https://vendor-api.jumia.co.ke',
      eg: 'https://vendor-api.jumia.com.eg', ma: 'https://vendor-api.jumia.ma',
      gh: 'https://vendor-api.jumia.com.gh', ci: 'https://vendor-api.jumia.ci',
    },
  },
  telegram: { botToken: required('TELEGRAM_BOT_TOKEN') },
  admin: { telegramChatId: process.env.ADMIN_TELEGRAM_CHAT_ID || null },
  encryptionKey: required('CREDENTIAL_ENCRYPTION_KEY'),
  pollIntervalMinutes: parseInt(process.env.POLL_INTERVAL_MINUTES || '5', 10),
  baileysAuthDir: process.env.BAILEYS_AUTH_DIR || './auth_info_baileys',
  whatsappPhone: process.env.WHATSAPP_PHONE_NUMBER || null,
  port: parseInt(process.env.PORT || '3000', 10),
};

export function getGlobal(key, fallback = null) {
  const row = db.prepare('SELECT value FROM global_settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}
