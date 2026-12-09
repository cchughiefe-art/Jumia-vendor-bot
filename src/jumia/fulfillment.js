import db from '../db.js';
import { getOrderItems, getShipmentProviders, packOrders, markReadyToShip, printLabels } from './orders.js';

export async function fetchEligibleHubs(vendorId, orderId) {
  const items = await getOrderItems(vendorId, orderId);
  if (!items.length) throw new Error('No items found in this order.');
  
  const orderItemIds = items.map(i => i.order_item_id).filter(Boolean);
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
    const orderItemIds = items.map(i => i.order_item_id).filter(Boolean);
    if (!orderItemIds.length) return { ok: false, stage: 'items', reason: 'No items' };

    // 1. PACK (camelCase payload)
    await packOrders(vendorId, orderItemIds, vendor.preferred_hub_id);
    
    // 2. WAIT FOR PACK TO PROPAGATE (repo waits for tracking number)
    await new Promise(r => setTimeout(r, 3000)); 
    const afterPack = await getOrderItems(vendorId, orderId);
    if (!afterPack.every(i => i.trackingNumber)) {
       // Give it a bit more time if needed, or fail gracefully
       await new Promise(r => setTimeout(r, 3000));
    }
    
    // 3. MARK READY TO SHIP (camelCase payload)
    await markReadyToShip(vendorId, orderItemIds);
    
    // 4. VERIFY
    await new Promise(r => setTimeout(r, 1500));
    const verifyItems = await getOrderItems(vendorId, orderId);
    if (!verifyItems.every(i => ['ready_to_ship', 'READY_TO_SHIP', 'packed'].includes(String(i.status).toLowerCase()))) {
      return { ok: false, stage: 'verify', reason: 'Jumia did not update status to ready-to-ship.' };
    }
    
    // 5. PRINT LABEL (camelCase payload)
    const labelRes = await printLabels(vendorId, orderItemIds);
    const labels = labelRes?.labels || labelRes?.data || [];
    if (!labels.length) return { ok: false, stage: 'label', reason: 'Empty label response' };
    
    const first = labels[0];
    return { ok: true, label: { base64: first.labelContent || first.label_content || first.content, trackingNo: first.trackingNo || first.tracking_no } };
  } catch (err) { 
    return { ok: false, stage: 'api', reason: err.message }; 
  }
}
