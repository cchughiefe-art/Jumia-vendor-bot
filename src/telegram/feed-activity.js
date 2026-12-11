export function createFeedActivity({ store, now = () => Date.now() }) {
  if (!store?.get || !store?.set) throw new TypeError('Feed activity store is required');

  function record(id, status, sku) {
    const history = store.get('telegramFeedActivity') || [];
    const previous = history.find(entry => entry.id === id);
    store.set('telegramFeedActivity', [{
      id, status, sku: sku || previous?.sku, updatedAt: now()
    }, ...history.filter(entry => entry.id !== id)].slice(0, 50));
  }

  function remember(reply, stockUpdate) {
    const id = reply?.match(/Feed: ([a-f0-9-]{36})/i)?.[1];
    if (!id || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) return;
    store.set('telegramLatestFeed', id);
    record(id, 'Submitted', stockUpdate?.variant.sku);
    if (stockUpdate) store.set('stockFeed:' + id, stockUpdate);
    return id;
  }

  return { record, remember };
}
