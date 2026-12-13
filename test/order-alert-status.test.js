import test from 'node:test';
import assert from 'node:assert/strict';
import { createOrderAlertStatus } from '../src/notifications/order-alert-status.js';

function fixture({ shops = [], online = true, telegramStates = [{ state: 'pending', count: 3 }], telegramFailure = null } = {}) {
  const values = new Map(), queries = [], replies = [];
  const store = {
    get: key => values.get(key),
    db: { prepare(sql) { return {
      all(tenant) {
        queries.push([sql, tenant]);
        if (sql.includes('telegram_replies')) return telegramStates;
        return tenant === 'shop-1' ? [{ state: 'pending', count: 2 }, { state: 'dead', count: 1 }] : [];
      },
      get(user) {
        queries.push([sql, user]);
        return sql.includes('alert_deliveries') ? (telegramFailure ? { code: telegramFailure } : undefined) : { count: 3 };
      }
    }; } }
  };
  const status = createOrderAlertStatus({
    store, getShops: async () => shops, release: 'abcdef123456789',
    whatsappOnline: () => online, ownerPhone: '2348000000000',
    legacyAlertsDisabled: () => false,
    reply: async (...args) => { replies.push(args); }
  });
  return { status, store, queries, replies };
}

test('order alert status reports shop scan, WhatsApp queue, and Telegram backlog', async () => {
  const h = fixture({ shops: [{ id: 'shop-1', owner: '100', name: 'Pilot shop' }] });
  h.store.get = key => ({
    'sellerOrderScan:shop-1': { attemptedAt: 1000, lastSuccess: 2000, checked: 8, telegramQueued: 2, whatsappQueued: 1 }
  })[key];
  await h.status('100', '100');
  const message = h.replies[0][1];
  assert.match(message, /Order alert status · abcdef123456/);
  assert.match(message, /Pilot shop/);
  assert.match(message, /Rows checked: 8/);
  assert.match(message, /2 waiting, 1 need attention/);
  assert.match(message, /Telegram messages: 3 waiting, 0 failed/);
  assert.equal(h.replies[0][0], '100');
});

test('order alert status reports failed Telegram replies and their last safe error code', async () => {
  const h = fixture({ telegramStates: [{ state: 'dead', count: 1 }], telegramFailure: 'HTTP_400_CHAT_NOT_FOUND' });
  await h.status('100', '100');
  assert.match(h.replies[0][1], /Telegram messages: 0 waiting, 1 failed/);
  assert.match(h.replies[0][1], /Last Telegram failure: HTTP_400_CHAT_NOT_FOUND/);
});

test('order alert status explains when no shops are owned and WhatsApp is offline', async () => {
  const h = fixture({ online: false });
  await h.status('100', '100');
  assert.match(h.replies[0][1], /WhatsApp: Offline/);
  assert.match(h.replies[0][1], /No owned shops connected/);
});

test('order alert status does not expose another owner shop', async () => {
  const h = fixture({ shops: [{ id: 'shop-2', owner: '200', name: 'Other shop' }] });
  await h.status('100', '100');
  assert.doesNotMatch(h.replies[0][1], /Other shop/);
  assert.match(h.replies[0][1], /No owned shops connected/);
});

test('order alert status explains the Jumia role required after HTTP 403', async () => {
  const h = fixture({ shops: [{ id: 'shop-1', owner: '100', name: 'Pilot shop' }] });
  h.store.get = key => key === 'sellerOrderScan:shop-1'
    ? { attemptedAt: 1000, failures: 1, code: 'HTTP_403', detail: 'Forbidden' }
    : undefined;
  await h.status('100', '100');
  assert.match(h.replies[0][1], /VC - Order Viewer or VC - Order Manager/);
  assert.match(h.replies[0][1], /Forbidden/);
});
