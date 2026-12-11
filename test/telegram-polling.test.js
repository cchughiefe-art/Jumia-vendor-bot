import test from 'node:test';
import assert from 'node:assert/strict';
import {createTelegramPollingService} from '../src/telegram/polling.js';

test('Telegram job records running then done after successful processing',async()=>{
 const calls=[];
 const service=createTelegramPollingService({
  c:{closing:false},store:{updateState:(...x)=>calls.push(['state',...x])},
  processTelegramUpdate:async update=>calls.push(['process',update.update_id]),
  operations:{fail:(...x)=>calls.push(['fail',...x])},failureCode:e=>e.message,
  telegramReply:async()=>{},telegram:async()=>{},telegramOwner:'10001',telegramStop:{signal:{aborted:true}},
  telegramWorkers:{pending:[],drain:async()=>{}},telegramCallbackWorkers:{pending:[],drain:async()=>{}},
  telegramQueueDepth:()=>0,telegramActiveTenants:new Set(),delay:async()=>{}
 });
 await service.executeTelegramJob({update_id:7,message:{from:{id:10001},chat:{id:10001},text:'/start'}});
 assert.deepEqual(calls,[['state',7,'running'],['process',7],['state',7,'done']]);
});

test('failed Telegram job is marked for review and sends a recovery prompt',async()=>{
 const calls=[];
 const service=createTelegramPollingService({
  c:{closing:false},store:{updateState:(...x)=>calls.push(['state',...x])},
  processTelegramUpdate:async()=>{throw new Error('write failed');},
  operations:{fail:(...x)=>calls.push(['fail',...x])},failureCode:e=>e.message,
  telegramReply:async(...x)=>calls.push(['reply',...x]),telegram:async()=>{},telegramOwner:'10001',
  telegramStop:{signal:{aborted:true}},telegramWorkers:{pending:[],drain:async()=>{}},
  telegramCallbackWorkers:{pending:[],drain:async()=>{}},telegramQueueDepth:()=>0,
  telegramActiveTenants:new Set(),delay:async()=>{}
 });
 await service.executeTelegramJob({update_id:8,message:{from:{id:10001},chat:{id:10001},text:'/start'}});
 assert.deepEqual(calls.filter(x=>x[0]==='state'),[['state',8,'running'],['state',8,'review']]);
 assert.equal(calls.at(-1)[0],'reply');
});

test('permanent Telegram 404 stops polling without a 60-second retry loop',async()=>{
 const methods=[],waits=[];
 const failure=Object.assign(new Error('Telegram HTTP 404'),{status:404});
 const service=createTelegramPollingService({
  c:{closing:false},store:{get:()=>undefined,db:{prepare:()=>({all:()=>[]})}},
  processTelegramUpdate:async()=>{},operations:{fail:()=>{},success:()=>{}},
  failureCode:e=>e.message,telegramReply:async()=>{},
  telegram:async method=>{methods.push(method);throw failure;},
  telegramOwner:'10001',telegramStop:{signal:{aborted:false}},
  telegramWorkers:{pending:[],drain:async()=>{}},
  telegramCallbackWorkers:{pending:[],drain:async()=>{}},
  telegramQueueDepth:()=>0,telegramActiveTenants:new Set(),
  delay:async ms=>waits.push(ms)
 });
 await service.pollTelegram();
 assert.deepEqual(methods,['getWebhookInfo']);
 assert.deepEqual(waits,[]);
});
