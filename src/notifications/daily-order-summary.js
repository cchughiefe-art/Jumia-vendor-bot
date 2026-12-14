import { apiDate } from '../jumia.js';
import { verifiedOrder } from '../orders.js';

const DAY = 86400000;
const normalize = value => String(value || '').toUpperCase().replaceAll('-', '_');

export function lagosDayWindow(now = Date.now()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date(now)).map(part => [part.type, part.value]));
  const date = parts.year + '-' + parts.month + '-' + parts.day;
  const start = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)) - 3600000;
  return { date, start, end: start + DAY - 1000, hour: Number(parts.hour) };
}

export function summarizeDailyOrders(orders) {
  const unique = new Map();
  for (const order of orders) {
    if (!order?.id) continue;
    unique.set(String(order.id), order);
  }
  let shipped = 0;
  let readyToShip = 0;
  for (const order of unique.values()) {
    const statuses = new Set([
      ...(Array.isArray(order.itemStatuses) ? order.itemStatuses : []),
      order.status
    ].map(normalize).filter(Boolean));
    if (statuses.has('SHIPPED')) shipped++;
    else if (statuses.has('READY_TO_SHIP')) readyToShip++;
  }
  return { total: unique.size, shipped, readyToShip };
}

export function createDailyOrderSummary({ store, sellerShopApi, telegramReply, now = Date.now, logger = console }) {
  if (!store || typeof sellerShopApi !== 'function' || typeof telegramReply !== 'function') {
    throw new TypeError('Daily order summary dependencies are incomplete');
  }
  let running;
  async function sendDailyOrderSummary() {
    if (running) return running;
    running = (async () => {
      const window = lagosDayWindow(now());
      if (window.hour !== 20) return;
      const shops = store.db.prepare("SELECT k FROM kv WHERE k LIKE 'sellerShop:%'").all()
        .map(row => store.get(row.k)).filter(shop => shop?.owner &&
          (store.get('sellerMembership:' + shop.owner) || []).includes('sellerShop:' + shop.id));
      for (const shop of shops) {
        const key = 'dailyOrderSummary:' + shop.id;
        if (store.get(key)?.date === window.date) continue;
        try {
          const client = sellerShopApi(shop);
          const orders = new Map();
          const query = {
            size: 100, sort: 'ASC',
            createdAfter: apiDate(window.start),
            createdBefore: apiDate(window.end)
          };
          for await (const page of client.orders(query)) {
            for (const order of page) {
              if (!order?.id || orders.has(String(order.id))) continue;
              const verified = await verifiedOrder(client, order, shop.id);
              if (verified) orders.set(String(verified.id), verified);
            }
          }
          const totals = summarizeDailyOrders([...orders.values()]);
          const message = [
            '📊 DAILY JUMIA ORDER SUMMARY',
            shop.name,
            'Date: ' + window.date + ' (WAT)',
            '',
            'Total orders: ' + totals.total,
            'Shipped orders: ' + totals.shipped,
            'Ready to Ship orders: ' + totals.readyToShip
          ].join('\n');
          await telegramReply(shop.owner, message);
          store.set(key, { date: window.date, sentAt: now(), totals });
          logger.log('Daily Jumia order summary queued:', shop.id, window.date, totals);
        } catch (error) {
          logger.error('Daily Jumia order summary deferred:', shop.id, error?.name || 'Error');
        }
      }
    })().finally(() => { running = undefined; });
    return running;
  }
  return { sendDailyOrderSummary };
}
