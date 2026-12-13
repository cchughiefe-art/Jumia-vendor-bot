import test from 'node:test';
import assert from 'node:assert/strict';
import { Jumia } from '../src/jumia.js';

test('Jumia order API errors retain a short sanitized validation message', async () => {
  const api = new Jumia(
    { clientId: 'client', refreshToken: 'refresh', country: 'NG', shopId: 'shop' },
    { get: () => ({ access_token: 'access', expiresAt: Date.now() + 3600000 }) },
    async () => Response.json({ message: 'Invalid updatedAfter date\\nformat' }, { status: 400 })
  );
  await assert.rejects(async () => {
    for await (const page of api.orders({ updatedAfter: '2026-12-01 00:00:00', updatedBefore: '2026-12-13 00:00:00' })) void page;
  }, error => {
    assert.equal(error.status, 400);
    assert.equal(error.detail, 'Invalid updatedAfter date format');
    assert.match(error.message, /Invalid updatedAfter date format/);
    return true;
  });
});

test('Jumia order permission errors retain the safe API explanation', async () => {
  const api = new Jumia(
    { clientId: 'client', refreshToken: 'refresh', country: 'NG', shopId: 'shop' },
    { get: () => ({ access_token: 'access', expiresAt: Date.now() + 3600000 }) },
    async () => Response.json({ message: 'Role is missing' }, { status: 403 })
  );
  await assert.rejects(async () => {
    for await (const page of api.orders()) void page;
  }, error => error.status === 403 && error.detail === 'Role is missing');
});
