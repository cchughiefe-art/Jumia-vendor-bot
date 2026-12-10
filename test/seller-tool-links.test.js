import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Store } from '../src/store.js';
import { SellerTools } from '../src/seller-tools.js';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'seller-tool-links-'));
  const store = new Store(dir, randomBytes(32).toString('base64'));
  const tools = Object.create(SellerTools.prototype);
  tools.store = store;
  tools.links = new Map();
  t.after(() => { store.close(); rmSync(dir, { recursive: true, force: true }); });
  return { store, tools };
}

test('seller tool button actions survive a process restart', t => {
  const f = fixture(t);
  const id = f.tools.link('123', 'adminGrowth', { page: 1 });
  const restarted = Object.create(SellerTools.prototype);
  restarted.store = f.store;
  restarted.links = new Map();
  assert.deepEqual(restarted.getLink(id), f.store.get('sellerToolLink:' + id));
  assert.equal(restarted.getLink(id).user, '123');
  assert.equal(restarted.getLink(id).kind, 'adminGrowth');
});

test('seller tool button actions expire after 24 hours and are removed', t => {
  const f = fixture(t);
  const id = f.tools.link('123', 'adminGrowth', {});
  const entry = f.store.get('sellerToolLink:' + id);
  f.store.set('sellerToolLink:' + id, { ...entry, expires: Date.now() - 1 });
  f.tools.links.clear(); // Simulate a fresh process with no in-memory copy.
  assert.equal(f.tools.getLink(id), null);
  assert.equal(f.store.get('sellerToolLink:' + id), undefined);
});

test('deleting a vendor clears their persisted button actions only', t => {
  const f = fixture(t);
  const own = f.tools.link('123', 'disconnect', { shopId: 'x' });
  const other = f.tools.link('456', 'disconnect', { shopId: 'y' });
  f.tools.deleteLinksForUser('123');
  assert.equal(f.tools.getLink(own), null);
  assert.ok(f.tools.getLink(other));
});
