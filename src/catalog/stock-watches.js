import { stockWatchTransition } from './stock.js';

export function createStockWatchService({
  store, api, readStock, reply, owner, dashboard, now = () => Date.now(),
  log = () => {}
}) {
  if (!store?.get || !store?.set || typeof api?.variation !== 'function' ||
      typeof readStock !== 'function' || typeof reply !== 'function') {
    throw new TypeError('Stock watch service dependencies are incomplete');
  }

  let nextScan = 0;
  let scanning = false;

  async function watch(chat, sku, threshold) {
    const watches = store.get('stockWatches') || [];
    const rest = watches.filter(entry => entry.sku !== sku);
    if (threshold === 'off') {
      store.set('stockWatches', rest);
      return reply(chat, 'Stock alerts disabled for ' + sku);
    }
    if (!/^\\d{1,6}$/.test(threshold) || rest.length >= 20) {
      return reply(chat, 'Use a threshold from 0 to 999999. Up to 20 SKUs can be watched.');
    }
    const { variation } = await api.variation(sku);
    store.set('stockWatches', [...rest, {
      sku: variation.sellerSku,
      id: variation.id,
      threshold: Number(threshold)
    }]);
    return reply(chat, 'Watching ' + sku + ' at ' + threshold + ' units or below.');
  }

  async function scan() {
    if (scanning || now() < nextScan) return;
    scanning = true;
    nextScan = now() + 300000;
    try {
      const watches = store.get('stockWatches') || [];
      for (const watch of watches) {
        try {
          const actual = await readStock(watch);
          if (actual === undefined) continue;
          const transition = stockWatchTransition(watch, actual);
          if (!transition.changed) continue;
          if (transition.low) {
            await reply(owner, 'Low stock · ' + watch.sku + '\\nGlobal stock: ' + actual + ' units.', dashboard);
          }
          const current = store.get('stockWatches') || [];
          store.set('stockWatches', current.map(entry =>
            entry.sku === watch.sku && entry.id === watch.id && entry.threshold === watch.threshold
              ? { ...entry, alerted: transition.low }
              : entry
          ));
        } catch {
          log('Stock watch check deferred');
        }
      }
    } finally {
      scanning = false;
    }
  }

  return {
    watch,
    scan,
    getState: () => ({ nextScan, scanning })
  };
}
