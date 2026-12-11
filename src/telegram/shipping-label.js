export function createShippingLabelSender({ telegram, record, offerLabel }) {
  if (typeof telegram !== 'function' || typeof record !== 'function' || typeof offerLabel !== 'function') {
    throw new TypeError('Shipping label sender dependencies are incomplete');
  }

  return async function sendShippingLabel(chat, label, shopId) {
    if (typeof label?.label !== 'string' || label.label.length > 25000000) {
      throw new Error('Invalid shipping label size');
    }
    const pdf = Buffer.from(label.label, 'base64');
    if (pdf.subarray(0, 5).toString() !== '%PDF-') {
      throw new Error('Jumia did not return a PDF label');
    }
    const name = String(label.trackingNumber || 'jumia').replace(/[^a-z0-9_-]/gi, '').slice(0, 80);
    const body = new FormData();
    body.set('chat_id', String(chat));
    body.set('document', new Blob([pdf], { type: 'application/pdf' }), name + '-shipping-label.pdf');
    await telegram('sendDocument', body);
    record(String(chat), undefined, 'Shipping label downloaded', label.trackingNumber);
    await offerLabel(chat, label, shopId);
  };
}
