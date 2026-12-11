export function createWriteFeedRecovery({store,orderIdPattern,telegramOwner}) {
 if(!store||!orderIdPattern)throw new TypeError('Write feed recovery dependencies are incomplete');
 async function recoverWriteFeeds() {
  for(const row of store.db.prepare("SELECT id,body FROM write_operations WHERE state='accepted'").all()) {
    const event=JSON.parse(store.unseal(row.body)),id=event.result?.feedId;
    if(!id||!orderIdPattern.test(id)||!event.path.startsWith('/feeds/products/'))continue;
    const product=event.payload?.products?.[0];if(!product?.sellerSku)continue;
    store.transaction(()=>{
      if(event.account && event.shopId) {
        const shop=store.get('sellerShop:'+event.shopId);if(!shop||shop.owner!==(event.account||telegramOwner))return;
        if(!store.get('toolFeed:'+id)&&!store.get('sellerFeed:'+id))store.set('toolFeed:'+id,{createdAt:event.at,user:shop.owner,shopId:shop.id,kind:'Recovered '+event.path.split('/').at(-1)+' submission',variant:{id:product.id,sku:product.sellerSku},target:product.stock??''});
      }else {
        const pending=store.get('pendingFeeds')||[];
        if(!pending.some(feed=>feed.id===id))store.set('pendingFeeds',[...pending,{id,label:'Recovered '+product.sellerSku,createdAt:event.at}]);
      }
      store.db.prepare("UPDATE write_operations SET state='tracked' WHERE id=?").run(row.id);
    });
  }
}
 return {recoverWriteFeeds};
}
