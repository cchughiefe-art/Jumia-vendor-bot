export function createTelegramPollingService(dependencies) {
 const {c,store,processTelegramUpdate,operations,failureCode,telegramReply,telegram,telegramOwner,
 telegramStop,telegramWorkers,telegramCallbackWorkers,telegramQueueDepth,telegramActiveTenants,delay}=dependencies;
 async function executeTelegramJob(update) {
  if(c.closing)return;
  const id=update.update_id;
  const incoming=update.callback_query?.message||update.message;
  const actor=String((update.callback_query?.from||incoming?.from)?.id||'unknown');
  const action=update.callback_query?.data||incoming?.text?.trim()||'callback';
  console.log('Telegram worker started:',id,'actor:',actor,'action:',String(action).slice(0,80));
  store.updateState(id,'running');
  try {
    await processTelegramUpdate(update);
    store.updateState(id,'done');
    console.log('Telegram worker completed:',id,'actor:',actor);
  } catch(error) {
    store.updateState(id,'review');
    operations.fail('telegramWorker',error);
    console.error('Telegram worker failed:',id,'actor:',actor,failureCode(error),String(error?.message||'').slice(0,180));
    const message=update.callback_query?.message||update.message;
    try{if(message?.chat?.id)await telegramReply(message.chat.id,'This action could not finish. Refresh the order or product and check Activity before submitting another change.');}
    catch(replyError){console.error('Worker recovery response failed:',failureCode(replyError),String(replyError?.message||'').slice(0,180));}
  }
}
async function pollTelegram() {
  let offset=store.get('telegramOffset');
  let retryDelayMs = 5000;
  // This application uses getUpdates polling. Telegram forbids getUpdates while
  // a webhook is configured, so detect that condition instead of retrying forever.
  try {
    const webhook=await telegram('getWebhookInfo',{});
    if(webhook?.url) {
      // This bot is configured for long polling. Remove only the conflicting
      // webhook and preserve queued updates (drop_pending_updates=false).
      console.warn('Telegram webhook detected; removing it to restore getUpdates polling.');
      await telegram('deleteWebhook',{drop_pending_updates:false});
      console.log('Telegram webhook removed; pending updates preserved and polling will continue.');
    }
    operations.success('telegramWebhookCheck');
  } catch(error) {
    operations.fail('telegramWebhookCheck',error);
    console.error('Telegram webhook configuration check failed',failureCode(error),String(error?.message||'').slice(0,180));
    // Telegram 401/404 responses are permanent for this configured endpoint/token.
    // Do not continue into getMe/getUpdates and create an endless retry cycle.
    if ([401,404].includes(Number(error?.status))) {
      console.error('Telegram polling stopped: check TELEGRAM_BOT_TOKEN and the Bot API endpoint.');
      return;
    }
  }
  // Verify Telegram authentication/connectivity without logging the bot token.
  try {
    const me=await telegram('getMe',{});
    console.log('Telegram API authenticated; bot username:',me?.username||'unknown','owner ID configured:',Boolean(telegramOwner));
  } catch(error) {
    console.error('Telegram API authentication/connectivity check failed:',failureCode(error),String(error?.message||'').slice(0,180));
    if ([401,404].includes(Number(error?.status))) {
      console.error('Telegram polling stopped: check TELEGRAM_BOT_TOKEN and the Bot API endpoint.');
      return;
    }
  }
  // Interrupted jobs are never blindly replayed: some may have written upstream.
  for(const row of store.db.prepare("SELECT * FROM telegram_jobs WHERE state IN ('pending','running') ORDER BY id").all()) {
    if(row.state==='running') {store.updateState(row.id,'review');await telegramReply(row.tenant,'The server restarted during your last action. Check Activity or refresh the order/product before submitting another change.');continue;}
    let update;try{update=JSON.parse(store.unseal(row.body));}catch(error){store.updateState(row.id,'review');operations.fail('telegramInbox',error);continue;}
    if(update.credentialsRedacted){store.updateState(row.id,'review');await telegramReply(row.tenant,'Seller setup was interrupted. Send /connect to restart it.');continue;}
    if(telegramQueueDepth()>=380)await Promise.all([telegramWorkers.drain(),telegramCallbackWorkers.drain()]);
    const pool=update.callback_query?telegramCallbackWorkers:telegramWorkers;
    pool.submit(row.tenant,()=>executeTelegramJob(update)).catch(error=>operations.fail('telegramWorker',error));
  }
  try {
    while(!telegramStop.signal.aborted) {
      try {
        const updates=await telegram('getUpdates',{offset,timeout:20,limit:50,allowed_updates:['message','callback_query']});
        operations.success('telegram');
        retryDelayMs = 5000;
        if(updates.length) console.log('Telegram updates received:',updates.length,'types:',[...new Set(updates.map(u=>u.callback_query?'callback_query':u.message?'message':'other'))].join(','));
        for(const update of updates) {
          // Acknowledge taps as soon as Telegram returns them, before a queued Jumia/API action runs.
          if(update.callback_query?.id) await telegram('answerCallbackQuery',{callback_query_id:update.callback_query.id,text:'Opening…'}).catch(()=>{});
          const message=update.callback_query?.message||update.message;
          const user=String((update.callback_query?.from||message?.from)?.id);
          if(message?.text?.trim()==='/start') console.log('Telegram /start received; owner match:',user===telegramOwner,'private chat:',message.chat?.type==='private');
          if(message?.chat?.type!=='private'||String(message.chat.id)!==user){offset=update.update_id+1;store.set('telegramOffset',offset);continue;}
          if(telegramQueueDepth()>=380) {await Promise.all([telegramWorkers.drain(),telegramCallbackWorkers.drain()]);}
          let saved=update;
          if(/^\/credentials(?:\s|$)/.test(message.text||'')) {
            try {if(await telegram('deleteMessage',{chat_id:message.chat.id,message_id:message.message_id})!==true)throw Error('Deletion not confirmed');update.credentialsDeleted=true;}
            catch {await telegramReply(user,'Delete your credential message manually; setup was not processed.');offset=update.update_id+1;store.set('telegramOffset',offset);continue;}
            saved={update_id:update.update_id,credentialsRedacted:true};
          }
          const queuedForUser=telegramWorkers.pending.filter(job=>job.tenant===user).length+telegramCallbackWorkers.pending.filter(job=>job.tenant===user).length+(telegramActiveTenants.has(user)?1:0);
          if(queuedForUser>=10 || !store.allowRequest('telegramIntake:'+user)) {
            if((store.get('intakeNotice:'+user)||0)<Date.now()-60000){store.set('intakeNotice:'+user,Date.now());store.replyQueued({chat_id:user,text:'Your earlier requests are still being processed, or you reached the request limit. This request was not accepted. Wait a minute and try again.'});}
            offset=update.update_id+1;store.set('telegramOffset',offset);continue;
          }
          if(store.receiveUpdate(saved,user)) {
            console.log('Telegram update accepted:',update.update_id,'actor:',user);
            const pool=update.callback_query?telegramCallbackWorkers:telegramWorkers;
            pool.submit(user,()=>executeTelegramJob(update)).catch(error=>{operations.fail('telegramWorker',error);console.error('Telegram worker could not be scheduled:',update.update_id,failureCode(error));});
          } else {
            console.log('Telegram update already recorded:',update.update_id,'actor:',user);
          }
          offset=update.update_id+1;
        }
      } catch(error) {
        if(telegramStop.signal.aborted)break;
        operations.fail('telegram',error);
        if ([401,404].includes(Number(error?.status))) {
          console.error('Telegram polling stopped:',failureCode(error),String(error?.message||'').slice(0,180),'- check TELEGRAM_BOT_TOKEN and the Bot API endpoint.');
          break;
        }
        console.error('Telegram polling failed',failureCode(error),String(error?.message||'').slice(0,180),'- retrying in',Math.round(retryDelayMs/1000),'seconds');
        await delay(retryDelayMs,undefined,{signal:telegramStop.signal}).catch(()=>{});
        retryDelayMs = Math.min(60000, retryDelayMs * 2);
      }
    }
  } finally {await Promise.all([telegramWorkers.drain(),telegramCallbackWorkers.drain()]);}
}
 return {executeTelegramJob,pollTelegram};
}
