export function createOrderBrowser({
  api, apiDate, orderIdPattern, orderButton, telegramReply, sendOrderImages,
  itemMoney, pendingUnpacked, fulfillmentSessions, now = Date.now
}) {
  async function pendingOrders(chat, status = 'PENDING', offset = 0, orderNumber) {
    const orders = new Map();
    const end = now();
    for await (const page of api.orders({
      status, sort: 'DESC', size: 50,
      createdAfter: apiDate(end - 7 * 86400000), createdBefore: apiDate(end)
    })) {
      for (const order of page) {
        if (!orderIdPattern.test(order.id)) continue;
        if (orderNumber && String(order.number) !== orderNumber && order.id.toLowerCase() !== orderNumber.toLowerCase()) continue;
        orders.set(order.id, order);
      }
      if (orders.size > offset + 10 || (orderNumber && orders.size)) break;
    }
    const rows = [...orders.values()].slice(offset, offset + 10);
    const buttons = rows.map(order => orderButton('Order ' + (order.number || order.id), 'order:' + order.id));
    if (!orderNumber) {
      const navigation = [];
      if (offset > 0) navigation.push(...orderButton('Previous', 'orders:page:' + status + ':' + (offset - 10)));
      if (orders.size > offset + 10) navigation.push(...orderButton('Next', 'orders:page:' + status + ':' + (offset + 10)));
      if (navigation.length) buttons.push(navigation);
      buttons.push(orderButton('Search by order number', 'orders:search'));
    }
    const title = orderNumber ? 'Order search' : status === 'PENDING' ? 'Pending orders' : 'Ready to Ship orders';
    return telegramReply(chat, title + ' · last 7 days\n' +
      (rows.length ? 'Tap an order to open it.' : 'No matching orders.'), buttons);
  }

  async function showPendingOrder(chat, id) {
    if (!orderIdPattern.test(id)) return;
    const { items, orderNumber } = await api.items(id);
    if (!Array.isArray(items)) throw new Error('Jumia did not return an item list');
    await sendOrderImages(chat, items);
    const lines = items.map(item => [
      item.product?.name || 'Unnamed item', item.product?.variation,
      item.product?.sellerSku, item.status,
      item.quantity == null ? null : 'Qty ' + item.quantity, itemMoney(item)
    ].filter(Boolean).join(' · '));
    fulfillmentSessions.delete(String(chat));
    const buttons = [orderButton('Back to Pending Orders', 'orders:pending')];
    if (pendingUnpacked(items).length) buttons.unshift(orderButton('Choose drop-off centre', 'pack:' + id));
    if (items.some(item => item.status === 'PENDING' && item.trackingNumber)) buttons.unshift(orderButton('Mark Ready to Ship', 'ready:' + id));
    if (items.some(item => item.status === 'READY_TO_SHIP' && item.trackingNumber)) buttons.unshift(orderButton('Get shipping label', 'label:' + id));
    return telegramReply(chat, 'Order ' + (orderNumber || id) + '\n\n' + (lines.join('\n') || 'No items returned.'), buttons);
  }

  return { pendingOrders, showPendingOrder };
}
