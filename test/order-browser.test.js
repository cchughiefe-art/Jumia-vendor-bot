import test from 'node:test';
import assert from 'node:assert/strict';
import { createOrderBrowser } from '../src/orders/order-browser.js';

const id = '11111111-1111-1111-1111-111111111111';
const pattern = /^[a-f0-9-]{36}$/i;
function fixture({ orders = [], items = [] } = {}) {
  const replies = [], images = [], calls = [], deleted = [];
  const api = {
    async *orders(query) { calls.push(query); yield orders; },
    async items(orderId) { calls.push(orderId); return { items, orderNumber: 'ORDER-1' }; }
  };
  const service = createOrderBrowser({
    api, apiDate: value => new Date(value).toISOString(), orderIdPattern: pattern,
    orderButton: (text, data) => [{ text, callback_data: data }],
    telegramReply: async (...args) => replies.push(args),
    sendOrderImages: async (...args) => images.push(args),
    itemMoney: item => 'NGN ' + item.price,
    pendingUnpacked: rows => rows.filter(item => item.status === 'PENDING' && !item.trackingNumber),
    fulfillmentSessions: { delete: value => deleted.push(value) },
    now: () => Date.UTC(2026, 11, 11)
  });
  return { ...service, replies, images, calls, deleted };
}

test('pending order browser requests the last seven days and builds paginated results', async () => {
  const orders = Array.from({ length: 12 }, (_, i) => ({ id: i === 0 ? id : String(i).padStart(8, '0') + '-1111-1111-1111-111111111111', number: 'N-' + i }));
  const h = fixture({ orders });
  await h.pendingOrders('100');
  assert.equal(h.calls[0].status, 'PENDING');
  assert.equal(h.calls[0].size, 50);
  assert.match(h.calls[0].createdAfter, /2026-12-04/);
  assert.equal(h.replies[0][1], 'Pending orders · last 7 days\nTap an order to open it.');
  assert.ok(h.replies[0][2].some(row => row.some(button => button.callback_data === 'orders:page:PENDING:10')));
  assert.ok(h.replies[0][2].some(row => row.some(button => button.callback_data === 'orders:search')));
});

test('order browser filters exact order number and status label', async () => {
  const h = fixture({ orders: [{ id, number: 'ABC-123' }, { id: '22222222-2222-2222-2222-222222222222', number: 'OTHER' }] });
  await h.pendingOrders('100', 'READY_TO_SHIP', 0, 'ABC-123');
  assert.equal(h.replies[0][1], 'Order search · last 7 days\nTap an order to open it.');
  assert.equal(h.replies[0][2].length, 1);
  assert.equal(h.replies[0][2][0][0].callback_data, 'order:' + id);
});

test('order detail displays item data, sends images, and exposes only eligible fulfillment actions', async () => {
  const h = fixture({ items: [
    { id: 'item-1', status: 'PENDING', quantity: 2, product: { name: 'Glass cup', variation: 'Blue', sellerSku: 'GLASS-1' }, price: 500 },
    { id: 'item-2', status: 'READY_TO_SHIP', trackingNumber: 'TRACK-1', product: { name: 'Plate' }, price: 700 }
  ] });
  await h.showPendingOrder('100', id);
  assert.equal(h.images.length, 1);
  assert.deepEqual(h.deleted, ['100']);
  const message = h.replies[0][1];
  assert.match(message, /ORDER-1/);
  assert.match(message, /Glass cup · Blue · GLASS-1 · PENDING · Qty 2 · NGN 500/);
  const callbacks = h.replies[0][2].flat().map(button => button.callback_data);
  assert.ok(callbacks.includes('pack:' + id));
  assert.ok(callbacks.includes('label:' + id));
  assert.ok(!callbacks.includes('ready:' + id));
});

test('invalid order IDs do not trigger Jumia requests', async () => {
  const h = fixture();
  await h.showPendingOrder('100', 'not-an-order-id');
  assert.equal(h.calls.length, 0);
  assert.equal(h.replies.length, 0);
});
