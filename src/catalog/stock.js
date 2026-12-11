export async function readGlobalStock(variant, stockApi) {
  if (!variant || typeof variant.id !== 'string' || typeof variant.sku !== 'string' || !stockApi?.pages) {
    throw new TypeError('A variant id, seller SKU and stock API are required');
  }
  for await (const page of stockApi.pages('/catalog/stock', { productSids: [variant.id], size: 10 }, 'products')) {
    const stock = page.find(item => item.sellerSku === variant.sku && item.id === variant.id);
    if (Number.isInteger(stock?.globalStock) && stock.globalStock >= 0) return stock.globalStock;
  }
  return undefined;
}

export function stockLabel(value) {
  return value === undefined ? 'Global stock: unavailable' : 'Global stock: ' + value + ' units';
}

export function stockWatchTransition(watch, actual) {
  if (!watch || !Number.isInteger(actual) || actual < 0) return { changed: false, low: Boolean(watch?.alerted) };
  const low = actual <= watch.threshold;
  return { changed: low !== Boolean(watch.alerted), low };
}
