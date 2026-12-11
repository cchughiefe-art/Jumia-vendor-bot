import test from 'node:test';
import assert from 'node:assert/strict';
import { publishTelegramProfile, telegramProfile } from '../src/telegram/profile.js';

test('Telegram profile is published, read back in both language slots and recorded', async () => {
  const values = new Map(), calls = [];
  const store = { get: key => values.get(key), set: (key, value) => values.set(key, value) };
  const telegram = async (method, body) => {
    calls.push({ method, body });
    if (method === 'getMyDescription') return { description: telegramProfile.description };
    if (method === 'getMyShortDescription') return { short_description: telegramProfile.short_description };
    return true;
  };
  assert.equal(await publishTelegramProfile({ telegram, store }), true);
  assert.equal(calls.length, 8);
  assert.ok(values.get('telegramProfilePublished')?.hash);
  assert.equal(await publishTelegramProfile({ telegram, store }), false);
  assert.equal(calls.length, 8);
});

test('Telegram profile publication fails safely when readback does not match', async () => {
  const values = new Map();
  const store = { get: key => values.get(key), set: (key, value) => values.set(key, value) };
  const telegram = async method => method === 'getMyDescription'
    ? { description: 'unexpected' }
    : method === 'getMyShortDescription' ? { short_description: telegramProfile.short_description } : true;
  await assert.rejects(publishTelegramProfile({ telegram, store }), /readback/);
  assert.equal(values.has('telegramProfilePublished'), false);
});
