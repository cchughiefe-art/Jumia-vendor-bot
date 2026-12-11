import test from 'node:test';
import assert from 'node:assert/strict';
import {createScheduledBackup} from '../src/app/scheduled-backup.js';
test('scheduled backup skips work when a recent verified remote backup exists',async()=>{
 let called=0;
 const store={get:key=>key==='operations:lastBackup'?{at:99000}:{verified:true,at:99000}};
 const service=createScheduledBackup({store,backupDirectory:'/data/backups',backupInterval:3600000,
  verifiedBackup:async()=>{called++;},operations:{success(){},fail(){}},buildRecoveryBundle:async()=>{},
  restoreRecoveryBundle:async()=>{},resolve:(...x)=>x.join('/'),rm:async()=>{},writeFile:async()=>{},
  telegramEnabled:false,sendRecoveryToTelegram:async()=>{},telegram:async()=>{},telegramToken:'',telegramOwner:'1',
  uploadSnapshot:async()=>{},fetchImpl:async()=>{},signal:{},now:()=>100000});
 await service.scheduledBackup();assert.equal(called,0);
});
test('scheduled backup validates required dependencies',()=>assert.throws(()=>createScheduledBackup({}),/Scheduled backup dependencies are incomplete/));
