import test from 'node:test';
import assert from 'node:assert/strict';
import { createFulfillmentUi } from '../src/orders/fulfillment-ui.js';

const valid = '11111111-1111-1111-1111-111111111111';
const pattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function fixture(values = {}) {
  const data = new Map(Object.entries(values));
  const replies = [];
  const store = { get: key => data.get(key) };
  const button = (text, callback_data) => ({ text, callback_data });
  const ui = createFulfillmentUi({
    store, orderIdPattern: pattern,
    pendingOrders: async chat => ({ pending: chat }),
    telegramReply: async (...args) => { replies.push(args); return args; },
    orderButton: button
  });
  return { ui, replies };
}

test('resume fulfillment lists unique valid recent and legacy order IDs', async () => {
  const { ui, replies } = fixture({
    telegramFulfillmentOrders: [valid, valid, 'bad'],
    telegramFulfillmentOrder: valid
  });
  await ui.resumeFulfillment(42);
  assert.equal(replies.length, 1);
  assert.equal(replies[0][1], 'Recent fulfillment orders. Tap one to refresh its status from Jumia.');
  assert.deepEqual(replies[0][2], [{ text: 'Order ' + valid, callback_data: 'order:' + valid }]);
});

test('resume falls back to pending orders when there are no valid saved orders', async () => {
  const { ui } = fixture({ telegramFulfillmentOrders: ['bad'] });
  assert.deepEqual(await ui.resumeFulfillment(7), { pending: 7 });
});

test('package selection shows selected state, provider action and cancel', async () => {
  const { ui, replies } = fixture();
  const state = {
    id: 'session', order: valid,
    eligible: [
      { id: 'item-1', product: { name: 'Shoes', variation: 'Blue', sellerSku: 'S-1' } },
      { id: 'item-2', product: { name: 'Bag' } }
    ],
    selected: new Set(['item-1'])
  };
  await ui.showPackageSelection(9, state);
  assert.equal(replies[0][1], '1 of 2 items selected for this package. Tap an item to include or remove it.');
  assert.deepEqual(replies[0][2], [
    { text: '✓ Shoes · Blue · S-1', callback_data: 'toggleItem:session:0' },
    { text: '○ Bag', callback_data: 'toggleItem:session:1' },
    { text: 'Choose drop-off centre', callback_data: 'chooseProvider:session' },
    { text: 'Cancel', callback_data: 'order:' + valid }
  ]);
});

test('package selection omits provider action when nothing is selected', async () => {
  const { ui, replies } = fixture();
  await ui.showPackageSelection(9, { id: 'session', order: valid, eligible: [], selected: new Set() });
  assert.equal(replies[0][2].length, 1);
  assert.equal(replies[0][2][0].callback_data, 'order:' + valid);
});

test('remember fulfillment keeps newest unique orders and caps history at 50', () => {
  const initial = Array.from({ length: 50 }, (_, index) =>
    'aaaaaaaa-aaaa-4aaa-8aaa-' + String(index).padStart(12, '0'));
  const { ui } = fixture({ telegramFulfillmentOrders: initial });
  ui.rememberFulfillment(valid);
  const { ui: freshUi } = fixture({ telegramFulfillmentOrders: initial });
  freshUi.rememberFulfillment(valid);
  const data = new Map([['telegramFulfillmentOrders', initial]]);
  const calls = [];
  const service = createFulfillmentUi({
    store: { get: key => data.get(key), set: (key, value) => { calls.push([key, value]); data.set(key, value); } },
    orderIdPattern: pattern, pendingOrders: async () => {}, telegramReply: async () => {},
    orderButton: (text, callback_data) => ({ text, callback_data })
  });
  service.rememberFulfillment(valid);
  assert.equal(calls[0][1].length, 50);
  assert.equal(calls[0][1][0], valid);
  assert.equal(new Set(calls[0][1]).size, 50);
});
