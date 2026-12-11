import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {Store} from '../src/store.js';
import {observeShipment} from '../src/shipments.js';

const owner='200',shopId='11111111-1111-1111-1111-111111111111';
const orderId='22222222-2222-2222-2222-222222222222';
const itemId='33333333-3333-3333-3333-333333333333';
const jid='2348012345678@s.whatsapp.net';

test('one detailed Ready to Ship alert is queued per order, not per tracking or later status change',t=>{
  const dir=mkdtempSync(join(tmpdir(),'shipment-alerts-'));
  const store=new Store(dir,randomBytes(32).toString('base64'));
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
  const shop={id:shopId,name:'Pilot shop',owner};
  store.set('sellerShop:'+shopId,shop);
  store.set('sellerMembership:'+owner,['sellerShop:'+shopId]);
  store.set('sellerAlert:account:'+owner,{jid});
  const item={id:itemId,shopId,status:'PENDING',quantity:2,paidPriceLocal:5000,product:{name:'Phone glass',variation:'Black',sellerSku:'GLASS'}};

  observeShipment(store,shop,orderId,'12345',[item],1000);
  assert.equal(store.db.prepare("SELECT COUNT(*) n FROM telegram_replies WHERE state='pending'").get().n,0);
  assert.equal(store.db.prepare("SELECT COUNT(*) n FROM notifications WHERE state='pending'").get().n,0);

  item.status='READY_TO_SHIP';item.trackingNumber='TRACK-1';
  observeShipment(store,shop,orderId,'12345',[item],2000);
  assert.equal(store.db.prepare("SELECT COUNT(*) n FROM telegram_replies WHERE state='pending'").get().n,1);
  assert.equal(store.db.prepare("SELECT COUNT(*) n FROM notifications WHERE state='pending'").get().n,1);
  const saved=store.get('shipment:'+shopId+':'+orderId);
  assert.equal(saved.readyAlerted,true);

  item.trackingNumber='TRACK-2';
  observeShipment(store,shop,orderId,'12345',[item],3000);
  assert.equal(store.db.prepare("SELECT COUNT(*) n FROM telegram_replies WHERE state='pending'").get().n,1);
  assert.equal(store.db.prepare("SELECT COUNT(*) n FROM notifications WHERE state='pending'").get().n,1);
  item.status='SHIPPED';
  observeShipment(store,shop,orderId,'12345',[item],4000);
  observeShipment(store,shop,orderId,'12345',[item],5000);
  assert.equal(store.db.prepare("SELECT COUNT(*) n FROM telegram_replies WHERE state='pending'").get().n,2);
  assert.equal(store.db.prepare("SELECT COUNT(*) n FROM notifications WHERE state='pending'").get().n,2);
});
