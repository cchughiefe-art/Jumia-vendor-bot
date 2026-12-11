import test from 'node:test';
import assert from 'node:assert/strict';
import { createSellerAlertConfigurator } from '../src/notifications/seller-alert-configuration.js';

function fixture() {
  const values = new Map(), sent = [], replies = [], progress = [];
  const store = {
    get: key => values.get(key),
    set: (key, value) => values.set(key, value),
    remove: key => values.delete(key),
    transaction: fn => fn()
  };
  const wa = { online: true, async send(message, jid) { sent.push({ message, jid }); } };
  const service = createSellerAlertConfigurator({
    store, wa, vendorProgress: { mark: (...args) => progress.push(args) },
    telegramReply: async (...args) => { replies.push(args); },
    owner: '100', ownerPhone: '2348000000000',
    sellerMembership: user => store.get('sellerMembership:' + user) || []
  });
  return { ...service, store, wa, sent, replies, progress };
}

test('seller alert setup validates international phone digits without sending invalid codes', async () => {
  const h = fixture();
  const result = await h.configureSellerAlerts('100', { id: 'shop-1', name: 'Pilot' }, 'alertSet', '+234 800');
  assert.equal(result.status, 'invalid');
  assert.equal(h.sent.length, 0);
});

test('seller alert verification sends a code and activates the shop only after correct verification', async () => {
  const h = fixture();
  const shop = { id: 'shop-1', name: 'Pilot' };
  const result = await h.configureSellerAlerts('100', shop, 'alertSet', '2348000000000');
  assert.equal(result.status, 'sent');
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].jid, '2348000000000@s.whatsapp.net');
  const challenge = h.store.get('sellerAlert:shop-1').challenge;
  const code = h.sent[0].message.match(/code is (\d{6})/)[1];
  assert.ok(challenge.hash);
  const verified = await h.configureSellerAlerts('100', shop, 'alertVerify', code);
  assert.equal(verified.status, 'verified');
  assert.deepEqual(h.store.get('sellerAlertShops'), ['shop-1']);
  assert.equal(h.store.get('sellerAlert:shop-1').jid, '2348000000000@s.whatsapp.net');
});

test('account-level alert changes propagate to owned shops and update account membership', async () => {
  const h = fixture();
  h.store.set('sellerMembership:100', ['sellerShop:shop-1', 'sellerShop:shop-2']);
  h.store.set('sellerShop:shop-1', { id: 'shop-1', owner: '100', legacy: false });
  h.store.set('sellerShop:shop-2', { id: 'shop-2', owner: '100', legacy: true });
  const result = await h.configureAccountAlerts('100', '100', 'alertSet', '2348000000000');
  assert.equal(result.status, 'sent');
  assert.deepEqual(h.store.get('sellerAlertAccounts'), []);
  const code = h.sent[0].message.match(/code is (\d{6})/)[1];
  const verified = await h.configureAccountAlerts('100', '100', 'alertVerify', code);
  assert.equal(verified.status, 'verified');
  assert.deepEqual(h.store.get('sellerAlertAccounts'), ['100']);
  const off = await h.configureAccountAlerts('100', '100', 'alertSet', 'off');
  assert.equal(off, undefined);
  assert.equal(h.store.get('sellerAlert:account:100'), undefined);
  assert.equal(h.store.get('sellerAlert:shop-1'), undefined);
  assert.equal(h.store.get('sellerAlert:shop-2'), undefined);
  assert.deepEqual(h.store.get('sellerAlertAccounts'), []);
});

test('account-level verification result is reported to vendor progress', async () => {
  const h = fixture();
  const result = await h.configureAccountAlerts('100', '100', 'alertSet', '2348000000000');
  assert.equal(result.status, 'sent');
  assert.deepEqual(h.progress, [['100', 'sent']]);
});
