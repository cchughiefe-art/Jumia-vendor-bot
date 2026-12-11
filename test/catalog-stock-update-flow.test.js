import test from 'node:test';
import assert from 'node:assert/strict';
import {createStockUpdateFlow} from '../src/catalog/stock-update-flow.js';
function fixture(){const calls=[],values=new Map();const service=createStockUpdateFlow({
 store:{get:k=>values.get(k),set:(k,v)=>values.set(k,v),db:{prepare:()=>({run:(...a)=>calls.push(['delete',...a])})}},
 telegramReply:async(...a)=>calls.push(['reply',...a]),startMenu:[[{text:'Home',callback_data:'home:menu'}]],
 sellerTools:{menu:async(...a)=>calls.push(['seller-menu',...a])},telegramOwner:'10001',stockOwner:'telegram-stock:10001',
 randomUUID:(()=>{let n=0;return()=> 'session-'+(++n);})(),readGlobalStock:async()=>4,api:{products:async function*(){}},
 stockLabel:String,commands:{handle:async()=>''},feedActivity:{remember:()=>undefined},feedButtons:()=>[],
 telegram:async()=>{},catalogPhoto:()=>undefined,businessClient:'jumia-ng',now:()=>1000});return{service,calls};}
test('starts a fresh stock session and rejects stale buttons',async()=>{const{service,calls}=fixture();await service.handleStock({chat:{id:10001},text:'/update_stock'});assert.equal(service.hasActiveSession(),true);await service.handleStock({chat:{id:10001},text:''},'stock:old-session:confirm');assert.match(calls.at(-1)[2],/earlier stock session/);});
test('cancels and clears its stock session',async()=>{const{service}=fixture();await service.handleStock({chat:{id:10001},text:'/update_stock'});await service.handleStock({chat:{id:10001},text:''},'stock:session-1:cancel');assert.equal(service.hasActiveSession(),false);});
test('validates required dependencies',()=>assert.throws(()=>createStockUpdateFlow({}),/dependencies are incomplete/));
