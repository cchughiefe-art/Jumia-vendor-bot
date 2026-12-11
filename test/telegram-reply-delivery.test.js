import test from 'node:test';
import assert from 'node:assert/strict';
import { createTelegramReplyDelivery } from '../src/telegram/reply-delivery.js';

function fixture(rows = []) {
  const events = [], sent = [];
  let pending = [...rows];
  const store = {
    pendingReplies: () => [...pending],
    replyDone: id => { events.push(['done', id]); pending = pending.filter(row => row.id !== id); },
    orderReplyAuthorized: () => true,
    cancelOrderReply: id => events.push(['cancel', id]),
    replyFailed: (...args) => events.push(['failed', ...args]),
    get: () => undefined,
    set: (...args) => events.push(['set', ...args]),
    transaction: fn => fn(),
    seal: value => value,
    db: { prepare: () => ({ run: (...args) => events.push(['update', ...args]) }) }
  };
  const billing = {
    begin: id => ({ id, allowed: true }),
    finish: item => events.push(['billing-finish', item.id]),
    releaseIfTerminal: id => events.push(['billing-release', id])
  };
  const sellerTools = { billing };
  const worker = createTelegramReplyDelivery({
    store,
    telegram: async (method, body) => { sent.push([method, body]); return { message_id: 77 }; },
    telegramReplyWorkers: { submit: (_tenant, fn) => fn() },
    telegramPanels: { access: () => 'access-v1' },
    operations: { success: name => events.push(['success', name]), fail: (...args) => events.push(['operation-fail', ...args]) },
    failureCode: error => error.message,
    getSellerTools: () => sellerTools,
    scheduleTelegramDashboard: chat => events.push(['refresh', chat])
  });
  return { worker, events, sent, store };
}

test('does nothing when the durable Telegram reply queue is empty', async () => {
  const f = fixture();
  await f.worker();
  assert.deepEqual(f.sent, []);
  assert.deepEqual(f.events, []);
});

test('delivers a queued Telegram reply and settles its billing reservation', async () => {
  const f = fixture([{
    id: 'reply-1', tenant: '12345', attempts: 0,
    body: { chat_id: '12345', text: 'Hello seller' }
  }]);
  await f.worker();
  assert.equal(f.sent.length, 1);
  assert.equal(f.sent[0][0], 'sendMessage');
  assert.equal(f.sent[0][1].text, 'Hello seller');
  assert.ok(f.events.some(event => event[0] === 'done' && event[1] === 'reply-1'));
  assert.ok(f.events.some(event => event[0] === 'billing-finish'));
  assert.ok(f.events.some(event => event[0] === 'success' && event[1] === 'telegramDelivery'));
});

test('discards a queued menu when its access snapshot has changed', async () => {
  const f = fixture([{
    id: 'reply-2', tenant: '12345', attempts: 0,
    body: { chat_id: '12345', text: 'Private menu', _menu: 'root', _menuAccess: 'old-access' }
  }]);
  await f.worker();
  assert.deepEqual(f.sent, []);
  assert.ok(f.events.some(event => event[0] === 'done' && event[1] === 'reply-2'));
});
