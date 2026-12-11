import test from 'node:test';
import assert from 'node:assert/strict';
import {createOutboxDelivery} from '../src/notifications/outbox-delivery.js';

test('outbox delivery safely drains empty queues',async()=>{
 const calls=[];
 const store={get:()=>[],set:(...x)=>calls.push(['set',...x]),ack:id=>calls.push(['ack',id]),
  decodeNotice:x=>x,db:{exec:sql=>calls.push(['exec',sql.includes('whatsapp_order_retry')]),
   prepare:sql=>({all:()=>[],run:(...x)=>calls.push(['run',...x])})}};
 const service=createOutboxDelivery({store,orderIdPattern:/^[a-f0-9-]{36}$/i,stockReadback:async()=>'',feedActivity:{record(){}},
  telegramReply:async()=>{},telegramOwner:'10001',feedButtons:()=>[],telegramEnabled:true,
  sellerTools:{autoFulfillment:{photoSent(){}}},wa:{sendPhoto:async()=>{}},ownerPhone:'+2348000000000',
  sendWhatsAppNotice:async()=>{},logger:{log(){},error(){}}});
 await service.deliverTelegramNotices();
 await service.deliverOrderPhotos();
 await service.discardLegacyOrderNotices();
 await service.deliverOrderNotices();
 assert.deepEqual(calls[0],['exec',true]);
 assert.equal(calls.filter(x=>x[0]==='ack').length,0);
});

test('outbox delivery validates dependencies',()=>assert.throws(()=>createOutboxDelivery({}),/Cannot read properties|undefined/));

test('legacy WhatsApp photo fallback uses the injected owner phone',async()=>{
 const sent=[],marked=[];
 let queue=[{photo:'https://images.example/item.jpg',caption:'Order photo',attempts:0}];
 const store={get:key=>key==='whatsappPhotoQueue'?queue:undefined,set:(key,value)=>{if(key==='whatsappPhotoQueue')queue=value;},
  ack(){},decodeNotice:x=>x,db:{exec(){},prepare:()=>({all:()=>[],run(){}})}};
 const service=createOutboxDelivery({store,orderIdPattern:/^[a-f0-9-]{36}$/i,stockReadback:async()=>'',feedActivity:{record(){}},
  telegramReply:async()=>{},telegramOwner:'10001',feedButtons:()=>[],telegramEnabled:false,
  sellerTools:{autoFulfillment:{photoSent:(photo)=>marked.push(photo)}},
  wa:{sendPhoto:async(...args)=>sent.push(args)},ownerPhone:'2348000000000',
  sendWhatsAppNotice:async()=>{}});
 await service.deliverOrderPhotos();
 assert.deepEqual(sent,[['https://images.example/item.jpg','Order photo','2348000000000@s.whatsapp.net']]);
 assert.equal(queue.length,0);
 assert.equal(marked.length,1);
});
