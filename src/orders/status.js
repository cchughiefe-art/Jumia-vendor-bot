export const shipmentStatuses = Object.freeze({
  PENDING: 'Pending',
  READY_TO_SHIP: 'Ready to ship',
  SHIPPED: 'Shipped',
  DELIVERED: 'Delivered',
  FAILED: 'Delivery failed',
  RETURNED: 'Returned',
  CANCELED: 'Cancelled',
});

export const orderStatus = value => {
  const status = String(value || 'UNKNOWN').toUpperCase().replaceAll('-', '_');
  return status === 'CANCELLED' ? 'CANCELED' : status;
};

export function shipmentDetails(record, items) {
  const packages = [...new Set(items.map(item => item.trackingNumber).filter(Boolean))];
  const lines = [
    'Shipment tracking',
    packages.length
      ? 'Tracking number' + (packages.length > 1 ? 's' : '') + ': ' + packages.join(', ')
      : 'Tracking number: not provided by Jumia',
  ];
  if (record?.history?.length) {
    lines.push('\nStatus history observed by this bot:');
    for (const event of record.history.slice(-6)) {
      lines.push(
        new Date(event.at).toLocaleString('en-GB', { timeZone: 'Africa/Lagos' }) +
          ' WAT · ' +
          [...new Set(event.states.map(state => shipmentStatuses[orderStatus(state.status)] || state.status))].join(', '),
      );
    }
  }
  lines.push(
    '\nRefresh checks Jumia again. Courier scan locations and delivery estimates are not supplied by this integration.',
  );
  return lines.join('\n');
}
