import test from 'node:test';
import assert from 'node:assert/strict';
import { createShippingLabelSender } from '../src/telegram/shipping-label.js';

const pdf = Buffer.from('%PDF-1.4\\nshipping label').toString('base64');

test('shipping label sender delivers one PDF document then records and offers the label', async () => {
  const calls = [], records = [], offers = [];
  const send = createShippingLabelSender({
    telegram: async (...args) => calls.push(args),
    record: (...args) => records.push(args),
    offerLabel: async (...args) => offers.push(args)
  });
  const label = { label: pdf, trackingNumber: 'TRACK/123' };
  await send(123, label, 'shop-a');
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'sendDocument');
  const body = calls[0][1];
  assert.equal(body.get('chat_id'), '123');
  assert.equal(body.get('document').type, 'application/pdf');
  assert.equal(body.get('document').name, 'TRACK123-shipping-label.pdf');
  assert.deepEqual(records, [['123', undefined, 'Shipping label downloaded', 'TRACK/123']]);
  assert.deepEqual(offers, [[123, label, 'shop-a']]);
});

test('shipping label sender rejects invalid, missing and oversized labels before delivery', async () => {
  let sent = 0;
  const send = createShippingLabelSender({
    telegram: async () => { sent++; },
    record: () => {},
    offerLabel: async () => {}
  });
  await assert.rejects(send(1, { label: 'not a PDF' }), /did not return a PDF/);
  await assert.rejects(send(1, {}), /Invalid shipping label size/);
  await assert.rejects(send(1, { label: 'A'.repeat(25000001) }), /Invalid shipping label size/);
  assert.equal(sent, 0);
});

test('shipping label sender stops before recording when Telegram delivery fails', async () => {
  let recorded = false;
  const send = createShippingLabelSender({
    telegram: async () => { throw new Error('Telegram unavailable'); },
    record: () => { recorded = true; },
    offerLabel: async () => {}
  });
  await assert.rejects(send(1, { label: pdf }), /Telegram unavailable/);
  assert.equal(recorded, false);
});
