export function createTelegramReplyDelivery(dependencies) {
  const {
    store, telegram, telegramReplyWorkers, telegramPanels, operations,
    failureCode, getSellerTools, scheduleTelegramDashboard
  } = dependencies;
  let deliveringReplies = false;

  return async function deliverTelegramReplies() {
    const sellerTools = getSellerTools();
  if (deliveringReplies) return;
  deliveringReplies = true;
  try {
    for(let pass=0;pass<20;pass++) {
      const due=store.pendingReplies();if(!due.length)break;
      console.log('Telegram reply queue batch:',due.length,'ids:',due.map(row=>row.id).join(','));
      const refreshDashboardChats = new Set();
      const results=await Promise.allSettled(due.map(row=>telegramReplyWorkers.submit(row.tenant,async()=>{
        console.log('Telegram reply worker entered:',row.id,'chat:',row.tenant,'attempts:',row.attempts||0);
        if(row.body._menu&&row.body._menuAccess!==telegramPanels.access(row.tenant)){console.error('Telegram menu reply discarded: access snapshot changed',row.id,'chat:',row.tenant);store.replyDone(row.id);return;}
        if (!store.orderReplyAuthorized(row.id, row.body.chat_id)) { console.error('Telegram reply cancelled by recipient authorization',row.id,'chat:',row.tenant);store.cancelOrderReply(row.id); sellerTools.billing.releaseIfTerminal('telegram:'+row.id); return; }
        const billing=sellerTools.billing.begin('telegram:'+row.id);if(!billing.allowed){console.error('Telegram reply parked by billing gate',row.id,'chat:',row.tenant);return;}
        let method='sendMessage';
        try {
          const {_menu:menuKey,_menuAccess:menuAccess,...payload}=row.body;
          let body={...payload},result;
          const prior=store.get('telegramMenu:'+row.tenant),replacements=prior?.at>Date.now()-86400000?{...prior.replacements}:{};
          if(menuKey&&Number.isInteger(prior?.screens?.[menuKey]))body.message_id=prior.screens[menuKey];
          method=Number.isInteger(body.message_id)?'editMessageText':'sendMessage';
          const originalId=body.message_id;
          for(let n=0;n<20&&replacements[body.message_id];n++)body.message_id=replacements[body.message_id];
          try {result=await telegram(method,body);console.log('Telegram reply accepted by API:',row.id,'method:',method,'message_id:',result?.message_id||'n/a');}
          catch(error) {
            if(method!=='editMessageText'||!error.editUnavailable)throw error;
            const missingId=body.message_id;
            delete body.message_id;method='sendMessage';
            store.db.prepare('UPDATE telegram_replies SET body=? WHERE id=?').run(store.seal(JSON.stringify({...body,...(menuKey?{_menu:menuKey,_menuAccess:menuAccess}:{})})),row.id);
            result=await telegram(method,body);
            if(Number.isInteger(result?.message_id)){replacements[originalId]=result.message_id;replacements[missingId]=result.message_id;}
          }
          const messageId=method==='editMessageText'?body.message_id:result?.message_id;
          store.transaction(()=>{
            if(body.reply_markup&&Number.isInteger(messageId)&&(menuKey||Number.isInteger(originalId))) {
              const current=store.get('telegramMenu:'+row.tenant)||{},pending={...current.pending};
              if(pending[menuKey]===row.id)delete pending[menuKey];
              store.set('telegramMenu:'+row.tenant,{...current,messageId,replyId:row.id,at:Date.now(),pending,
                screens:Object.fromEntries(Object.entries({...current.screens,...(menuKey?{[menuKey]:messageId}:{})}).slice(-20)),
                replacements:Object.fromEntries(Object.entries({...current.replacements,...replacements}).slice(-20))});
            }
            store.replyDone(row.id);sellerTools.billing.finish(billing);
          });
          operations.success('telegramDelivery');
          if (/^(New|Recovered) Jumia order|^(❌ Jumia order cancellation|Jumia order update)/.test(row.body.text)) {
            refreshDashboardChats.add(String(row.tenant));
            if (/^(New|Recovered) Jumia order/.test(row.body.text)) console.log('Telegram order alert accepted');
            else console.log('Telegram order-status update accepted');
          }
        }
        catch(error){console.error('Telegram reply delivery failed:',row.id,'chat:',row.tenant,'method:',method,'code:',error.telegramCode||failureCode(error),'message:',String(error?.message||'').slice(0,160));store.replyFailed(row.id,error.status,error.telegramCode||failureCode(error));sellerTools.billing.releaseIfTerminal('telegram:'+row.id);operations.fail('telegramDelivery',error);}
      })));
      for(let i=0;i<results.length;i++)if(results[i].status==='rejected')console.error('Telegram reply worker rejected:',due[i]?.id,String(results[i].reason?.message||results[i].reason).slice(0,180));
      const remaining=store.pendingReplies();
      if(remaining.some(row=>due.some(item=>item.id===row.id))){
        console.error('Telegram reply queue made no progress; pausing this drain cycle. Pending IDs:',remaining.map(row=>row.id).join(','));
        break;
      }
      // Debounce dashboard refreshes: every order alert restarts the 30-second
      // quiet period, so bursts produce one fresh dashboard after the last alert.
      for (const chat of refreshDashboardChats) scheduleTelegramDashboard(chat);
    }
  } finally {deliveringReplies=false;}
  };
}
