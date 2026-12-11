import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { startHealthServer } from '../src/app/health-server.js';

test('health server exposes liveness and readiness without exposing operations', async t => {
  const server = startHealthServer({
    operations: { snapshot: () => ({ private: true }) },
    token: 'test-operations-token-that-is-at-least-32-chars',
    status: () => ({ live: true, ready: false, healthy: true, issues: ['warming'] })
  });
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    return new Promise(resolve => server.close(resolve));
  });
  const address = server.address();
  const base = 'http://127.0.0.1:' + address.port;
  const live = await fetch(base + '/livez');
  assert.equal(live.status, 200);
  assert.deepEqual(await live.json(), { ok: true });
  const ready = await fetch(base + '/readyz');
  assert.equal(ready.status, 503);
  const unauthorized = await fetch(base + '/ops');
  assert.equal(unauthorized.status, 401);
  const authorized = await fetch(base + '/ops', { headers: { authorization: 'Bearer test-operations-token-that-is-at-least-32-chars' } });
  assert.equal(authorized.status, 200);
  assert.deepEqual(await authorized.json(), { private: true });
});

test('health server rejects invalid ports before binding', () => {
  assert.throws(() => startHealthServer({
    operations: {}, status: () => ({}), port: 65536
  }), /port/);
});
