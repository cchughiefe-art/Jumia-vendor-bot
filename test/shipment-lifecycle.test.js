import test from 'node:test';
import assert from 'node:assert/strict';
import { observeShipment, shipmentStatuses } from '../src/shipments.js';

const shopId = '11111111-1111-1111-1111-111111111111';
const orderId = '22222222-2222-2222-2222-222222222222';
const itemId = '33333333-3333-3333-3333-333333333333';

function fixture() {
  const values = new Map([
    ['sellerShop:' + shopId, { id: shopId, owner: '200', name: 'Test shop' }],
    ['sellerMembership:200', ['sellerShop:' + shopId]]
  ]);
  const telegram = [];
  const store = {
    db: { prepare: () => ({ get: () => undefined, all: () => [] }) },
    get: key => values.get(key),
    set: (key, value) => values.set(key, value),
    transaction: fn => fn(),
    queueOrderReply: (body, tenant, owner, number, billing) => {
      telegram.push({ text: body.text, tenant, owner, number, billing });
      return true;
    },
    queueNotification: () => true
  };
  return { store, telegram, shop: values.get('sellerShop:' + shopId) };
}

function item(status) {
  return { id: itemId, shopId, status, trackingNumber: status === 'PENDING' ? null : 'TRACK-1',
    product: { name: 'Test product', sellerSku: 'TEST-1' }, quantity: 1 };
}

test('an order is tracked through pending, ready, shipped and delivered exactly once per transition', () => {
  const f = fixture();
  const states = ['PENDING', 'READY_TO_SHIP', 'SHIPPED', 'DELIVERED'];
  for (const status of states) observeShipment(f.store, f.shop, orderId, 'ORDER-1', [item(status)]);
  assert.equal(f.telegram.length, 3);
  assert.match(f.telegram[0].text, /Ready to Ship/);
  assert.match(f.telegram[1].text, /Shipped/);
  assert.match(f.telegram[2].text, /Delivered/);
  observeShipment(f.store, f.shop, orderId, 'ORDER-1', [item('DELIVERED')]);
  assert.equal(f.telegram.length, 3, 'rechecking the same final status must not send a duplicate');
  assert.deepEqual(states.map(status => shipmentStatuses[status]), ['Pending', 'Ready to ship', 'Shipped', 'Delivered']);
});

test('an order that fails after ready to ship emits a failed status update', () => {
  const f = fixture();
  observeShipment(f.store, f.shop, orderId, 'ORDER-2', [item('PENDING')]);
  observeShipment(f.store, f.shop, orderId, 'ORDER-2', [item('READY_TO_SHIP')]);
  observeShipment(f.store, f.shop, orderId, 'ORDER-2', [item('FAILED')]);
  assert.equal(f.telegram.length, 2);
  assert.match(f.telegram.at(-1).text, /Delivery failed/);
});
