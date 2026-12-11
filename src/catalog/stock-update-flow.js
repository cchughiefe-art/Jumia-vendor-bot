export function createStockUpdateFlow(d) {
 const {store,telegramReply,startMenu,sellerTools,telegramOwner,stockOwner,randomUUID,readGlobalStock,api,stockLabel,commands,feedActivity,feedButtons,telegram,catalogPhoto,businessClient,now=Date.now}=d;
 if(!store||typeof telegramReply!=='function'||!Array.isArray(startMenu)||!sellerTools||!commands||!feedActivity||!api) throw new TypeError('Stock update flow dependencies are incomplete');
 let flow;
 const buttons=choices=>[...choices.map(([text,action])=>[{text:Array.from(text).slice(0,70).join(''),callback_data:'stock:'+flow.id+':'+action}]),[{text:'⬅️ Back',callback_data:'stock:'+flow.id+':back'}]];
 async function handleStock(message,action) {
  const chat=message.chat.id, reply=(text,keyboard)=>telegramReply(chat,text,keyboard||(flow?buttons([['Cancel','cancel']]):undefined));
  if(action==='stock:start'||message.text?.trim()==='/update_stock'){flow={id:randomUUID(),expires:now()+300000,step:'search'};return reply('Enter the product name or seller SKU.',buttons([['Cancel','cancel']]));}
  if(!flow||now()>=flow.expires){flow=undefined;return reply('This stock session expired. Tap Update stock to start again.',startMenu);}
  if(action){
   const [ns,id,choice]=action.split(':');
   if(ns!=='stock'||id!==flow.id)return reply('This button is from an earlier stock session.');
   if(choice==='back'){
    if(flow.code)store.db.prepare('DELETE FROM actions WHERE code=? AND owner=?').run(flow.code,stockOwner);
    delete flow.code;flow.id=randomUUID();flow.expires=now()+300000;
    if(flow.step==='confirm'){flow.step='quantity';return reply(flow.variant.label+'\n'+flow.currentLabel+'\nEnter the new total stock (0–1,000,000).');}
   return reply('Choose a variant:\n'+flow.matches.map((x,i)=>(i+1)+'. '+x.label).join('\n'),buttons([...flow.matches.map((x,i)=>[(i+1)+'. '+x.button,String(i)]),['Cancel','cancel']]));
    if(flow.step==='variant'){flow.step='search';return reply('Enter the product name or seller SKU.');}
    flow=undefined;return sellerTools.menu(telegramOwner,chat);
   }
   if(choice==='cancel'){flow=undefined;return reply('Stock update cancelled.',startMenu);}
   if(choice==='confirm'&&flow.step==='confirm'){
    const {code,variant,currentStock,target}=flow,fresh=await readGlobalStock(variant,api).catch(()=>undefined);
    if(fresh===undefined)return reply('Could not verify global stock. Tap Confirm to retry the lookup, or Cancel.',buttons([['Confirm','confirm'],['Cancel','cancel']]));
    if(fresh===target){flow=undefined;return reply('Jumia already shows '+target+' units. No update needed.',startMenu);}
    if(fresh!==currentStock){Object.assign(flow,{id:randomUUID(),currentStock:fresh,currentLabel:stockLabel(fresh)});return reply('Stock changed or was unavailable when you opened this variant.\n'+variant.label+'\n'+stockLabel(fresh)+'\nRequested total: '+target+' units. Confirm again to proceed.',buttons([['Confirm','confirm'],['Cancel','cancel']]));}
    flow=undefined;const result=await commands.handle(stockOwner,'!j confirm '+code),feedId=feedActivity.remember(result,{variant:{id:variant.id,sku:variant.sku},target});
    return feedId?reply('Stock update sent to Jumia. Tap Check status to see when it’s applied.',feedButtons(feedId)):reply(result.replaceAll('!j ','/'),startMenu);
   }
   if(flow.step!=='variant'||!/^\d+$/.test(choice))return reply('That step is no longer active. Use the latest prompt.');
   const variant=flow.matches[Number(choice)];if(!variant)return;
   const currentStock=await readGlobalStock(variant,api).catch(()=>undefined),currentLabel=stockLabel(currentStock);
   Object.assign(flow,{variant,currentStock,currentLabel,step:'quantity'});
   if(variant.photo)try{await telegram('sendPhoto',{chat_id:chat,photo:variant.photo,caption:variant.label.slice(0,650)+'\n'+currentLabel});}catch{}
   return reply(variant.label+'\n'+currentLabel+'\nEnter the new total stock (0–1,000,000). Enter 0 to set it out of stock.',buttons([['Cancel','cancel']]));
  }
  const input=message.text?.trim();if(!input||input.startsWith('/'))return;
  if(flow.step==='search'){
   if(input.length<2||input.length>100)return reply('Enter 2–100 characters from the product name or SKU.');
   const query=input.toLowerCase().split(/\s+/),matches=new Map();
   for await(const page of api.products())for(const product of page)for(const variant of product.variations||[]){
    const sku=variant.sellerSku;if(!sku||/\s/.test(sku))continue;
    const label=[product.name,variant.variation,sku].filter(Boolean).join(' · ');
    if(!query.every(word=>label.toLowerCase().includes(word)))continue;
    const country=variant.businessClients?.find(entry=>entry.code===businessClient);if(country?.qc?.status!=='APPROVED')continue;
    matches.set(sku,{sku,id:variant.id,label,photo:catalogPhoto(product,variant),button:[variant.variation,sku].filter(Boolean).join(' · ')});
    if(matches.size>10)return reply('More than 10 variants match. Add the model or colour to narrow your search.');
   }
   if(!matches.size)return reply('No QC-approved variants matched. Try a different name or SKU.');
   flow.matches=[...matches.values()];flow.step='variant';
   return reply('Choose a variant:\n'+flow.matches.map((x,i)=>(i+1)+'. '+x.label).join('\n'),buttons([...flow.matches.map((x,i)=>[(i+1)+'. '+x.button,String(i)]),['Cancel','cancel']]));
  }
  if(flow.step==='variant')return reply('Tap a variant in the list above.');
  if(flow.step==='confirm')return reply('Tap Confirm or Cancel in the latest stock prompt.');
  if(flow.step==='quantity'){
   if(!/^(0|[1-9]\d{0,6})$/.test(input)||Number(input)>1000000)return reply('Enter a whole number from 0 to 1,000,000.');
   const {variant}=flow,staged=await commands.handle(stockOwner,'!j stock '+variant.sku+' '+input),code=staged.match(/Send !j confirm (\S+) within 2 minutes/)?.[1];
   if(!code)throw new Error('Could not prepare the stock confirmation');
   Object.assign(flow,{code,target:Number(input),step:'confirm',expires:now()+120000});
   return reply('Confirm stock update\n\n'+variant.label+'\n'+flow.currentLabel+'\nNew total: '+input+' units',buttons([['Confirm','confirm'],['Cancel','cancel']]));
  }
 }
 return {handleStock,clear(){flow=undefined;},hasActiveSession(){return Boolean(flow);},snapshot(){return flow?{...flow}:undefined;}};
}
