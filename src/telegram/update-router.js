export function createTelegramUpdateRouter(dependencies) {
 const {store,telegram,telegramReply,telegramOwner,vendorProgress,telegramPanels,homeButton,sellerTools,
 bulkFulfillment,c,orderIdPattern,api,onboarding,sellerDashboard,fulfillmentSessions,
 configureAccountAlerts,wa,orderAlertStatus,stockUpdateFlow,monitor,homeText,startMenu,
 showNeedsAttention,showActivity,showFeedStatus,feedButtons,handleFulfillment,orderButton,
 pendingOrders,showPendingOrder,resumeFulfillment,handleStock,commands,feedActivity,watchStock}=dependencies;
 async function processTelegramUpdateBody(incoming) {
  const updates=[incoming];
      for (const update of updates) {
        const callback = update.callback_query;
        const message = callback?.message || update.message;
        const user = String((callback?.from || message?.from)?.id);
        if (message?.chat?.type !== 'private' || String(message.chat.id) !== user) continue;
        if (!store.allowRequest('telegram:' + user)) {
          if (!callback && /^\/credentials(?:@\w+)?(?:\s|$)/.test(message.text || '')) await telegram('deleteMessage', { chat_id: message.chat.id, message_id: message.message_id }).catch(() => {});
          if (callback) await telegram('answerCallbackQuery', { callback_query_id: callback.id, text: 'Please wait a minute before trying again.' }).catch(() => {});
          continue;
        }
        const owner = user === telegramOwner;
        if ((!callback && /^\/vendors(?:@\w+)?$/.test(message.text?.trim() || '')) || callback?.data?.startsWith('tools:vendors')) {
          if (!store.acceptMessage('telegram:' + update.update_id)) continue;
          if(!owner){
            if(callback)await telegram('answerCallbackQuery',{callback_query_id:callback.id,text:'Only the bot owner can use vendor administration.'}).catch(()=>{});
            await telegramReply(message.chat.id,'⛔ Only the bot owner can use vendor administration.');
            continue;
          }
          if (callback) await telegram('answerCallbackQuery', {callback_query_id:callback.id}).catch(()=>{});
          await vendorProgress.handle(user,message.chat.id,callback?.data?.replace(/^tools:vendors:?/,'')||'all:0',telegramReply);
          continue;
        }
        if(callback?.data?.startsWith('panel:page:')) {
          if(!store.acceptMessage('telegram:'+update.update_id))continue;
          await telegram('answerCallbackQuery',{callback_query_id:callback.id}).catch(()=>{});
          try {const panel=telegramPanels.page(user,callback.data);await telegramReply(message.chat.id,panel.text,panel.keyboard);}
          catch(error){await telegramReply(message.chat.id,error.message,[homeButton]);}
          continue;
        }
        const input = callback ? '' : message.text?.trim() || '';
        if (input === '/alert_status') {
          if (!store.acceptMessage('telegram:' + update.update_id)) continue;
          await orderAlertStatus(user, message.chat.id);
          continue;
        }
        if (await sellerTools.handle(user, message.chat.id, input, callback?.data || '', callback?.id, update.update_id,message)) continue;
        if(callback?.data?.startsWith('bulk:')){
          if(!store.acceptMessage('telegram:'+update.update_id))continue;
          await telegram('answerCallbackQuery',{callback_query_id:callback.id}).catch(()=>{});
          try{await bulkFulfillment.handle(user,message.chat.id,callback.data);}catch(error){await telegramReply(message.chat.id,String(error.message).slice(0,500));}
          continue;
        }
        if (owner && input === '/shop_id') {
          if (!store.acceptMessage('telegram:' + update.update_id)) continue;
          try {
            const shops = new Map();
            if (c.shopId) shops.set(c.shopId, 'Configured shop');
            try {
              for await (const page of api.pages('/shops', {}, 'shops')) {
                for (const shop of page) {
                  if (orderIdPattern.test(shop.id)) shops.set(shop.id, shop.name || 'Shop');
                }
              }
            } catch { /* The owner credential may only have order access. */ }
            if (!shops.size) {
              const end = Date.now();
              let checked = 0;
              scan: for await (const page of api.orders({ size: 10, sort: 'DESC',
                createdAfter: apiDate(end - 7 * 86400000), createdBefore: apiDate(end) })) {
                for (const order of page) {
                  if (checked++ >= 10) break scan;
                  if (orderIdPattern.test(order.shopId)) shops.set(order.shopId, 'Shop from order ' + (order.number || order.id));
                  else if (orderIdPattern.test(order.id)) {
                    const result = await api.items(order.id).catch(() => null);
                    for (const item of result?.items || []) {
                      if (orderIdPattern.test(item.shopId)) shops.set(item.shopId, 'Shop from order ' + (order.number || order.id));
                    }
                  }
                }
              }
            }
            await telegramReply(message.chat.id, shops.size
              ? [...shops].map(([id, name]) => name + ' — ' + id).join('\n')
              : 'No shop ID was available from Jumia shops or recent orders.');
          } catch {
            await telegramReply(message.chat.id, 'Could not retrieve shop IDs from Jumia. Check the connection and try again.');
          }
          continue;
        }
        const accountAlert = input.match(/^\/(whatsapp|verify_whatsapp)(?:\s+([0-9]+|off))?$/);
        if (accountAlert) {
          if (!store.acceptMessage('telegram:' + update.update_id)) continue;
          try {
            await configureAccountAlerts(user, message.chat.id,
              accountAlert[1] === 'verify_whatsapp' ? 'alertVerify' : accountAlert[2] ? 'alertSet' : 'alerts',
              accountAlert[2]);
          } catch { await telegramReply(message.chat.id, 'Could not link WhatsApp. Check the connection and try again.'); }
          continue;
        }
        const shopChoice = input.match(/^\/myshops\s+([a-f0-9]{16})(?:\s+([1-9]\d?))?$/);
        if (/^\/credentials(?:\s|$)/.test(input)) {
          const remove = () => update.credentialsDeleted ? Promise.resolve(true) : telegram('deleteMessage', { chat_id: message.chat.id, message_id: message.message_id });
          if (!onboarding) {
            const removed = await remove().catch(() => false);
            await telegramReply(message.chat.id, removed ? 'Seller signup is not configured on this server.' : 'Delete your credential message manually.');
            continue;
          }
          const fields = input.split(/\s+/);
          let removed = false;
          try {
            const result = await onboarding.submit(user, fields.length === 3 ? fields[1] : undefined, fields[2], async () => {
              removed = await remove() === true;
              return removed;
            });
            await telegramReply(message.chat.id, result);
          } catch {
            await telegramReply(message.chat.id, removed ? 'Could not verify the Jumia connection. Check your credentials and send /connect again.' :
              'I could not delete your credential message. Delete it manually and request a new refresh token before trying again.');
          }
          continue;
        }
        const newSellerStart = !owner && /^\/start(?:\s|$)/.test(input) &&
          !(store.get('sellerMembership:' + user) || []).length &&
          !(c.shopId && (store.get('staff:' + c.shopId) || []).some(entry => entry.id === user));
        if (input === '/connect' || shopChoice || newSellerStart) {
          if (!onboarding) {
            await telegramReply(message.chat.id, owner
              ? 'Seller signup needs JUMIA_SHOP_ID set to your existing shop ID on the server.'
              : 'Seller signup is temporarily unavailable. Ask the bot owner to enable it.');
            continue;
          }
          if (!store.acceptMessage('telegram:' + update.update_id)) continue;
          try {
            if (shopChoice) {
              const result=onboarding.choose(user, shopChoice[1], shopChoice[2] && Number(shopChoice[2]));
              await telegramReply(message.chat.id,result);
              if(result.startsWith('Connection saved')){sellerTools.billing.startTrial(user);await sellerTools.menu(user,message.chat.id);}
            }
            else {
              onboarding.begin(user);
              await telegramReply(message.chat.id, 'In this private chat, send /credentials CLIENT_ID REFRESH_TOKEN. I will delete the message before verifying it. Telegram receives the message first. Setup expires in 10 minutes.');
            }
          } catch { await telegramReply(message.chat.id, 'Could not start onboarding. Try again shortly.'); }
          continue;
        }
        const stockInput = input.match(/^\/shop_stock\s+([a-f0-9-]{36})\s+(\S+)\s+(\d+)$/i);
        const shopTracking = input.match(/^\/shop_tracking\s+([a-f0-9-]{36})\s+([A-Za-z0-9._-]{1,100})$/);
        const shopStaff = input.match(/^\/shop_staff\s+([a-f0-9-]{36})\s+([1-9]\d{0,15})\s+(viewer|packing|off)$/);
        const alertInput = input.match(/^\/shop_(alert|verify)\s+([a-f0-9-]{36})\s+([0-9]+|off)$/);
        const sellerAction = alertInput ? 'seller:' + (alertInput[1] === 'alert' ? 'alertSet' : 'alertVerify') + ':' + alertInput[2] : shopStaff ? 'seller:staff:' + shopStaff[1] : shopTracking ? 'seller:fulfill:' + shopTracking[1] : callback?.data || (stockInput ? 'seller:stageStock:' + stockInput[1] : '');
        if (onboarding && (input === '/shops' || (!owner && (input === '/start' || input === '/menu' || sellerAction === 'home:menu') && (store.get('sellerMembership:' + user) || []).length) || sellerAction.startsWith('seller:'))) {
          if (!store.acceptMessage('telegram:' + update.update_id)) continue;
          if (callback) await telegram('answerCallbackQuery', { callback_query_id: callback.id }).catch(() => {});
          try { await sellerDashboard(user, message.chat.id, sellerAction, alertInput ? [alertInput[3]] : shopStaff ? shopStaff.slice(2) : shopTracking ? [shopTracking[2]] : stockInput?.slice(2)); }
          catch { await telegramReply(message.chat.id, 'Could not load this shop from Jumia. Check the connection and try again.'); }
          continue;
        }
        const role = c.shopId && (store.get('staff:' + c.shopId) || []).find(entry => entry.id === user)?.role;
        if (!owner && !['viewer', 'packing'].includes(role)) continue;
        if (!owner) {
          const action = callback?.data || '';
          const text = callback ? '' : message.text?.trim() || '';
          if (text === '/start' || action === 'home:menu') {
            if (callback) await telegram('answerCallbackQuery', { callback_query_id: callback.id }).catch(() => {});
            await telegramReply(message.chat.id, 'Jumia staff dashboard · ' + role,
              [orderButton('Pending orders', 'orders:pending'), orderButton('Ready to ship', 'orders:ready')]);
            continue;
          }
          const read = /^(order:|orders:(pending$|ready$|search$|page:))/.test(action) || /^\/(pending|find_order)(?:\s|$)/.test(text);
          const pack = role === 'packing' && (/^(pack|ready|label|toggleItem|chooseProvider|provider|package|submitPack|submitReady):/.test(action) || /^\/tracking\s/.test(text));
          if (!read && !pack) {
            if (callback) await telegram('answerCallbackQuery', { callback_query_id: callback.id }).catch(() => {});
            await telegramReply(message.chat.id, 'Your staff role cannot use this action.');
            continue;
          }
        }
        if (!store.acceptMessage('telegram:' + update.update_id)) continue;
        const action = callback?.data || '';
        const watch = !callback && message.text?.trim().match(/^\/watch_stock\s+(\S+)\s+(\S+)$/);
        if (watch) {
          try { await watchStock(message.chat.id, watch[1], watch[2]); }
          catch { await telegramReply(message.chat.id, 'Could not configure the stock alert. Check the exact SKU.'); }
          continue;
        }
        const admin = !callback && message.text?.trim().match(/^\/staff(?:\s+(add|remove)\s+([1-9]\d{0,15})(?:\s+(viewer|packing))?)?$/);
        if (owner && (admin || action === 'home:setup' || message.text?.trim() === '/setup')) {
          if (callback) await telegram('answerCallbackQuery', { callback_query_id: callback.id }).catch(() => {});
          const staff = store.get('staff:' + c.shopId) || [];
          if (admin?.[1]) {
            const [, operation, id, role] = admin;
            if (!c.shopId || id === telegramOwner || (operation === 'add') !== Boolean(role)) {
              await telegramReply(message.chat.id, 'Set JUMIA_SHOP_ID and use /staff add TELEGRAM_ID viewer|packing or /staff remove TELEGRAM_ID.');
              continue;
            }
            const next = staff.filter(entry => entry.id !== id);
            if (operation === 'add') next.push({ id, role });
            store.set('staff:' + c.shopId, next);
            fulfillmentSessions.delete(id);
            await telegramReply(message.chat.id, operation === 'add' ? 'Staff role saved: ' + role : 'Staff access removed.');
          } else {
            await telegramReply(message.chat.id, 'Seller setup · ' + c.country + '\nShop: ' + (c.shopId || 'Set JUMIA_SHOP_ID to enable staff') +
              '\nJumia: ' + (monitor.health.lastSuccess && !monitor.health.lastError ? 'Connected' : 'Check connection') +
              '\nWhatsApp: ' + (wa.online ? 'Connected' : 'Offline') +
              '\n\n/staff add TELEGRAM_ID viewer\n/staff add TELEGRAM_ID packing\n/staff remove TELEGRAM_ID\n\n' +
              (staff.map(entry => entry.id + ' · ' + entry.role).join('\n') || 'No staff assigned.'));
          }
          continue;
        }
        if (['home:activity', 'home:attention'].includes(action)) {
          await telegram('answerCallbackQuery', { callback_query_id: callback.id }).catch(() => {});
          if (action === 'home:attention') await showNeedsAttention(message.chat.id);
          else await showActivity(message.chat.id);
          continue;
        }
        const orderSearch = !callback && message.text?.trim().match(/^\/find_order\s+([a-z0-9-]{1,36})$/i);
        const orderPage = action.match(/^orders:page:(PENDING|READY_TO_SHIP):(\d{1,5})$/);
        if (['home:health', 'home:menu'].includes(action) || (!callback && /^\/(start|menu)(?:@\w+)?(?:\s|$)/.test(message.text?.trim() || ''))) {
          if (callback) await telegram('answerCallbackQuery', { callback_query_id: callback.id }).catch(() => {});
          stockUpdateFlow.clear();
          fulfillmentSessions.delete(String(message.chat.id));
          const health = monitor.health;
          const lastCheck = health.lastSuccess
            ? new Intl.DateTimeFormat('en-NG', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Lagos' }).format(new Date(health.lastSuccess))
            : 'Waiting for first successful check';
          const status = '🩺 Connection status\n\nJumia: ' + (health.lastError ? 'Check failed' : health.lastSuccess ? 'Last check succeeded' : 'Waiting') +
            '\nLast successful check: ' + lastCheck + '\nWhatsApp: ' + (wa.online ? 'Connected' : 'Offline');
          await telegramReply(message.chat.id, action === 'home:health' ? status : homeText, startMenu);
          continue;
        }
        if (action.startsWith('feed:') || (!callback && message.text?.trim() === '/feed')) {
          if (callback) await telegram('answerCallbackQuery', { callback_query_id: callback.id }).catch(() => {});
          const id = callback && action !== 'feed:latest' ? action.slice(5) : store.get('telegramLatestFeed') || store.get('pendingFeeds')?.at(-1)?.id;
          try { await showFeedStatus(message.chat.id, id); }
          catch { await telegramReply(message.chat.id, 'Could not check Jumia right now. Try again shortly.', id && orderIdPattern.test(id) ? feedButtons(id) : startMenu); }
          continue;
        }
        const tracking = !callback && message.text?.trim().match(/^\/tracking\s+(.+)$/);
        if (/^(pack|ready|label|toggleItem|chooseProvider|provider|package|submitPack|submitReady):/.test(action) || tracking) {
          if (callback) await telegram('answerCallbackQuery', { callback_query_id: callback.id }).catch(() => {});
          const fulfillment = fulfillmentSessions.get(String(message.chat.id));
          const order = fulfillment?.order || action.split(':')[1];
          try { await handleFulfillment(message.chat.id, tracking ? 'tracking:' + fulfillment?.id : action, tracking?.[1]); }
          catch (error) {
            await telegramReply(message.chat.id, 'Fulfillment step failed: ' + String(error.message).slice(0, 300) + '\nRefresh the order to check its current state before retrying.',
              orderIdPattern.test(order) ? [orderButton('Refresh order', 'order:' + order)] : startMenu);
          }
          continue;
        }
        if (orderSearch || orderPage || action === 'orders:search' || action === 'orders:resume' || action === 'orders:ready' || callback?.data === 'orders:pending' || callback?.data?.startsWith('order:') || (!callback && message.text?.trim() === '/pending')) {
          if (callback) await telegram('answerCallbackQuery', { callback_query_id: callback.id }).catch(() => {});
          try {
            if (action === 'orders:search') await telegramReply(message.chat.id, 'Send /find_order followed by the order number. Example: /find_order 123456789');
            else if (orderSearch) await pendingOrders(message.chat.id, 'ALL', 0, orderSearch[1]);
            else if (orderPage) await pendingOrders(message.chat.id, orderPage[1], Number(orderPage[2]));
            else if (callback?.data?.startsWith('order:')) await showPendingOrder(message.chat.id, callback.data.slice(6));
            else if (action === 'orders:resume') {
              await resumeFulfillment(message.chat.id);
            }
            else await pendingOrders(message.chat.id, action === 'orders:ready' ? 'READY_TO_SHIP' : 'PENDING');
          } catch (error) {
            await telegramReply(message.chat.id, 'Could not load orders: ' + String(error.message).slice(0, 500), startMenu);
          }
          continue;
        }
        if (callback || message.text?.trim() === '/update_stock' || (stockUpdateFlow.hasActiveSession() && !message.text?.trim().startsWith('/'))) {
          if (callback) await telegram('answerCallbackQuery', { callback_query_id: callback.id }).catch(() => {});
          try { await handleStock(message, callback?.data); }
          catch (error) { await telegramReply(message.chat.id, 'Stock workflow failed: ' + String(error.message).slice(0, 500)); }
          continue;
        }
        const match = message.text?.trim().match(/^\/([a-z]+)(?:@\w+)?(?:\s+([\s\S]*))?$/);
        if (!match) continue;
        const command = match[1] === 'start' ? 'help' : match[1];
        let reply;
        try {
          reply = await commands.handle('telegram:' + telegramOwner, '!j ' + command + ' ' + (match[2] || ''));
        } catch (error) {
          reply = 'Command failed: ' + String(error.message).slice(0, 1000);
        }
        const feedId = feedActivity.remember(reply);
        if (feedId) {
          await telegramReply(message.chat.id, 'Update sent to Jumia. Tap Check status to see when it’s applied.', feedButtons(feedId));
          continue;
        }
        if (reply) await telegramReply(message.chat.id, reply.replace('Jumia WhatsApp controls', 'Jumia Telegram controls').replaceAll('!j ', '/'), command === 'help' ? startMenu : undefined);
      }
}
 return {processTelegramUpdateBody};
}
