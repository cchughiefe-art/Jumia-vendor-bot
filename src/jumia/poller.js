import db from '../db.js';
import { fetchRecentOrders } from './orders.js';
import { fulfillOrder, fetchEligibleHubs } from './fulfillment.js';
import { sendTelegramAlert, sendTelegramDocument, alertAdmin } from '../channels/telegram.js';
import { sendWhatsAppAlert } from '../channels/baileys.js';
import { config } from '../config.js';

const lastPoll = new Map();

export async function startPolling() { pollOnce(); setInterval(pollOnce, config.pollIntervalMinutes * 60_000); }

async function pollOnce() {
  const vendors = db.prepare("SELECT * FROM vendors WHERE active = 1").all();
  for (const vendor of vendors) {
    const since = lastPoll.get(vendor.id) || new Date(Date.now() - config.pollIntervalMinutes * 60_000);
    try {
      const orders = await fetchRecentOrders(vendor.id, since);
      for (const order of orders) {
        const orderId = order.id || order.order_id;
        if (!orderId) continue;
        
        const seen = db.prepare('SELECT 1 FROM processed_orders WHERE vendor_id = ? AND order_id = ?').get(vendor.id, orderId);
        if (seen) continue;

        const text = `🛒 New Jumia order #${orderId}\nAmount: ${order.total || 'N/A'}`;
        await sendTelegramAlert(vendor.id, text);
        sendWhatsAppAlert(vendor, text);

        if (vendor.auto_fulfill) {
          if (!vendor.preferred_hub_id) {
            try {
              const options = await fetchEligibleHubs(vendor.id, orderId);
              if (options.length) {
                const list = options.map((p, i) => `${i + 1}. ${p.name}`).join('\n');
                await sendTelegramAlert(vendor.id, `📦 Order #${orderId} requires a hub.\nChoose one:\n\n${list}\n\nReply with a number.`);
                db.prepare('UPDATE vendors SET pending_hub_options = ?, pending_hub_order_ids = ? WHERE id = ?').run(JSON.stringify(options), JSON.stringify([orderId]), vendor.id);
              } else { await sendTelegramAlert(vendor.id, `⚠️ No hubs eligible.`); }
            } catch (e) { await sendTelegramAlert(vendor.id, `⚠️ Hub fetch failed: ${e.message}`); }
          } else {
            const result = await fulfillOrder(vendor.id, orderId);
            if (result.ok) {
              const buffer = Buffer.from(result.label.base64, 'base64');
              await sendTelegramDocument(vendor.id, buffer, `label-${orderId}.pdf`, `📦 Order #${orderId} Label`);
            } else {
              await sendTelegramAlert(vendor.id, `⚠️ Auto-fulfill failed at ${result.stage}: ${result.reason}`);
              await alertAdmin(`Vendor ${vendor.business_name} failed order ${orderId}: ${result.reason}`);
            }
          }
        }

        db.prepare('INSERT OR IGNORE INTO processed_orders (vendor_id, order_id, channel, notified_at) VALUES (?, ?, ?, ?)').run(vendor.id, orderId, 'telegram', new Date().toISOString());
      }
      lastPoll.set(vendor.id, new Date());
    } catch (err) { console.error(`[poller] ${vendor.id}:`, err.message); }
  }
}
