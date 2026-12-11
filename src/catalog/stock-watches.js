import { stockWatchTransition } from './stock.js';

export function createStockWatchService({
  store, api, readStock, reply, owner, dashboard, shops = () => [], getApi, readCatalogStock,
  batchSize = 20, lowStockThreshold = 5, now = () => Date.now(), log = () => {}
}) {
  if (!store?.get || !store?.set || typeof api?.variation !== 'function' ||
      typeof readStock !== 'function' || typeof reply !== 'function') {
    throw new TypeError('Stock watch service dependencies are incomplete');
  }

  let nextScan = 0;
  let scanning = false;
  let catalogScanning = false;

  async function watch(chat, sku, threshold) {
    const watches = store.get('stockWatches') || [];
    const rest = watches.filter(entry => entry.sku !== sku);
    if (threshold === 'off') {
      store.set('stockWatches', rest);
      return reply(chat, 'Stock alerts disabled for ' + sku);
    }
    if (!/^\d{1,6}$/.test(threshold)) {
      return reply(chat, 'Use a threshold from 0 to 999999.');
    }
    const { variation } = await api.variation(sku);
    store.set('stockWatches', [...rest, {
      sku: variation.sellerSku,
      id: variation.id,
      threshold: Number(threshold)
    }]);
    return reply(chat, 'Watching ' + sku + ' at ' + threshold + ' units or below.');
  }

  async function scanCatalog() {
    if (catalogScanning || typeof getApi !== 'function' || typeof readCatalogStock !== 'function') return;
    catalogScanning = true;
    try {
    const batchLimit = Math.max(1, Math.min(100, Number(batchSize) || 20));
    let processed = 0;
    const connected = shops().filter(shop => shop && typeof shop.id === 'string' &&
      typeof shop.owner === 'string' && shop.disabled !== true && (shop.legacy || shop.credentialKey));
    const start = connected.length ? (Number(store.get('stockCatalogShopOffset')) || 0) % connected.length : 0;
    const ordered = connected.slice(start).concat(connected.slice(0, start));
    for (let shopIndex = 0; shopIndex < ordered.length; shopIndex++) {
      const shop = ordered[shopIndex];
      if (processed >= batchLimit) break;
      const apiForShop = getApi(shop);
      if (typeof apiForShop?.productsPage !== 'function') continue;
      const cursorKey = 'stockCatalogCursor:' + shop.id;
      let cursor = store.get(cursorKey);
      const completedAt = store.get('stockCatalogCompleted:' + shop.id);
      if (!cursor && completedAt && now() - completedAt < 86400000) continue;
      cursor ||= { token: undefined, index: 0 };
      let page;
      try {
        page = await apiForShop.productsPage(cursor.token ? { token: cursor.token } : {});
      } catch (error) {
        log('Catalogue stock page deferred for shop ' + shop.id);
        continue;
      }
      const products = Array.isArray(page?.products) ? page.products : [];
      if (!products.length) {
        if (page?.nextToken) {
          store.set(cursorKey, { token: page.nextToken, index: 0 });
          continue;
        }
        store.remove?.(cursorKey);
        store.set('stockCatalogCompleted:' + shop.id, now());
        continue;
      }
      const variations = products.flatMap(product => (Array.isArray(product?.variations) ? product.variations : [])
        .filter(variation => typeof variation?.id === 'string' && typeof variation?.sellerSku === 'string' && variation.sellerSku)
        .map(variation => ({ id: variation.id, sku: variation.sellerSku })));
      let index = Math.max(0, Number(cursor.index) || 0);
      while (index < variations.length && processed < batchLimit) {
        const variant = variations[index];
        processed++;
        try {
          const actual = await readCatalogStock(variant, apiForShop);
          if (Number.isInteger(actual) && actual >= 0) {
            const stateKey = 'stockCatalogItem:' + shop.id + ':' + variant.sku;
            const previous = store.get(stateKey) || { alerted: false };
            const transition = stockWatchTransition({ alerted: previous.alerted, threshold: lowStockThreshold }, actual);
            if (transition.changed && transition.low) {
              await reply(shop.owner, 'Low stock · ' + variant.sku + '\nShop: ' + (shop.name || shop.id) +
                '\nGlobal stock: ' + actual + ' units. Threshold: ' + lowStockThreshold + '.');
            }
            store.set(stateKey, { alerted: transition.low, stock: actual, checkedAt: now() });
          }
          index++;
        } catch {
          log('Catalogue stock check deferred for ' + shop.id);
          break;
        }
      }
      if (index < variations.length) {
        store.set(cursorKey, { token: cursor.token, index });
      } else if (page.nextToken) {
        store.set(cursorKey, { token: page.nextToken, index: 0 });
      } else {
        store.remove?.(cursorKey);
        store.set('stockCatalogCompleted:' + shop.id, now());
      }
    }
    if (connected.length) store.set('stockCatalogShopOffset', (start + 1) % connected.length);
    return { processed, shops: connected.length };
    } finally { catalogScanning = false; }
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
            await reply(owner, 'Low stock · ' + watch.sku + '\nGlobal stock: ' + actual + ' units.', dashboard);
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
    scanCatalog,
    getState: () => ({ nextScan, scanning })
  };
}
