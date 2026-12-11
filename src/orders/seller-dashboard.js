export function createSellerDashboard(dependencies) {
 const {store,telegramOwner,telegramReply,orderButton,sellerTools,configureAccountAlerts,
 sellerOrderLinks,sellerOrderPages,sellerStockDrafts,fulfillmentSessions,handleFulfillment,
 sellerShopApi,c,orderIdPattern,readGlobalStock,catalogPhoto,telegram,randomUUID,operations,
 failureCode,orderQueuePages,verifiedOrder,shipmentStatuses,observeShipment,sendOrderImages,
 pendingUnpacked,itemMoney,shipmentDetails}=dependencies;
 async function sellerDashboard(user, chat, action, args = []) {
  const memberships = store.get('sellerMembership:' + user) || [];
  const shops = user===telegramOwner
    ? store.db.prepare("SELECT k FROM kv WHERE k LIKE 'sellerShop:%' ORDER BY k").all().map(({k})=>store.get(k)).filter(shop=>shop&&typeof shop.id==='string')
    : memberships.map(key => store.get(key)).filter(shop => shop && (shop.owner === user || ['viewer', 'packing'].includes(shop.staff?.[user])));
  if (['home:menu', '/start', '/menu', '/shops'].includes(action)) action = 'seller:shops';
  const [, operation, key, argument] = action.split(':');
  const selection = ['item', 'photos', 'fulfill', 'watch', 'unwatch'].includes(operation) ? sellerOrderLinks.get(key) : undefined;
  if (['item', 'photos', 'fulfill', 'watch', 'unwatch'].includes(operation) && (!selection || selection.user !== user || selection.expires <= Date.now())) {
    return telegramReply(chat, 'This order link expired. Open Orders again.');
  }
  const stockLink = operation === 'confirmStock' ? sellerStockDrafts.get(user) :
    operation === 'stockStatus' ? store.get('sellerFeed:' + key) : undefined;
  if (operation === 'stockStatus' && stockLink?.user !== user) return telegramReply(chat, 'This update is not available to your account.');
  const pageSelection = operation === 'page' ? sellerOrderPages.get(key) : undefined;
  if (operation === 'page' && (!pageSelection || pageSelection.user !== user || pageSelection.expires <= Date.now())) return telegramReply(chat, 'This order list expired. Open Orders again.');
  const shopId = selection?.shopId || pageSelection?.shopId || stockLink?.shopId || key || (shops.length === 1 ? shops[0].id : undefined);
  const shop = shops.find(entry => entry.id === shopId);
  if ((!operation || operation === 'shops') && shops.length !== 1) {
    return telegramReply(chat, shops.length ? 'My Jumia shops' : 'No connected shops. Send /connect to add one.',
      shops.map(entry => orderButton(entry.name, 'seller:open:' + entry.id)));
  }
  if (!shop) return telegramReply(chat, 'This shop is not available to your account.');
  const back = [orderButton('My shops', 'seller:shops')];
  const role = user===telegramOwner||shop.owner === user ? 'owner' : shop.staff[user];
  if (operation === 'fulfill' && role === 'viewer') return telegramReply(chat, 'Your role is view-only.', back);
  if (['staff', 'stock', 'stageStock', 'confirmStock', 'stockStatus'].includes(operation) && role !== 'owner') return telegramReply(chat, 'Only the shop owner can do that.', back);
  if (['stageStock', 'confirmStock', 'fulfill'].includes(operation) || (operation === 'staff' && args[1] !== 'off')) {
    const isLabel = operation === 'fulfill' && (selection?.nextAction?.startsWith('label:') ||
      (selection?.nextAction?.startsWith('package:') && fulfillmentSessions.get(String(chat))?.step === 'label'));
    const error = !isLabel && sellerTools.writeError(user===telegramOwner?telegramOwner:shop.owner);
    if (error) return telegramReply(chat, error, back);
  }
  if (['alerts', 'alertSet', 'alertVerify'].includes(operation)) {
    if (role !== 'owner' || shop.owner!==user) return telegramReply(chat, 'Only the shop owner can manage WhatsApp alerts for this account.', back);
    return configureAccountAlerts(user, chat, operation, args[0]);
  }
  if (operation === 'staff') {
    const [id, access] = args;
    if (id === user || !/^[1-9]\d{0,15}$/.test(id || '') || !['viewer', 'packing', 'off'].includes(access)) return telegramReply(chat, 'Invalid staff assignment.', back);
    const staffError = access !== 'off' && user!==telegramOwner && sellerTools.staffError(user, shop, id);
    if (staffError) return telegramReply(chat, staffError, back);
    store.transaction(() => {
      const key = 'sellerShop:' + shop.id.toLowerCase();
      const staff = { ...shop.staff };
      if (access === 'off') delete staff[id];
      else staff[id] = access;
      store.set(key, { ...shop, staff });
      const links = (store.get('sellerMembership:' + id) || []).filter(link => link !== key);
      store.set('sellerMembership:' + id, access === 'off' ? links : [...links, key]);
    });
    fulfillmentSessions.delete(id);
    sellerTools.record(user, shop.id, 'Staff access changed', id + ' · ' + access);
    return telegramReply(chat, shop.name + ' · Staff access ' + (access === 'off' ? 'removed' : 'saved: ' + access), back);
  }
  if (!operation || operation === 'shops' || operation === 'open') return telegramReply(chat, shop.name + '\nChoose what you want to manage.', [
    orderButton('Recent orders', 'seller:orders:' + shop.id),
    ...(role === 'owner' ? [
      ...(shop.owner===user
        ? [orderButton('Manage products','tools:catalog'),orderButton('Update stock','tools:search'),orderButton('WhatsApp alerts','seller:alerts:'+shop.id),orderButton('Staff access','tools:staff')]
        : user===telegramOwner
          ? [orderButton('Manage products','tools:catalog'),orderButton('Update stock','seller:stock:'+shop.id)]
          : [])
    ] : []), orderButton('Seller tools', 'tools:home'), ...back
  ]);
  if (!['orders', 'page', 'item', 'photos', 'fulfill', 'watch', 'unwatch', 'stock', 'stageStock', 'confirmStock', 'stockStatus'].includes(operation)) return telegramReply(chat, 'Unknown shop action.', back);
  const sellerApi = sellerShopApi(shop,user);
  if (operation === 'stock') return telegramReply(chat, shop.name +
    '\nEnter /shop_stock ' + shop.id + ' SELLER_SKU NEW_TOTAL. You will see current stock before confirming.', back);
  if (operation === 'stageStock') {
    const [sku, total] = args;
    if (!sku || !/^(?:0|[1-9]\d{0,6})$/.test(total || '') || Number(total) > 1000000) {
      return telegramReply(chat, 'Enter a whole-number stock total between 0 and 1,000,000.', back);
    }
    const { product, variation } = await sellerApi.variation(sku);
    const listing = variation.businessClients?.find(entry => entry.code === c.businessClient);
    if (!orderIdPattern.test(variation.id) || listing?.qc?.status !== 'APPROVED') {
      return telegramReply(chat, 'This variant is not approved in the configured market.', back);
    }
    const current = await readGlobalStock({ id: variation.id, sku }, sellerApi);
    if (current === undefined) return telegramReply(chat, 'Could not verify current global stock.', back);
    if (current === Number(total)) return telegramReply(chat, shop.name + ' already shows ' + total + ' units.', back);
    const token = randomUUID();
    sellerStockDrafts.set(user, { token, shopId: shop.id, sku, id: variation.id, current, target: Number(total), expires: Date.now() + 120000 });
    const photo = catalogPhoto(product, variation);
    if (photo) await telegram('sendPhoto', { chat_id: chat, photo, caption: sku }).catch(() => {});
    return telegramReply(chat, shop.name + '\n' + [product.name, variation.variation, sku].filter(Boolean).join(' · ') +
      '\nGlobal stock: ' + current + ' → ' + total, [
      orderButton('Confirm stock update', 'seller:confirmStock:' + token), ...back
    ]);
  }
  if (operation === 'confirmStock') {
    const draft = sellerStockDrafts.get(user);
    if (!draft || draft.token !== key || draft.shopId !== shop.id || draft.expires <= Date.now()) {
      return telegramReply(chat, 'Stock confirmation expired. Start again.', back);
    }
    sellerStockDrafts.delete(user);
    const { variation } = await sellerApi.variation(draft.sku);
    const listing = variation.businessClients?.find(entry => entry.code === c.businessClient);
    if (variation.id !== draft.id || listing?.qc?.status !== 'APPROVED') throw new Error('Listing changed');
    const current = await readGlobalStock(draft, sellerApi);
    if (current !== draft.current) return telegramReply(chat, 'Current stock changed or could not be verified. Start again to review it.', back);
    const id = await sellerApi.feed('stock', { id: draft.id, sellerSku: draft.sku, stock: draft.target });
    if (!orderIdPattern.test(id)) throw new Error('Unexpected feed ID');
    sellerTools.record(user, shop.id, 'Stock submitted', draft.sku + ' → ' + draft.target);
    store.set('sellerFeed:' + id, { createdAt: Date.now(), shopId: shop.id, user, variant: { id: draft.id, sku: draft.sku }, target: draft.target });
    return telegramReply(chat, shop.name + '\nStock update submitted.', [
      orderButton('Check stock update', 'seller:stockStatus:' + id), ...back
    ]);
  }
  if (operation === 'stockStatus') {
    const update = store.get('sellerFeed:' + key);
    const feed = await sellerApi.feedStatus(key);
    const current = feed.status === 'COMPLETED' && !Number(feed.failed) ? await readGlobalStock(update.variant, sellerApi) : undefined;
    return telegramReply(chat, shop.name + '\nUpdate status: ' + (Number(feed.failed) ? 'Failed or partially failed' : feed.status || 'Unknown') +
      (current === undefined ? '' : '\nGlobal stock: ' + current + ' · requested ' + update.target), [
      orderButton('Refresh status', 'seller:stockStatus:' + key), ...back
    ]);
  }
  const scopedButton = (label, nextAction) => {
    if (nextAction.startsWith('order:')) return orderButton(label, 'seller:item:' + (selection.root || key));
    const token = randomUUID();
    sellerOrderLinks.set(token, { ...selection, root: selection.root || key, nextAction });
    while (sellerOrderLinks.size > 1000) sellerOrderLinks.delete(sellerOrderLinks.keys().next().value);
    return orderButton(label, 'seller:fulfill:' + token);
  };
  if (operation === 'fulfill') {
    if (!selection.nextAction) return telegramReply(chat, 'Open the order again.');
    const trackingCode = args[0];
    if (selection.nextAction.startsWith('tracking:') && !trackingCode) return;
    return handleFulfillment(chat, selection.nextAction, trackingCode, {
      api: sellerApi, shopId: shop.id, orderId: selection.orderId, button: scopedButton,
      refresh: () => sellerDashboard(user, chat, 'seller:item:' + (selection.root || key)),
      tracking: id => '/shop_tracking ' + scopedButton('Tracking', 'tracking:' + id)[0].callback_data.split(':').at(-1) + ' CODE'
    });
  }
  if (selection) {
    const { items } = await sellerApi.items(selection.orderId);
    if (!Array.isArray(items) || !items.length || items.some(item => item.shopId?.toLowerCase() !== shop.id)) {
      throw new Error('Order items could not be verified for this shop');
    }
    // Repair pre-existing shop links from the owner's verified account destination.
    const accountAlert = store.get('sellerAlert:account:' + shop.owner);
    if (accountAlert?.jid && store.get('sellerAlert:' + shop.id)?.jid !== accountAlert.jid) {
      store.set('sellerAlert:' + shop.id, { jid: accountAlert.jid, cursor: accountAlert.cursor, enabledAt: accountAlert.cursor });
    }
    const record = observeShipment(store, shop, selection.orderId, selection.number, items);
    if (['watch','unwatch'].includes(operation)) {
      if (role !== 'owner') return telegramReply(chat, 'Only the shop owner can manage shipment alerts.', back);
      // Old keyboards remain safe, but never disable the automatic default.
      store.set('shipmentWatches',(store.get('shipmentWatches')||[]).filter(w=>!(w.shopId===shop.id&&w.orderId===selection.orderId)));
    }
    if(operation==='photos')await sendOrderImages(chat, items);
    const lines = items.map(item => [
      item.product?.name || 'Unnamed item', item.product?.variation, item.product?.sellerSku,
      item.quantity == null ? null : 'Qty ' + item.quantity, itemMoney(item), item.status
    ].filter(Boolean).join(' · '));
    return telegramReply(chat, shop.name + '\nOrder ' + selection.number + '\n\n' +
      (lines.join('\n') || 'No items returned.') + '\n\n' + shipmentDetails(record, items) + '\nOrder-status updates: automatic on Telegram and linked WhatsApp. No per-order subscription needed.', [
        orderButton('🔄 Refresh shipment', 'seller:item:' + (selection.root || key)),
        orderButton('🖼 Product photos', 'seller:photos:' + (selection.root || key)),
        ...(role !== 'viewer' && pendingUnpacked(items).length ? [scopedButton('Choose drop-off centre', 'pack:' + selection.orderId)] : []),
        ...(role !== 'viewer' && items.some(item => item.status === 'PENDING' && item.trackingNumber) ? [scopedButton('Mark Ready to Ship', 'ready:' + selection.orderId)] : []),
        ...(role !== 'viewer' && items.some(item => item.status === 'READY_TO_SHIP' && item.trackingNumber) ? [scopedButton('Get shipping label', 'label:' + selection.orderId)] : []),
        orderButton('Active orders', 'seller:orders:' + shop.id), ...back
      ]);
  }
  const end = Date.now();
  const orders = [];
  const filter = pageSelection?.filter || (Object.hasOwn(shipmentStatuses, argument) || ['ACTIVE','ALL'].includes(argument) ? argument : 'ACTIVE');
  const status = filter === 'ACTIVE' ? 'PENDING,READY_TO_SHIP,SHIPPED' : filter === 'ALL' ? undefined : filter;
  const offset = pageSelection?.offset || 0;
  const windowEnd = Math.min(pageSelection?.end || end, end);
  const windowStart = windowEnd - 89 * 86400000;
  const currentWindow = pageSelection?.current ?? !pageSelection?.end;
  let incomplete = false;
  for await (const page of orderQueuePages(sellerApi, { status, start: windowStart, end: windowEnd, current: currentWindow }, error => {
    incomplete = true;
    operations.fail('sellerOrderList', error);
    console.error('Order list query deferred', failureCode(error));
  })) {
    for (const order of page) {
      if (!orderIdPattern.test(order.id) || orders.some(saved=>saved.id===order.id)) continue;
      const verified=await verifiedOrder(sellerApi,order,shop.id,status);
      if(verified&&!orders.some(saved=>saved.id===verified.id))orders.push(verified);
    }
    if (orders.length > offset+10) break;
  }
  for (const [token, link] of sellerOrderLinks) {
    if (link.expires <= end) sellerOrderLinks.delete(token);
  }
  const buttons = orders.slice(offset, offset+10).map(order => {
    const token = randomUUID();
    const number = order.number || order.id;
    sellerOrderLinks.set(token, { user, shopId: shop.id, orderId: order.id, number, expires: end + 300000 });
    return orderButton('Order ' + number + ' · ' + (shipmentStatuses[order.status] || order.status || 'Unknown'), 'seller:item:' + token);
  });
  while (sellerOrderLinks.size > 1000) sellerOrderLinks.delete(sellerOrderLinks.keys().next().value);
  const pagination = [];
  for (const [label, next] of [['Previous page',offset-10],['Next page',offset+10]]) {
    if (next < 0 || (next > offset && orders.length <= next)) continue;
    const token = randomUUID(); sellerOrderPages.set(token,{user,shopId:shop.id,filter,offset:next,end:windowEnd,current:currentWindow,expires:end+300000});
    pagination.push(...orderButton(label,'seller:page:'+token));
  }
  const history = [];
  for (const [label, target] of [['Older orders', windowStart - 1000], ...(windowEnd < end - 1000 ? [['Newer orders', Math.min(end, windowEnd + 89 * 86400000 + 1000)]] : [])]) {
    const token = randomUUID(); sellerOrderPages.set(token,{user,shopId:shop.id,filter,offset:0,end:target,current:target>=end-1000,expires:end+300000});
    history.push(...orderButton(label,'seller:page:'+token));
  }
  for (const [token,link] of sellerOrderPages) if(link.expires<=end)sellerOrderPages.delete(token);
  while(sellerOrderPages.size>1000)sellerOrderPages.delete(sellerOrderPages.keys().next().value);
  const filterButton = (label,value) => {
    let action='seller:orders:'+shop.id+':'+value;
    if(!currentWindow){const token=randomUUID();sellerOrderPages.set(token,{user,shopId:shop.id,filter:value,offset:0,end:windowEnd,current:false,expires:end+300000});action='seller:page:'+token;}
    return orderButton((filter===value?'✓ ':'') + label,action)[0];
  };
  const filters = [
    [filterButton('Pending','PENDING'),filterButton('Ready to Ship','READY_TO_SHIP'),filterButton('Shipped','SHIPPED')],
    [filterButton('Delivered','DELIVERED'),filterButton('Failed','FAILED'),filterButton('Cancelled','CANCELED')],
    [filterButton('All active','ACTIVE'),filterButton('All statuses','ALL'),filterButton('Returned','RETURNED')]
  ];
  const dateLabel = value => new Date(value).toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric',timeZone:c.orderTimeZone || (c.country==='NG'?'Africa/Lagos':'UTC')});
  const refresh = randomUUID();sellerOrderPages.set(refresh,{user,shopId:shop.id,filter,offset,...(!currentWindow?{end:windowEnd,current:false}:{}),expires:end+300000});
  return telegramReply(chat, shop.name + '\n' + (filter==='ACTIVE'?'Active orders · Pending, Ready to Ship and Shipped':filter==='ALL'?'All order statuses':shipmentStatuses[filter]) +
    '\n' + (currentWindow ? 'Current queue + recent orders + updates during ' : 'Updated during ') + dateLabel(windowStart) + ' – ' + dateLabel(windowEnd) + ' · 89 days\nPage ' + (offset/10+1) +
    '\n\n' + (buttons.length ? 'Tap an order for items, tracking and status. Use Next page for more orders or Older orders for earlier history.' : incomplete ? 'The order list could not be fully checked. Refresh orders to retry.' : 'No matching orders in the checked queues. Choose Older orders or another status.') +
    (incomplete && buttons.length ? '\n\nSome Jumia searches failed. This list may be incomplete; refresh to retry.' : ''),
    [...filters, ...(status==='PENDING'&&orders.length&&role!=='viewer'&&currentWindow&&!incomplete?[orderButton('✅ Select all pending · Bulk fulfilment','bulk:start:'+shop.id)]:[]),
      ...buttons, ...(pagination.length ? [pagination] : []), history, orderButton('Refresh orders','seller:page:'+refresh), orderButton('Order sections','tools:orderMenu'), ...back]);
}
 return {sellerDashboard};
}
