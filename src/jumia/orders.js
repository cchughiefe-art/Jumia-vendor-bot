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
  const timeoutId = setTimeout(() => controller.abort(), 20000);
  try {
    const resp = await fetch(base + path, {
      ...options, signal: controller.signal,
      headers: { Accept: 'application/json', Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...options.headers }
    });
    if (!resp.ok) {
      const error = new Error('Jumia API error (' + resp.status + '): ' + await resp.text());
      error.status = resp.status;
      throw error;
    }
    return await resp.json();
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('Jumia API request timed out');
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

function normalizeOrders(data) {
  const list = Array.isArray(data) ? data : (data?.orders || data?.data?.orders || data?.data || []);
  if (!Array.isArray(list)) throw new Error('Unexpected Jumia orders response: orders array is missing');
  return list.map(order => {
    const totalObj = order.totalAmountLocal || order.totalAmount;
    let amountStr = 'N/A';
    if (totalObj && typeof totalObj === 'object') amountStr = String(totalObj.value ?? totalObj.amount ?? '0') + ' ' + (totalObj.currency || '');
    else if (totalObj != null) amountStr = String(totalObj);
    return { ...order, id: String(order.id || ''), number: String(order.number || order.orderNumber || order.id || ''), total: amountStr.trim() };
  }).filter(order => order.id);
}

export async function fetchRecentOrders(vendorId, status = null) {
  // Jumia defaults to today's orders without a date filter and allows a maximum
  // three-month date window. Follow nextToken until isLastPage.
  const now = new Date();
  const updatedAfter = new Date(now.getTime() - 89 * 86400000);
  const fmt = d => d.toISOString().slice(0, 10);
  const collected = [];
  const seenTokens = new Set();
  let token = null;
  for (let page = 0; page < 100; page++) {
    const params = new URLSearchParams();
    if (status) params.set('status', status);
    params.set('updatedAfter', fmt(updatedAfter));
    params.set('updatedBefore', fmt(now));
    params.set('sort', 'DESC');
    params.set('size', '100');
    if (token) params.set('token', token);
    const data = await jumiaFetch(vendorId, '/orders?' + params.toString());
    collected.push(...normalizeOrders(data));
    if (data?.isLastPage === true || !data?.nextToken) break;
    if (seenTokens.has(data.nextToken)) throw new Error('Jumia orders pagination returned a repeated nextToken');
    seenTokens.add(data.nextToken);
    token = data.nextToken;
    if (page === 99) throw new Error('Jumia orders pagination exceeded 100 pages');
  }
  const unique = new Map();
  for (const order of collected) unique.set(order.id, order);
  return [...unique.values()];
}

export async function fetchOrdersByStatus(vendorId, status) {
  const normalized = String(status || 'all').toLowerCase().replace(/[ -]/g, '_');
  const apiStatus = normalized === 'pending' ? 'PENDING'
    : normalized === 'ready_to_ship' || normalized === 'ready' ? 'READY_TO_SHIP' : null;
  const orders = await fetchRecentOrders(vendorId, apiStatus);
  if (normalized === 'all' || apiStatus) return orders;
  return orders.filter(order => String(order.status || '').toLowerCase().replace(/[ -]/g, '_').includes(normalized));
}

export async function getOrderItems(vendorId, orderId) {
  const params = new URLSearchParams();
  params.append('orderId', String(orderId));
  const data = await jumiaFetch(vendorId, '/orders/items?' + params.toString());
  const items = data?.items || data?.orderItems || data?.data?.items || [];
  return Array.isArray(items) ? items : [];
}

export async function getShipmentProviders(vendorId, orderItemIds) {
  const ids = [...new Set((orderItemIds || []).filter(Boolean).map(String))];
  if (!ids.length) return [];
  const params = new URLSearchParams();
  ids.forEach(id => params.append('orderItemId', id));
  const data = await jumiaFetch(vendorId, '/orders/shipment-providers?' + params.toString());
  const providers = [];
  const seen = new Set();
  (data?.orderItems || data?.data?.orderItems || []).forEach(item => {
    (item.shipmentProviders || []).forEach(provider => {
      if (!provider.id || seen.has(provider.id)) return;
      seen.add(provider.id);
      providers.push({ id: provider.id, name: provider.name || provider.id,
        trackingCodeRequired: Boolean(provider.requireTrackingCode ?? provider.requiredTrackingCode ?? provider.trackingCodeRequired) });
    });
  });
  return providers;
}

export async function packItems(vendorId, orderItemIds, shippingProviderId, deliveryType = 'DROPOFF', trackingCode = null) {
  if (!orderItemIds?.length) throw new Error('No order items supplied for packing.');
  if (!shippingProviderId) throw new Error('A Jumia shipment provider ID is required.');
  const packages = orderItemIds.map(id => {
    const entry = { orderItems: id, shipmentProviderId: shippingProviderId };
    if (trackingCode) entry.trackingCode = trackingCode;
    return entry;
  });
  try {
    return await jumiaFetch(vendorId, '/v2/orders/pack', { method: 'POST', body: JSON.stringify({ packages }) });
  } catch (error) {
    if (![404, 405, 501].includes(error.status)) throw error;
    const orderItems = orderItemIds.map(id => ({ id, shipmentProviderId: shippingProviderId }));
    return jumiaFetch(vendorId, '/orders/pack', { method: 'POST', body: JSON.stringify({ orderItems }) });
  }
}

export async function printLabels(vendorId, orderItemIds) {
  return jumiaFetch(vendorId, '/orders/print-labels', { method: 'POST', body: JSON.stringify({ orderItemIds }) });
}

export async function markReadyToShip(vendorId, orderItemIds) {
  return jumiaFetch(vendorId, '/orders/ready-to-ship', { method: 'POST', body: JSON.stringify({ orderItemIds }) });
}

export async function cancelOrder(vendorId, orderId) {
  const items = await getOrderItems(vendorId, orderId);
  const orderItemIds = items.map(item => item.order_item_id || item.id).filter(Boolean);
  if (!orderItemIds.length) throw new Error('No items found to cancel.');
  return jumiaFetch(vendorId, '/orders/cancel', { method: 'PUT', body: JSON.stringify({ orderItemIds }) });
}
