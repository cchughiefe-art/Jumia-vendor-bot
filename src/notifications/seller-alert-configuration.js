import { createHash, randomInt } from 'node:crypto';

export function createSellerAlertConfigurator({
  store, wa, vendorProgress, telegramReply, owner, ownerPhone, sellerMembership
}) {
  const alertCodeHash = (shopId, code) =>
    createHash('sha256').update(shopId + ':' + code).digest('hex');

  async function configureSellerAlerts(chat, shop, operation, input) {
    const key = 'sellerAlert:' + shop.id;
    const prior = store.get(key) || {};
    const respond = async (status, text) => { await telegramReply(chat, text); return { status }; };
    if (operation === 'alerts') {
      const state = prior.jid ? 'Verified number ending ' + prior.jid.split('@')[0].slice(-4) : 'No verified number';
      return telegramReply(chat, shop.name + '\n' + state +
        '\n\nSet your number: ' + (shop.id.startsWith('account:') ? '/whatsapp PHONE' : '/shop_alert ' + shop.id + ' PHONE') + '\nUse international digits, then enter the code sent to WhatsApp.');
    }
    if (operation === 'alertVerify') {
      if (!prior.challenge || prior.challenge.expires <= Date.now() || prior.challenge.attempts >= 5) {
        return respond('expired', 'Verification expired. Request a new code.');
      }
      if (!/^\d{6}$/.test(input || '')) return respond('incorrect', 'Send the six-digit WhatsApp code, using digits only.');
      if (alertCodeHash(shop.id, input) !== prior.challenge.hash) {
        prior.challenge.attempts++;
        store.set(key, prior);
        return respond(prior.challenge.attempts >= 5 ? 'expired' : 'incorrect', prior.challenge.attempts >= 5 ? 'Too many incorrect codes. Request a new code.' : 'Incorrect verification code. Try again with the six-digit WhatsApp code.');
      }
      store.transaction(() => {
        store.set(key, { jid: prior.challenge.jid, cursor: Date.now() });
        const active = store.get('sellerAlertShops') || [];
        store.set('sellerAlertShops', [...new Set([...active, shop.id])]);
      });
      return respond('verified', shop.name + ' · WhatsApp destination verified. Alerts apply to new orders.');
    }
    if (input === 'off') {
      store.transaction(() => {
        store.remove(key);
        store.set('sellerAlertShops', (store.get('sellerAlertShops') || []).filter(id => id !== shop.id));
      });
      return telegramReply(chat, shop.name + ' · WhatsApp alerts disabled.');
    }
    if (!/^[1-9]\d{7,14}$/.test(input || '')) return respond('invalid', 'Use international digits without + or spaces.');
    const jid = input + '@s.whatsapp.net';
    if (prior.jid === jid) return respond('verified', 'This WhatsApp number is already linked for your shop alerts.');
    const now = Date.now();
    const valid = prior.challenge?.jid === jid && prior.challenge.expires > now && prior.challenge.attempts < 5;
    if (valid && operation !== 'alertResend') return respond('existing', 'A verification code was already sent to WhatsApp ending ' + input.slice(-4) + '. Enter that six-digit code below, or tap Resend code.');
    if (!wa.online) return respond('offline', 'WhatsApp is offline. Your number has not been changed. Try again later.');
    const limits = store.get('sellerAlertCodeLimits') || {};
    const recent = Object.fromEntries(Object.entries(limits).filter(([, time]) => time > now - 60000));
    if (recent[shop.id] || recent[input] || Object.keys(recent).length >= 40) {
      const seconds = Math.max(1, Math.ceil((Math.max(...Object.values(recent)) + 60000 - now) / 1000));
      return respond(valid ? 'existing' : 'cooldown', 'Please wait ' + seconds + ' seconds before requesting another code.' + (valid ? ' Your previous code is still valid for WhatsApp ending ' + input.slice(-4) + '.' : ' No new code was sent. Send your number again after the wait.'));
    }
    store.set('sellerAlertCodeLimits', { ...recent, [shop.id]: now, [input]: now });
    const code = String(randomInt(100000, 1000000));
    try {
      await wa.send('Your Jumia seller alert verification code is ' + code + '. If you did not request this, ignore it.', jid);
    } catch {
      return respond(valid ? 'existing' : 'send-failed', 'Could not send a new WhatsApp code.' + (valid ? ' Your previous code is still valid.' : ' Send your number again in 60 seconds to retry.'));
    }
    store.set(key, { ...(store.get(key) || {}), challenge: { jid, hash: alertCodeHash(shop.id, code), expires: Date.now() + 300000, attempts: 0 } });
    return respond('sent', 'Verification code sent to WhatsApp ending ' + input.slice(-4) + '. Send the six-digit code here. It expires in 5 minutes.');
  }

  async function configureAccountAlerts(user, chat, operation, input) {
    const account = { id: 'account:' + user, name: 'All your connected shops' };
    try {
      const result = await configureSellerAlerts(chat, account, operation, input);
      if (operation !== 'alerts') vendorProgress.mark(user, result?.status);
      return result;
    } finally {
      const setting = store.get('sellerAlert:' + account.id);
      store.transaction(() => {
        const owned = sellerMembership(user).map(key => store.get(key))
          .filter(shop => shop?.owner === user);
        const active = new Set(store.get('sellerAlertShops') || []);
        active.delete(account.id);
        if (user === owner && (setting?.jid || (operation === 'alertSet' && input === 'off'))) {
          store.set('legacyAlertsDisabled', !setting?.jid);
        }
        const accounts = new Set(store.get('sellerAlertAccounts') || []);
        if (setting?.jid) accounts.add(user);
        else accounts.delete(user);
        store.set('sellerAlertAccounts', [...accounts]);
        for (const shop of owned) {
          if (input === 'off' && operation === 'alertSet') {
            store.remove('sellerAlert:' + shop.id);
            active.delete(shop.id);
          } else if (setting?.jid) {
            const prior = store.get('sellerAlert:' + shop.id);
            if (prior?.jid !== setting.jid) store.set('sellerAlert:' + shop.id, { jid: setting.jid, cursor: setting.cursor, enabledAt: setting.cursor });
            if (!shop.legacy) active.add(shop.id);
          }
        }
        store.set('sellerAlertShops', [...active]);
      });
    }
  }

  return { configureSellerAlerts, configureAccountAlerts };
}
