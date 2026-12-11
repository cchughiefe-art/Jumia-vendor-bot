export function createSellerShopClient({Jumia,store,config,owner,api}) {
 if(typeof Jumia!=='function'||!store||!config||!api)throw new TypeError('Seller shop client dependencies are incomplete');
 const sellerTokenQueues=new Map(),sellerRequestQueues=new Map();
 function sellerShopApi(shop,actor=shop.owner) {
  const beforeRequest=(path,method)=>{
   const current=store.get('sellerShop:'+shop.id),platformAdmin=actor===owner,role=platformAdmin?'owner':current?.owner===actor?'owner':current?.staff?.[actor];
   if(!current||current.owner!==shop.owner||(!platformAdmin&&!['owner','viewer','packing'].includes(role)))throw Error('Shop access was revoked.');
   if(method!=='GET'&&!platformAdmin&&role!=='owner'&&!(role==='packing'&&/^\/(?:v2\/)?orders\/(?:pack|ready-to-ship|print-labels)$/.test(path)))throw Error('This role cannot submit that operation.');
  };
  if(shop.legacy) {
   const client=new Jumia({...config,shopId:shop.id,beforeRequest},store);
   client.token=force=>api.token(force);
   client.limited=fn=>api.limited(fn);
   return client;
  }
  const connection=store.get(shop.credentialKey);
  if(!connection?.oauth)throw new Error('Shop connection missing');
  const scopedStore={
   audit:event=>store.audit({...event,account:shop.owner,shopId:shop.id}),
   beginWrite:event=>store.beginWrite({...event,account:shop.owner,shopId:shop.id}),
   endWrite:(...args)=>store.endWrite(...args),
   get:key=>key==='oauth'?store.get(shop.credentialKey)?.oauth:undefined,
   set:(key,value)=>{
    if(key!=='oauth')throw new Error('Unexpected credential field');
    const current=store.get(shop.credentialKey);
    if(!current)throw new Error('Shop connection was removed');
    store.set(shop.credentialKey,{...current,oauth:value});
   }
  };
  const client=new Jumia({clientId:connection.clientId,country:config.country,orderTimeZone:config.orderTimeZone,shopId:shop.id,signal:config.signal,beforeRequest},scopedStore);
  let limiter=sellerRequestQueues.get(shop.credentialKey);
  if(!limiter){limiter={queue:Promise.resolve(),lastRequest:0};sellerRequestQueues.set(shop.credentialKey,limiter);}
  client.limited=fn=>Jumia.prototype.limited.call(limiter,fn);
  const token=client.token.bind(client);
  client.token=force=>{
   const previous=sellerTokenQueues.get(shop.credentialKey)||Promise.resolve();
   const current=previous.catch(()=>{}).then(()=>token(force));
   sellerTokenQueues.set(shop.credentialKey,current);
   return current.finally(()=>{if(sellerTokenQueues.get(shop.credentialKey)===current)sellerTokenQueues.delete(shop.credentialKey);});
  };
  return client;
 }
 return {sellerShopApi};
}
