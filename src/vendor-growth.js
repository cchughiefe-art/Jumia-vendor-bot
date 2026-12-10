import { randomBytes } from 'node:crypto';

const validUser = value => typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value);
const slug = value => String(value || '').toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24);

export class VendorGrowth {
  constructor(store, owner, botUsername = 'Vendorcenter_bot') {
    this.store = store;
    this.owner = String(owner);
    this.botUsername = String(botUsername).replace(/^@/, '');
  }
  baseUrl(parameter) {
    return 'https://t.me/' + this.botUsername + '?start=' + parameter;
  }
  campaign(actor, channel) {
    if (String(actor) !== this.owner) throw Error('Only the platform administrator can create campaign links.');
    const key = slug(channel);
    if (!key || !/^[a-z0-9_-]{1,24}$/.test(key)) throw Error('Use a short campaign name such as facebook, instagram, whatsapp or outreach.');
    const campaigns = this.store.get('growthCampaigns') || {};
    const prior = campaigns[key];
    campaigns[key] = { name: key, createdAt: prior?.createdAt || Date.now(), createdBy: this.owner };
    this.store.set('growthCampaigns', campaigns);
    this.store.audit({ at: Date.now(), user: this.owner, action: 'Vendor acquisition campaign created', campaign: key });
    return { name: key, url: this.baseUrl('src_' + key) };
  }
  referral(actor, vendor) {
    if (String(actor) !== this.owner) throw Error('Only the platform administrator can create referral links.');
    vendor = String(vendor || '');
    if (!validUser(vendor) || vendor === this.owner ||
        !(this.store.get('sellerMembership:' + vendor) || []).some(k => this.store.get(k)?.owner === vendor)) {
      throw Error('Referral links can only be created for a vendor who owns a connected Jumia shop.');
    }
    const referrals = this.store.get('growthReferrals') || {};
    const existing = Object.entries(referrals).find(([, value]) => value.vendor === vendor && !value.disabled);
    if (existing) return { code: existing[0], url: this.baseUrl('ref_' + existing[0]) };
    const code = randomBytes(6).toString('hex');
    referrals[code] = { vendor, createdAt: Date.now(), createdBy: this.owner, referrals: 0, qualified: 0, rewardsPending: 0 };
    this.store.set('growthReferrals', referrals);
    this.store.audit({ at: Date.now(), user: this.owner, action: 'Vendor referral link created', vendor });
    return { code, url: this.baseUrl('ref_' + code) };
  }
  attributeStart(user, payload = '') {
    user = String(user);
    if (!validUser(user) || user === this.owner || (this.store.get('sellerMembership:' + user) || []).length) return false;
    const existing = this.store.get('growthAttribution:' + user);
    if (existing) return false;
    let attribution;
    const source = String(payload).match(/^src_([a-z0-9_-]{1,24})$/i);
    const referral = String(payload).match(/^ref_([a-f0-9]{12})$/i);
    if (source) {
      const key = source[1].toLowerCase();
      const campaigns = this.store.get('growthCampaigns') || {};
      if (!campaigns[key]) return false;
      attribution = { source: key, startedAt: Date.now(), status: 'registered' };
      campaigns[key].registrations = (campaigns[key].registrations || 0) + 1;
      this.store.set('growthCampaigns', campaigns);
    } else if (referral) {
      const code = referral[1].toLowerCase(), referrals = this.store.get('growthReferrals') || {}, invite = referrals[code];
      if (!invite || invite.disabled || invite.vendor === user) return false;
      attribution = { source: 'referral', referralCode: code, inviter: invite.vendor, startedAt: Date.now(), status: 'registered' };
      invite.referrals = (invite.referrals || 0) + 1;
      this.store.set('growthReferrals', referrals);
    } else return false;
    this.store.set('growthAttribution:' + user, attribution);
    this.store.audit({ at: Date.now(), user, action: 'Vendor acquisition attributed', source: attribution.source, inviter: attribution.inviter || null });
    return true;
  }
  markConnected(user) {
    user = String(user);
    const attribution = this.store.get('growthAttribution:' + user);
    if (!attribution || attribution.status === 'connected') return false;
    const owned = (this.store.get('sellerMembership:' + user) || []).some(k => {
      const shop = this.store.get(k);
      return shop && shop.owner === user;
    });
    if (!owned) return false;
    this.store.set('growthAttribution:' + user, { ...attribution, status: 'connected', connectedAt: Date.now() });
    if (attribution.referralCode) {
      const referrals = this.store.get('growthReferrals') || {}, invite = referrals[attribution.referralCode];
      if (invite && invite.vendor === attribution.inviter && !invite.disabled) {
        invite.qualified = (invite.qualified || 0) + 1;
        invite.rewardsPending = (invite.rewardsPending || 0) + 1;
        this.store.set('growthReferrals', referrals);
      }
    }
    this.store.audit({ at: Date.now(), user, action: 'Acquired vendor connected Jumia shop', source: attribution.source, inviter: attribution.inviter || null });
    return true;
  }
  dueFollowups(now = Date.now()) {
    return this.store.db.prepare("SELECT k FROM kv WHERE k LIKE 'growthAttribution:%'").all()
      .map(({ k }) => ({ user: k.slice('growthAttribution:'.length), attribution: this.store.get(k) }))
      .filter(({ attribution }) => attribution && attribution.status === 'registered' &&
        !attribution.followupAt && now - attribution.startedAt >= 24 * 60 * 60 * 1000)
      .map(({ user }) => user);
  }
  markFollowup(user, now = Date.now()) {
    const key = 'growthAttribution:' + String(user), attribution = this.store.get(key);
    if (!attribution || attribution.status !== 'registered' || attribution.followupAt) return false;
    this.store.set(key, { ...attribution, followupAt: now });
    return true;
  }
  dashboard(actor) {
    if (String(actor) !== this.owner) throw Error('Only the platform administrator can view vendor growth.');
    const campaigns = this.store.get('growthCampaigns') || {};
    const referrals = this.store.get('growthReferrals') || {};
    const attributions = this.store.db.prepare("SELECT k FROM kv WHERE k LIKE 'growthAttribution:%'").all()
      .map(({ k }) => this.store.get(k)).filter(Boolean);
    const connected = attributions.filter(x => x.status === 'connected').length;
    return {
      registrations: attributions.length,
      connected,
      conversion: attributions.length ? Math.round(connected / attributions.length * 100) : 0,
      campaigns: Object.entries(campaigns).map(([name, value]) => ({
        name, registrations: value.registrations || 0,
        connected: attributions.filter(x => x.source === name && x.status === 'connected').length,
        url: this.baseUrl('src_' + name)
      })).sort((a, b) => b.registrations - a.registrations),
      referrals: Object.entries(referrals).map(([code, value]) => ({
        code, vendor: value.vendor, referrals: value.referrals || 0,
        qualified: value.qualified || 0, rewardsPending: value.rewardsPending || 0,
        disabled: Boolean(value.disabled), url: this.baseUrl('ref_' + code)
      })).sort((a, b) => b.qualified - a.qualified),
      pendingRewards: Object.values(referrals).reduce((sum, value) => sum + (value.rewardsPending || 0), 0)
    };
  }
  disableReferral(actor, code) {
    if (String(actor) !== this.owner) throw Error('Only the platform administrator can disable referral links.');
    const referrals = this.store.get('growthReferrals') || {}, invite = referrals[String(code || '')];
    if (!invite) throw Error('Referral link not found.');
    invite.disabled = true;
    invite.disabledAt = Date.now();
    this.store.set('growthReferrals', referrals);
    this.store.audit({ at: Date.now(), user: this.owner, action: 'Vendor referral link disabled', vendor: invite.vendor });
    return true;
  }
}
