export function createOutboxDelivery(dependencies) {
 const {store,orderIdPattern,stockReadback,feedActivity,telegramReply,telegramOwner,feedButtons,
 telegramEnabled,sellerTools,wa,ownerPhone,sendWhatsAppNotice,now=Date.now,logger=console}=dependencies;
 store.db.exec(`
  CREATE TABLE IF NOT EXISTS whatsapp_order_retry (
    notice_id INTEGER PRIMARY KEY,
    attempts INTEGER NOT NULL,
    retry_at INTEGER NOT NULL
  )
`);
 async function deliverTelegramNotices() {
  const notices = store.db.prepare("SELECT id, text FROM outbox WHERE text LIKE 'Jumia feed %' ORDER BY id LIMIT 20").all().map(row => store.decodeNotice(row));
  for (const notice of notices) {
    const id = notice.text.match(/^Jumia feed ([a-f0-9-]{36}):/i)?.[1];
    if (!id || !orderIdPattern.test(id)) continue;
    const text = notice.text.split('\nUse !j feed ')[0];
    const readback = /^Jumia feed [^:]+: COMPLETED\n/.test(text) ? await stockReadback(id) : '';
    feedActivity.record(id, /^Jumia feed [^:]+: COMPLETED\n/.test(text) ? 'Completed' : 'Failed');
    await telegramReply(telegramOwner, text + readback, feedButtons(id));
    store.ack(notice.id);
  }
}

async function deliverOrderPhotos() {
  const queued = store.get('whatsappPhotoQueue') || [];
  if(telegramEnabled){
    // Drain legacy per-product photo jobs created by older releases. New order alerts
    // carry one image in the detailed alert itself, so these must not fan out messages.
    for(const photo of queued)sellerTools.autoFulfillment.photoSent(photo);
    if(queued.length)store.set('whatsappPhotoQueue',[]);
    return;
  }
  for (let index = 0; index < Math.min(queued.length, 10); index++) {
    const photo = queued[index];
    let retry;
    try {
      const current = photo.shopId ? store.get('sellerAlert:' + photo.shopId)?.jid :
        store.get('sellerAlert:account:' + telegramOwner)?.jid || c.ownerPhone + '@s.whatsapp.net';
      if ((!photo.owner || store.get('sellerShop:' + photo.shopId)?.owner === photo.owner) && (!photo.jid || photo.jid === current) && (photo.shopId || !store.get('legacyAlertsDisabled'))) {
        await wa.sendPhoto(photo.photo, photo.caption, photo.jid || current);
        sellerTools.autoFulfillment.photoSent(photo);
      }
    }
    catch {
      if (photo.attempts < 4) retry = { ...photo, attempts: photo.attempts + 1 };
      else {console.error('WhatsApp order photo exhausted retries');sellerTools.autoFulfillment.photoSent(photo,true);}
    }
    const pending = store.get('whatsappPhotoQueue') || [];
    store.set('whatsappPhotoQueue', [...pending.slice(1), ...(retry ? [retry] : [])]);
  }
}



async function discardLegacyOrderNotices() {
  const legacy=store.db.prepare("SELECT id FROM outbox WHERE text NOT LIKE 'Jumia feed %' ORDER BY id LIMIT 100").all();
  for(const notice of legacy)store.ack(notice.id);
}

async function deliverOrderNotices() {
  const notices = store.db.prepare(`
    SELECT outbox.id, outbox.text, COALESCE(retry.attempts, 0) AS attempts
    FROM outbox
    LEFT JOIN whatsapp_order_retry AS retry ON retry.notice_id = outbox.id
    WHERE outbox.text NOT LIKE 'Jumia feed %'
      AND (retry.retry_at IS NULL OR retry.retry_at <= ?)
    ORDER BY outbox.id LIMIT 20
  `).all(Date.now()).map(row => store.decodeNotice(row));
  for (const notice of notices) {
    try {
      await sendWhatsAppNotice(notice.text);
    } catch (error) {
      const attempts = notice.attempts + 1;
      const delayMs = Math.min(30_000 * 2 ** Math.min(attempts - 1, 6), 900_000);
      store.db.prepare(`
        INSERT INTO whatsapp_order_retry VALUES (?, ?, ?)
        ON CONFLICT(notice_id) DO UPDATE SET attempts = excluded.attempts, retry_at = excluded.retry_at
      `).run(notice.id, attempts, Date.now() + delayMs);
      const reason = ['Jumia order item lookup failed', 'Jumia returned no order items', 'WhatsApp message send failed'].find(message => message === error?.message)
        || 'Unexpected alert delivery error';
      console.error(`WhatsApp order alert deferred (queue #${notice.id}, attempt ${attempts}, retry in ${delayMs / 1000}s): ${reason}`);
      continue;
    }
    store.ack(notice.id);
    store.db.prepare('DELETE FROM whatsapp_order_retry WHERE notice_id = ?').run(notice.id);
  }
}
 return {deliverTelegramNotices,deliverOrderPhotos,discardLegacyOrderNotices,deliverOrderNotices};
}
