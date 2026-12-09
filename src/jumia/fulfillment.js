import db from '../db.js';
import { getOrderItems, getShipmentProviders, packItems, printLabels, markReadyToShip } from './orders.js';

export async function fetchEligibleHubs(vendorId, orderId) {
  // Python: 1. Get items, filter PENDING
  const items = await getOrderItems(vendorId, orderId);
  const pendingItems = items.filter(i => i.status === 'PENDING');
  
  if (!pendingItems.length) return { dropshipping: false, options: [], error: 'No PENDING items found' };
  
  const orderItemIds = pendingItems.map(i => i.id);
  
  // Python: 2. Get shipment providers
  const providers = await getShipmentProviders(vendorId, orderItemIds);
  
  if (!providers || providers.length === 0) {
     return { dropshipping: true, options: [] };
  }
  
  // Python: Take name or code
  const options = providers.map(p => ({ 
    id: p.name || p.code, 
    name: p.name || p.code 
  }));
  
  return { dropshipping: false, options };
}

export async function fulfillOrder(vendorId, orderId, trackingCode = null) {
  const vendor = db.prepare('SELECT * FROM vendors WHERE id = ?').get(vendorId);
  
  try {
    const items = await getOrderItems(vendorId, orderId);
    const pendingItems = items.filter(i => i.status === 'PENDING');
    if (!pendingItems.length) return { ok: false, stage: 'items', reason: 'No PENDING items' };

    const orderItemIds = pendingItems.map(i => i.id);

    // 1. Get Providers (if not already passed as preferred_hub_id)
    let shippingProvider = vendor.preferred_hub_id;
    if (!shippingProvider && !trackingCode) {
        const providers = await getShipmentProviders(vendorId, orderItemIds);
        if (providers.length > 0) {
            shippingProvider = providers[0].name || providers[0].code;
        }
    }

    // 2. Pack (With trackingCode if dropshipping, or shippingProvider if Jumia Logistics)
    const deliveryType = trackingCode ? 'DROPOFF' : 'DROPOFF'; // Defaulting to DROPOFF as per Python
    await packItems(vendorId, orderItemIds, shippingProvider, deliveryType, trackingCode);
    
    // 3. Print Labels
    let labelData = null;
    try {
        const labelRes = await printLabels(vendorId, orderItemIds);
        const labels = labelRes?.labels || labelRes?.data || [];
        if (labels.length > 0) {
            labelData = { 
                base64: labels[0].labelContent || labels[0].label_content || labels[0].content, 
                trackingNo: labels[0].trackingNo || labels[0].tracking_no || trackingCode 
            };
        }
    } catch(e) {
        console.log("Label error:", e.message);
    }

    // 4. Ready to Ship
    await markReadyToShip(vendorId, orderItemIds);
    
    return { ok: true, label: labelData };
  } catch (err) { 
    return { ok: false, stage: 'api', reason: err.message }; 
  }
}
