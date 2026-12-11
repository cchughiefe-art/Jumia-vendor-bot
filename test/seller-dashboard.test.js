import test from 'node:test';
import assert from 'node:assert/strict';
import { createSellerDashboard } from '../src/orders/seller-dashboard.js';

test('seller dashboard lists no connected shops without leaking another account data', async () => {
 const replies=[];
 const store={get:()=>[],db:{prepare:()=>({all:()=>[]})}};
 const service=createSellerDashboard({
  store,telegramOwner:'owner',telegramReply:async(...args)=>replies.push(args),
  orderButton:(text,data)=>[{text,callback_data:data}],sellerTools:{},configureAccountAlerts:async()=>{},
  sellerOrderLinks:new Map(),sellerOrderPages:new Map(),sellerStockDrafts:new Map(),fulfillmentSessions:new Map(),
  handleFulfillment:async()=>{},sellerShopApi:()=>{},c:{businessClient:'jumia-ng',orderTimeZone:'Africa/Lagos',country:'NG'},
  orderIdPattern:/./,readGlobalStock:async()=>0,catalogPhoto:()=>undefined,telegram:async()=>{},
  randomUUID:()=> 'token',operations:{fail(){}},failureCode:e=>e.message,orderQueuePages:async function*(){},
  verifiedOrder:async()=>undefined,shipmentStatuses:{},observeShipment:()=>({}),sendOrderImages:async()=>{},
  pendingUnpacked:()=>[],itemMoney:()=>'',shipmentDetails:()=>''
 });
 await service.sellerDashboard('vendor','vendor','seller:shops');
 assert.equal(replies.length,1);
 assert.match(replies[0][1],/No connected shops/);
});

test('seller dashboard rejects unknown shop access', async () => {
 const replies=[];
 const service=createSellerDashboard({
  store:{get:()=>[],db:{prepare:()=>({all:()=>[]})}},telegramOwner:'owner',
  telegramReply:async(...args)=>replies.push(args),orderButton:(text,data)=>[{text,callback_data:data}],
  sellerTools:{},configureAccountAlerts:async()=>{},sellerOrderLinks:new Map(),sellerOrderPages:new Map(),
  sellerStockDrafts:new Map(),fulfillmentSessions:new Map(),handleFulfillment:async()=>{},sellerShopApi:()=>{},
  c:{businessClient:'jumia-ng',country:'NG'},orderIdPattern:/./,readGlobalStock:async()=>0,catalogPhoto:()=>undefined,
  telegram:async()=>{},randomUUID:()=> 'token',operations:{fail(){}},failureCode:e=>e.message,
  orderQueuePages:async function*(){},verifiedOrder:async()=>undefined,shipmentStatuses:{},observeShipment:()=>({}),
  sendOrderImages:async()=>{},pendingUnpacked:()=>[],itemMoney:()=>'',shipmentDetails:()=>''
 });
 await service.sellerDashboard('vendor','vendor','seller:open:missing');
 assert.match(replies.at(-1)[1],/not available/);
});
