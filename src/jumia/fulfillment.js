import db from '../db.js';
import { getOrderItems, getShipmentProviders, packOrders, markReadyToShip, printLabels } from './orders.js';

export async function fetchEligibleHubs(vendorId, orderId) {
  const items = await getOrderItems(vendorId, orderId);
  if (!items.length) throw new Error('No items found in this order.');
  
  // Check for id, order_item_id, or orderItemId
  const orderItemIds = items.map(i => i.id || i.order_item_id || i.orderItemId).filter(Boolean);
  if (!orderItemIds.length) throw new Error('Order items are missing IDs.');

  const providerSets = await Promise.all(orderItemIds.map(id => getShipmentProviders(vendorId, id)));
  const first = providerSets[0] || [];
  
  return first
    .filter(p => providerSets.every(set => set.some(q => String(q.id) === String(p.id))))
    .map(p => ({ id: p.id, name: p.name || p.providerName || p.id }));
}

export async function fulfillOrder(vendorId, orderId) {
  const vendor = db.prepare('SELECT * FROM vendors WHERE id = ?').get(vendorId);
  if (!vendor?.preferred_hub_id) return { ok: false, stage: 'hub', reason: 'No hub set' };

  try {
    const items = await getOrderItems(vendorId, orderId);
    const orderItemIds = items.map(i => i.id || i.order_item_id || i.orderItemId).filter(Boolean);
    if (!orderItemIds.length) return { ok: false, stage: 'items', reason: 'No items' };

    const packRes = await packOrders(vendorId, { order_item_ids: orderItemIds, shipment_provider_id: vendor.preferred_hub_id });
    if (packRes?.refused_items?.length > 0 || packRes?.refused?.length > 0) return { ok: false, stage: 'pack', reason: 'Jumia refused items.' };
    
    await markReadyToShip(vendorId, orderItemIds);
    await new Promise(r => setTimeout(r, 1500));
    
    const verifyItems = await getOrderItems(vendorId, orderId);
    if (!verifyItems.every(i => ['ready_to_ship', 'READY_TO_SHIP', 'packed'].includes(String(i.status).toLowerCase()))) {
      return { ok: false, stage: 'verify', reason: 'Jumia did not update.' };
    }
    
    const labelRes = await printLabels(vendorId, orderItemIds);
    const labels = labelRes?.labels || labelRes?.data || [];
    if (!labels.length) return { ok: false, stage: 'label', reason: 'Empty label response' };
    
    const first = labels[0];
    return { ok: true, label: { base64: first.labelContent || first.label_content || first.content, trackingNo: first.trackingNo || first.tracking_no } };
  } catch (err) { 
    return { ok: false, stage: 'api', reason: err.message }; 
  }
}
