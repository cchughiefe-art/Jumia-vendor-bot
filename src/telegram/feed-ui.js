export function createFeedUi({store,telegramReply,orderButton,startMenu,orderIdPattern,api,readGlobalStock,stockLabel}) {
 if(!store||typeof telegramReply!=='function'||typeof orderIdPattern?.test!=='function'||!api)throw new TypeError('Feed UI dependencies are incomplete');
 async function showNeedsAttention(chat) {
  const low = (store.get('stockWatches') || []).filter(entry => entry.alerted);
  const failed = (store.get('telegramFeedActivity') || []).filter(entry => entry.status === 'Failed');
  const pending = store.get('pendingFeeds') || [];
  const lines = ['Needs attention', '', 'Updates awaiting Jumia: ' + pending.length,
    'Failed updates in recent history: ' + failed.length, 'Watched variants last seen low: ' + low.length];
  for (const entry of low.slice(0, 5)) lines.push('• ' + entry.sku);
  return telegramReply(chat, lines.join('\n'), [
    orderButton('Pending orders', 'orders:pending'),
    orderButton('Resume fulfillment', 'orders:resume'),
    orderButton('Update activity', 'home:activity'),
    orderButton('Update stock', 'stock:start')
  ]);
}

async function showActivity(chat) {
  const history = (store.get('telegramFeedActivity') || []).slice(0, 8);
  return telegramReply(chat, history.length ? 'Recent Jumia updates. Tap one for details.' : 'No recorded updates yet.',
    history.map(entry => orderButton(entry.status + ' · ' + (entry.sku || entry.id), 'feed:' + entry.id)));
}


function feedButtons(id) {
  return [orderButton('Check status', 'feed:' + id), ...startMenu];
}

async function stockReadback(id) {
  const update = store.get('stockFeed:' + id);
  if (!update) return '';
  const actual = await readGlobalStock(update.variant, api).catch(() => undefined);
  if (actual === undefined) return '\nJumia completed the feed. Global stock could not be read back yet.';
  return '\n' + stockLabel(actual) + ' · requested ' + update.target +
    (actual === update.target ? ' · verified' : ' · differs from requested quantity');
}

async function showFeedStatus(chat, id) {
  if (!id) return telegramReply(chat, 'No recent submission found. Use the Check status button on your next update.', startMenu);
  if (!orderIdPattern.test(id)) throw new Error('Invalid feed ID');
  const feed = await api.feedStatus(id);
  const status = String(feed.status || '').toUpperCase();
  const failed = Number(feed.failed || 0) > 0 ||
    feed.feedItems?.some(item => /FAIL|ERROR/i.test(item.status || '') || item.errorMessage || item.errors?.length);
  const text = status === 'FAILED' || (status === 'COMPLETED' && failed)
    ? 'Jumia reported a failed update.'
    : status === 'COMPLETED' ? 'Jumia completed the update.'
      : status ? 'Jumia status: ' + status + '. Check again shortly.'
        : 'Jumia did not return a status. Check again shortly.';
  const details = feed.errorMessage || feed.feedItems?.find(item => item.errorMessage)?.errorMessage;
  const readback = status === 'COMPLETED' && !failed ? await stockReadback(id) : '';
  return telegramReply(chat, text + readback + (details ? '\n' + String(details).slice(0, 300) : ''),
    ['COMPLETED', 'FAILED'].includes(status) ? startMenu : feedButtons(id));
}

 return {showNeedsAttention,showActivity,feedButtons,stockReadback,showFeedStatus};
}
