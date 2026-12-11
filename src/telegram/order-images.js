export function createOrderImageDelivery({telegram,jumiaPhoto}) {
 if(typeof telegram!=='function'||typeof jumiaPhoto!=='function')throw new TypeError('Order image delivery dependencies are incomplete');
 async function sendOrderImages(chat, items) {
  const images = new Map();
  for (const item of items) {
    const photo = jumiaPhoto(item.product?.imageUrl);
    if (photo) images.set(photo, [item.product?.name, item.product?.variation, item.product?.sellerSku].filter(Boolean).join(' · '));
  }
  for (const [photo, caption] of [...images].slice(0, 5)) {
    await telegram('sendPhoto', { chat_id: chat, photo, caption: caption.slice(0, 700) }).catch(() => {});
  }
}
 return {sendOrderImages};
}
