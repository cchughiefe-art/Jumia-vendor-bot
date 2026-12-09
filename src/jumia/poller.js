import db from '../db.js';
import { fetchRecentOrders } from './orders.js';
import { fulfillOrder, fetchEligibleHubs } from './fulfillment.js';
import { sendTelegramAlert, sendTelegramDocument, alertAdmin } from '../channels/telegram.js';
import { sendWhatsAppAlert } from '../channels/baileys.js';
import { config } from '../config.js';

export async function startPolling() { 
  pollOnce(); 
  setInterval(pollOnce, config.pollIntervalMinutes * 60_000); 
}

async function pollOnce() {
  const vendors = db.prepare("SELECT * FROM vendors WHERE active = 1").all();
  
  for (const vendor of vendors) {
    try {
      const orders = await fetchRecentOrders(vendor.id);
      
      for (const order of orders) {
        const orderId = order.id;
        if (!orderId) continue;
        
        // Check if we already processed this order
        const seen = db.prepare('SELECT 1 FROM processed_orders WHERE vendor_id = ? AND order_id = ?').get(vendor.id, orderId);
        if (seen) continue;

        const text = `🛒 New Jumia order #${order.number}\nAmount: ${order.total}`;
        await sendTelegramAlert(vendor.id, text);
        sendWhatsAppAlert(vendor, text);

        if (vendor.auto_fulfill) {
          if (!vendor.preferred_hub_id) {
            try {
              const hubResult = await fetchEligibleHubs(vendor.id, orderId);
              if (hubResult.options.length) {
                const list = hubResult.options.map((p, i) => `${i + 1}. ${p.name}`).join('\n');
                await sendTelegramAlert(vendor.id, `📦 Order #${order.number} requires a hub.\nChoose one:\n\n${list}\n\nReply with a number.`);
                db.prepare('UPDATE vendors SET pending_hub_options = ?, pending_hub_order_ids = ? WHERE id = ?').run(JSON.stringify(hubResult.options), JSON.stringify([orderId]), vendor.id);
              } else { 
                await sendTelegramAlert(vendor.id, `⚠️ No hubs eligible for order #${order.number}.`); 
              }
            } catch (e) { 
              await sendTelegramAlert(vendor.id, `⚠️ Hub fetch failed for order #${order.number}: ${e.message}`); 
            }
          } else {
            const result = await fulfillOrder(vendor.id, orderId);
            if (result.ok) {
              if (result.label) {
                const buffer = Buffer.from(result.label.base64, 'base64');
                await sendTelegramDocument(vendor.id, buffer, `label-${orderId}.pdf`, `📦 Order #${order.number} Label`);
              }
            } else {
              await sendTelegramAlert(vendor.id, `⚠️ Auto-fulfill failed for order #${order.number}: ${result.reason}`);
              await alertAdmin(`Vendor ${vendor.business_name} failed order ${order.number}: ${result.reason}`);
            }
          }
        }

        // Mark as processed to prevent duplicate alerts
        db.prepare('INSERT OR IGNORE INTO processed_orders (vendor_id, order_id, channel, notified_at) VALUES (?, ?, ?, ?)').run(vendor.id, orderId, 'telegram', new Date().toISOString());
      }
      
    } catch (err) { 
      console.error(`[poller] ${vendor.id}:`, err.message); 
    }
  }
}
