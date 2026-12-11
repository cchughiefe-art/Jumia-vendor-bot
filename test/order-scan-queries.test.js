import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSellerOrderScanQueries } from '../src/orders/order-scan-queries.js';
import { apiDate } from '../src/jumia.js';

const day = 86400000;
const end = Date.UTC(2026, 11, 11, 8);

test('new shop scans pending, ready-to-ship, and incremental updates plus recent creation reconciliation', () => {
  const plan = buildSellerOrderScanQueries({}, end);
  assert.equal(plan.upgrade, true);
  assert.equal(plan.reconcile, true);
  assert.equal(plan.queries.length, 4);
  assert.deepEqual(plan.queries[0], { size: 25, sort: 'DESC', createdAfter: apiDate(end - 7 * day), createdBefore: apiDate(end) });
  assert.deepEqual(plan.queries.slice(1).map(query => query.status || 'incremental'), ['PENDING', 'READY_TO_SHIP', 'incremental']);
});

test('upgraded shop with a cursor performs full recovery across all statuses', () => {
  const discovery = { cursor: end - day, recoveryVersion: 3, reconciledAt: end - 1000 };
  const plan = buildSellerOrderScanQueries(discovery, end);
  assert.equal(plan.upgrade, true);
  assert.equal(plan.reconcile, true);
  assert.equal(plan.queries.length, 7);
  assert.ok(plan.queries.some(query => !query.status && query.updatedAfter === apiDate(end - 89 * day)));
  assert.equal(plan.queries.filter(query => query.status === 'PENDING').length, 2);
  assert.equal(plan.queries.filter(query => query.status === 'READY_TO_SHIP').length, 2);
});

test('current shop reconciles every five minutes and otherwise only runs its regular status and cursor queries', () => {
  const discovery = { cursor: end - day, recoveryVersion: 4, reconciledAt: end - 60000 };
  const plan = buildSellerOrderScanQueries(discovery, end);
  assert.equal(plan.upgrade, false);
  assert.equal(plan.reconcile, false);
  assert.equal(plan.queries.length, 3);
  assert.deepEqual(plan.queries.map(query => query.status || 'incremental'), ['PENDING', 'READY_TO_SHIP', 'incremental']);
  const due = buildSellerOrderScanQueries({ ...discovery, reconciledAt: end - 5 * 60 * 1000 }, end);
  assert.equal(due.reconcile, true);
  assert.equal(due.queries.length, 6);
});
