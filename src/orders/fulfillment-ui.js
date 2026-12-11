export function createFulfillmentUi({ store, orderIdPattern, pendingOrders, telegramReply, orderButton }) {
  if (!store || typeof store.get !== 'function') throw new TypeError('A store is required');
  if (typeof orderIdPattern?.test !== 'function') throw new TypeError('An order ID pattern is required');
  if (typeof pendingOrders !== 'function' || typeof telegramReply !== 'function' || typeof orderButton !== 'function') {
    throw new TypeError('Fulfillment UI callbacks are required');
  }

  function rememberFulfillment(id) {
    const previous = store.get('telegramFulfillmentOrders') || [];
    store.set('telegramFulfillmentOrders', [id, ...previous.filter(order => order !== id)].slice(0, 50));
  }

  async function resumeFulfillment(chat) {
    const saved = store.get('telegramFulfillmentOrders') || [];
    const legacy = store.get('telegramFulfillmentOrder');
    const ids = [...new Set([...saved, legacy])].filter(id => orderIdPattern.test(id || ''));
    if (!ids.length) return pendingOrders(chat);
    return telegramReply(chat, 'Recent fulfillment orders. Tap one to refresh its status from Jumia.',
      ids.map(id => orderButton('Order ' + id, 'order:' + id)));
  }

  function showPackageSelection(chat, state, button = orderButton) {
    const buttons = state.eligible.map((item, index) => button(
      (state.selected.has(item.id) ? '✓ ' : '○ ') + [item.product?.name || 'Item', item.product?.variation, item.product?.sellerSku].filter(Boolean).join(' · '),
      'toggleItem:' + state.id + ':' + index));
    if (state.selected.size) buttons.push(button('Choose drop-off centre', 'chooseProvider:' + state.id));
    buttons.push(button('Cancel', 'order:' + state.order));
    return telegramReply(chat, state.selected.size + ' of ' + state.eligible.length +
      ' items selected for this package. Tap an item to include or remove it.', buttons);
  }

  return { rememberFulfillment, resumeFulfillment, showPackageSelection };
}
