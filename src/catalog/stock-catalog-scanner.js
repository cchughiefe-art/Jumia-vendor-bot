import { stockWatchTransition } from './stock.js';

export function createStockCatalogScanner({
  store, shops = () => [], getApi, readStock, reply, batchSize = 20,
  lowStockThreshold = 5, now = () => Date.now(), log = () => {}
}) {
  if (!store?.get || !store?.set || typeof getApi !== 'function' ||
      typeof readStock !== 'function' || typeof reply !== 'function') {
    throw new TypeError('Stock catalogue scanner dependencies are incomplete');
  }
  let scanning = false;

  async function scan() {
    if (scanning) return;
    scanning = true;
    try {
      const limit = Math.max(1, Math.min(100, Number(batchSize) || 20));
      let processed = 0;
      const connected = shops().filter(shop => shop && typeof shop.id === 'string' &&
        typeof shop.owner === 'string' && shop.disabled !== true && (shop.legacy || shop.credentialKey));
      const start = connected.length ? (Number(store.get('stockCatalogShopOffset')) || 0) % connected.length : 0;
      const ordered = connected.slice(start).concat(connected.slice(0, start));
      for (const shop of ordered) {
        if (processed >= limit) break;
        let api;
        try { api = getApi(shop); } catch { log('Catalogue stock API unavailable for shop ' + shop.id); continue; }
        if (typeof api?.productsPage !== 'function') continue;
        const cursorKey = 'stockCatalogCursor:' + shop.id;
        let cursor = store.get(cursorKey);
        const completedAt = store.get('stockCatalogCompleted:' + shop.id);
        if (!cursor && completedAt && now() - completedAt < 86400000) continue;
        cursor ||= { token: undefined, index: 0 };
        let page;
        try { page = await api.productsPage(cursor.token ? { token: cursor.token } : {}); }
        catch { log('Catalogue stock page deferred for shop ' + shop.id); continue; }
        const products = Array.isArray(page?.products) ? page.products : [];
        if (!products.length) {
          if (page?.nextToken) store.set(cursorKey, { token: page.nextToken, index: 0 });
          else { store.remove?.(cursorKey); store.set('stockCatalogCompleted:' + shop.id, now()); }
          continue;
        }
        const variations = products.flatMap(product => (Array.isArray(product?.variations) ? product.variations : [])
          .filter(variation => typeof variation?.id === 'string' && typeof variation?.sellerSku === 'string' && variation.sellerSku)
          .map(variation => ({ id: variation.id, sku: variation.sellerSku })));
        let index = Math.max(0, Number(cursor.index) || 0);
        while (index < variations.length && processed < limit) {
          const variant = variations[index];
          processed++;
          try {
            const actual = await readStock(variant, api);
            if (!Number.isInteger(actual) || actual < 0) throw new Error('Global stock is unavailable');
            const key = 'stockCatalogItem:' + shop.id + ':' + variant.sku;
            const previous = store.get(key) || { alerted: false };
            const transition = stockWatchTransition({ alerted: previous.alerted, threshold: lowStockThreshold }, actual);
            if (transition.changed && transition.low) await reply(shop.owner, 'Low stock · ' + variant.sku + '\nShop: ' + (shop.name || shop.id) + '\nGlobal stock: ' + actual + ' units. Threshold: ' + lowStockThreshold + '.');
            store.set(key, { alerted: transition.low, stock: actual, checkedAt: now() });
            index++;
          } catch { log('Catalogue stock check deferred for ' + shop.id); break; }
        }
        if (index < variations.length) store.set(cursorKey, { token: cursor.token, index });
        else if (page.nextToken) store.set(cursorKey, { token: page.nextToken, index: 0 });
        else { store.remove?.(cursorKey); store.set('stockCatalogCompleted:' + shop.id, now()); }
      }
      if (connected.length) store.set('stockCatalogShopOffset', (start + 1) % connected.length);
      return { processed, shops: connected.length };
    } finally { scanning = false; }
  }
  return { scan, getState: () => ({ scanning }) };
}
