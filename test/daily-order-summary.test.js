import test from 'node:test';
import assert from 'node:assert/strict';
import { createDailyOrderSummary, lagosDayWindow, summarizeDailyOrders } from '../src/notifications/daily-order-summary.js';

test('Lagos daily window uses local midnight and ends at local day close', () => {
  const window = lagosDayWindow(Date.parse('2026-12-14T12:00:00.000Z'));
  assert.equal(window.date, '2026-12-14');
  assert.equal(window.hour, 13);
  assert.equal(new Date(window.start).toISOString(), '2026-12-13T23:00:00.000Z');
  assert.equal(new Date(window.end).toISOString(), '2026-12-14T22:59:59.000Z');
});

test('daily totals count unique orders and separate shipped from ready to ship', () => {
  const totals = summarizeDailyOrders([
    { id: '1', status: 'SHIPPED' },
    { id: '1', status: 'SHIPPED' },
    { id: '2', status: 'READY_TO_SHIP' },
    { id: '3', status: 'PENDING' },
    { id: '4', status: 'MIXED', itemStatuses: ['PENDING', 'SHIPPED'] },
    { id: '5', status: 'MIXED', itemStatuses: ['READY_TO_SHIP', 'PENDING'] }
  ]);
  assert.deepEqual(totals, { total: 5, shipped: 2, readyToShip: 2 });
});

test('daily report queries each shop for the Lagos calendar day and queues once', async () => {
  const values = new Map([
    ['sellerShop:shop-1', { id: 'shop-1', owner: 'owner-1', name: 'Glorious Emporium' }],
    ['sellerMembership:owner-1', ['sellerShop:shop-1']]
  ]);
  const store = {
    db: { prepare: () => ({ all: () => [{ k: 'sellerShop:shop-1' }] }) },
    get: key => values.get(key),
    set: (key, value) => values.set(key, value)
  };
  const queries = [];
  const messages = [];
  const items = [
    { id: 'o1', shopId: 'shop-1', status: 'SHIPPED' },
    { id: 'o2', shopId: 'shop-1', status: 'READY_TO_SHIP' },
    { id: 'o3', shopId: 'shop-1', status: 'PENDING' }
  ];
  const service = createDailyOrderSummary({
    store,
    now: () => Date.parse('2026-12-14T19:15:00.000Z'),
    sellerShopApi: () => ({
      async *orders(query) { queries.push(query); yield [
        { id: 'o1', shopId: 'shop-1', status: 'SHIPPED' },
        { id: 'o2', shopId: 'shop-1', status: 'READY_TO_SHIP' },
        { id: 'o3', shopId: 'shop-1', status: 'PENDING' },
        { id: 'o3', shopId: 'shop-1', status: 'PENDING' }
      ]; },
      async items(id) { return { items: items.filter(item => item.id === id) }; }
    }),
    telegramReply: async (owner, message) => messages.push({ owner, message })
  });
  await service.sendDailyOrderSummary();
  await service.sendDailyOrderSummary();
  assert.equal(queries.length, 1);
  assert.equal(queries[0].createdAfter, '2026-12-13 23:00:00');
  assert.equal(queries[0].createdBefore, '2026-12-14 22:59:59');
  assert.equal(messages.length, 1);
  assert.equal(messages[0].owner, 'owner-1');
  assert.match(messages[0].message, /Total orders: 3/);
  assert.match(messages[0].message, /Shipped orders: 1/);
  assert.match(messages[0].message, /Ready to Ship orders: 1/);
  assert.equal(values.get('dailyOrderSummary:shop-1').date, '2026-12-14');
});

test('daily report does not send outside the configured 8 PM WAT window', async () => {
  let calls = 0;
  const service = createDailyOrderSummary({
    store: { db: { prepare: () => ({ all: () => [] }) }, get: () => undefined, set() {} },
    sellerShopApi: () => { throw Error('should not be called'); },
    telegramReply: async () => { calls++; },
    now: () => Date.parse('2026-12-14T18:59:00.000Z')
  });
  await service.sendDailyOrderSummary();
  assert.equal(calls, 0);
});
