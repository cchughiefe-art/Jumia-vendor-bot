export function createSellerNotificationDelivery({ store, wa, sellerTools, operations, failureCode, log = console }) {
  if (!store || !wa || !sellerTools || !operations || typeof failureCode !== 'function') {
    throw new TypeError('Seller notification delivery dependencies are required');
  }
  let sending = false;

  async function deliverSellerNotifications() {
    if (!wa.online || sending) return;
    sending = true;
    try {
      for (const notice of store.dueNotifications()) {
        const current = store.get('sellerShop:' + notice.tenant);
        const recipient = store.get('sellerAlert:' + notice.tenant);
        if (!current || current.owner !== notice.payload.owner ||
            !(store.get('sellerMembership:' + current.owner) || []).includes('sellerShop:' + current.id) ||
            recipient?.jid !== notice.payload.jid) {
          store.completeNotification(notice.id, 'cancelled');
          sellerTools.billing.releaseIfTerminal('whatsapp:' + notice.id);
          continue;
        }
        const updateOrder = notice.payload.billing?.orderId;
        if (updateOrder && ['status', 'cancellation'].includes(notice.payload.billing.kind)) {
          const earlier = store.db.prepare("SELECT payload FROM notifications WHERE tenant=? AND state='pending' AND rowid<(SELECT rowid FROM notifications WHERE id=?)").all(notice.tenant, notice.id);
          if (earlier.some(row => {
            const payload = JSON.parse(store.unseal(row.payload));
            return payload.owner === notice.payload.owner && payload.jid === notice.payload.jid &&
              (payload.watchOrderId === updateOrder ||
                (['status', 'cancellation'].includes(payload.billing?.kind) && payload.billing.orderId === updateOrder));
          })) continue;
        }
        const billing = sellerTools.billing.begin('whatsapp:' + notice.id);
        if (!billing.allowed) continue;
        try {
          const firstPhoto = notice.payload.photos?.[0];
          if (firstPhoto) await wa.sendPhoto(firstPhoto.photo, String(notice.payload.text || '').slice(0, 1000), recipient.jid);
          else await wa.send(notice.payload.text, recipient.jid);
          store.transaction(() => {
            store.completeNotification(notice.id);
            sellerTools.billing.finish(billing);
            if (notice.payload.billing?.orderId && !['status', 'cancellation'].includes(notice.payload.billing.kind)) {
              sellerTools.autoFulfillment.alertSent(notice.tenant, notice.payload.billing.orderId, recipient.jid, firstPhoto ? [firstPhoto] : []);
            }
          });
          operations.success('sellerAlertDelivery');
          log.log('WhatsApp seller alert accepted');
        } catch (error) {
          store.failNotification(notice.id, failureCode(error));
          sellerTools.billing.releaseIfTerminal('whatsapp:' + notice.id);
          operations.fail('sellerAlertDelivery', error);
        }
      }
    } finally {
      sending = false;
    }
  }

  return { deliverSellerNotifications };
}
