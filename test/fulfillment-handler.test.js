import test from 'node:test';
import assert from 'node:assert/strict';
import { createFulfillmentHandler } from '../src/orders/fulfillment-handler.js';

const orderId = '11111111-1111-1111-1111-111111111111';
const pattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function fixture({ items = [], providers = [], apiResult = {}, session } = {}) {
  const sessions = new Map();
  if (session) sessions.set('7', session);
  const replies = [], calls = [], refreshes = [], labels = [], records = [], remembered = [];
  const data = new Map();
  const api = { request: async (...args) => { calls.push(args); return apiResult; } };
  const handler = createFulfillmentHandler({
    api, orderIdPattern: pattern,
    orderButton: (text, callback_data) => ({ text, callback_data }),
    showPendingOrder: async (...args) => { refreshes.push(args); return args; },
    showPackageSelection: async (...args) => { replies.push(['selection', ...args]); return args; },
    fulfillmentItems: async (...args) => { calls.push(['items', ...args]); return items; },
    availableProviders: () => providers,
    pendingUnpacked: rows => rows.filter(item => item.status === 'PENDING' && !item.trackingNumber && String(item.shipmentType).toLowerCase() === 'dropshipping'),
    fulfillmentSessions: sessions,
    store: { get: key => data.get(key), set: (key, value) => data.set(key, value) },
    telegramReply: async (...args) => { replies.push(args); return args; },
    sendShippingLabel: async (...args) => { labels.push(args); return args; },
    sellerTools: { record: (...args) => records.push(args) },
    rememberFulfillment: id => remembered.push(id),
    randomUUID: () => 'session-1',
    delay: async () => {},
    now: () => 1000
  });
  return { handler, sessions, replies, calls, refreshes, labels, records, remembered, data };
}

test('rejects malformed order IDs before calling Jumia', async () => {
  const f = fixture();
  await f.handler(7, 'pack:not-an-id');
  assert.equal(f.calls.length, 0);
  assert.equal(f.sessions.size, 0);
});

test('opens package item selection for eligible pending dropship items', async () => {
  const items = [
    { id: 'item-1', status: 'PENDING', shipmentType: 'dropshipping', shopId: 'shop-1' },
    { id: 'item-2', status: 'PENDING', shipmentType: 'dropshipping', shopId: 'shop-1', trackingNumber: 'already-packed' },
    { id: 'item-3', status: 'SHIPPED', shipmentType: 'dropshipping', shopId: 'shop-1' }
  ];
  const f = fixture({ items });
  await f.handler(7, 'pack:' + orderId);
  const state = f.sessions.get('7');
  assert.equal(state.step, 'selectItems');
  assert.deepEqual(state.eligible.map(item => item.id), ['item-1']);
  assert.deepEqual([...state.selected], ['item-1']);
  assert.equal(f.replies[0][0], 'selection');
});

test('refreshes when no pending unpacked items are eligible', async () => {
  const f = fixture({ items: [{ id: 'item-1', status: 'SHIPPED' }] });
  await f.handler(7, 'pack:' + orderId);
  assert.deepEqual(f.refreshes, [[7, orderId]]);
});

test('expired or mismatched session is rejected without an API write', async () => {
  const f = fixture({ session: {
    id: 'session-1', chat: '7', shopId: undefined, order: orderId, expires: 1,
    step: 'confirmPack', ids: ['item-1']
  } });
  await f.handler(7, 'submitPack:session-1');
  assert.match(f.replies[0][1], /selection expired/i);
  assert.equal(f.calls.length, 0);
});
