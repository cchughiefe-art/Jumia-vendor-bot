import { getAccessToken } from './auth.js';
import db from '../db.js';
import { config } from '../config.js';

let lastRequestTime = 0;

export async function jumiaFetch(vendorId, path, options = {}) {
  const now = Date.now(); 
  const timeSinceLast = now - lastRequestTime;
  if (timeSinceLast < 350) await new Promise(r => setTimeout(r, 350 - timeSinceLast));
  lastRequestTime = Date.now();
  
  const token = await getAccessToken(vendorId);
  const vendor = db.prepare('SELECT jumia_country FROM vendors WHERE id = ?').get(vendorId);
  const base = config.jumia.countryBases[vendor?.jumia_country] || config.jumia.apiBase;
  
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);

  try {
    const resp = await fetch(`${base}${path}`, { 
      ...options, 
      signal: controller.signal,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...options.headers } 
    });
    clearTimeout(timeoutId);
    if (!resp.ok) throw new Error(`Jumia API error (${resp.status}): ${await resp.text()}`);
    return resp.json();
  } catch (error) {
    clearTimeout(timeoutId);
    if (error.name === 'AbortError') throw new Error('Jumia API request timed out');
    throw error;
  }
}

export async function fetchRecentOrders(vendorId, createdAfter) {
  const params = new URLSearchParams();
  if (createdAfter) params.set('created_after', createdAfter.toISOString());
  const data = await jumiaFetch(vendorId, `/orders?${params}`);
  const orders = data?.orders || data || [];

  return orders.map(order => {
    let amountStr = 'N/A';
    const totalObj = order.totalAmountLocal || order.totalAmount;
    if (totalObj && typeof totalObj === 'object') {
      amountStr = `${totalObj.value || totalObj.amount || '0'} ${totalObj.currency || ''}`.trim();
    } else if (totalObj) amountStr = String(totalObj);

    // Aggressively find the correct Order ID
    const correctId = order.id || order.orderId || order.code || order.number;

    return {
      ...order,
      id: String(correctId), 
      number: String(order.number || order.orderNumber || order.code || correctId),
      total: amountStr
    };
  });
}

export async function fetchOrdersByStatus(vendorId, status) {
  const orders = await fetchRecentOrders(vendorId, new Date(Date.now() - 30 * 24 * 60 * 60 * 1000));
  if (status === 'all') return orders;
  return orders.filter(o => (o.status || '').toLowerCase().includes(status.toLowerCase()));
}

export async function getOrderItems(vendorId, orderId) {
  if (!orderId || orderId === 'undefined') throw new Error('Invalid orderId passed to getOrderItems');
  
  const data = await jumiaFetch(vendorId, `/orders/items?orderId=${orderId}`);
  
  if (Array.isArray(data)) {
    if (data.length > 0 && data[0].items) {
      return data.flatMap(group => (group.items || []).map(item => ({
        ...item,
        order_item_id: item.order_item_id || item.orderItemId || item.id
      })));
    }
    return data.map(item => ({
      ...item,
      order_item_id: item.order_item_id || item.orderItemId || item.id
    }));
  }
  return [];
}

export async function getShipmentProviders(vendorId, orderItemId, orderId) {
  if (!orderItemId) throw new Error('Missing orderItemId');
  
  // Try 1: orderItemId
  let data = await jumiaFetch(vendorId, `/orders/shipment-providers?orderItemId=${orderItemId}`);
  let providers = Array.isArray(data) ? data : data?.shipment_providers || data?.shipmentProviders || [];
  if (providers.length > 0) return providers;

  // Try 2: orderId (sometimes required for Dropshipping)
  if (orderId) {
    data = await jumiaFetch(vendorId, `/orders/shipment-providers?orderId=${orderId}`);
    providers = Array.isArray(data) ? data : data?.shipment_providers || data?.shipmentProviders || [];
    if (providers.length > 0) return providers;
  }

  // Try 3: Both
  if (orderId) {
    data = await jumiaFetch(vendorId, `/orders/shipment-providers?orderId=${orderId}&orderItemId=${orderItemId}`);
    providers = Array.isArray(data) ? data : data?.shipment_providers || data?.shipmentProviders || [];
    if (providers.length > 0) return providers;
  }

  return [];
}

export async function packOrders(vendorId, orderItemIds, providerId) {
  const orderItems = orderItemIds.map(id => ({ id, shipmentProviderId: providerId }));
  return jumiaFetch(vendorId, '/orders/pack', { 
    method: 'POST', 
    body: JSON.stringify({ order_items: orderItems }) 
  });
}

export async function markReadyToShip(vendorId, orderItemIds) {
  return jumiaFetch(vendorId, '/orders/ready-to-ship', { 
    method: 'POST', 
    body: JSON.stringify({ order_item_ids: orderItemIds }) 
  });
}

export async function printLabels(vendorId, orderItemIds) {
  return jumiaFetch(vendorId, '/orders/print-labels', { 
    method: 'POST', 
    body: JSON.stringify({ order_item_ids: orderItemIds }) 
  });
}

export async function cancelOrder(vendorId, orderId) {
  const items = await getOrderItems(vendorId, orderId);
  const orderItemIds = items.map(i => i.order_item_id).filter(Boolean);
  if (!orderItemIds.length) throw new Error('No items found to cancel.');
  return jumiaFetch(vendorId, '/orders/cancel', { 
    method: 'PUT', 
    body: JSON.stringify({ order_item_ids: orderItemIds }) 
  });
}
