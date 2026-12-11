import test from 'node:test';
import assert from 'node:assert/strict';
import { createStockCatalogScanner } from '../src/catalog/stock-catalog-scanner.js';

function setup({ batchSize = 1, stock = 2, now = () => Date.now() } = {}) {
  const values = new Map();
  const messages = [];
  const pages = [
    { products: [{ variations: [
      { id: 'v1', sellerSku: 'SKU-1' },
      { id: 'v2', sellerSku: 'SKU-2' }
    ] }], nextToken: 'page-2' },
    { products: [{ variations: [{ id: 'v3', sellerSku: 'SKU-3' }] }] }
  ];
  const api = { variation: async () => ({ variation: { id: 'v', sellerSku: 'SKU' } }) };
  let pageCalls = 0;
  const shopApi = { productsPage: async query => {
    pageCalls++;
    if (query.token === 'page-2') return pages[1];
    return pages[0];
  } };
  const shop = { id: 'shop-1', owner: '123', name: 'Shop One', credentialKey: 'credential' };
  const service = createStockCatalogScanner({
    store: {
      get: key => values.get(key),
      set: (key, value) => values.set(key, value),
      remove: key => values.delete(key)
    },
    shops: () => [shop],
    getApi: () => shopApi,
    readStock: async () => stock,
    batchSize,
    now,
    reply: async (...args) => messages.push(args),
  });
  return { service, values, messages, getPageCalls: () => pageCalls };
}

test('catalogue stock scan resumes from its persisted variation cursor', async () => {
  const { service, values, messages } = setup({ batchSize: 1 });
  const first = await service.scan();
  assert.equal(first.processed, 1);
  assert.deepEqual(values.get('stockCatalogCursor:shop-1'), { token: undefined, index: 1 });
  assert.equal(messages.length, 1);
  const second = await service.scan();
  assert.equal(second.processed, 1);
  assert.deepEqual(values.get('stockCatalogCursor:shop-1'), { token: 'page-2', index: 0 });
  assert.equal(messages.length, 2);
});

test('catalogue stock scan reaches the final page and records completion', async () => {
  const { service, values } = setup({ batchSize: 2, stock: 20 });
  await service.scan();
  const result = await service.scan();
  assert.equal(result.processed, 1);
  assert.equal(values.has('stockCatalogCursor:shop-1'), false);
  assert.equal(typeof values.get('stockCatalogCompleted:shop-1'), 'number');
});

test('catalogue stock scan reports low stock once per SKU transition', async () => {
  const { service, messages } = setup({ batchSize: 1, stock: 2 });
  await service.scan();
  await service.scan();
  await service.scan();
  await service.scan();
  assert.equal(messages.length, 3);
});

test('completed catalogue waits until the next 24-hour cycle', async () => {
  const { service, getPageCalls, values } = setup({ batchSize: 2, stock: 20 });
  await service.scan();
  await service.scan();
  const completedAt = values.get('stockCatalogCompleted:shop-1');
  assert.equal(typeof completedAt, 'number');
  const callsBefore = getPageCalls();
  await service.scan();
  assert.equal(getPageCalls(), callsBefore);
  assert.equal(values.get('stockCatalogCompleted:shop-1'), completedAt);
});

test('failed stock lookup keeps the current SKU cursor for retry', async () => {
  const values = new Map();
  let attempts = 0;
  const shop = { id: 'shop-1', owner: '123', credentialKey: 'credential' };
  const service = createStockCatalogScanner({
    store: {
      get: key => values.get(key),
      set: (key, value) => values.set(key, value),
      remove: key => values.delete(key)
    },
    shops: () => [shop],
    getApi: () => ({ productsPage: async () => ({ products: [{ variations: [
      { id: 'v1', sellerSku: 'SKU-1' }
    ] }] }) }),
    readStock: async () => {
      attempts++;
      if (attempts === 1) throw new Error('temporary');
      return 10;
    },
    batchSize: 1,
    reply: async () => {}
  });
  await service.scan();
  assert.deepEqual(values.get('stockCatalogCursor:shop-1'), { token: undefined, index: 0 });
  await service.scan();
  assert.equal(values.has('stockCatalogCursor:shop-1'), false);
  assert.equal(attempts, 2);
});

test('completed catalogue scan becomes eligible again after 24 hours', async () => {
  let clock = 1000000;
  const { service, getPageCalls, values } = setup({
    batchSize: 2,
    stock: 20,
    now: () => clock
  });
  await service.scan();
  await service.scan();
  const callsAtCompletion = getPageCalls();
  clock += 86400000 - 1;
  await service.scan();
  assert.equal(getPageCalls(), callsAtCompletion);
  clock += 1;
  await service.scan();
  assert.equal(getPageCalls(), callsAtCompletion + 1);
  assert.deepEqual(values.get('stockCatalogCursor:shop-1'), { token: 'page-2', index: 0 });
});

test('unavailable global stock does not advance the SKU cursor', async () => {
  const values = new Map();
  const shop = { id: 'shop-1', owner: '123', credentialKey: 'credential' };
  const service = createStockCatalogScanner({
    store: {
      get: key => values.get(key),
      set: (key, value) => values.set(key, value),
      remove: key => values.delete(key)
    },
    shops: () => [shop],
    getApi: () => ({ productsPage: async () => ({ products: [{ variations: [
      { id: 'v1', sellerSku: 'SKU-1' }
    ] }] }) }),
    readStock: async () => undefined,
    batchSize: 1,
    reply: async () => {}
  });
  await service.scan();
  assert.deepEqual(values.get('stockCatalogCursor:shop-1'), { token: undefined, index: 0 });
  assert.equal(values.has('stockCatalogItem:shop-1:SKU-1'), false);
});
