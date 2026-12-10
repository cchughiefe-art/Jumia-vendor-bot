import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { createDecipheriv, createHash, randomUUID } from 'node:crypto';
import { Jumia } from './jumia.js';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
function decryptLegacy(blob, keyHex) {
  const key=Buffer.from(keyHex,'hex');
  if(key.length!==32)throw new Error('CREDENTIAL_ENCRYPTION_KEY must be a 32-byte hex key to import the old vendor database.');
  const data=Buffer.from(blob,'base64');
  if(data.length<29)throw new Error('Legacy credential record is too short.');
  const decipher=createDecipheriv('aes-256-gcm',key,data.subarray(0,12));
  decipher.setAuthTag(data.subarray(12,28));
  return JSON.parse(Buffer.concat([decipher.update(data.subarray(28)),decipher.final()]).toString('utf8'));
}

export async function importLegacyVendors({store,path='./jumia-saas.db',keyHex,signal,fetcher=fetch,now=()=>Date.now()}={}) {
  if(!existsSync(path))return {found:false,imported:0,failed:0};
  const prior=store.get('legacyVendorImportComplete');
  if(prior)return {found:true,alreadyImported:true,...prior,ownerCredential:store.get('legacyOwnerCredentials')};
  if(!keyHex)throw new Error('The legacy jumia-saas.db exists. Set CREDENTIAL_ENCRYPTION_KEY so its saved vendor credentials can be imported safely.');
  const legacy=new DatabaseSync(path);
  let imported=0,failed=0,firstCredential=null;
  try{
    const rows=legacy.prepare(`SELECT v.id,v.business_name,v.telegram_chat_id,v.jumia_country,v.auto_fulfill,v.preferred_hub_id,vc.encrypted_blob
      FROM vendors v LEFT JOIN vendor_credentials vc ON vc.vendor_id=v.id WHERE v.active=1 ORDER BY v.created_at`).all();
    for(const row of rows){
      const owner=String(row.telegram_chat_id||'').trim();
      if(!/^[1-9]\\d*$/.test(owner)||!row.encrypted_blob)continue;
      try{
        const creds=decryptLegacy(row.encrypted_blob,keyHex);
        if(typeof creds.clientId!=='string'||!creds.clientId||typeof creds.refreshToken!=='string'||!creds.refreshToken)throw new Error('Legacy vendor credentials are incomplete.');
        const memory=new Map();
        const scoped={get:key=>memory.get(key),set:(key,value)=>memory.set(key,value)};
        const country=String(row.jumia_country||'ng').toUpperCase();
        const client=new Jumia({clientId:creds.clientId,refreshToken:creds.refreshToken,country,signal},scoped,fetcher);
        const shops=[];
        for await(const page of client.pages('/shops',{},'shops')){
          for(const shop of page){
            if(!uuid.test(String(shop?.id||'')))continue;
            const id=shop.id.toLowerCase();
            if(!shops.some(item=>item.id===id))shops.push({id,name:String(shop.name||row.business_name||id).slice(0,100)});
          }
          if(shops.length>=50)break;
        }
        if(!shops.length)throw new Error('Jumia returned no verifiable shops for this legacy vendor.');
        const oauth=memory.get('oauth')||{refresh_token:creds.refreshToken};
        const credentialKey='sellerCredential:'+owner+':'+createHash('sha256').update(creds.clientId).digest('hex');
        store.set(credentialKey,{clientId:creds.clientId,oauth});
        if(!firstCredential)firstCredential={clientId:creds.clientId,refreshToken:oauth.refresh_token||creds.refreshToken,country,oauth};
        let membership=store.get('sellerMembership:'+owner)||[];
        for(const shop of shops){
          const shopKey='sellerShop:'+shop.id,existing=store.get(shopKey);
          if(existing&&existing.owner!==owner)continue;
          const saved={...existing,...shop,owner,credentialKey};
          store.set(shopKey,saved);
          if(!membership.includes(shopKey))membership.push(shopKey);
          if(row.preferred_hub_id){
            const hub={id:String(row.preferred_hub_id),name:'Saved default hub'};
            store.set('dropoff:'+shop.id,hub);
            if(Number(row.auto_fulfill)!==0&&!store.get('autoFulfillment:'+shop.id)){
              store.set('autoFulfillment:'+shop.id,{owner,credentialKey,jid:'telegram:'+owner,hub,enabled:true,enabledAt:now(),revision:randomUUID()});
            }
          }
        }
        store.set('sellerMembership:'+owner,membership);
        store.set('legacyImportedVendor:'+row.id,{owner,shops:shops.map(shop=>shop.id),importedAt:now()});
        imported++;
      }catch(error){
        failed++;
        store.set('legacyImportError:'+row.id,{at:now(),message:String(error.message||error).slice(0,300)});
      }
    }
    if(firstCredential){
      store.set('legacyOwnerCredentials',firstCredential);
      if(!store.get('oauth'))store.set('oauth',firstCredential.oauth);
    }
    const summary={imported,failed,completedAt:now()};
    if(failed===0)store.set('legacyVendorImportComplete',summary);
    return {found:true,...summary,ownerCredential:firstCredential};
  }finally{legacy.close();}
}
