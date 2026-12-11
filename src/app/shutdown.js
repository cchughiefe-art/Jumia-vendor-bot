export function createShutdownService(d) {
 const {getStopped,setStopped,config,telegramStop,dashboardRefresh,heartbeat,timer,wa,server,
 getTelegramTask,supervisor,running,scheduledBackupService,scheduledBackup,store,processExit=process.exit}=d;
 if(typeof getStopped!=='function'||typeof setStopped!=='function'||!store||!wa||!server)throw new TypeError('Shutdown service dependencies are incomplete');
 async function shutdown(code = 0) {
  if (getStopped()) return;
  setStopped(true); config.closing=true; telegramStop.abort(); dashboardRefresh.close(); clearInterval(heartbeat); clearTimeout(timer); wa.stop(); server.close();
  await telegramTask; await supervisor.stop(); await running.catch(() => {}); if (scheduledBackupService.isRunning()) await scheduledBackup(); await wa.serial.catch(() => {});
  store.release(); store.close(); process.exit(code);
}
 return {shutdown};
}
