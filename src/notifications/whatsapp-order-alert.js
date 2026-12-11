export function createWhatsAppOrderAlert({
  wa,
  store,
  api,
  telegramEnabled = false,
  telegramOwner = '',
  ownerPhone = '',
  orderIdPattern,
  jumiaPhoto,
  catalogPhoto,
  itemMoney,
  now = Date.now
} = {}) {
  if (!wa || !store || !api || Object.prototype.toString.call(orderIdPattern) !== '[object RegExp]' ||
      typeof jumiaPhoto !== 'function' || typeof catalogPhoto !== 'function' || typeof itemMoney !== 'function') {
    throw new TypeError('WhatsApp order alert dependencies are required');
  }
  return async function sendWhatsAppNotice(text) {
    if (!wa.online) return;
    const orderId = text.match(/^Order ID: ([a-f0-9-]{36})$/im)?.[1];
    const jid = store.get('sellerAlert:account:' + telegramOwner)?.jid || ownerPhone + '@s.whatsapp.net';
    if (store.get('legacyAlertsDisabled')) return;
    if (!orderId) return wa.send(text, jid);
    let items;
    try { ({ items } = await api.items(orderId)); }
    catch { throw new Error('Jumia order item lookup failed'); }
    if (!Array.isArray(items) || !items.length) throw new Error('Jumia returned no order items');
    if (telegramEnabled && items.every(item => {
      const shop = store.get('sellerShop:' + item.shopId?.toLowerCase());
      return shop?.legacy && shop.owner === telegramOwner &&
        (store.get('sellerMembership:' + telegramOwner) || []).includes('sellerShop:' + shop.id);
    })) return;
    const lines = [];
    const photos = new Map();
    let shopNames = store.get('ownerShopNames') || {};
    if (!shopNames.checkedAt || now() - shopNames.checkedAt > 900000) {
      try {
        const names = {};
        for await (const page of api.pages('/shops', {}, 'shops')) {
          for (const shop of page) if (orderIdPattern.test(shop.id)) names[shop.id.toLowerCase()] = shop.name || shop.id;
        }
        shopNames = { names, checkedAt: now() };
        store.set('ownerShopNames', shopNames);
      } catch {
        // Keep order delivery available while shop names are unavailable.
      }
    }
    for (const item of items) {
      const shopName = shopNames.names?.[item.shopId?.toLowerCase()] || item.shopId || 'Shop unavailable';
      const sku = item.product?.sellerSku;
      let variant = item.product?.variation;
      let photo = jumiaPhoto(item.product?.imageUrl);
      if ((!photo || typeof variant !== 'string') && sku) {
        try {
          const listing = await api.variation(sku);
          photo ||= catalogPhoto(listing.product, listing.variation);
          variant ??= listing.variation.variation;
        } catch {
          // Some historical SKUs are unavailable.
        }
      }
      if (photo) photos.set(sku || photo, { photo, caption: [shopName, item.product?.name, variant, sku].filter(Boolean).join(' · ').slice(0, 500) });
      lines.push([
        'Shop: ' + shopName,
        item.product?.name || 'Product name not provided',
        'Variant: ' + (typeof variant === 'string' && variant.trim() ? variant.trim() : 'Not provided'),
        'Seller SKU: ' + (sku || 'Not provided'),
        'Quantity: ' + (item.quantity ?? 1),
        'Paid price: ' + itemMoney(item)
      ].join('\n'));
    }
    const detailed = (text + '\n\n' + lines.join('\n\n')).slice(0, 1000);
    try {
      const firstPhoto = photos.values().next().value;
      if (firstPhoto) await wa.sendPhoto(firstPhoto.photo, detailed, jid);
      else await wa.send(detailed, jid);
    } catch {
      throw new Error('WhatsApp message send failed');
    }
  };
}
