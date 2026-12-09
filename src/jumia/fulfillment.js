import db from '../db.js';
import { getOrderItems, getShipmentProviders, packItems, printLabels, markReadyToShip } from './orders.js';

// === USER'S EXACT FIX APPLIED HERE ===
export async function fetchEligibleHubs(vendorId, orderId) {
  const items = await getOrderItems(vendorId, orderId);
  const pendingItems = items.filter(i => (i.status || '').toUpperCase() === 'PENDING');

  if (!pendingItems.length) {
    return { dropshipping: false, options: [], error: 'No PENDING items found' };
  }

  const orderItemIds = pendingItems.map(i => i.id);
  const providers = await getShipmentProviders(vendorId, orderItemIds);

  if (!providers.length) {
    return {
      dropshipping: true,
      options: [],
      error: 'No hubs eligible for this order'
    };
  }

  const options = providers.map(p => ({
    id: p.id || p.name,
    name: p.name || p.id,
    trackingCodeRequired: p.trackingCodeRequired
  }));

  return { dropshipping: false, options };
}
// ===================================

export async function fulfillOrder(vendorId, orderId, preferredHubId = null, trackingCode = null) {
  const vendor = db.prepare('SELECT * FROM vendors WHERE id = ?').get(vendorId);

  try {
    const items = await getOrderItems(vendorId, orderId);
    const pendingItems = items.filter(i => (i.status || '').toUpperCase() === 'PENDING');
    
    if (!pendingItems.length) {
      return { ok: false, stage: 'items', reason: 'No PENDING items' };
    }

    const orderItemIds = pendingItems.map(i => i.id);
    const providers = await getShipmentProviders(vendorId, orderItemIds);
    
    if (!providers.length) {
      return { 
        ok: false, 
        stage: 'providers', 
        reason: 'No hubs eligible for this order' 
      };
    }

    let shippingProvider = preferredHubId || vendor.preferred_hub_id;
    
    if (shippingProvider) {
      const exists = providers.find(p => p.id === shippingProvider || p.name === shippingProvider);
      if (!exists) shippingProvider = null;
    }

    if (!shippingProvider) {
      shippingProvider = providers[0].name || providers[0].id;
    }

    const selected = providers.find(p => p.id === shippingProvider || p.name === shippingProvider);
    if (selected?.trackingCodeRequired && !trackingCode) {
      return {
        ok: false,
        stage: 'tracking',
        reason: `Tracking code is required for hub: ${shippingProvider}`
      };
    }

    await packItems(vendorId, orderItemIds, shippingProvider, 'DROPOFF', trackingCode);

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
    } catch (e) {
      console.log('Label error:', e.message);
    }

    await markReadyToShip(vendorId, orderItemIds);
    return { ok: true, label: labelData, hub: shippingProvider };

  } catch (err) {
    return { ok: false, stage: 'api', reason: err.message };
  }
}
