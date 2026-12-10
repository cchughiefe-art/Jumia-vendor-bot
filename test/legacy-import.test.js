import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCipheriv, randomBytes } from 'node:crypto';
import { Store } from '../src/store.js';
import { importLegacyVendors } from '../src/legacy-import.js';

const shopId='11111111-1111-1111-1111-111111111111';
function encrypted(value,keyHex){
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',Buffer.from(keyHex,'hex'),iv);
  const body=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),body]).toString('base64');
}

test('legacy vendor import preserves credentials, Telegram ownership, saved hub and auto-fulfilment',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'jumia-legacy-import-'));
  const key= randomBytes(32).toString('hex'),dataKey=randomBytes(32).toString('base64');
  const dbPath=join(dir,'jumia-saas.db'),legacy=new DatabaseSync(dbPath);
  legacy.exec(`CREATE TABLE vendors(id TEXT PRIMARY KEY,business_name TEXT,telegram_chat_id TEXT,jumia_country TEXT,auto_fulfill INTEGER,preferred_hub_id TEXT,active INTEGER,created_at TEXT);
    CREATE TABLE vendor_credentials(vendor_id TEXT PRIMARY KEY,encrypted_blob TEXT,updated_at TEXT);`);
  legacy.prepare('INSERT INTO vendors VALUES (?,?,?,?,?,?,?,?)').run('vendor-1','Imported shop','200','ng',1,'22222222-2222-2222-2222-222222222222',1,new Date().toISOString());
  legacy.prepare('INSERT INTO vendor_credentials VALUES (?,?,?)').run('vendor-1',encrypted({clientId:'client-1',refreshToken:'refresh-1'},key),new Date().toISOString());
  legacy.close();
  const store=new Store(join(dir,'data'),dataKey);
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
  let requests=0;
  const fetcher=async(url,options)=>{
    requests++;
    const parsed=new URL(url);
    if(parsed.pathname==='/token')return new Response(JSON.stringify({access_token:'access-1',refresh_token:'rotated-1',expires_in:3600}),{status:200,headers:{'content-type':'application/json'}});
    if(parsed.pathname==='/shops')return new Response(JSON.stringify({shops:[{id:shopId,name:'Imported Jumia Shop'}]}),{status:200,headers:{'content-type':'application/json'}});
    throw new Error('Unexpected URL '+url);
  };
  const result=await importLegacyVendors({store,path:dbPath,keyHex:key,fetcher});
  assert.equal(result.imported,1);assert.equal(result.failed,0);
  const shop=store.get('sellerShop:'+shopId);
  assert.equal(shop.owner,'200');assert.equal(shop.name,'Imported Jumia Shop');
  assert.deepEqual(store.get('sellerMembership:200'),['sellerShop:'+shopId]);
  assert.equal(store.get('sellerCredential:200:'+ (await import('node:crypto')).createHash('sha256').update('client-1').digest('hex')).oauth.refresh_token,'rotated-1');
  assert.equal(store.get('dropoff:'+shopId).id,'22222222-2222-2222-2222-222222222222');
  const automation=store.get('autoFulfillment:'+shopId);
  assert.equal(automation.enabled,true);assert.equal(automation.jid,'telegram:200');
  assert.equal(store.get('oauth').refresh_token,'rotated-1');
  const again=await importLegacyVendors({store,path:dbPath,keyHex:key,fetcher});
  assert.equal(again.alreadyImported,true);assert.equal(requests,2);
});
