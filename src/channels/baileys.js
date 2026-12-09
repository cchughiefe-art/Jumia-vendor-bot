import makeWASocket, { useMultiFileAuthState, DisconnectReason } from '@whiskeysockets/baileys';
import { Boom } from '@hapi/boom';
import pino from 'pino';
import fs from 'node:fs';
import db from '../db.js';
import { config } from '../config.js';
import { alertAdmin } from './telegram.js';
let sock = null; const outbox = []; let sending = false;
export async function initWhatsApp() {
  const { state, saveCreds } = await useMultiFileAuthState(config.baileysAuthDir);
  sock = makeWASocket({ auth: state, logger: pino({ level: 'silent' }), printQRInTerminal: false, markOnlineOnConnect: false, syncFullHistory: false });
  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect } = update;
    if (!sock.authState.creds.registered && config.whatsappPhone) {
      try {
        await new Promise(r => setTimeout(r, 2000)); 
        const code = await sock.requestPairingCode(config.whatsappPhone);
        console.log(`\n🔑 WHATSAPP PAIRING CODE: ${code}\n`);
        alertAdmin(`🔑 Pairing Code: \`${code}\`\nEnter in Linked Devices.`);
      } catch (e) { console.error('Pairing failed:', e.message); }
    }
    if (connection === 'close') {
      const code = new Boom(lastDisconnect?.error)?.output?.statusCode;
      if (code === DisconnectReason.loggedOut) {
        fs.rmSync(config.baileysAuthDir, { recursive: true, force: true });
        alertAdmin('🚨 WhatsApp Logged Out. Restart server.');
      } else { setTimeout(initWhatsApp, 3000); }
    }
  });
  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const m of messages) {
      if (m.key.fromMe) continue;
      const from = m.key.remoteJid;
      const text = (m.message?.conversation || m.message?.extendedTextMessage?.text || '').trim().toUpperCase();
      if (text.startsWith('LINK ')) {
        const code = text.slice(5).trim();
        const target = db.prepare('SELECT id FROM vendors WHERE whatsapp_link_code = ? AND whatsapp_link_exp > ?').get(code, Date.now());
        if (target) {
          db.prepare('UPDATE vendors SET whatsapp_jid = ?, whatsapp_status = ?, whatsapp_link_code = NULL WHERE id = ?').run(from, 'confirmed', target.id);
          await sock.sendMessage(from, { text: '✅ WhatsApp linked!' });
        } else { await sock.sendMessage(from, { text: '❌ Invalid code.' }); }
      }
    }
  });
}
export function sendWhatsAppAlert(vendor, text) {
  if (vendor.whatsapp_status !== 'confirmed' || !vendor.whatsapp_jid) return false;
  outbox.push({ jid: vendor.whatsapp_jid, text }); drain(); return true;
}
async function drain() {
  if (sending || !sock) return; sending = true;
  while (outbox.length) {
    const { jid, text } = outbox.shift();
    try { await sock.sendMessage(jid, { text }); } catch (e) {}
    await new Promise(r => setTimeout(r, 4000)); 
  } sending = false;
}
