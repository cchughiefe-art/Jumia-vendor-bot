export function jumiaPhoto(value) {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port &&
        /^(?:[a-z]{2}\.jumia\.is|vendorcenter\.jumia\.com)$/i.test(url.hostname)) return url.href;
  } catch {
    // Missing or malformed listing photo.
  }
  return undefined;
}

export function catalogPhoto(product, variant) {
  for (const entry of [variant, product]) {
    const images = Array.isArray(entry?.images) ? entry.images : [];
    for (const image of [...images.filter(image => image?.primary), ...images]) {
      const url = jumiaPhoto(image?.url);
      if (url) return url;
    }
  }
  return undefined;
}

export function money(amount) {
  return amount?.currency && amount.value != null ? amount.currency + ' ' + amount.value : 'Not provided';
}

export function itemMoney(item = {}) {
  const local = item.paidPriceLocal;
  const amount = local ?? item.paidPrice;
  if (typeof amount === 'number' && Number.isFinite(amount)) {
    const currency = local != null ? item.country?.currencyCode : undefined;
    return (currency || 'Currency not provided') + ' ' + amount;
  }
  return money(amount);
}
