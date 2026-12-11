export function createFulfillmentHandler({
  api, orderIdPattern, orderButton, showPendingOrder, showPackageSelection,
  fulfillmentItems, availableProviders, pendingUnpacked, fulfillmentSessions,
  store, telegramReply, sendShippingLabel, sellerTools, rememberFulfillment,
  randomUUID, delay, now = Date.now
}) {
  for (const [name, value] of Object.entries({
    api, orderIdPattern, orderButton, showPendingOrder, showPackageSelection,
    fulfillmentItems, availableProviders, pendingUnpacked, fulfillmentSessions,
    store, telegramReply, sendShippingLabel, sellerTools, rememberFulfillment,
    randomUUID, delay
  })) {
    if (value == null) throw new TypeError('Missing fulfillment dependency: ' + name);
  }

  async function handleFulfillment(chat, action, tracking, scope) {
  const orderApi = scope?.api || api;
  const button = scope?.button || orderButton;
  const refresh = scope?.refresh || (id => showPendingOrder(chat, id));
  const [step, key, index] = action.split(':');
  if (step === 'pack' || step === 'ready' || step === 'label') {
    if (!orderIdPattern.test(key)) return;
    const items = await fulfillmentItems(key, orderApi, scope?.shopId);
    const state = { id: randomUUID(), chat: String(chat), shopId: scope?.shopId, order: key, labelShopId: scope?.shopId || items[0]?.shopId, expires: Date.now() + 300000 };
    if (step === 'pack') {
      const eligible = pendingUnpacked(items);
      if (!eligible.length) return refresh(key);
      const selection = { ...state, step: 'selectItems', eligible, selected: new Set(eligible.map(item => item.id)) };
      fulfillmentSessions.set(String(chat), selection);
      return showPackageSelection(chat, selection, button);

    }
    const status = step === 'ready' ? 'PENDING' : 'READY_TO_SHIP';
    const groups = new Map();
    for (const item of items) {
      if (item.status !== status || !item.trackingNumber) continue;
      const group = groups.get(item.trackingNumber) || [];
      group.push(item.id);
      groups.set(item.trackingNumber, group);
    }
    if (!groups.size) return refresh(key);
    const selection = { ...state, step, groups: [...groups] };
    fulfillmentSessions.set(String(chat), selection);
    return telegramReply(chat, step === 'ready' ? 'Choose the package to mark Ready to Ship.' : 'Choose the package label to download.',
      selection.groups.map(([number], i) => button(number, 'package:' + state.id + ':' + i)));
  }
  const state = fulfillmentSessions.get(String(chat));
  if (!state || state.chat !== String(chat) || state.shopId !== scope?.shopId || state.id !== key || Date.now() >= state.expires) {
    return telegramReply(chat, 'This fulfillment selection expired. Reopen the order.',
      scope?.orderId ? [button('Refresh order', 'order:' + scope.orderId)] : [button('Pending orders', 'orders:pending')]);
  }
  const back = [button('Refresh order', 'order:' + state.order)];
  if (step === 'toggleItem' && state.step === 'selectItems') {
    const item = state.eligible[Number(index)];
    if (!item) return;
    if (state.selected.has(item.id)) state.selected.delete(item.id);
    else state.selected.add(item.id);
    return showPackageSelection(chat, state, button);
  }
  if (step === 'chooseProvider' && state.step === 'selectItems' && state.selected.size) {
    const ids = [...state.selected];
    const { orderItems } = await orderApi.request('/orders/shipment-providers', { query: { orderItemId: ids } });
    const providers = availableProviders(orderItems, ids);
    const shopId = scope?.shopId || state.eligible[0]?.shopId;
    const preferred = shopId && store.get('dropoff:' + shopId);
    providers.sort((a, b) => Number(b.id === preferred?.id) - Number(a.id === preferred?.id));
    if (!providers.length) {
      await telegramReply(chat, 'No shared drop-off centre for this selection. Choose a smaller package.');
      return showPackageSelection(chat, state, button);
    }
    Object.assign(state, { step: 'pack', ids, providers, items: state.eligible.filter(item => state.selected.has(item.id)) });
    return telegramReply(chat, 'Choose a drop-off centre for ' + ids.length + ' selected items.',
      [...providers.map((provider, i) => button(provider.name, 'provider:' + state.id + ':' + i)), ...back]);
  }
  if (step === 'provider' && state.step === 'pack') {
    const provider = state.providers[Number(index)];
    if (!provider) return;
    state.provider = provider;
    const shopId = scope?.shopId || state.items[0]?.shopId;
    if (shopId) store.set('dropoff:' + shopId, { id: provider.id, name: provider.name });
    state.step = provider.trackingRequired ? 'tracking' : 'confirmPack';
    const summary = state.items.map(item => [item.product?.name || item.id, item.product?.variation, item.product?.sellerSku].filter(Boolean).join(' · ')).join('\n');
    if (provider.trackingRequired) return telegramReply(chat, 'Centre: ' + provider.name + '\n' + summary + '\nThis centre requires a tracking code. Send ' + (scope ? scope.tracking(state.id) : '/tracking CODE') + '.', back);
    return telegramReply(chat, 'Centre: ' + provider.name + '\n' + summary + '\nConfirm once the items are physically packed.',
      [button('Confirm packing', 'submitPack:' + state.id), ...back]);
  }
  if (step === 'tracking' && state.step === 'tracking') {
    if (!/^[A-Za-z0-9._-]{1,100}$/.test(tracking)) throw new Error('Use /tracking followed by the carrier tracking code');
    state.tracking = tracking;
    state.step = 'confirmPack';
    return telegramReply(chat, 'Confirm packing for ' + state.provider.name + ' with tracking code ' + tracking + '?',
      [button('Confirm packing', 'submitPack:' + state.id), ...back]);
  }
  if (step === 'package' && ['ready', 'label'].includes(state.step)) {
    const group = state.groups[Number(index)];
    if (!group) return;
    const [number, ids] = group;
    if (state.step === 'label') {
      const result = await orderApi.request('/orders/print-labels', { method: 'POST', body: { orderItemIds: ids } });
      const label = result.success?.labels?.find(entry => entry.trackingNumber === number);
      if (!label) throw new Error('Jumia did not generate this package label');
      return sendShippingLabel(chat, label, scope?.shopId || state.labelShopId);
    }
    Object.assign(state, { number, ids, step: 'confirmReady' });
    return telegramReply(chat, 'Mark package ' + number + ' Ready to Ship?',
      [button('Confirm Ready to Ship', 'submitReady:' + state.id), ...back]);
  }
  if (step === 'submitPack' && state.step === 'confirmPack') {
    fulfillmentSessions.delete(String(chat));
    let fresh;
    try {
      fresh = pendingUnpacked(await fulfillmentItems(state.order, orderApi, scope?.shopId));
    } catch {
      return telegramReply(chat, 'Could not check the order with Jumia before packing. No packing request was sent. Tap Refresh order to reopen it.', back);
    }
    if (!state.ids.every(id => fresh.some(item => item.id === id))) throw new Error('Order items changed. Refresh the order.');
    if (!scope) rememberFulfillment(state.order);
    let result;
    try {
      const shipmentProviderId = state.provider.id;
      const path = state.provider.trackingRequired ? '/v2/orders/pack' : '/orders/pack';
      const body = state.provider.trackingRequired
        ? { packages: [{ orderItems: state.ids, shipmentProviderId, trackingCode: state.tracking }] }
        : { orderItems: state.ids.map(id => ({ id, shipmentProviderId })) };
      result = await orderApi.request(path, { method: 'POST', body });
    } catch (error) {
      await telegramReply(chat, 'Jumia did not confirm packing. ' + error.message +
        '\nReopening the order to check the current status.', back);
      if (['TimeoutError', 'TypeError'].includes(error.name)) {
        for (const pause of [2000, 5000]) {
          await delay(pause);
          const items = await fulfillmentItems(state.order, orderApi, scope?.shopId).catch(() => []);
          const packed = state.ids.every(id => items.some(item => item.id === id && item.trackingNumber));
          if (packed) break;
        }
      }
      try { return await refresh(state.order); }
      catch { return telegramReply(chat, 'Jumia is still unavailable. Tap Refresh order to check its status before trying to pack again.', back); }
    }
    const packages = result.success?.packages || [];
    const packedIds = new Set(packages.flatMap(entry => entry.orderItems || []));
    if (state.ids.every(id => packedIds.has(id))) sellerTools.record(String(chat), scope?.shopId || fresh[0]?.shopId, 'Order packed', state.order);
    const trackingNumbers = [...new Set(packages.map(entry => entry.trackingNumber).filter(Boolean))];
    return telegramReply(chat, state.ids.every(id => packedIds.has(id)) &&
      !result.error?.packages?.length && !result.error?.orderItems?.length
      ? 'Packed. Tracking: ' + (trackingNumbers.join(', ') || 'pending') + '. Refresh to mark Ready to Ship.'
      : 'Jumia did not confirm every item as packed. Refresh the order to see what changed.', back);
  }
  if (step === 'submitReady' && state.step === 'confirmReady') {
    fulfillmentSessions.delete(String(chat));
    const fresh = await fulfillmentItems(state.order, orderApi, scope?.shopId);
    if (!state.ids.every(id => fresh.some(item => item.id === id && item.status === 'PENDING' && item.trackingNumber === state.number))) {
      throw new Error('Package status changed. Refresh the order.');
    }
    if (!scope) rememberFulfillment(state.order);
    const result = await orderApi.request('/orders/ready-to-ship', { method: 'POST', body: { orderItemIds: state.ids } });
    const confirmed = result.success?.packages?.flatMap(entry => entry.orderItemIds || entry.orderItems || []) || [];
    if (state.ids.every(id => confirmed.includes(id))) sellerTools.record(String(chat), scope?.shopId || fresh[0]?.shopId, 'Ready to Ship', state.order);
    return telegramReply(chat, state.ids.every(id => confirmed.includes(id)) && !result.error?.orderItems?.length
      ? 'Ready to Ship. Refresh the order to get the label.'
      : 'Jumia did not confirm every item as Ready to Ship. Refresh the order to see what changed.', back);
  }
  }

  return handleFulfillment;
}
