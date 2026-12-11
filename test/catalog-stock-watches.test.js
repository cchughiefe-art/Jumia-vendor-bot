import test from 'node:test';
import assert from 'node:assert/strict';
import { createStockWatchService } from '../src/catalog/stock-watches.js';

function harness({ watches = [], stock = 0, now = () => 1000 } = {}) {
  const values = new Map([['stockWatches', watches]]);
  const messages = [];
  const store = {
    get: key => values.get(key),
    set: (key, value) => values.set(key, value)
  };
  const service = createStockWatchService({
    store,
    api: { async variation(sku) { return { variation: { sellerSku: sku, id: 'v1' } }; } },
    readStock: async () => stock,
    reply: async (...args) => messages.push(args),
    owner: '123',
    dashboard: [['Dashboard']],
    now
  });
  return { service, values, messages };
}

test('watch registration replaces the same SKU and persists the verified variation identity', async () => {
  const { service, values, messages } = harness({ watches: [{ sku: 'SKU', id: 'old', threshold: 2 }] });
  await service.watch('123', 'SKU', '5');
  assert.deepEqual(values.get('stockWatches'), [{ sku: 'SKU', id: 'v1', threshold: 5 }]);
  assert.match(messages[0][1], /Watching SKU at 5/);
});

test('watch registration rejects malformed thresholds without contacting Jumia', async () => {
  const { service, messages, values } = harness();
  await service.watch('123', 'SKU', '-1');
  assert.match(messages[0][1], /threshold from 0 to 999999/);
  assert.deepEqual(values.get('stockWatches'), []);
});

test('watch registration validates thresholds and enforces the twenty-SKU limit', async () => {
  const full = Array.from({ length: 20 }, (_, i) => ({ sku: 'S' + i, id: 'v' + i, threshold: 1 }));
  const { service, messages, values } = harness({ watches: full });
  await service.watch('123', 'NEW', '1');
  assert.match(messages[0][1], /Up to 20 SKUs/);
  assert.equal(values.get('stockWatches').length, 20);
});

test('turning a watch off removes only the selected SKU', async () => {
  const { service, values } = harness({ watches: [
    { sku: 'A', id: 'a', threshold: 1 }, { sku: 'B', id: 'b', threshold: 2 }
  ] });
  await service.watch('123', 'A', 'off');
  assert.deepEqual(values.get('stockWatches'), [{ sku: 'B', id: 'b', threshold: 2 }]);
});

test('scan alerts only on low-stock transition and observes the five-minute interval', async () => {
  let clock = 1000;
  const { service, values, messages } = harness({
    watches: [{ sku: 'SKU', id: 'v1', threshold: 5, alerted: false }],
    stock: 4,
    now: () => clock
  });
  await service.scan();
  assert.equal(messages.length, 1);
  assert.match(messages[0][1], /Low stock/);
  assert.equal(values.get('stockWatches')[0].alerted, true);
  await service.scan();
  assert.equal(messages.length, 1);
  clock += 300000;
  await service.scan();
  assert.equal(messages.length, 1);
});

test('scan does not alert for unavailable stock and continues after a failed watch', async () => {
  const values = new Map([['stockWatches', [
    { sku: 'BAD', id: 'bad', threshold: 1 },
    { sku: 'GOOD', id: 'good', threshold: 5 }
  ]]]);
  const messages = [], logs = [];
  const service = createStockWatchService({
    store: { get: key => values.get(key), set: (key, value) => values.set(key, value) },
    api: { async variation() { throw new Error('not used'); } },
    readStock: async watch => { if (watch.sku === 'BAD') throw new Error('temporary'); return undefined; },
    reply: async (...args) => messages.push(args),
    owner: '123', dashboard: [], log: message => logs.push(message), now: () => 1000
  });
  await service.scan();
  assert.deepEqual(messages, []);
  assert.deepEqual(logs, ['Stock watch check deferred']);
});
