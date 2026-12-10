import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Store } from '../src/store.js';
import { eraseSeller } from '../src/privacy.js';

test('account deletion removes vendor growth attribution and referral identity', t => {
  const dir = mkdtempSync(join(tmpdir(), 'growth-privacy-'));
  const store = new Store(dir, randomBytes(32).toString('base64'));
  t.after(() => { store.close(); rmSync(dir, { recursive: true, force: true }); });
  store.set('sellerShop:shop-200', { id: 'shop-200', owner: '200', credentialKey: 'credential:200' });
  store.set('sellerMembership:200', ['sellerShop:shop-200']);
  store.set('growthAttribution:200', { source: 'referral', inviter: '100', referralCode: 'abcdef123456', status: 'connected' });
  store.set('growthAttribution:300', { source: 'referral', inviter: '200', referralCode: '123456abcdef', status: 'registered' });
  store.set('growthReferrals', { '123456abcdef': { vendor: '200', referrals: 1, qualified: 0 } });
  eraseSeller(store, '200');
  assert.equal(store.get('growthAttribution:200'), undefined);
  assert.equal(store.get('growthAttribution:300').inviter, undefined);
  assert.equal(store.get('growthAttribution:300').referralCode, undefined);
  assert.deepEqual(store.get('growthReferrals'), {});
});
