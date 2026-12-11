import test from 'node:test';
import assert from 'node:assert/strict';
import { readGlobalStock, stockLabel, stockWatchTransition } from '../src/catalog/stock.js';

test('global stock lookup matches both product id and seller SKU', async () => {
  const calls = [];
  const api = { async *pages(...args) {
    calls.push(args);
    yield [{ id: 'other', sellerSku: 'SKU', globalStock: 99 }, { id: 'p1', sellerSku: 'SKU', globalStock: 7 }];
  }};
  assert.equal(await readGlobalStock({ id: 'p1', sku: 'SKU' }, api), 7);
  assert.deepEqual(calls[0], ['/catalog/stock', { productSids: ['p1'], size: 10 }, 'products']);
});
test('global stock lookup ignores invalid values and returns undefined when absent', async () => {
  const api = { async *pages() { yield [{ id: 'p1', sellerSku: 'SKU', globalStock: -1 }]; }};
  assert.equal(await readGlobalStock({ id: 'p1', sku: 'SKU' }, api), undefined);
  await assert.rejects(readGlobalStock({ id: 'p1' }, api), TypeError);
});
test('stock labels distinguish unavailable from a verified zero', () => {
  assert.equal(stockLabel(undefined), 'Global stock: unavailable');
  assert.equal(stockLabel(0), 'Global stock: 0 units');
});
test('stock watch emits only when crossing its low-stock threshold', () => {
  const watch = { threshold: 5, alerted: false };
  assert.deepEqual(stockWatchTransition(watch, 5), { changed: true, low: true });
  assert.deepEqual(stockWatchTransition({ ...watch, alerted: true }, 3), { changed: false, low: true });
  assert.deepEqual(stockWatchTransition({ ...watch, alerted: true }, 8), { changed: true, low: false });
  assert.deepEqual(stockWatchTransition(watch, undefined), { changed: false, low: false });
});
