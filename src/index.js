import express from 'express';
import { config } from './config.js';
import { initTelegram } from './channels/telegram.js';
import { initWhatsApp } from './channels/baileys.js';
import { startPolling } from './jumia/poller.js';
async function main() {
  console.log('[boot] Starting Jumia Vendor Bot');
  const app = express();
  app.get('/healthz', (req, res) => res.status(200).json({ status: 'ok', uptime: process.uptime() }));
  app.listen(config.port, '127.0.0.1', () => console.log(`[health] listening on port ${config.port}`));
  await initTelegram();
  await initWhatsApp();
  startPolling();
}
main().catch(err => { console.error('[boot] Fatal:', err); process.exit(1); });
