export function createOrderAlertStatus({
  store, getShops, release = 'local', whatsappOnline, ownerPhone, legacyAlertsDisabled, reply
}) {
  return async function orderAlertStatus(user, chat) {
    const shops = (await getShops(user)).filter(shop => shop.owner === user);
    const time = value => value ? new Date(value).toLocaleString('en-GB', { timeZone: 'Africa/Lagos' }) + ' WAT' : 'Not yet';
    const sections = shops.map(shop => {
      const scan = store.get('sellerOrderScan:' + shop.id) || {};
      const destination = store.get('sellerAlert:account:' + user)?.jid || store.get('sellerAlert:' + shop.id)?.jid ||
        (shop.legacy && !legacyAlertsDisabled() ? ownerPhone : undefined);
      const counts = store.db.prepare("SELECT state,COUNT(*) count FROM notifications WHERE tenant=? GROUP BY state").all(shop.id);
      const count = state => counts.find(row => row.state === state)?.count || 0;
      return shop.name + '\nLast scan: ' + time(scan.attemptedAt) + '\nLast successful scan: ' + time(scan.lastSuccess) +
        '\nRows checked: ' + (scan.checked ?? 0) + '\nQueued by last scan: Telegram ' + (scan.telegramQueued ?? 0) + ', WhatsApp ' + (scan.whatsappQueued ?? 0) +
        '\nScan result: ' + (scan.failures ? scan.failures + ' failure(s), ' + scan.code + (scan.detail ? ' · ' + scan.detail : '') : scan.attemptedAt ? 'Completed' : 'Not run') +
        '\n' + (scan.code === 'HTTP_403' ? 'Jumia denied order access. The connected Vendor Center application/user needs the VC - Order Viewer or VC - Order Manager role.' : '') +
        '\nWhatsApp destination: ' + (destination ? 'Linked' : 'Not linked') + '\nWhatsApp queue: ' + count('pending') + ' waiting, ' + count('dead') + ' need attention';
    });
    const telegramCounts = store.db.prepare("SELECT state,COUNT(*) count FROM telegram_replies WHERE tenant=? GROUP BY state").all(user);
    const telegramCount = state => telegramCounts.find(row => row.state === state)?.count || 0;
    const lastTelegramFailure = store.db.prepare("SELECT code FROM alert_deliveries WHERE owner=? AND channel='Telegram' AND state='dead' ORDER BY updated DESC LIMIT 1").get(user)?.code;
    return reply(chat, 'Order alert status · ' + release.slice(0, 12) + '\nWhatsApp: ' + (whatsappOnline() ? 'Connected' : 'Offline') +
      '\nTelegram messages: ' + telegramCount('pending') + ' waiting, ' + telegramCount('dead') + ' failed' +
      (lastTelegramFailure ? '\nLast Telegram failure: ' + String(lastTelegramFailure).slice(0, 100) : '') +
      '\n\n' + (sections.join('\n\n') || 'No owned shops connected.'), [[{ text: '🏠 Dashboard', callback_data: 'home:menu' }]]);
  };
}
