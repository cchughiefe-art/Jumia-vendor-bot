import db from '../db.js';
import { fetchOrdersByStatus, getOrderItems } from './orders.js';
import { fulfillOrder, fetchEligibleHubs } from './fulfillment.js';
import { sendTelegramAlert, sendTelegramDocument, sendTelegramHubOptions, alertAdmin } from '../channels/telegram.js';
import { sendWhatsAppAlert } from '../channels/baileys.js';
import { config } from '../config.js';

export async function startPolling() {
  await pollOnce();
  setInterval(() => pollOnce().catch(error => console.error('[poller] cycle failed:', error.message)), config.pollIntervalMinutes * 60000);
}

async function pollOnce() {
  const vendors = db.prepare('SELECT * FROM vendors WHERE active = 1').all();
  for (const vendor of vendors) {
    try {
      const orders = await fetchOrdersByStatus(vendor.id, 'pending');
      for (const order of orders) {
        const orderId = order.id;
        if (!orderId) continue;
        const items = await getOrderItems(vendor.id, orderId);
        const pendingItems = items.filter(item => String(item.status || '').toUpperCase() === 'PENDING');
        if (!pendingItems.length) continue;

        const notified = db.prepare('SELECT 1 FROM processed_orders WHERE vendor_id = ? AND order_id = ? AND channel = ?').get(vendor.id, orderId, 'telegram');
        if (!notified) {
          const message = '🛒 Pending Jumia order #' + order.number + '\nAmount: ' + order.total;
          await sendTelegramAlert(vendor.id, message);
          await sendWhatsAppAlert(vendor, message);
          db.prepare('INSERT OR IGNORE INTO processed_orders (vendor_id, order_id, channel, notified_at) VALUES (?, ?, ?, ?)').run(vendor.id, orderId, 'telegram', new Date().toISOString());
        }

        if (!vendor.auto_fulfill) continue;
        const pendingDropshippingItems = pendingItems.filter(item =>
          String(item.shipmentType || '').toLowerCase() === 'dropshipping' || item.isFulfilledByJumia === true
        );
        if (!pendingDropshippingItems.length) continue;
        const fulfilled = db.prepare('SELECT 1 FROM processed_orders WHERE vendor_id = ? AND order_id = ? AND channel = ?').get(vendor.id, orderId, 'autofulfill');
        if (fulfilled) continue;

        if (!vendor.preferred_hub_id) {
          const prompted = db.prepare('SELECT 1 FROM processed_orders WHERE vendor_id = ? AND order_id = ? AND channel = ?').get(vendor.id, orderId, 'hub_prompt');
          if (!prompted) {
            try {
              const hubs = await fetchEligibleHubs(vendor.id, orderId);
              if (hubs.options.length) {
                const sent = await sendTelegramHubOptions(vendor.id, orderId, hubs.options);
                if (sent) db.prepare('INSERT OR IGNORE INTO processed_orders (vendor_id, order_id, channel, notified_at) VALUES (?, ?, ?, ?)').run(vendor.id, orderId, 'hub_prompt', new Date().toISOString());
              } else {
                await sendTelegramAlert(vendor.id, '⚠️ Auto-fulfilment is waiting: no eligible hubs for order #' + order.number + '. The order remains pending.');
              }
            } catch (error) {
              console.error('[poller] Hub lookup failed for ' + orderId + ':', error.message);
            }
          }
          continue;
        }

        const result = await fulfillOrder(vendor.id, orderId);
        if (result.ok) {
          db.prepare('INSERT OR IGNORE INTO processed_orders (vendor_id, order_id, channel, notified_at) VALUES (?, ?, ?, ?)').run(vendor.id, orderId, 'autofulfill', new Date().toISOString());
          if (result.label?.base64) {
            const buffer = Buffer.from(result.label.base64, 'base64');
            await sendTelegramDocument(vendor.id, buffer, 'label-' + orderId + '.pdf', '📦 Order #' + order.number + ' is Ready to Ship');
          } else {
            await sendTelegramAlert(vendor.id, '✅ Order #' + order.number + ' is Ready to Ship. Jumia did not return a printable label.');
          }
        } else if (result.stage === 'providers' && result.reason.includes('default hub is not eligible')) {
          // Shipment providers vary by order. Clear a stale default and ask the
          // seller to select one that Jumia currently allows for this order.
          db.prepare('UPDATE vendors SET preferred_hub_id = NULL WHERE id = ?').run(vendor.id);
          try {
            const hubs = await fetchEligibleHubs(vendor.id, orderId);
            if (hubs.options.length) {
              await sendTelegramHubOptions(vendor.id, orderId, hubs.options);
            } else {
              await sendTelegramAlert(vendor.id, '⚠️ The saved hub is not eligible for order #' + order.number + ', and Jumia returned no alternative hubs. The order remains pending.');
            }
          } catch (hubError) {
            await sendTelegramAlert(vendor.id, '⚠️ The saved hub is not eligible for order #' + order.number + ': ' + hubError.message);
          }
        } else {
          await sendTelegramAlert(vendor.id, '⚠️ Auto-fulfilment paused for order #' + order.number + ' at ' + result.stage + ': ' + result.reason + '. The bot has not marked it complete.');
          await alertAdmin('Vendor ' + vendor.business_name + ' auto-fulfilment issue for order ' + order.number + ': ' + result.reason);
        }
      }
    } catch (error) {
      console.error('[poller] ' + vendor.id + ':', error.message);
      await alertAdmin('Vendor ' + vendor.business_name + ': pending-order scan failed: ' + error.message);
    }
  }
}
