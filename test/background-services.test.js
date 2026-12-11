import test from 'node:test';
import assert from 'node:assert/strict';
import { registerBackgroundServices } from '../src/app/background-services.js';

function harness(telegramEnabled, online = true) {
  const jobs = new Map(), successes = [];
  const supervisor = { add: (name, interval, work, options) => jobs.set(name, { interval, work, options }) };
  const calls = [];
  const fn = name => async () => calls.push(name);
  registerBackgroundServices({
    supervisor, intervalMs: 30000, operations: { success: name => successes.push(name) },
    telegramEnabled, wa: { online }, monitor: { checkFeeds: fn('feeds'), scan: fn('scan'), deliver: fn('legacy-alerts') },
    recoverWriteFeeds: fn('write-recovery'), configureTelegramProfile: fn('profile'),
    deliverTelegramReplies: fn('telegram-replies'), deliverTelegramNotices: fn('feed-replies'),
    discardLegacyOrderNotices: fn('discard-legacy'), scanShipmentWatches: fn('shipments'),
    scanSellerAlerts: fn('seller-alerts'), deliverSellerNotifications: fn('seller-delivery'),
    automaticFulfillment: fn('fulfilment'), deliverAdminAlerts: fn('fulfilment-admin'),
    scanStockWatches: fn('stock'), scanStockCatalog: fn('catalog-stock'), sellerToolsTick: fn('seller-tools'),
    deliverOrderPhotos: fn('photos'), checkReliability: fn('reliability'),
    scheduledBackup: fn('backup'), prune: fn('prune')
  });
  return { jobs, calls, successes };
}

test('Telegram mode registers its dedicated workers and excludes legacy polling', async () => {
  const h = harness(true);
  for (const name of ['ownerFeeds','writeRecovery','telegramProfile','telegramReplies','feedReplies','ownerAlerts','orderUpdates','sellerAlerts','sellerDelivery','automaticFulfilment','automaticFulfilmentAdmin','stockWatches','stockCatalogScan','sellerTools','photos','reliability','backup','retention']) {
    assert.ok(h.jobs.has(name), name);
  }
  assert.equal(h.jobs.has('jumia'), false);
  await h.jobs.get('telegramReplies').work();
  assert.deepEqual(h.calls, ['telegram-replies']);
  assert.deepEqual(h.successes, ['telegramReplies']);
  assert.equal(h.jobs.get('telegramProfile').interval, 300000);
  assert.equal(h.jobs.get('stockCatalogScan').interval, 3000);
});

test('legacy mode schedules Jumia scans and skips Telegram-only workers', async () => {
  const h = harness(false);
  assert.ok(h.jobs.has('jumia'));
  assert.equal(h.jobs.has('telegramReplies'), false);
  await h.jobs.get('jumia').work();
  await h.jobs.get('ownerAlerts').work();
  assert.deepEqual(h.calls, ['scan','legacy-alerts']);
});

test('offline WhatsApp skips legacy delivery and photo jobs without blocking workers', async () => {
  const h = harness(false, false);
  await h.jobs.get('ownerAlerts').work();
  await h.jobs.get('photos').work();
  assert.deepEqual(h.calls, []);
  assert.ok(h.jobs.has('reliability'));
  assert.ok(h.jobs.has('backup'));
});
