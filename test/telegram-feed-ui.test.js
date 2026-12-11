import test from 'node:test';
import assert from 'node:assert/strict';
import {createFeedUi} from '../src/telegram/feed-ui.js';
test('feed status validates IDs before calling Jumia',async()=>{
 let called=0;
 const ui=createFeedUi({store:{get:()=>undefined},telegramReply:async()=>{},orderButton:(text,data)=>[{text,callback_data:data}],
  startMenu:[],orderIdPattern:/^[a-f0-9-]{36}$/i,api:{feedStatus:async()=>{called++;}},readGlobalStock:async()=>0,stockLabel:String});
 await assert.rejects(ui.showFeedStatus(1,'invalid'),/Invalid feed ID/);
 assert.equal(called,0);
});
test('completed stock feed reports readback and verification',async()=>{
 const replies=[];
 const ui=createFeedUi({store:{get:key=>key==='stockFeed:id'?{variant:{id:'v'},target:5}:undefined},
  telegramReply:async(...args)=>replies.push(args),orderButton:(text,data)=>[{text,callback_data:data}],startMenu:[],
  orderIdPattern:/^id$/,api:{feedStatus:async()=>({status:'COMPLETED',failed:0})},
  readGlobalStock:async()=>5,stockLabel:String});
 await ui.showFeedStatus(2,'id');
 assert.match(replies[0][1],/verified/);
});
