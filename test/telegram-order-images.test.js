import test from 'node:test';
import assert from 'node:assert/strict';
import {createOrderImageDelivery} from '../src/telegram/order-images.js';

test('order image delivery deduplicates images and caps the batch at five',async()=>{
 const sent=[];
 const service=createOrderImageDelivery({jumiaPhoto:url=>url,telegram:async(method,args)=>sent.push([method,args])});
 await service.sendOrderImages(9,Array.from({length:7},(_,i)=>({product:{imageUrl:i<2?'same':'photo-'+i,name:'Item '+i}})));
 assert.equal(sent.length,5);
 assert.equal(sent[0][1].photo,'same');
 assert.equal(sent[0][1].chat_id,9);
});
test('order image delivery skips products without approved photo URLs',async()=>{
 const sent=[];
 const service=createOrderImageDelivery({jumiaPhoto:()=>undefined,telegram:async(...args)=>sent.push(args)});
 await service.sendOrderImages(9,[{product:{imageUrl:'bad'}}]);
 assert.equal(sent.length,0);
});
