import test from 'node:test';
import assert from 'node:assert/strict';
import { fulfillmentItems, availableProviders, pendingUnpacked } from '../src/orders/fulfillment-selection.js';

const id = '123e4567-e89b-12d3-a456-426614174000';

test('fulfillment item lookup validates shop scope and filters malformed item IDs', async () => {
  const api = { async items() { return { items: [
    { id, shopId: 'shop-a' }, { id: 'bad-id', shopId: 'shop-a' }
  ] }; } };
  assert.deepEqual(await fulfillmentItems('order', api, 'shop-a'), [{ id, shopId: 'shop-a' }]);
  await assert.rejects(fulfillmentItems('order', api, 'shop-b'), /Unexpected shop/);
  await assert.rejects(fulfillmentItems('order', { async items() { return {}; } }), /item list/);
});

test('available providers are intersected across every selected item', () => {
  const rows = [
    { id: 'item-a', shipmentProviders: [{ id, name: 'Drop off', requireTrackingCode: true }, { id: 'other' }] },
    { id: 'item-b', shipmentProviders: [{ id, name: 'Drop off' }, { id: 'only-b' }] }
  ];
  assert.deepEqual(availableProviders(rows, ['item-a', 'item-b']), [
    { id, name: 'Drop off', trackingRequired: true }
  ]);
});

test('available providers rejects malformed responses and handles empty selections', () => {
  assert.throws(() => availableProviders(null, []), /shipment options/);
  assert.deepEqual(availableProviders([], []), []);
});

test('pending unpacked selection includes only pending dropshipping items without tracking', () => {
  const items = [
    { id: '1', status: 'PENDING', shipmentType: 'DROPSHIPPING' },
    { id: '2', status: 'PENDING', shipmentType: 'dropshipping', trackingNumber: 'track' },
    { id: '3', status: 'READY_TO_SHIP', shipmentType: 'dropshipping' },
    { id: '4', status: 'PENDING', shipmentType: 'pickup' }
  ];
  assert.deepEqual(pendingUnpacked(items), [items[0]]);
  assert.deepEqual(pendingUnpacked(null), []);
});
