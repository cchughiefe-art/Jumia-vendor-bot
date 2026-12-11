import test from 'node:test';
import assert from 'node:assert/strict';
import {createShutdownService} from '../src/app/shutdown.js';
test('shutdown is idempotent and releases resources in order',async()=>{
 const calls=[];let stopped=false;
 const service=createShutdownService({getStopped:()=>stopped,setStopped:v=>{stopped=v;calls.push('stopped');},
  config:{},telegramStop:{abort:()=>calls.push('abort')},dashboardRefresh:{close:()=>calls.push('refresh-close')},
  heartbeat:1,timer:2,wa:{stop:()=>calls.push('wa-stop'),serial:Promise.resolve()},
  server:{close:()=>calls.push('server-close')},getTelegramTask:()=>Promise.resolve(),supervisor:{stop:async()=>calls.push('supervisor-stop')},
  running:Promise.resolve(),scheduledBackupService:{isRunning:()=>false},scheduledBackup:async()=>{},
  store:{release:()=>calls.push('release'),close:()=>calls.push('store-close')},processExit:code=>calls.push(['exit',code]),
  clearIntervalFn:()=>calls.push('clear-interval'),clearTimeoutFn:()=>calls.push('clear-timeout')});
 await service.shutdown(0);await service.shutdown(1);
 assert.deepEqual(calls,['stopped','abort','refresh-close','clear-interval','clear-timeout','wa-stop','server-close','supervisor-stop','release','store-close',['exit',0]]);
});
test('shutdown validates required dependencies',()=>assert.throws(()=>createShutdownService({}),/Shutdown service dependencies are incomplete/));
