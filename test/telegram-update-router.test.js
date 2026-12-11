import test from 'node:test';
import assert from 'node:assert/strict';
import {createTelegramUpdateRouter} from '../src/telegram/update-router.js';
function fixture(overrides={}) {
 const calls=[];
 const deps={
  store:{allowRequest:()=>true,acceptMessage:()=>true,get:()=>[],set(){},receiveUpdate:()=>true},
  telegram:async(...args)=>calls.push(['telegram',...args]),telegramReply:async(...args)=>calls.push(['reply',...args]),
  telegramOwner:'10001',vendorProgress:{handle:async()=>{}},telegramPanels:{page:()=>({text:'',keyboard:[]})},
  homeButton:[],sellerTools:{handle:async()=>false},bulkFulfillment:{handle:async()=>{}},
  c:{shopId:'',country:'NG',businessClient:'jumia-ng'},orderIdPattern:/^[a-f0-9-]{36}$/i,
  api:{pages:async function*(){},orders:async function*(){},items:async()=>({items:[]})},
  onboarding:{begin(){},submit:async()=>'',choose:()=>''},sellerDashboard:async()=>{},
  fulfillmentSessions:new Map(),configureAccountAlerts:async()=>{},wa:{online:false},
  orderAlertStatus:async()=>{},stockUpdateFlow:{clear(){},hasActiveSession:()=>false},
  monitor:{health:{}},homeText:'Home',startMenu:[],showNeedsAttention:async()=>{},showActivity:async()=>{},
  showFeedStatus:async()=>{},feedButtons:()=>[],handleFulfillment:async()=>{},orderButton:()=>[],
  pendingOrders:async()=>{},showPendingOrder:async()=>{},resumeFulfillment:async()=>{},
  handleStock:async()=>{},commands:{handle:async()=>''},feedActivity:{remember:()=>undefined},watchStock:async()=>{},
  ...overrides
 };
 return {router:createTelegramUpdateRouter(deps),calls};
}
test('Telegram router ignores non-private chats before processing commands',async()=>{
 const {router,calls}=fixture();
 await router.processTelegramUpdateBody({update_id:1,message:{from:{id:2},chat:{id:-2,type:'group'},text:'/start'}});
 assert.equal(calls.length,0);
});
test('Telegram router acknowledges callback when intake is rate limited',async()=>{
 const {router,calls}=fixture({store:{allowRequest:()=>false}});
 await router.processTelegramUpdateBody({update_id:2,callback_query:{id:'cb',from:{id:2},data:'home:menu',message:{chat:{id:2,type:'private'},from:{id:2}}}});
 assert.equal(calls[0][0],'telegram');
 assert.equal(calls[0][1],'answerCallbackQuery');
});
