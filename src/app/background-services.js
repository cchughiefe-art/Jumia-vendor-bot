// Owns recurring job registration. Business behavior is injected as callbacks.
export function registerBackgroundServices({
  supervisor, intervalMs, operations, telegramEnabled, wa,
  monitor, recoverWriteFeeds, configureTelegramProfile,
  deliverTelegramReplies, deliverTelegramNotices, discardLegacyOrderNotices,
  scanShipmentWatches, scanSellerAlerts, deliverSellerNotifications, scanStockCatalog,
  automaticFulfillment, deliverAdminAlerts, scanStockWatches, sellerToolsTick,
  deliverOrderPhotos, checkReliability, scheduledBackup, dailyOrderSummary, prune
}) {
  const service = (name, work) => supervisor.add(name, intervalMs, async () => {
    await work();
    operations.success(name);
  }, { timeoutMs: 900000 });

  service('ownerFeeds', () => monitor.checkFeeds());
  service('writeRecovery', recoverWriteFeeds);
  if (telegramEnabled) {
    supervisor.add('telegramProfile', 300000, configureTelegramProfile);
    service('telegramReplies', deliverTelegramReplies);
    service('feedReplies', deliverTelegramNotices);
    service('ownerAlerts', async () => { if (wa.online) await discardLegacyOrderNotices(); });
    service('orderUpdates', scanShipmentWatches);
    service('sellerAlerts', scanSellerAlerts);
    if (dailyOrderSummary) supervisor.add('dailyOrderSummary', 60000, dailyOrderSummary, { timeoutMs: 900000 });
    service('sellerDelivery', deliverSellerNotifications);
    service('automaticFulfilment', automaticFulfillment);
    service('automaticFulfilmentAdmin', deliverAdminAlerts);
    service('stockWatches', scanStockWatches);
    supervisor.add('stockCatalogScan', 3000, scanStockCatalog, { timeoutMs: 900000 });
    service('sellerTools', sellerToolsTick);
  } else {
    service('jumia', () => monitor.scan());
    service('ownerAlerts', async () => { if (wa.online) await monitor.deliver(); });
  }
  service('photos', async () => { if (wa.online) await deliverOrderPhotos(); });
  supervisor.add('reliability', 30000, checkReliability, { timeoutMs: 300000 });
  supervisor.add('backup', 3600000, scheduledBackup, { timeoutMs: 300000 });
  supervisor.add('retention', 86400000, prune);
}
