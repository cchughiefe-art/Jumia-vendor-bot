const orderIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export async function fulfillmentItems(id, orderApi, shopId) {
  if (!orderApi || typeof orderApi.items !== 'function') throw new TypeError('An order API is required');
  const { items } = await orderApi.items(id);
  if (!Array.isArray(items)) throw new Error('Jumia did not return an item list');
  if (shopId && items.some(item => item.shopId && item.shopId !== shopId)) {
    throw new Error('Unexpected shop on order item');
  }
  return items.filter(item => orderIdPattern.test(item.id));
}

export function availableProviders(rows, ids) {
  if (!Array.isArray(rows)) throw new Error('Jumia did not return shipment options');
  const choices = ids.map(id => rows.find(row => row.id === id)?.shipmentProviders || []);
  return (choices[0] || []).filter(provider =>
    orderIdPattern.test(provider.id) &&
    choices.every(list => list.some(option => option.id === provider.id))
  ).map(provider => ({
    id: provider.id,
    name: provider.name || provider.id,
    trackingRequired: choices.some(list => list.some(option =>
      option.id === provider.id && (option.requireTrackingCode || option.requiredTrackingCode)
    ))
  }));
}

export function pendingUnpacked(items) {
  if (!Array.isArray(items)) return [];
  return items.filter(item => item.status === 'PENDING' && !item.trackingNumber &&
    String(item.shipmentType).toLowerCase() === 'dropshipping');
}
