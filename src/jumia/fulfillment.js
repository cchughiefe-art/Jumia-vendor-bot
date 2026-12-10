import db from '../db.js';
import { getOrderItems, getShipmentProviders, packItems, printLabels, markReadyToShip } from './orders.js';

const itemStatus = item => String(item.status || '').toUpperCase().replace(/[ -]/g, '_');
const itemId = item => item.order_item_id || item.id;

export async function fetchEligibleHubs(vendorId, orderId) {
  const items = await getOrderItems(vendorId, orderId);
  const pendingItems = items.filter(item => itemStatus(item) === 'PENDING' && (String(item.shipmentType || '').toLowerCase() === 'dropshipping' || item.isFulfilledByJumia === true));
  if (!pendingItems.length) return { dropshipping: false, options: [], error: 'No PENDING items found' };
  const orderItemIds = pendingItems.map(itemId).filter(Boolean);
  const providers = await getShipmentProviders(vendorId, orderItemIds);
  if (!providers.length) return { dropshipping: true, options: [], error: 'Jumia returned no eligible shipment providers for the pending items' };
  return { dropshipping: true, options: providers.map(provider => ({
    id: provider.id, name: provider.name || provider.id, trackingCodeRequired: Boolean(provider.trackingCodeRequired)
  })) };
}

export async function fulfillOrder(vendorId, orderId, preferredHubId = null, trackingCode = null) {
  const vendor = db.prepare('SELECT * FROM vendors WHERE id = ?').get(vendorId);
  if (!vendor) return { ok: false, stage: 'vendor', reason: 'Vendor account not found' };
  try {
    const items = await getOrderItems(vendorId, orderId);
    const pendingItems = items.filter(item => itemStatus(item) === 'PENDING' && (String(item.shipmentType || '').toLowerCase() === 'dropshipping' || item.isFulfilledByJumia === true));
    if (!pendingItems.length) return { ok: false, stage: 'items', reason: 'No PENDING items remain on this order' };
    const orderItemIds = pendingItems.map(itemId).filter(Boolean);
    if (!orderItemIds.length) return { ok: false, stage: 'items', reason: 'Jumia did not return order item IDs' };
    const providers = await getShipmentProviders(vendorId, orderItemIds);
    if (!providers.length) return { ok: false, stage: 'providers', reason: 'No eligible Jumia shipment providers were returned' };
    const requestedHub = preferredHubId || vendor.preferred_hub_id;
    const selected = requestedHub ? providers.find(provider => provider.id === requestedHub) : providers[0];
    if (requestedHub && !selected) return { ok: false, stage: 'providers', reason: 'The saved default hub is not eligible for this order. Choose an eligible hub in Settings.' };
    if (!selected?.id) return { ok: false, stage: 'providers', reason: 'The selected shipment provider has no valid ID' };
    if (selected.trackingCodeRequired && !trackingCode) return { ok: false, stage: 'tracking', reason: 'Tracking code is required for hub: ' + selected.name };

    const packResult = await packItems(vendorId, orderItemIds, selected.id, 'DROPOFF', trackingCode);
    const packErrors = packResult?.error?.packages || packResult?.error?.orderItems || packResult?.errors || [];
    const packedPackages = packResult?.success?.packages || packResult?.data?.success?.packages || [];
    const packedIds = packedPackages.map(entry => typeof entry.orderItems === 'string' ? entry.orderItems : entry.id).filter(Boolean);
    const readyIds = packedIds.length ? packedIds : (packErrors.length ? [] : orderItemIds);
    if (!readyIds.length) {
      return { ok: false, stage: 'pack', reason: packErrors.map(entry => entry.response?.message || entry.error || entry.message || 'An item could not be packed').join('; ') || 'Jumia did not confirm that any items were packed' };
    }

    const readyResult = await markReadyToShip(vendorId, readyIds);
    const readyErrors = readyResult?.error?.orderItems || readyResult?.error?.packages || readyResult?.errors || [];
    const readySuccess = readyResult?.success?.packages || readyResult?.data?.success?.packages || [];
    const readySuccessIds = readySuccess.map(entry => typeof entry.orderItems === 'string' ? entry.orderItems : entry.id).filter(Boolean);
    const labelIds = readySuccessIds.length ? readySuccessIds : (readyErrors.length ? [] : readyIds);
    if (!labelIds.length) {
      return { ok: false, stage: 'ready_to_ship', reason: readyErrors.map(entry => entry.response?.message || entry.message || 'An item could not be marked Ready to Ship').join('; ') || 'Jumia did not confirm Ready to Ship' };
    }
    if (packErrors.length || readyErrors.length) {
      return { ok: false, stage: 'partial', reason: 'Some items were processed, but Jumia returned item-level errors. Remaining pending items will be retried on the next scan.' };
    }
    let label = null;
    try {
      const labelResult = await printLabels(vendorId, labelIds);
      const labels = labelResult?.success?.labels || labelResult?.labels || labelResult?.data?.labels || labelResult?.data || [];
      const first = Array.isArray(labels) ? labels[0] : null;
      const content = first?.label || first?.labelContent || first?.label_content || first?.content;
      if (content) label = { base64: content, trackingNo: first.trackingNo || first.trackingNumber || first.tracking_no || trackingCode || null };
    } catch (error) {
      console.warn('[fulfillment] Label generation failed after Ready to Ship:', error.message);
    }
    return { ok: true, label, hub: selected.name, hubId: selected.id, orderItemIds };
  } catch (error) {
    return { ok: false, stage: 'api', reason: error.message };
  }
}
