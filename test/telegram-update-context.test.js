import test from 'node:test';
import assert from 'node:assert/strict';
import { createTelegramUpdateProcessor } from '../src/telegram/update-context.js';

function setup({ flow = false, menuMessageId = 91 } = {}) {
  const calls = [], contexts = [];
  const navigation = {
    follow: (user, action) => { calls.push(['follow', user, action]); return 'tools:home'; },
    enter: (user, action) => { calls.push(['enter', user, action]); return {}; }
  };
  const vendorProgress = { observe: (from, state) => calls.push(['observe', from.id, state]) };
  const sellerTools = { flows: new Map(flow ? [['42', { kind: flow === true ? 'catalogInput' : flow, expires: Date.now() + 60000 }]] : []) };
  const store = { get: key => key === 'telegramMenu:42' ? { messageId: menuMessageId } : undefined };
  const navigationContext = { run: (context, fn) => { contexts.push(context); return fn(); } };
  const processBody = incoming => { calls.push(['body', incoming]); return 'processed'; };
  return { calls, contexts, process: createTelegramUpdateProcessor({ navigation, vendorProgress, sellerTools, store, navigationContext, processBody }) };
}

test('rejects group chats before navigation or progress side effects', async () => {
  const h = setup();
  assert.equal(await h.process({ message: { from: { id: 42 }, chat: { id: -42, type: 'group' }, text: '/start' } }), undefined);
  assert.deepEqual(h.calls, []);
});
test('callback back navigation is resolved before progress and body dispatch', async () => {
  const h = setup();
  const incoming = { callback_query: { id: 'c1', data: 'nav:back:abc', from: { id: 42 }, message: { text: 'Panel', message_id: 12, chat: { id: 42, type: 'private' } } } };
  assert.equal(await h.process(incoming), 'processed');
  assert.deepEqual(h.calls[0], ['follow', '42', 'nav:back:abc']);
  assert.deepEqual(h.calls[1], ['observe', 42, { started: false, demo: false, whatsappStep: undefined }]);
  assert.equal(h.calls[2][2], 'tools:home');
  assert.equal(h.contexts[0].messageId, 12);
  assert.equal(h.calls[3][1].callback_query.data, 'tools:home');
});
test('seller flow text starts the next prompt beneath the user reply', async () => {
  const h = setup({ flow: true, menuMessageId: 91 });
  const incoming = { message: { from: { id: 42 }, chat: { id: 42, type: 'private' }, text: '123456' } };
  await h.process(incoming);
  assert.equal(h.contexts[0].messageId, undefined);
});
test('seller flow photos also start the next prompt beneath the user message', async () => {
  const h = setup({ flow: true, menuMessageId: 91 });
  const incoming = { message: { from: { id: 42 }, chat: { id: 42, type: 'private' }, photo: [{ file_id: 'photo-id' }] } };
  await h.process(incoming);
  assert.equal(h.contexts[0].messageId, undefined);
});
test('button callbacks keep editing the menu message', async () => {
  const h = setup({ flow: true, menuMessageId: 91 });
  const incoming = { callback_query: { id: 'c2', data: 'tools:catalog', from: { id: 42 }, message: { text: 'Panel', message_id: 91, chat: { id: 42, type: 'private' } } } };
  await h.process(incoming);
  assert.equal(h.contexts[0].messageId, 91);
});

test('ordinary form text replies continue editing the active menu', async () => {
  const h = setup({ flow: 'support', menuMessageId: 91 });
  await h.process({ message: { from: { id: 42 }, chat: { id: 42, type: 'private' }, text: 'Please help' } });
  assert.equal(h.contexts[0].messageId, 91);
});

test('start, demo and WhatsApp steps are observed consistently', async () => {
  const h = setup();
  await h.process({ message: { from: { id: 42 }, chat: { id: 42, type: 'private' }, text: '/start payload' } });
  assert.deepEqual(h.calls.find(x => x[0] === 'observe')[2], { started: true, demo: false, whatsappStep: undefined });
  await h.process({ callback_query: { data: 'tools:whatsapp', from: { id: 42 }, message: { chat: { id: 42, type: 'private' } } } });
  assert.equal(h.calls.filter(x => x[0] === 'observe').at(-1)[2].whatsappStep, 'number');
});
test('requires explicit processor dependencies', () => {
  assert.throws(() => createTelegramUpdateProcessor({}), TypeError);
});
