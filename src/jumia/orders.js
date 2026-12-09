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
  const timeoutId = setTimeout(() => controller.abort(), 15000);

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

export async function fetchRecentOrders(vendorId) {
  const data = await jumiaFetch(vendorId, `/orders`);
  const orders = data?.orders || data || [];

  return orders.map(order => {
    let amountStr = 'N/A';
    const totalObj = order.totalAmountLocal || order.totalAmount;
    if (totalObj && typeof totalObj === 'object') {
      amountStr = `${totalObj.value || totalObj.amount || '0'} ${totalObj.currency || ''}`.trim();
    } else if (totalObj) amountStr = String(totalObj);

    return {
      ...order,
      id: String(order.id), 
      number: String(order.number || order.orderNumber || order.id),
      total: amountStr
    };
  });
}

export async function fetchOrdersByStatus(vendorId, status) {
  const orders = await fetchRecentOrders(vendorId);
  if (status === 'all') return orders;
  return orders.filter(o => (o.status || '').toLowerCase().includes(status.toLowerCase()));
}

export async function getOrderItems(vendorId, orderId) {
  const data = await jumiaFetch(vendorId, `/orders/items?orderId=${orderId}`);
  return data.items || []; 
}

// === USER'S EXACT FIX APPLIED HERE ===
export async function getShipmentProviders(vendorId, orderItemIds) {
  if (!orderItemIds || orderItemIds.length === 0) return [];

  // Official way: GET with repeated orderItemId query params
  const params = new URLSearchParams();
  orderItemIds.forEach(id => params.append('orderItemId', id));

  const data = await jumiaFetch(
    vendorId,
    `/orders/shipment-providers?${params.toString()}`,
    { method: 'GET' }
  );

  console.log('RAW shipment-providers response:', JSON.stringify(data, null, 2)); // ← keep this for debugging

  const providers = [];
  const seen = new Set();

  (data?.orderItems || []).forEach(item => {
    (item.shipmentProviders || []).forEach(p => {
      const key = p.id || p.name;
      if (key && !seen.has(key)) {
        seen.add(key);
        providers.push({
          id: p.id,
          name: p.name,
          trackingCodeRequired: !!p.trackingCodeRequired
        });
      }
    });
  });

  return providers;
}
// ===================================

export async function packItems(vendorId, orderItemIds, shippingProvider = null, deliveryType = 'DROPOFF', trackingCode = null) {
  const payload = { orderItemIds, deliveryType };
  if (shippingProvider) payload.shippingProvider = shippingProvider;
  if (trackingCode) payload.trackingCode = trackingCode;

  try {
    return await jumiaFetch(vendorId, '/v2/orders/pack', { method: 'POST', body: JSON.stringify(payload) });
  } catch (e) {
    return await jumiaFetch(vendorId, '/orders/pack', { method: 'POST', body: JSON.stringify(payload) });
  }
}

export async function printLabels(vendorId, orderItemIds) {
  return jumiaFetch(vendorId, '/orders/print-labels', { 
    method: 'POST', 
    body: JSON.stringify({ orderItemIds }) 
  });
}

export async function markReadyToShip(vendorId, orderItemIds) {
  return jumiaFetch(vendorId, '/orders/ready-to-ship', { 
    method: 'POST', 
    body: JSON.stringify({ orderItemIds }) 
  });
}

export async function cancelOrder(vendorId, orderId) {
  const items = await getOrderItems(vendorId, orderId);
  const orderItemIds = items.map(i => i.id).filter(Boolean);
  if (!orderItemIds.length) throw new Error('No items found to cancel.');
  return jumiaFetch(vendorId, '/orders/cancel', { 
    method: 'POST', 
    body: JSON.stringify({ orderItemIds }) 
  });
}
