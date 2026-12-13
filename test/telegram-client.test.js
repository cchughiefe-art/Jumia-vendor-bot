import test from 'node:test';
import assert from 'node:assert/strict';
import { createTelegramClient } from '../src/telegram/client.js';

test('Telegram client returns successful API results and posts JSON', async () => {
  let request;
  const client = createTelegramClient({
    token: 'test-token',
    stopSignal: new AbortController().signal,
    fetchImpl: async (url, options) => {
      request = { url, options };
      return Response.json({ ok: true, result: { message_id: 42 } });
    }
  });
  assert.deepEqual(await client.call('sendMessage', { chat_id: 7, text: 'hello' }), { message_id: 42 });
  assert.match(request.url, /bottest-token\/sendMessage$/);
  assert.equal(JSON.parse(request.options.body).text, 'hello');
});

test('Telegram client applies 429 retry-after before the next request', async () => {
  let calls = 0;
  const waits = [];
  let clock = 1000;
  const client = createTelegramClient({
    token: 'test-token',
    stopSignal: new AbortController().signal,
    now: () => clock,
    wait: async ms => { waits.push(ms); clock += ms; },
    fetchImpl: async () => {
      calls++;
      return calls === 1
        ? Response.json({ ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 2 } }, { status: 429 })
        : Response.json({ ok: true, result: true });
    }
  });
  await assert.rejects(client.call('sendMessage', {}), error => error.status === 429);
  assert.equal(await client.call('sendMessage', {}), true);
  assert.deepEqual(waits, [2000]);
});

test('Telegram client treats unchanged message edits as successful', async () => {
  const client = createTelegramClient({
    token: 'test-token',
    stopSignal: new AbortController().signal,
    fetchImpl: async () => Response.json({ ok: false, error_code: 400, description: 'message is not modified' }, { status: 400 })
  });
  assert.equal(await client.call('editMessageText', {}), true);
});

test('Telegram client rejects missing credentials before making a request', async () => {
  const client = createTelegramClient({ token: '', stopSignal: new AbortController().signal });
  await assert.rejects(client.call('sendMessage', {}), /token/);
});


test('Telegram client downloads a validated photo file without exposing its URL',async()=>{
  const calls=[];
  const client=createTelegramClient({
    token:'private-token',stopSignal:new AbortController().signal,
    fetchImpl:async(url,options)=>{
      calls.push({url,options});
      if(url.endsWith('/getFile'))return Response.json({ok:true,result:{file_path:'photos/photo.jpg',file_size:4}});
      return new Response(new Uint8Array([1,2,3,4]),{status:200,headers:{'content-type':'image/jpeg','content-length':'4'}});
    }
  });
  const result=await client.downloadFile('file-id');
  assert.deepEqual([...result.buffer],[1,2,3,4]);
  assert.equal(result.mimeType,'image/jpeg');
  assert.match(calls[0].url,/getFile$/);
  assert.match(calls[1].url,/file\/botprivate-token\/photos\/photo.jpg$/);
  assert.equal(calls[1].options.redirect,'error');
});

test('Telegram client rejects unsafe or oversized photo file metadata',async()=>{
  const client=createTelegramClient({
    token:'private-token',stopSignal:new AbortController().signal,
    fetchImpl:async()=>Response.json({ok:true,result:{file_path:'../secret',file_size:1}})
  });
  await assert.rejects(client.downloadFile('file-id'),/valid photo file/);
});
