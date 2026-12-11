import test from 'node:test';
import assert from 'node:assert/strict';
import { createSellerOrderDiscovery } from '../src/notifications/seller-order-discovery.js';

test('seller order discovery refreshes seller shops, records empty scan health and drains notifications', async () => {
  const values = new Map();
  const calls = [];
  const store = {
    get: key => values.get(key),
    set: (key, value) => values.set(key, value),
    db: { prepare: sql => ({ all: () => {
      assert.match(sql, /sellerShop:%/);
      return [];
    } }) }
  };
  const service = createSellerOrderDiscovery({
    store,
    sellerTools: { shops: async user => calls.push(['shops', user]) },
    telegramOwner: '10001',
    sellerBackgroundWorkers: { submit: async (_tenant, fn) => fn() },
    sellerShopApi: () => { throw new Error('must not be called without shops'); },
    buildSellerOrderScanQueries: () => ({ queries: [] }),
    orderMightBelong: () => false,
    orderIdPattern: /./,
    observeShipment: () => ({}),
    itemMoney: () => '',
    jumiaPhoto: () => undefined,
    ownerPhone: '+2348000000000',
    telegramReply: async () => {},
    operations: { success: name => calls.push(['success', name]), fail: (...args) => calls.push(['fail', ...args]) },
    failureCode: error => error.message,
    deliverSellerNotifications: async () => calls.push(['deliver']),
    logger: { log() {}, error() {} },
    now: () => 123456
  });

  await service.scanSellerAlerts();
  assert.deepEqual(calls, [
    ['shops', '10001'],
    ['success', 'sellerOrderScan'],
    ['deliver']
  ]);
  assert.equal(values.get('sellerAlertScanOffset'), 0);
});

test('seller order discovery validates required dependencies', () => {
  assert.throws(() => createSellerOrderDiscovery({}), /dependencies are incomplete/);
});
