import test from 'node:test';
import assert from 'node:assert/strict';
import {createReliabilityCheck} from '../src/app/reliability-check.js';
test('reliability check imports fresh storage health and reports current issues',async()=>{
 const values=new Map(),calls=[];
 const readFile=async path=>path.includes('storage-health')?JSON.stringify({at:99000,healthy:true}):JSON.stringify({at:100001});
 const service=createReliabilityCheck({readFile,resolve:(...x)=>x.join('/'),store:{set:(...x)=>values.set(...x)},
  healthSnapshot:()=>({issues:[{code:'DB_WARN',count:1}]}),ownerIncidents:{tick:async issues=>calls.push(issues)},now:()=>400000});
 await service.checkReliability();
 assert.equal(values.get('operations:storage').healthy,true);
 assert.ok(calls[0].some(issue=>issue.code==='WORKER_STALL_RESTART'));
});
test('reliability check ignores stale watchdog events',async()=>{
 const calls=[];
 const service=createReliabilityCheck({readFile:async()=>JSON.stringify({at:1}),resolve:(...x)=>x.join('/'),
  store:{set(){}},healthSnapshot:()=>({issues:[]}),ownerIncidents:{tick:async issues=>calls.push(issues)},now:()=>400000});
 await service.checkReliability();
 assert.deepEqual(calls,[[]]);
});
