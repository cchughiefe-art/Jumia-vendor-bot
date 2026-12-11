export function createReliabilityCheck({readFile,resolve,store,healthSnapshot,ownerIncidents,now=Date.now}) {
 if(typeof readFile!=='function'||typeof resolve!=='function'||!store||typeof healthSnapshot!=='function'||!ownerIncidents)throw new TypeError('Reliability check dependencies are incomplete');
 async function checkReliability(){
  try{const storage=JSON.parse(await readFile(resolve('.updates/storage-health.json'),'utf8'));if(now()-storage.at<3600000)store.set('operations:storage',storage);}catch{/* No updater storage sample yet. */}
  const issues=[...(healthSnapshot().issues||[])];
  try{const event=JSON.parse(await readFile(resolve('.updates/watchdog-event.json'),'utf8'));if(now()-event.at<300000)issues.push({code:'WORKER_STALL_RESTART',count:1});}catch{}
  await ownerIncidents.tick(issues);
}
 return {checkReliability};
}
