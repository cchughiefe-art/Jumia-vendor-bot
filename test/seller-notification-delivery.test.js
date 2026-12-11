import test from 'node:test';
import assert from 'node:assert/strict';
import { createSellerNotificationDelivery } from '../src/notifications/seller-notification-delivery.js';

function fixture({ online = true, notice, failSend = false } = {}) {
  const values = new Map([
    ['sellerShop:shop-1', { id: 'shop-1', owner: 'owner-1' }],
    ['sellerAlert:shop-1', { jid: '123@s.whatsapp.net' }],
    ['sellerMembership:owner-1', ['sellerShop:shop-1']]
  ]);
  const events = [], sends = [];
  const row = notice || {
    id: 'notice-1', tenant: 'shop-1',
    payload: { owner: 'owner-1', jid: '123@s.whatsapp.net', text: 'Order alert', billing: { orderId: 'order-1' } }
  };
  const store = {
    get: key => values.get(key),
    dueNotifications: () => [row],
    completeNotification: (...args) => events.push(['complete', ...args]),
    failNotification: (...args) => events.push(['fail', ...args]),
    transaction: fn => fn(),
    db: { prepare: () => ({ all: () => [] }) },
    unseal: value => value
  };
  const billing = {
    begin: id => ({ id, allowed: true }),
    finish: item => events.push(['billing-finish', item.id]),
    releaseIfTerminal: id => events.push(['billing-release', id])
  };
  const sellerTools = {
    billing,
    autoFulfillment: { alertSent: (...args) => events.push(['alert-sent', ...args]) }
  };
  const wa = {
    online,
    send: async (...args) => { sends.push(['send', ...args]); if (failSend) throw new Error('send failed'); },
    sendPhoto: async (...args) => { sends.push(['photo', ...args]); if (failSend) throw new Error('send failed'); }
  };
  const operations = {
    success: name => events.push(['success', name]),
    fail: (name, error) => events.push(['operation-fail', name, error.message])
  };
  const worker = createSellerNotificationDelivery({
    store, wa, sellerTools, operations, failureCode: error => error.message,
    log: { log: (...args) => events.push(['log', ...args]) }
  });
  return { worker, events, sends, values };
}

test('delivers seller order text and settles billing exactly once', async () => {
  const f = fixture();
  await f.worker.deliverSellerNotifications();
  assert.deepEqual(f.sends, [['send', 'Order alert', '123@s.whatsapp.net']]);
  assert.ok(f.events.some(event => event[0] === 'complete' && event[1] === 'notice-1'));
  assert.ok(f.events.some(event => event[0] === 'billing-finish'));
  assert.ok(f.events.some(event => event[0] === 'alert-sent'));
});

test('sends only the first attached product photo when available', async () => {
  const f = fixture({ notice: {
    id: 'notice-2', tenant: 'shop-1',
    payload: { owner: 'owner-1', jid: '123@s.whatsapp.net', text: 'Order alert', photos: [
      { photo: 'https://img.example/1.jpg' }, { photo: 'https://img.example/2.jpg' }
    ] }
  } });
  await f.worker.deliverSellerNotifications();
  assert.equal(f.sends.length, 1);
  assert.equal(f.sends[0][0], 'photo');
  assert.equal(f.sends[0][1], 'https://img.example/1.jpg');
});

test('cancels a queued alert when the destination no longer matches', async () => {
  const f = fixture();
  f.values.set('sellerAlert:shop-1', { jid: 'changed@s.whatsapp.net' });
  await f.worker.deliverSellerNotifications();
  assert.deepEqual(f.sends, []);
  assert.ok(f.events.some(event => event[0] === 'complete' && event[2] === 'cancelled'));
});

test('records send failures and releases terminal billing reservations', async () => {
  const f = fixture({ failSend: true });
  await f.worker.deliverSellerNotifications();
  assert.ok(f.events.some(event => event[0] === 'fail' && event[1] === 'notice-1'));
  assert.ok(f.events.some(event => event[0] === 'billing-release'));
  assert.ok(f.events.some(event => event[0] === 'operation-fail'));
});

test('does not deliver while WhatsApp is offline', async () => {
  const f = fixture({ online: false });
  await f.worker.deliverSellerNotifications();
  assert.deepEqual(f.sends, []);
});
