export function createSellerOrderDiscovery(dependencies) {
  const {
    store, sellerTools, telegramOwner, sellerBackgroundWorkers, sellerShopApi,
    buildSellerOrderScanQueries, orderMightBelong, orderIdPattern, observeShipment,
    itemMoney, jumiaPhoto, ownerPhone, telegramReply, operations, failureCode,
    deliverSellerNotifications, now = Date.now, logger = console
  } = dependencies;

  if (!store || !sellerTools || !sellerBackgroundWorkers || typeof sellerShopApi !== 'function' ||
      typeof buildSellerOrderScanQueries !== 'function' || typeof deliverSellerNotifications !== 'function') {
    throw new TypeError('Seller order discovery dependencies are incomplete');
  }

  async function scanSellerAlerts() {
    let scanFailed = false;
    for (const user of store.get('sellerAlertAccounts') || []) {
      const setting = store.get('sellerAlert:account:' + user);
      if (!setting?.jid) continue;
      const active = new Set(store.get('sellerAlertShops') || []);
      for (const key of store.get('sellerMembership:' + user) || []) {
        const shop = store.get(key);
        if (shop?.owner !== user) continue;
        const prior = store.get('sellerAlert:' + shop.id);
        if (prior?.jid !== setting.jid) store.set('sellerAlert:' + shop.id, { jid: setting.jid, cursor: setting.cursor, enabledAt: setting.cursor });
        if (!shop.legacy) active.add(shop.id);
      }
      store.set('sellerAlertShops', [...active]);
    }
    await sellerTools.shops(telegramOwner);
    // Discovery is required for every connected shop, even without WhatsApp setup.
    const allShops = store.db.prepare("SELECT k FROM kv WHERE k LIKE 'sellerShop:%'").all()
      .map(row => store.get(row.k)).filter(shop => shop?.owner &&
        (store.get('sellerMembership:' + shop.owner) || []).includes('sellerShop:' + shop.id)).map(shop => shop.id);
    const startIndex = allShops.length ? (store.get('sellerAlertScanOffset') || 0) % allShops.length : 0;
    const ids = [...allShops.slice(startIndex), ...allShops.slice(0, startIndex)].slice(0, 20);
    const scanResults = await Promise.allSettled(ids.map(id => sellerBackgroundWorkers.submit(
      store.get('sellerShop:' + id)?.owner || id, async () => {
        const shop = store.get('sellerShop:' + id);
        const key = 'sellerAlert:' + id;
        const account = store.get('sellerAlert:account:' + shop?.owner);
        const setting = store.get(key) || {};
        const jid = account?.jid || setting.jid ||
          (shop?.legacy && !store.get('legacyAlertsDisabled') ? ownerPhone + '@s.whatsapp.net' : undefined);
        if (!shop) return;
        if (jid && setting.jid !== jid) store.set(key, { ...setting, jid });
        const discoveryKey = 'sellerOrderDiscovery:' + id;
        const discovery = store.get(discoveryKey) || {};
        const diagnosticKey = 'sellerOrderScan:' + id;
        const diagnostic = { attemptedAt: now(), checked: 0, telegramQueued: 0, whatsappQueued: 0, failures: 0 };
        try {
          const client = sellerShopApi(shop);
          const end = now();
          let failed = false;
          const gap = discovery.cursor ? end - discovery.cursor : 0;
          if (gap > 89 * 86400000 && !setting.gapWarned) {
            await telegramReply(shop.owner, shop.name + ': order discovery has a gap older than Jumia’s 89-day recovery window. Reconcile older orders in Vendor Center.');
            store.set(key, { ...setting, gapWarned: true });
          }
          const { reconcile, queries } = buildSellerOrderScanQueries(discovery, end);
          const checkedOrders = new Set();
          for (const query of queries) {
            try {
              for await (const page of client.orders(query)) {
                for (const order of page) {
                  try {
                    if (!orderMightBelong(order, id) || !orderIdPattern.test(order.id) || checkedOrders.has(order.id)) continue;
                    checkedOrders.add(order.id);
                    diagnostic.checked++;
                    const seen = 'sellerAlertSent:' + id + ':' + order.id;
                    const telegramSeen = 'sellerOrderTelegram:' + id + ':' + order.id;
                    const { items } = await client.items(order.id);
                    if (!Array.isArray(items) || !items.length || items.some(item => item.shopId?.toLowerCase() !== id)) {
                      throw new Error('Order items not ready or shop mismatch');
                    }
                    const currentShop = store.get('sellerShop:' + id);
                    if (currentShop?.owner !== shop.owner) throw Error('Shop ownership changed during discovery');
                    sellerTools.autoFulfillment.observe(shop, order, items);
                    const observation = observeShipment(store, shop, order.id, order.number || order.id, items);
                    const statuses = [...new Set(items.map(item => String(item.status || '').toUpperCase().replaceAll('-', '_')).filter(Boolean))];
                    const active = statuses.some(status => ['PENDING', 'READY_TO_SHIP'].includes(status));
                    if (!active || store.get('shipmentEvent:' + id + ':' + order.id + ':' + observation.sequence)?.owner === shop.owner) {
                      store.set(telegramSeen, true);
                      if (jid) store.set(seen, true);
                      continue;
                    }
                    if (store.get(telegramSeen) && (!jid || store.get(seen))) continue;
                    const lines = items.map(item => [item.product?.name || 'Unnamed item', item.product?.variation,
                      item.product?.sellerSku, item.quantity == null ? null : 'Qty ' + item.quantity,
                      itemMoney(item)].filter(Boolean).join(' · '));
                    const heading = statuses.includes('READY_TO_SHIP') && !statuses.includes('PENDING') ? 'Recovered Jumia order' : 'New Jumia order';
                    const text = heading + ' · ' + shop.name + '\nOrder ' + (order.number || order.id) + '\nStatus: ' +
                      (statuses.join(', ') || 'Not provided') + '\n\n' + lines.join('\n');
                    const photos = new Map();
                    for (const item of items) {
                      const photo = jumiaPhoto(item.product?.imageUrl);
                      if (photo) photos.set(item.product?.sellerSku || photo, {
                        photo, caption: [shop.name, item.product?.name, item.product?.sellerSku].filter(Boolean).join(' · ').slice(0, 500)
                      });
                    }
                    store.transaction(() => {
                      if (!store.get(telegramSeen)) {
                        const characters = Array.from(text);
                        for (let offset = 0; offset < characters.length; offset += 1800) {
                          store.queueOrderReply({ chat_id: shop.owner, text: characters.slice(offset, offset + 1800).join('') },
                            id, shop.owner, order.number || order.id, { orderId: order.id, createdAt: order.createdAt });
                        }
                        store.set(telegramSeen, true);
                        diagnostic.telegramQueued++;
                      }
                      const currentDestination = store.get('sellerAlert:account:' + shop.owner)?.jid || store.get(key)?.jid ||
                        (shop.legacy && !store.get('legacyAlertsDisabled') ? ownerPhone + '@s.whatsapp.net' : undefined);
                      if (jid && currentDestination === jid && !store.get(seen)) {
                        store.queueNotification(seen, id, {
                          owner: shop.owner, jid, text, orderNumber: order.number || order.id,
                          billing: { orderId: order.id, createdAt: order.createdAt }, photos: [...photos.values()]
                        });
                        store.set(seen, true);
                        diagnostic.whatsappQueued++;
                      }
                    });
                  } catch (error) {
                    failed = true;
                    scanFailed = true;
                    diagnostic.failures++;
                    diagnostic.code = failureCode(error);
                    if (error?.detail) diagnostic.detail = error.detail;
                    operations.fail('sellerOrderScan', error);
                    logger.error('Connected seller order discovery deferred', failureCode(error), error?.detail || '');
                  }
                }
              }
            } catch (error) {
              failed = true;
              scanFailed = true;
              diagnostic.failures++;
              diagnostic.code = failureCode(error);
              if (error?.detail) diagnostic.detail = error.detail;
              operations.fail('sellerOrderScan', error);
              logger.error('Order alert query deferred', query.createdAfter ? 'created' : query.updatedAfter ? 'updated' : 'status', failureCode(error), error?.detail || '');
            }
          }
          const latest = store.get(key);
          if (!failed) {
            store.set(discoveryKey, {
              cursor: end, startedAt: discovery.startedAt || end,
              reconciledAt: reconcile ? end : discovery.reconciledAt, recoveryVersion: 4
            });
            if (latest?.jid === jid) store.set(key, { ...latest, cursor: end, enabledAt: setting.enabledAt || setting.cursor || end });
          }
        } catch (error) {
          scanFailed = true;
          diagnostic.failures++;
          diagnostic.code = failureCode(error);
          if (error?.detail) diagnostic.detail = error.detail;
          operations.fail('sellerOrderScan', error);
          logger.error('Connected seller order alert scan deferred', failureCode(error), error?.detail || '');
        } finally {
          const prior = store.get(diagnosticKey) || {};
          store.set(diagnosticKey, { ...diagnostic, lastSuccess: diagnostic.failures ? prior.lastSuccess : now() });
          logger.log('Order alert scan:', diagnostic.failures ? 'deferred' : 'complete', 'rows', diagnostic.checked,
            'Telegram queued', diagnostic.telegramQueued, 'WhatsApp queued', diagnostic.whatsappQueued,
            ...(diagnostic.code ? [diagnostic.code] : []));
        }
      }
    )));
    for (const result of scanResults) if (result.status === 'rejected') {
      scanFailed = true;
      operations.fail('sellerOrderScan', result.reason);
    }
    store.set('sellerAlertScanOffset', allShops.length ? (startIndex + ids.length) % allShops.length : 0);
    if (!scanFailed) operations.success('sellerOrderScan');
    if (!allShops.length) logger.error('Order alert discovery has no connected owner shops');
    await deliverSellerNotifications();
  }

  return { scanSellerAlerts };
}
