export function createScheduledBackup(d) {
 const {store,backupDirectory,backupInterval,verifiedBackup,operations,buildRecoveryBundle,restoreRecoveryBundle,
 resolve,rm,writeFile,telegramEnabled,sendRecoveryToTelegram,telegram,telegramToken,telegramOwner,
 uploadSnapshot,fetchImpl,signal,release='local',backupUploadUrl,now=Date.now}=d;
 if(!store||!operations||typeof verifiedBackup!=='function')throw new TypeError('Scheduled backup dependencies are incomplete');
 let backupTask;
 async function scheduledBackup() {
  if (backupTask) return backupTask;
  const last = store.get('operations:lastBackup');
  const remote=store.get('operations:remoteBackup');
  if (last?.at > now() - backupInterval && remote?.verified && remote?.at >= last.at) return;
  // Failure backoff prevents a full disk from causing a backup storm every polling cycle.
  if (store.get('operations:backupRetry') > now()) return;
  backupTask = verifiedBackup(store, backupDirectory).then(async path => {
    operations.success('backup');
    const bundle=await buildRecoveryBundle(path,store.key,resolve('.env'),release);
    const restored=await restoreRecoveryBundle(bundle,store.key,backupDirectory);
    await rm(restored.directory,{recursive:true,force:true});
    store.set('operations:restoreDrill',{at:now(),verified:true,counts:restored.counts});
    await writeFile(resolve(process.env.DATA_DIR||'./data','recovery-key.txt'),store.key.toString('base64')+'\n',{mode:0o600});
    await writeFile(path+'.recovery.enc',bundle,{mode:0o600});
    // Always verify an independently downloadable off-host copy in the owner's existing Telegram account.
    if(telegramEnabled){const receipt=await sendRecoveryToTelegram(bundle,telegram,telegramToken,telegramOwner);store.set('operations:remoteBackup',{...receipt,at:now()});operations.success('remoteBackup');}
    else if(backupUploadUrl){await uploadSnapshot(path,store.key,process.env.BACKUP_UPLOAD_URL,fetchImpl,signal);store.set('operations:remoteBackup',{at:now(),uploaded:true,verified:false});}
    console.log('Recovery backup:',telegramEnabled?'off-host upload and readback verified':'local only', 'restore drill verified');
  }).catch(error => {
    store.set('operations:backupRetry', now() + 3600000); operations.fail('backup', error);
    console.error('Verified backup failed', failureCode(error));
  }).finally(() => { backupTask = undefined; });
  return backupTask;
}
 return {scheduledBackup,isRunning:()=>Boolean(backupTask)};
}
