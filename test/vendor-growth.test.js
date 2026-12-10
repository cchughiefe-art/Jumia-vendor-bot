import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Store } from '../src/store.js';
import { VendorGrowth } from '../src/vendor-growth.js';

const owner = '100', vendor = '200', prospect = '300', shop = 'shop-200';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'vendor-growth-'));
  const store = new Store(dir, randomBytes(32).toString('base64'));
  store.set('sellerShop:' + shop, { id: shop, owner: vendor, name: 'Vendor shop' });
  store.set('sellerMembership:' + vendor, ['sellerShop:' + shop]);
  const growth = new VendorGrowth(store, owner);
  t.after(() => { store.close(); rmSync(dir, { recursive: true, force: true }); });
  return { store, growth };
}

test('campaign links attribute new registrations and count connected Jumia vendors once', t => {
  const f = fixture(t);
  assert.throws(() => f.growth.campaign(vendor, 'facebook'), /Only the platform administrator/);
  const campaign = f.growth.campaign(owner, 'facebook');
  assert.match(campaign.url, /start=src_facebook$/);
  assert.equal(f.growth.attributeStart(prospect, 'src_facebook'), true);
  assert.equal(f.growth.attributeStart(prospect, 'src_instagram'), false);
  assert.equal(f.growth.markConnected(prospect), false);
  f.store.set('sellerShop:shop-300', { id: 'shop-300', owner: prospect });
  f.store.set('sellerMembership:' + prospect, ['sellerShop:shop-300']);
  assert.equal(f.growth.markConnected(prospect), true);
  assert.equal(f.growth.markConnected(prospect), false);
  const stats = f.growth.dashboard(owner);
  assert.equal(stats.registrations, 1);
  assert.equal(stats.connected, 1);
  assert.equal(stats.campaigns.find(x => x.name === 'facebook').connected, 1);
});

test('referral rewards become pending only after a new referred vendor connects a shop', t => {
  const f = fixture(t);
  assert.throws(() => f.growth.referral(vendor, prospect), /Only the platform administrator/);
  const invite = f.growth.referral(owner, vendor);
  assert.match(invite.url, /start=ref_[a-f0-9]{12}$/);
  const code = invite.code;
  assert.equal(f.growth.attributeStart(prospect, 'ref_' + code), true);
  assert.equal(f.growth.dashboard(owner).pendingRewards, 0);
  f.store.set('sellerShop:shop-300', { id: 'shop-300', owner: prospect });
  f.store.set('sellerMembership:' + prospect, ['sellerShop:shop-300']);
  assert.equal(f.growth.markConnected(prospect), true);
  const stats = f.growth.dashboard(owner);
  assert.equal(stats.pendingRewards, 1);
  assert.equal(stats.referrals[0].qualified, 1);
  assert.equal(stats.referrals[0].referrals, 1);
});

test('invalid, self-referral, existing vendor and disabled referral links are rejected', t => {
  const f = fixture(t);
  const invite = f.growth.referral(owner, vendor);
  assert.equal(f.growth.attributeStart(vendor, 'ref_' + invite.code), false);
  assert.equal(f.growth.attributeStart(prospect, 'ref_000000000000'), false);
  f.growth.disableReferral(owner, invite.code);
  assert.equal(f.growth.attributeStart(prospect, 'ref_' + invite.code), false);
  assert.throws(() => f.growth.disableReferral(vendor, invite.code), /Only the platform administrator/);
});

test('unconnected campaign registrations become eligible for one follow-up after 24 hours', t => {
  const f = fixture(t);
  f.growth.campaign(owner, 'instagram');
  assert.equal(f.growth.attributeStart(prospect, 'src_instagram'), true);
  assert.deepEqual(f.growth.dueFollowups(Date.now() + 23 * 60 * 60 * 1000), []);
  const due = f.growth.dueFollowups(Date.now() + 24 * 60 * 60 * 1000 + 1);
  assert.deepEqual(due, [prospect]);
  assert.equal(f.growth.markFollowup(prospect, Date.now() + 24 * 60 * 60 * 1000 + 1), true);
  assert.deepEqual(f.growth.dueFollowups(Date.now() + 48 * 60 * 60 * 1000), []);
});
