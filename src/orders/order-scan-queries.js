import { apiDate } from '../jumia.js';

export function buildSellerOrderScanQueries(discovery = {}, end = Date.now()) {
  const start = Math.max((discovery.cursor || end - 89 * 86400000) - 120000, end - 89 * 86400000);
  const upgrade = discovery.recoveryVersion !== 4;
  const reconcile = upgrade || !discovery.reconciledAt || end - discovery.reconciledAt >= 300000;
  // Keep createdAt and updatedAt filters in separate requests. The API's
  // default today query is independent of incremental date cursors.
  const queries = [
    { size: 25, sort: 'DESC', status: 'PENDING' },
    { size: 25, sort: 'DESC', status: 'READY_TO_SHIP' },
    { size: 25, sort: 'ASC', updatedAfter: apiDate(start), updatedBefore: apiDate(end) }
  ];
  if (reconcile) {
    queries.unshift({ size: 25, sort: 'DESC', createdAfter: apiDate(end - 7 * 86400000), createdBefore: apiDate(end) });
    if (discovery.cursor) {
      for (const status of ['PENDING', 'READY_TO_SHIP']) {
        queries.push({ size: 25, sort: 'ASC', status, updatedAfter: apiDate(end - 89 * 86400000), updatedBefore: apiDate(end) });
      }
    }
    // On upgrade, reconcile every status, including cancellations, older than
    // the last seven days and already past the saved cursor.
    if (upgrade && discovery.cursor) {
      queries.push({ size: 25, sort: 'ASC', updatedAfter: apiDate(end - 89 * 86400000), updatedBefore: apiDate(end) });
    }
  }
  return { start, upgrade, reconcile, queries };
}
