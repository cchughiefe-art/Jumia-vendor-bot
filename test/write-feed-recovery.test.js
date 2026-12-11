import test from 'node:test';
import assert from 'node:assert/strict';
import {createWriteFeedRecovery} from '../src/orders/write-feed-recovery.js';

test('write feed recovery tracks accepted shop-scoped product feeds once',async()=>{
 const values=new Map([['sellerShop:shop-1',{id:'shop-1',owner:'vendor'}]]),calls=[];
 const event={result:{feedId:'12345678-1234-1234-1234-123456789012'},path:'/feeds/products/stock',
  payload:{products:[{sellerSku:'SKU-1',id:'87654321-1234-1234-1234-123456789012',stock:8}]},account:'vendor',shopId:'shop-1',at:100};
 const store={
  db:{prepare:sql=>({all:()=>[{id:4,body:'sealed'}],run:(...args)=>calls.push(['run',sql,...args])})},
  unseal:()=>JSON.stringify(event),transaction:fn=>fn(),get:key=>values.get(key),
  set:(key,value)=>values.set(key,value)
 };
 await createWriteFeedRecovery({store,orderIdPattern:/^[a-f0-9-]{36}$/i,telegramOwner:'owner'}).recoverWriteFeeds();
 assert.equal(values.get('toolFeed:12345678-1234-1234-1234-123456789012').target,8);
 assert.equal(calls.length,1);
});
test('write feed recovery ignores malformed or unrelated operations',async()=>{
 const store={db:{prepare:()=>({all:()=>[{id:1,body:'sealed'}],run(){}})},unseal:()=>JSON.stringify({result:{},path:'/other',payload:{}}),transaction:fn=>fn(),get:()=>undefined,set(){}};
 await createWriteFeedRecovery({store,orderIdPattern:/./,telegramOwner:'owner'}).recoverWriteFeeds();
});
