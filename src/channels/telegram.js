import { Bot, InlineKeyboard, InputFile, session } from 'grammy';
import { conversations, createConversation } from '@grammyjs/conversations';
import db from '../db.js';
import { config } from '../config.js';
import { validateCredentials, storeVendorCredentials } from '../jumia/auth.js';
import { cancelOrder, fetchOrdersByStatus, getOrderItems, getOrderItemsRaw, jumiaFetch, getShipmentProviders } from '../jumia/orders.js';
import { fetchEligibleHubs, fulfillOrder } from '../jumia/fulfillment.js';
import crypto from 'node:crypto';

let bot = null; const pendingCancellations = new Map(); let pendingBroadcast = null;

export async function initTelegram() {
  bot = new Bot(config.telegram.botToken);
  bot.use(session({ initial: () => ({}) }));
  bot.use(conversations());
  bot.use(createConversation(onboarding, 'onboard'));

  bot.command('start', handleStart);
  bot.command('whoami', ctx => ctx.reply(`Your chat_id: \`${ctx.chat.id}\``, { parse_mode: 'Markdown' }));
  bot.command('cancel', handleCancelRequest);
  bot.command('confirm', handleCancelConfirm);
  bot.command('linkwhatsapp', handleLinkWhatsAppCommand);
  bot.command('vendors', handleAdminVendors);
  bot.command('broadcast', handleAdminBroadcast);
  bot.command('broadcast_confirm', handleAdminBroadcastConfirm);

  bot.command('debug', async (ctx) => {
    if (String(ctx.chat.id) !== String(config.admin.telegramChatId)) return;
    const orderId = ctx.match?.trim();
    if (!orderId) return ctx.reply('Usage: /debug <orderId>');
    const vendor = db.prepare('SELECT * FROM vendors LIMIT 1').get();
    if (!vendor) return ctx.reply('No vendors found in DB.');
    try {
      await ctx.reply('Fetching items...');
      const items = await getOrderItems(vendor.id, orderId);
      let msg = `Items JSON:\n\`\`\`json\n${JSON.stringify(items, null, 2).slice(0, 2000)}\n\`\`\`\n\n`;
      if (items.length > 0 && (items[0].order_item_id || items[0].id)) {
        const itemId = items[0].order_item_id || items[0].id;
        msg += `Trying to fetch providers for Item: ${itemId}...\n`;
        const providers = await getShipmentProviders(vendor.id, [itemId]);
        msg += `Providers JSON:\n\`\`\`json\n${JSON.stringify(providers, null, 2).slice(0, 2000)}\n\`\`\``;
      } else {
        msg += '❌ Could not find an order item ID in the response.';
      }
      await ctx.reply(msg);
    } catch(e) {
      await ctx.reply(`Debug Error: ${e.message}`);
    }
  });

  bot.command('debug_orderitems', async (ctx) => {
    if (String(ctx.chat.id) !== String(config.admin.telegramChatId)) return;
    const orderId = ctx.match?.trim();
    if (!orderId) return ctx.reply('Usage: /debug_orderitems <order ID>');
    const vendor = db.prepare('SELECT * FROM vendors LIMIT 1').get();
    if (!vendor) return ctx.reply('No vendors found in DB.');
    try {
      const raw = await getOrderItemsRaw(vendor.id, orderId);
      const items = await getOrderItems(vendor.id, orderId);
      const summary = items.map(item => ({
        id: item.id || item.order_item_id || item.orderItemId || null,
        status: item.status || item.orderItemStatus || item.order_item_status || null,
        keys: Object.keys(item || {})
      }));
      await ctx.reply('Raw Jumia order-items response:\n\`\`\`json\n' +
        JSON.stringify(raw, null, 2).slice(0, 3500) +
        '\n\`\`\`\nParsed items: ' + items.length +
        '\nItem summary: ' + JSON.stringify(summary).slice(0, 1200));
    } catch (e) {
      await ctx.reply('Order-items debug error: ' + e.message);
    }
  });

  bot.command('debug_hubs', async (ctx) => {
    if (String(ctx.chat.id) !== String(config.admin.telegramChatId)) return;
    const suppliedId = ctx.match?.trim();
    if (!suppliedId) return ctx.reply('Usage: /debug_hubs <orderId or orderItemId>');
    const vendor = db.prepare('SELECT * FROM vendors LIMIT 1').get();
    if (!vendor) return ctx.reply('No vendors found in DB.');
    try {
      // A UUID is treated as an order-item ID and queried directly.
      // Any other value is treated as a parent order ID and resolved to pending items.
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(suppliedId);
      let orderItemIds;
      if (isUuid) {
        orderItemIds = [suppliedId];
      } else {
        const items = await getOrderItems(vendor.id, suppliedId);
        orderItemIds = items
          .filter(i => (i.status || '').toUpperCase() === 'PENDING')
          .map(i => i.order_item_id || i.id)
          .filter(Boolean);
      }
      if (!orderItemIds.length) return ctx.reply('No PENDING order items found for that order ID.');
      const params = new URLSearchParams();
      orderItemIds.forEach(id => params.append('orderItemId', id));
      const raw = await jumiaFetch(vendor.id, `/orders/shipment-providers?${params.toString()}`, { method: 'GET' });
      await ctx.reply(`Queried order item ID(s): ${orderItemIds.join(', ')}\nRaw Providers JSON:\n\`\`\`json\n${JSON.stringify(raw, null, 2).slice(0, 4000)}\n\`\`\``);
    } catch(e) {
      await ctx.reply(`Debug Error: ${e.message}`);
    }
  });

  bot.command('sethub_item', async (ctx) => {
    const orderItemId = ctx.match?.trim();
    if (!orderItemId) return ctx.reply('Usage: /sethub_item <orderItemId>');
    const vendor = db.prepare('SELECT * FROM vendors WHERE telegram_chat_id = ?').get(String(ctx.chat.id));
    if (!vendor) return ctx.reply('Please /start to connect your Jumia seller account first.');
    try {
      const params = new URLSearchParams();
      params.append('orderItemId', orderItemId);
      const raw = await jumiaFetch(vendor.id, `/orders/shipment-providers?${params.toString()}`, { method: 'GET' });
      const seen = new Set();
      const options = (raw?.orderItems || []).flatMap(item => item.shipmentProviders || [])
        .filter(p => {
          const key = p.id || p.name;
          if (!key || seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .map(p => ({ id: p.id || p.name, name: p.name || p.id, trackingCodeRequired: !!p.trackingCodeRequired }));
      if (!options.length) return ctx.reply('Jumia returned no eligible hubs for this order item.');
      db.prepare('UPDATE vendors SET pending_hub_options = ?, pending_hub_order_ids = ? WHERE id = ?')
        .run(JSON.stringify(options), JSON.stringify([orderItemId]), vendor.id);
      const keyboard = new InlineKeyboard();
      options.forEach((p, i) => keyboard.text(p.name.slice(0, 60), `choose_hub_${i}`).row());
      await ctx.reply(`Choose your default hub for item ${orderItemId}:`, { reply_markup: keyboard });
    } catch (e) {
      await ctx.reply(`Failed to fetch hubs: ${e.message}`);
    }
  });

  bot.on('callback_query:data', handleCallbackQuery);
  bot.on('message:text', handleTextMessage);
  bot.catch(err => console.error('[telegram]', err.message));
  bot.start({ onStart: () => console.log('[telegram] Bot started') });
}

async function onboarding(conversation, ctx) {
  await ctx.reply('Welcome to Jumia Alerts!\n\nWhat is your business name?');
  const nameCtx = await conversation.waitFor('message:text');
  await ctx.reply('Email address?');
  const emailCtx = await conversation.waitFor('message:text');
  await ctx.reply('Country? Reply with: ng, ke, eg, ma, gh, or ci');
  const countryCtx = await conversation.waitFor('message:text');
  const country = countryCtx.message.text.toLowerCase().trim();
  if (!config.jumia.countryBases[country]) return ctx.reply('Invalid country. Send /start to retry.');
  await ctx.reply('Jumia Client ID?');
  const clientIdCtx = await conversation.waitFor('message:text');
  await ctx.reply('Jumia Refresh Token?\n\n⚠️ I will delete your message right after reading it.');
  const tokenCtx = await conversation.waitFor('message:text');
  try { await ctx.api.deleteMessage(ctx.chat.id, tokenCtx.message_id); } catch {}
  await ctx.reply('Validating…');
  try {
    const validated = await validateCredentials({ clientId: clientIdCtx.message.text.trim(), refreshToken: tokenCtx.message.text.trim(), country });
    const vendorId = crypto.randomUUID();
    db.prepare(`INSERT INTO vendors (id, business_name, email, telegram_chat_id, jumia_country, created_at) VALUES (?, ?, ?, ?, ?, ?)`).run(vendorId, nameCtx.message.text.trim(), emailCtx.message.text.trim(), String(ctx.chat.id), country, new Date().toISOString());
    storeVendorCredentials(vendorId, { clientId: clientIdCtx.message.text.trim(), refreshToken: validated.refreshToken });
    await ctx.reply(`✅ Connected: ${nameCtx.message.text}\n\nAuto-fulfill: ON\nHub: will be set when your first order arrives.`);
  } catch (err) { await ctx.reply(`❌ Validation failed: ${err.message}\n\nSend /start to try again.`); }
}

async function handleStart(ctx) {
  if (String(ctx.chat.id) === String(config.admin.telegramChatId)) return ctx.reply('👋 Admin mode active. Commands: /vendors, /broadcast, /debug');
  const vendor = db.prepare('SELECT * FROM vendors WHERE telegram_chat_id = ?').get(String(ctx.chat.id));
  if (vendor) return showDashboard(ctx, vendor);
  await ctx.conversation.enter('onboard');
}

async function showDashboard(ctx, vendor) {
  const text = `🏪 **Seller Dashboard**\n${vendor.business_name}\nHub: ${vendor.preferred_hub_id || 'Pending setup'}\nWhatsApp: ${vendor.whatsapp_status === 'confirmed' ? '✅ Linked' : '❌ Not linked'}\nAuto-Fulfill: ${vendor.auto_fulfill ? 'ON' : 'OFF'}\n\nWhat would you like to do?`;
  const keyboard = new InlineKeyboard().text('⏳ Pending', 'orders_pending_1').text('🚚 Ready to ship', 'orders_ready_1').row().text('📦 All Orders', 'orders_all_1').text('⚙️ Settings', 'settings').row().text('🔄 Refresh', 'dashboard_refresh').row();
  if (ctx.callbackQuery) await ctx.editMessageText(text, { parse_mode: 'Markdown', reply_markup: keyboard });
  else await ctx.reply(text, { parse_mode: 'Markdown', reply_markup: keyboard });
}

async function showSettings(ctx, vendor) {
  const text = `⚙️ **Settings**\n\nBusiness: ${vendor.business_name}\nHub ID: ${vendor.preferred_hub_id || 'Not set'}\nAuto-Fulfill: ${vendor.auto_fulfill ? 'ON 🟢' : 'OFF 🔴'}\nWhatsApp: ${vendor.whatsapp_status === 'confirmed' ? '✅ Linked' : '❌ Not linked'}\n\nTap a button below to change your settings.`;
  const keyboard = new InlineKeyboard().text(`Auto-Fulfill: ${vendor.auto_fulfill ? 'ON 🟢' : 'OFF 🔴'}`, 'toggle_autofill').row().text('🔄 Change Default Hub', 'change_hub').row().text('📱 Link / Update WhatsApp', 'link_whatsapp_settings').row().text('⬅️ Back to Dashboard', 'dashboard_refresh');
  await ctx.editMessageText(text, { parse_mode: 'Markdown', reply_markup: keyboard });
}

async function handleCallbackQuery(ctx) {
  await ctx.answerCallbackQuery();
  const data = ctx.callbackQuery.data;
  const vendor = db.prepare('SELECT * FROM vendors WHERE telegram_chat_id = ?').get(String(ctx.chat.id));
  if (!vendor) return ctx.reply('Please /start to onboard.');
  if (data.startsWith('choose_hub_')) {
    const index = Number(data.slice('choose_hub_'.length));
    let options;
    try { options = JSON.parse(vendor.pending_hub_options || '[]'); }
    catch { options = []; }
    if (!Number.isInteger(index) || index < 0 || index >= options.length) {
      return ctx.reply('That hub choice has expired. Please fetch the hubs again.');
    }
    const chosen = options[index];
    db.prepare('UPDATE vendors SET preferred_hub_id = ?, pending_hub_options = NULL, pending_hub_order_ids = NULL WHERE id = ?')
      .run(chosen.id, vendor.id);
    await ctx.editMessageText(`✅ Default hub saved:\n${chosen.name}`);
    return;
  }
  if (data === 'dashboard_refresh') return showDashboard(ctx, vendor);
  if (data === 'settings') return showSettings(ctx, vendor);
  if (data === 'toggle_autofill') {
    const newValue = vendor.auto_fulfill ? 0 : 1;
    db.prepare('UPDATE vendors SET auto_fulfill = ? WHERE id = ?').run(newValue, vendor.id);
    vendor.auto_fulfill = newValue;
    return showSettings(ctx, vendor);
  }
  if (data === 'link_whatsapp_settings') {
    const code = crypto.randomInt(100000, 1000000).toString();
    db.prepare('UPDATE vendors SET whatsapp_link_code = ?, whatsapp_link_exp = ? WHERE id = ?').run(code, Date.now() + 600000, vendor.id);
    const waLink = `https://wa.me/${config.whatsappPhone || ''}?text=LINK%20${code}`;
    const text = `📱 **Link WhatsApp**\n\nTap the button below to open WhatsApp.\nIt will automatically pre-fill the message: \`LINK ${code}\`\n\nJust hit Send!\n\n*(Expires in 10 mins)*`;
    return ctx.editMessageText(text, { parse_mode: 'Markdown', reply_markup: new InlineKeyboard().url('🟢 Open WhatsApp & Link', waLink).row().text('⬅️ Back to Settings', 'settings') });
  }
  if (data === 'change_hub') {
    await ctx.editMessageText('Looking for your most recent PENDING order to fetch eligible hubs...');
    try {
      const pendingOrders = await fetchOrdersByStatus(vendor.id, 'pending');
      if (!pendingOrders?.length) {
        return ctx.editMessageText('❌ No pending orders found. Jumia only provides eligible hubs for active order items.', {
          reply_markup: new InlineKeyboard().text('⬅️ Back to Settings', 'settings')
        });
      }

      let targetOrder = null;
      let orderItemIds = [];
      let options = [];
      let checkedOrderCount = 0;
      let checkedItemIds = [];
      let checkedOrderDiagnostics = [];

      // Check recent pending orders until one returns eligible shipment providers.
      for (const order of pendingOrders) {
        checkedOrderCount++;
        const items = await getOrderItems(vendor.id, order.id);
        const statuses = [...new Set(items.map(item =>
          String(item.status || item.orderItemStatus || item.order_item_status || 'NO_STATUS').toUpperCase().replace(/[ -]/g, '_')
        ))];
        const ids = items
          .filter(item => {
            const status = String(item.status || item.orderItemStatus || item.order_item_status || 'PENDING').toUpperCase().replace(/[ -]/g, '_');
            return status === 'PENDING';
          })
          .map(item => item.id || item.order_item_id || item.orderItemId)
          .filter(Boolean);
        checkedOrderDiagnostics.push(String(order.id) + ': ' + items.length + ' items; statuses=' + (statuses.join(',') || 'none') + '; pending IDs=' + ids.length);
        checkedItemIds.push(...ids);
        if (!ids.length) continue;

        const providers = await getShipmentProviders(vendor.id, ids);
        if (providers.length) {
          targetOrder = order;
          orderItemIds = ids;
          options = providers;
          break;
        }
      }

      if (!options.length) {
        const diagnosticIds = [...new Set(checkedItemIds)].slice(0, 8);
        const diagnostic = diagnosticIds.length ? diagnosticIds.join(', ') : 'none';
        return ctx.editMessageText(
          '❌ Jumia returned no eligible hubs.\n\nOrders checked: ' + checkedOrderCount +
          '\nPending item IDs found: ' + checkedItemIds.length +
          '\nItem IDs: ' + diagnostic +
          '\nOrder item diagnostics: ' + checkedOrderDiagnostics.join(' | ').slice(0, 900) +
          '\n\nSend /debug_orderitems <order ID> to inspect the raw items response.',
          { reply_markup: new InlineKeyboard().text('⬅️ Back to Settings', 'settings') }
        );
      }

      db.prepare('UPDATE vendors SET pending_hub_options = ?, pending_hub_order_ids = ? WHERE id = ?')
        .run(JSON.stringify(options), JSON.stringify(orderItemIds), vendor.id);

      const keyboard = new InlineKeyboard();
      options.forEach((hub, index) => keyboard.text(hub.name.slice(0, 60), `choose_hub_${index}`).row());
      keyboard.text('⬅️ Back to Settings', 'settings');

      await ctx.editMessageText(
        `📦 Choose your new default hub (based on Order #${targetOrder.number}):`,
        { reply_markup: keyboard }
      );
    } catch (e) {
      await ctx.editMessageText(`❌ Failed to fetch hubs: ${e.message}`, {
        reply_markup: new InlineKeyboard().text('⬅️ Back to Settings', 'settings')
      });
    }
    return;
  }
  if (data.startsWith('orders_')) {
    const parts = data.split('_'); const status = parts[1]; const page = Math.max(1, parseInt(parts[2] || '1', 10) || 1);
    await ctx.editMessageText(`Fetching ${status} orders (Page ${page})…`);
    try {
      const orders = await fetchOrdersByStatus(vendor.id, status);
      if (!orders.length) return ctx.editMessageText(`No ${status} orders found.`, { reply_markup: new InlineKeyboard().text('⬅️ Back', 'dashboard_refresh') });
      const limit = 5; const totalPages = Math.ceil(orders.length / limit); const currentOrders = orders.slice((page - 1) * limit, page * limit);
      const keyboard = new InlineKeyboard();
      currentOrders.forEach(o => keyboard.text(`Order ${o.number} · ${o.status}`, `view_order_${o.id}`).row());
      if (page > 1) keyboard.text('⬅️ Prev', `orders_${status}_${page - 1}`);
      if (page < totalPages) keyboard.text('Next ➡️', `orders_${status}_${page + 1}`);
      if (page > 1 || page < totalPages) keyboard.row();
      keyboard.text('🏠 Dashboard', 'dashboard_refresh');
      await ctx.editMessageText(`Orders (${status})\nPage ${page} of ${totalPages}\n\nTap an order for details.`, { reply_markup: keyboard });
    } catch (e) { await ctx.editMessageText(`Failed to fetch orders: ${e.message}`); }
    return;
  }
  if (data.startsWith('view_order_')) {
    const orderId = data.slice('view_order_'.length);
    await ctx.editMessageText(`Fetching details for #${orderId}…`);
    try {
      const items = await getOrderItems(vendor.id, orderId);
      let text = `Order #${orderId}\n\n`;
      items.forEach(i => { text += `• ${i.productName || i.name || i.product?.name || 'Item'} × ${i.quantity || 1} · ${i.price || i.unitPrice || '0'} · ${i.status || 'PENDING'}\n`; });
      const keyboard = new InlineKeyboard().text('🚚 Mark as Ready to Ship', `fulfill_order_${orderId}`).row().text('🗑️ Cancel Order', `request_cancel_${orderId}`).row().text('⬅️ Back', 'orders_all_1').text('🏠 Dashboard', 'dashboard_refresh');
      await ctx.editMessageText(text, { reply_markup: keyboard });
    } catch (e) { await ctx.editMessageText(`Failed to load: ${e.message}`); }
    return;
  }
  if (data.startsWith('fulfill_order_')) {
    const orderId = data.slice('fulfill_order_'.length);
    if (!vendor.preferred_hub_id) return ctx.reply('⚠️ You need to set a default hub first. Go to Settings -> Change Default Hub.');
    await ctx.editMessageText(`⏳ Processing Order #${orderId}... (Packing & Generating Label)`);
    try {
      const result = await fulfillOrder(vendor.id, orderId, null);
      if (result.ok) {
        if (result.label?.base64) {
          const buffer = Buffer.from(result.label.base64, 'base64');
          await ctx.replyWithDocument(new InputFile(buffer, `label-${orderId}.pdf`), { caption: `✅ Order #${orderId} is Ready to Ship!\n${result.label.trackingNo ? `Tracking: ${result.label.trackingNo}` : ''}` });
        }
        await ctx.editMessageText(result.label?.base64 ? `✅ Order #${orderId} successfully marked as Ready to Ship.` : `✅ Order #${orderId} marked Ready to Ship. Jumia did not return a printable label.`);
      } else {
        await ctx.editMessageText(`❌ Failed at stage "${result.stage}": ${result.reason}`);
      }
    } catch (e) { await ctx.editMessageText(`❌ Error: ${e.message}`); }
    return;
  }
  if (data.startsWith('request_cancel_')) {
    const orderId = data.slice('request_cancel_'.length); const code = crypto.randomInt(100000, 1000000).toString();
    pendingCancellations.set(String(ctx.chat.id), { code, orderId, expiresAt: Date.now() + 120000 });
    await ctx.editMessageText(`⚠️ **Confirmation Required**\n\nCancel Order #${orderId}?\nReply: \`/confirm ${code}\`\n*(Expires in 2 mins)*`, { parse_mode: 'Markdown' });
  }
}

async function handleTextMessage(ctx) {
  const text = ctx.message.text; const chatId = String(ctx.chat.id);
  const vendor = db.prepare('SELECT * FROM vendors WHERE telegram_chat_id = ?').get(chatId);
  if (vendor && vendor.pending_hub_options && /^\d+$/.test(text)) {
    const options = JSON.parse(vendor.pending_hub_options); const index = parseInt(text, 10) - 1;
    if (index >= 0 && index < options.length) {
      const chosen = options[index];
      db.prepare('UPDATE vendors SET preferred_hub_id = ?, pending_hub_options = NULL, pending_hub_order_ids = NULL WHERE id = ?').run(chosen.id, vendor.id);
      await ctx.reply(`✅ Hub saved: ${chosen.name}`);
    } else await ctx.reply(`Invalid choice. Reply with 1-${options.length}.`);
    return;
  }
  await ctx.reply('Send /start or /help for commands.');
}

async function handleCancelRequest(ctx) {
  const orderId = ctx.match?.trim(); if (!orderId) return ctx.reply('Usage: /cancel <orderId>');
  const code = crypto.randomInt(100000, 1000000).toString();
  pendingCancellations.set(String(ctx.chat.id), { code, orderId, expiresAt: Date.now() + 120000 });
  await ctx.reply(`⚠️ **Confirmation Required**\n\nCancel Order #${orderId}?\nReply: \`/confirm ${code}\`\n*(Expires in 2 mins)*`, { parse_mode: 'Markdown' });
}

async function handleCancelConfirm(ctx) {
  const pending = pendingCancellations.get(String(ctx.chat.id));
  if (!pending) return ctx.reply('No pending cancellation.');
  if (Date.now() > pending.expiresAt) { pendingCancellations.delete(String(ctx.chat.id)); return ctx.reply('Code expired.'); }
  if (ctx.match?.trim() !== pending.code) return ctx.reply('Incorrect code.');
  pendingCancellations.delete(String(ctx.chat.id)); await ctx.reply('✅ Verified. Cancelling...');
  try {
    const vendor = db.prepare('SELECT id FROM vendors WHERE telegram_chat_id = ?').get(String(ctx.chat.id));
    if (!vendor) throw new Error('Vendor account not found.');
    await cancelOrder(vendor.id, pending.orderId); await ctx.reply(`🗑️ Order #${pending.orderId} cancelled.`);
  } catch (e) { await ctx.reply(`❌ Failed: ${e.message}`); }
}

async function handleLinkWhatsAppCommand(ctx) {
  const vendor = db.prepare('SELECT * FROM vendors WHERE telegram_chat_id = ?').get(String(ctx.chat.id));
  if (!vendor) return ctx.reply('Onboard first.');
  const code = crypto.randomInt(100000, 1000000).toString();
  db.prepare('UPDATE vendors SET whatsapp_link_code = ?, whatsapp_link_exp = ? WHERE id = ?').run(code, Date.now() + 600000, vendor.id);
  const waLink = `https://wa.me/${config.whatsappPhone || ''}?text=LINK%20${code}`;
  await ctx.reply(`📱 **Link WhatsApp**\n\nTap the button below to open WhatsApp.\nIt will automatically pre-fill the message: \`LINK ${code}\`\n\nJust hit Send!\n\n*(Expires in 10 mins)*`, { parse_mode: 'Markdown', reply_markup: new InlineKeyboard().url('🟢 Open WhatsApp & Link', waLink) });
}

async function handleAdminVendors(ctx) {
  if (String(ctx.chat.id) !== String(config.admin.telegramChatId)) return;
  const rows = db.prepare('SELECT business_name, jumia_country, whatsapp_status FROM vendors').all();
  await ctx.reply(rows.map(v => `${v.business_name} (${v.jumia_country}) | WA: ${v.whatsapp_status}`).join('\n') || 'No vendors.');
}

async function handleAdminBroadcast(ctx) {
  if (String(ctx.chat.id) !== String(config.admin.telegramChatId)) return;
  const msg = ctx.match?.trim(); if (!msg) return ctx.reply('Usage: /broadcast <message>');
  pendingBroadcast = msg; await ctx.reply(`Preview:\n\n${msg}\n\nReply /broadcast_confirm to send.`);
}

async function handleAdminBroadcastConfirm(ctx) {
  if (String(ctx.chat.id) !== String(config.admin.telegramChatId)) return;
  if (!pendingBroadcast) return ctx.reply('No broadcast pending.');
  const vendors = db.prepare('SELECT id FROM vendors WHERE telegram_chat_id IS NOT NULL').all();
  await ctx.reply(`Sending to ${vendors.length} vendors…`); let ok = 0, fail = 0;
  for (const v of vendors) { const sent = await sendTelegramAlert(v.id, `📢 ${pendingBroadcast}`); sent ? ok++ : fail++; await new Promise(r => setTimeout(r, 50)); }
  pendingBroadcast = null; await ctx.reply(`✅ Broadcast done.\nDelivered: ${ok}\nFailed: ${fail}`);
}

export async function sendTelegramHubOptions(vendorId, orderId, options) {
  if (!bot || !options?.length) return false;
  const vendor = db.prepare('SELECT telegram_chat_id FROM vendors WHERE id = ?').get(vendorId);
  if (!vendor?.telegram_chat_id) return false;
  const keyboard = new InlineKeyboard();
  options.forEach((hub, index) => keyboard.text(hub.name.slice(0, 55), 'choose_hub_' + index).row());
  db.prepare('UPDATE vendors SET pending_hub_options = ?, pending_hub_order_ids = ? WHERE id = ?')
    .run(JSON.stringify(options), JSON.stringify([orderId]), vendorId);
  try {
    await bot.api.sendMessage(vendor.telegram_chat_id, '📦 Choose a default shipment hub for pending order #' + orderId + ':', { reply_markup: keyboard });
    return true;
  } catch (error) {
    console.error('[telegram] Hub options could not be sent:', error.message);
    return false;
  }
}

export async function alertAdmin(text) { if (!bot || !config.admin.telegramChatId) return; try { await bot.api.sendMessage(config.admin.telegramChatId, `🚨 ${text}`); } catch (e) {} }
export async function sendTelegramAlert(vendorId, text) {
  if (!bot) return false; const v = db.prepare('SELECT telegram_chat_id FROM vendors WHERE id = ?').get(vendorId);
  if (!v?.telegram_chat_id) return false;
  try { await bot.api.sendMessage(v.telegram_chat_id, text); return true; } catch (e) { return false; }
}
export async function sendTelegramDocument(vendorId, buffer, fileName, caption) {
  if (!bot) return false; const v = db.prepare('SELECT telegram_chat_id FROM vendors WHERE id = ?').get(vendorId);
  if (!v?.telegram_chat_id) return false;
  try { await bot.api.sendDocument(v.telegram_chat_id, new InputFile(buffer, fileName), { caption }); return true; } catch (e) { return false; }
}
