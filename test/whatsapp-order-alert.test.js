import test from 'node:test';
import assert from 'node:assert/strict';
import { createWhatsAppOrderAlert } from '../src/notifications/whatsapp-order-alert.js';

const orderId = '11111111-1111-1111-1111-111111111111';
function fixture({ items = [], telegramEnabled = false, online = true } = {}) {
  const values = new Map(), sent = [], apiCalls = [];
  const store = {
    get: key => values.get(key),
    set: (key, value) => values.set(key, value)
  };
  const wa = {
    online,
    async send(...args) { sent.push({ type: 'text', args }); },
    async sendPhoto(...args) { sent.push({ type: 'photo', args }); }
  };
  const api = {
    async items(id) { apiCalls.push(['items', id]); return { items }; },
    async *pages(...args) { apiCalls.push(['pages', ...args]); yield [{ id: '22222222-2222-2222-2222-222222222222', name: 'Pilot shop' }]; },
    async variation(sku) { apiCalls.push(['variation', sku]); return { product: {}, variation: { variation: 'Blue' } }; }
  };
  const send = createWhatsAppOrderAlert({
    wa, store, api, telegramEnabled, telegramOwner: '100', ownerPhone: '2348000000000',
    orderIdPattern: /^[a-f0-9-]{36}$/i,
    jumiaPhoto: value => typeof value === 'string' && value.startsWith('https://ng.jumia.is/') ? value : undefined,
    catalogPhoto: () => undefined,
    itemMoney: item => 'NGN ' + item.paidPriceLocal,
    now: () => 1000000
  });
  return { send, store, sent, apiCalls, values };
}
const sampleItem = (extra = {}) => ({
  shopId: '22222222-2222-2222-2222-222222222222',
  quantity: 2, paidPriceLocal: 3500,
  product: { name: 'Glass cup', variation: 'Blue', sellerSku: 'GLASS-1', imageUrl: 'https://ng.jumia.is/glass.jpg' },
  ...extra
});

test('non-order notices use one text message and respect the legacy alert switch', async () => {
  const h = fixture();
  await h.send('A simple notice');
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].type, 'text');
  assert.equal(h.sent[0].args[0], 'A simple notice');
  h.store.set('legacyAlertsDisabled', true);
  await h.send('This is disabled');
  assert.equal(h.sent.length, 1);
});
test('order alert sends one detailed image message with the existing shop and price details', async () => {
  const h = fixture({ items: [sampleItem()] });
  await h.send('New Jumia order\nOrder ID: ' + orderId);
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].type, 'photo');
  assert.equal(h.sent[0].args[0], 'https://ng.jumia.is/glass.jpg');
  assert.match(h.sent[0].args[1], /Pilot shop/);
  assert.match(h.sent[0].args[1], /Glass cup/);
  assert.match(h.sent[0].args[1], /Paid price: NGN 3500/);
  assert.equal(h.sent[0].args[2], '2348000000000@s.whatsapp.net');
});
test('order alert falls back to one text message when there is no approved photo', async () => {
  const h = fixture({ items: [sampleItem({ product: { name: 'Glass cup', sellerSku: 'GLASS-1' } })] });
  await h.send('New Jumia order\nOrder ID: ' + orderId);
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].type, 'text');
});
test('Telegram-managed legacy shops do not receive duplicate WhatsApp order alerts', async () => {
  const h = fixture({ items: [sampleItem()], telegramEnabled: true });
  h.store.set('sellerShop:22222222-2222-2222-2222-222222222222', { id: '22222222-2222-2222-2222-222222222222', owner: '100', legacy: true });
  h.store.set('sellerMembership:100', ['sellerShop:22222222-2222-2222-2222-222222222222']);
  await h.send('New Jumia order\nOrder ID: ' + orderId);
  assert.equal(h.sent.length, 0);
});
test('offline WhatsApp does not attempt to send', async () => {
  const h = fixture({ online: false });
  await h.send('A notice');
  assert.equal(h.sent.length, 0);
});
