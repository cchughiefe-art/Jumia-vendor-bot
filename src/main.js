import { createRuntimeConfig, readInteger } from './config/environment.js';
import {serviceHealth, OwnerIncidents} from './reliability.js';
import {buildRecoveryBundle, restoreRecoveryBundle, sendRecoveryToTelegram} from './recovery-bundle.js';
import {readFile, writeFile, rm} from 'node:fs/promises';
import { BulkFulfillment } from './bulk-fulfillment.js';
import { CancellationAlerts } from './cancellations.js';
import { TelegramPanels } from './telegram-panels.js';
import { createTelegramClient } from './telegram/client.js';
import { createTelegramReplyDelivery } from './telegram/reply-delivery.js';
import { publishTelegramProfile } from './telegram/profile.js';
import { createDashboardRefreshScheduler } from './telegram/dashboard-refresh.js';
import { readGlobalStock, stockLabel } from './catalog/stock.js';
import { createStockWatchService } from './catalog/stock-watches.js';
import { createStockCatalogScanner } from './catalog/stock-catalog-scanner.js';
import { createStockUpdateFlow } from './catalog/stock-update-flow.js';
import { fulfillmentItems, availableProviders, pendingUnpacked } from './orders/fulfillment-selection.js';
import { createShippingLabelSender } from './telegram/shipping-label.js';
import { jumiaPhoto, catalogPhoto, itemMoney } from './catalog/presentation.js';
import { createWhatsAppOrderAlert } from './notifications/whatsapp-order-alert.js';
import { createSellerAlertConfigurator } from './notifications/seller-alert-configuration.js';
import { createOrderAlertStatus } from './notifications/order-alert-status.js';
import { createSellerNotificationDelivery } from './notifications/seller-notification-delivery.js';
import { createSellerOrderDiscovery } from './notifications/seller-order-discovery.js';
import { createSellerDashboard } from './orders/seller-dashboard.js';
import { createOutboxDelivery } from './notifications/outbox-delivery.js';
import { createTelegramPollingService } from './telegram/polling.js';
import { createTelegramUpdateRouter } from './telegram/update-router.js';
import { buildSellerOrderScanQueries } from './orders/order-scan-queries.js';
import { createOrderBrowser } from './orders/order-browser.js';
import { createFulfillmentUi } from './orders/fulfillment-ui.js';
import { createFulfillmentHandler } from './orders/fulfillment-handler.js';
import { createTelegramUpdateProcessor } from './telegram/update-context.js';
import { createFeedActivity } from './telegram/feed-activity.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { Navigation } from './navigation.js';
import { orderMightBelong, verifiedOrder, orderQueuePages } from './orders.js';
import { uploadSnapshot } from './backup-transport.js';
import { TenantExecutor, Supervisor } from './runtime.js';
import { shipmentStatuses, observeShipment, shipmentDetails } from './shipments.js';
import { Operations, failureCode, authorizeOperations, verifiedBackup } from './operations.js';
import { startHealthServer } from './app/health-server.js';
import { registerBackgroundServices } from './app/background-services.js';
import { randomUUID, randomInt, createHash } from 'node:crypto';
import { createOnboarding } from './onboarding.js';
import { VendorProgress } from './vendor-progress.js';
import { SellerTools } from './seller-tools.js';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Store } from './store.js';
import { Jumia, apiDate } from './jumia.js';
import { Monitor } from './monitor.js';
import { Commands } from './commands.js';
import { WhatsApp } from './whatsapp.js';
import { importLegacyVendors } from './legacy-import.js';

let importedOwnerCredential;
let legacyImportError;
const c = createRuntimeConfig(process.env, () => importedOwnerCredential);
const store = new Store(resolve(process.env.DATA_DIR || './data'), process.env.DATA_KEY || '');
if (!store.acquire()) throw new Error('Another bot instance holds this database lease. Use one process only.');
const legacyImportPromise = importLegacyVendors({
  store,
  path: resolve(process.env.LEGACY_DB_PATH || './jumia-saas.db'),
  keyHex: process.env.CREDENTIAL_ENCRYPTION_KEY
}).then(result => {
  importedOwnerCredential = result.ownerCredential;
  if (!process.env.JUMIA_COUNTRY && importedOwnerCredential) c.country = importedOwnerCredential.country;
  if (!process.env.JUMIA_BUSINESS_CLIENT) c.businessClient = 'jumia-' + c.country.toLowerCase();
  return result;
}).catch(error => { legacyImportError = error; return null; });

const operations = new Operations(store);
const api = new Jumia(c, store);
const onboarding = createOnboarding(store, c.shopId, async () => {
  const reserved = new Set(c.shopId ? [c.shopId.toLowerCase()] : []);
  for await (const page of api.pages('/shops', {}, 'shops')) {
    for (const shop of page) {
      if (typeof shop.id === 'string') reserved.add(shop.id.toLowerCase());
    }
  }
  if (!reserved.size) throw new Error('Existing owner shops could not be verified');
  return reserved;
}, (user, shopId) => sellerTools.canConnect(user, shopId), (...args) => vendorProgress.mark(...args));

const telegramToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
const telegramOwner = (process.env.TELEGRAM_OWNER_ID || process.env.ADMIN_TELEGRAM_CHAT_ID || '').trim();
const vendorProgress = new VendorProgress(store, telegramOwner);
const telegramEnabled = Boolean(telegramToken && /^[1-9]\d*$/.test(telegramOwner || ''));
if (Boolean(telegramToken || telegramOwner) && !telegramEnabled) {
  console.error('Telegram requires both TELEGRAM_BOT_TOKEN and a numeric TELEGRAM_OWNER_ID');
}
const telegramStop = new AbortController();
c.signal = telegramStop.signal;
const telegramClient = createTelegramClient({
  token: telegramToken,
  stopSignal: telegramStop.signal,
  wait: delay
});
const telegram = (method, body) => telegramClient.call(method, body);

async function configureTelegramProfile() {
  return publishTelegramProfile({ telegram, store });
}

let deliveringReplies = false;
const dashboardRefresh = createDashboardRefreshScheduler({
  delayMs: 30000,
  isStopped: () => stopped || telegramStop.signal.aborted,
  onRefresh: chat => telegramReply(chat, homeText, startMenu).catch(error => {
    operations.fail('telegramDelivery', error);
    console.error('Telegram dashboard refresh failed', failureCode(error));
  })
});
function scheduleTelegramDashboard(chat) { dashboardRefresh.schedule(chat); }
const navigation = new Navigation();
const navigationContext = new AsyncLocalStorage();
const telegramPanels=new TelegramPanels({access:user=>createHash('sha256').update(JSON.stringify([
  user===telegramOwner,
  (store.get('sellerMembership:'+user)||[]).map(key=>{const shop=store.get(key);return shop?[shop.id,shop.owner,shop.staff?.[user],shop.credentialKey]:[key];}),
  (store.get('staff:'+c.shopId)||[]).find(staff=>staff.id===user)
])).digest('hex')});
const telegramReplyWorkers=new TenantExecutor({concurrency:4,capacity:100});
const deliverTelegramReplies = createTelegramReplyDelivery({
  store, telegram, telegramReplyWorkers, telegramPanels, operations,
  failureCode, getSellerTools: () => sellerTools,
  scheduleTelegramDashboard
});
async function telegramReply(chat, text, buttons) {
  const root = buttons === startMenu || text.startsWith('🏪 Seller Dashboard') || text.startsWith('🏪 Welcome to your seller dashboard');
  let keyboard = buttons || [];
  if (!root && !keyboard.flat().some(button => ['home:menu','tools:home'].includes(button.callback_data))) keyboard = [...keyboard, homeButton];
  keyboard = navigation.keyboard(chat, keyboard, navigationContext.getStore());
  const context=navigationContext.getStore(),panel=telegramPanels.prepare(String(chat),text,keyboard);
  const target=context?.user===String(chat)?context.messageId:undefined;
  const menuKey=context?.user===String(chat)?(context.menuKey||=(Number.isInteger(target)?'message:'+target:randomUUID())):undefined;
  const id=store.transaction(()=>{
    const current=store.get('telegramMenu:'+String(chat))||{},previous=current.pending?.[menuKey];
    // Only supersede an older menu for this screen. Alerts and notices retain
    // their durable delivery and billing records, even during a menu retry.
    if(menuKey&&previous)store.db.prepare("DELETE FROM telegram_replies WHERE id=? AND tenant=? AND NOT EXISTS(SELECT 1 FROM alert_deliveries WHERE id=?)")
      .run(previous,String(chat),'telegram:'+previous);
    const id=store.replyQueued({chat_id:chat,text:panel.text,reply_markup:{inline_keyboard:panel.keyboard},...(Number.isInteger(target)?{message_id:target}:{}),...(menuKey?{_menu:menuKey,_menuAccess:telegramPanels.access(String(chat))}:{})});
    if(menuKey)store.set('telegramMenu:'+String(chat),{...current,pending:Object.fromEntries(Object.entries({...current.pending,[menuKey]:id}).slice(-20))});
    return id;
  });
  console.log('Telegram reply queued:',id,'chat:',String(chat),'text:',String(text).slice(0,70));
  await deliverTelegramReplies();
  const latest=store.get('telegramMenu:'+String(chat));
  if(context?.user===String(chat)&&latest?.replyId===id)context.messageId=latest.messageId;
}


const stockOwner = 'telegram-stock:' + telegramOwner;
const startMenu = [
  [{ text: '📦 Pending orders', callback_data: 'orders:pending' },
   { text: '🚚 Ready to ship', callback_data: 'orders:ready' }],
  [{ text: '✏️ Update stock', callback_data: 'stock:start' },
   { text: '🔎 Latest update', callback_data: 'feed:latest' }],
  [{ text: '↪️ Resume fulfillment', callback_data: 'orders:resume' },
   { text: '🩺 Connection status', callback_data: 'home:health' }],
  [{ text: '📋 Activity', callback_data: 'home:activity' },
   { text: '🛍 Manage products', callback_data: 'tools:catalog' }]
];
const homeButton = [{ text: '🏠 Dashboard', callback_data: 'home:menu' }];
const needsAttention = [{ text: 'Needs attention', callback_data: 'home:attention' }];
startMenu.unshift(needsAttention);
startMenu.push([{ text: '⚙️ Settings and seller tools', callback_data: 'tools:home' }]);
const homeText = '🏪 Jumia Seller Dashboard\n\nChoose what you want to do below. Order alerts arrive on Telegram and your linked WhatsApp number.\n\nType /help for the full command list.';

const stockCatalogScanner = createStockCatalogScanner({
  store,
  shops: () => store.db.prepare("SELECT k FROM kv WHERE k LIKE 'sellerShop:%' ORDER BY k").all().map(({k}) => store.get(k)).filter(Boolean),
  getApi: shop => sellerShopApi(shop),
  readStock: (variant, shopApi) => readGlobalStock(variant, shopApi),
  reply: telegramReply
});
const stockWatchService = createStockWatchService({
  store,
  api,
  readStock: variant => readGlobalStock(variant, api),
  reply: telegramReply,
  owner: telegramOwner,
  dashboard: startMenu
});
async function watchStock(chat, sku, threshold) {
  return stockWatchService.watch(chat, sku, threshold);
}
async function scanStockWatches() {
  return stockWatchService.scan();
}
async function scanStockCatalog() {
  return stockCatalogScanner.scan();
}


const stockUpdateFlow = createStockUpdateFlow({
 store, telegramReply, startMenu, sellerTools, telegramOwner, stockOwner,
 randomUUID, readGlobalStock, api, stockLabel, commands, feedActivity,
 feedButtons, telegram, catalogPhoto, businessClient: c.businessClient
});
const handleStock = stockUpdateFlow.handleStock;


const orderIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;



const fulfillmentSessions = new Map();

const orderBrowser = createOrderBrowser({
  api, apiDate, orderIdPattern, orderButton, telegramReply, sendOrderImages,
  itemMoney, pendingUnpacked, fulfillmentSessions
});
const pendingOrders = orderBrowser.pendingOrders;
const showPendingOrder = orderBrowser.showPendingOrder;

function orderButton(text, data) {
  return [{ text: Array.from(text).slice(0, 70).join(''), callback_data: data }];
}

const sendShippingLabel = createShippingLabelSender({
  telegram,
  record: (...args) => sellerTools.record(...args),
  offerLabel: (...args) => sellerTools.offerLabel(...args)
});

const rememberFulfillment = fulfillmentUi.rememberFulfillment;

const fulfillmentUi = createFulfillmentUi({
  store, orderIdPattern, pendingOrders, telegramReply, orderButton
});
const resumeFulfillment = fulfillmentUi.resumeFulfillment;
const showPackageSelection = fulfillmentUi.showPackageSelection;

const handleFulfillment = createFulfillmentHandler({
  api, orderIdPattern, orderButton, showPendingOrder, showPackageSelection,
  fulfillmentItems, availableProviders, pendingUnpacked, fulfillmentSessions,
  store, telegramReply, sendShippingLabel, sellerTools, rememberFulfillment,
  randomUUID, delay
});


const feedActivity = createFeedActivity({ store });

async function showNeedsAttention(chat) {
  const low = (store.get('stockWatches') || []).filter(entry => entry.alerted);
  const failed = (store.get('telegramFeedActivity') || []).filter(entry => entry.status === 'Failed');
  const pending = store.get('pendingFeeds') || [];
  const lines = ['Needs attention', '', 'Updates awaiting Jumia: ' + pending.length,
    'Failed updates in recent history: ' + failed.length, 'Watched variants last seen low: ' + low.length];
  for (const entry of low.slice(0, 5)) lines.push('• ' + entry.sku);
  return telegramReply(chat, lines.join('\n'), [
    orderButton('Pending orders', 'orders:pending'),
    orderButton('Resume fulfillment', 'orders:resume'),
    orderButton('Update activity', 'home:activity'),
    orderButton('Update stock', 'stock:start')
  ]);
}

async function showActivity(chat) {
  const history = (store.get('telegramFeedActivity') || []).slice(0, 8);
  return telegramReply(chat, history.length ? 'Recent Jumia updates. Tap one for details.' : 'No recorded updates yet.',
    history.map(entry => orderButton(entry.status + ' · ' + (entry.sku || entry.id), 'feed:' + entry.id)));
}


function feedButtons(id) {
  return [orderButton('Check status', 'feed:' + id), ...startMenu];
}

async function stockReadback(id) {
  const update = store.get('stockFeed:' + id);
  if (!update) return '';
  const actual = await readGlobalStock(update.variant, api).catch(() => undefined);
  if (actual === undefined) return '\nJumia completed the feed. Global stock could not be read back yet.';
  return '\n' + stockLabel(actual) + ' · requested ' + update.target +
    (actual === update.target ? ' · verified' : ' · differs from requested quantity');
}

async function showFeedStatus(chat, id) {
  if (!id) return telegramReply(chat, 'No recent submission found. Use the Check status button on your next update.', startMenu);
  if (!orderIdPattern.test(id)) throw new Error('Invalid feed ID');
  const feed = await api.feedStatus(id);
  const status = String(feed.status || '').toUpperCase();
  const failed = Number(feed.failed || 0) > 0 ||
    feed.feedItems?.some(item => /FAIL|ERROR/i.test(item.status || '') || item.errorMessage || item.errors?.length);
  const text = status === 'FAILED' || (status === 'COMPLETED' && failed)
    ? 'Jumia reported a failed update.'
    : status === 'COMPLETED' ? 'Jumia completed the update.'
      : status ? 'Jumia status: ' + status + '. Check again shortly.'
        : 'Jumia did not return a status. Check again shortly.';
  const details = feed.errorMessage || feed.feedItems?.find(item => item.errorMessage)?.errorMessage;
  const readback = status === 'COMPLETED' && !failed ? await stockReadback(id) : '';
  return telegramReply(chat, text + readback + (details ? '\n' + String(details).slice(0, 300) : ''),
    ['COMPLETED', 'FAILED'].includes(status) ? startMenu : feedButtons(id));
}


const sellerOrderLinks = new Map();
const sellerOrderPages = new Map();
const sellerStockDrafts = new Map();

const sellerAlertConfigurator = createSellerAlertConfigurator({
  store, wa, vendorProgress, telegramReply, owner: telegramOwner, ownerPhone: c.ownerPhone,
  sellerMembership: user => store.get('sellerMembership:' + user) || []
});
const configureSellerAlerts = sellerAlertConfigurator.configureSellerAlerts;
const configureAccountAlerts = sellerAlertConfigurator.configureAccountAlerts;

const sellerBackgroundWorkers = new TenantExecutor({concurrency:4,capacity:100});
const sellerNotificationDelivery = createSellerNotificationDelivery({
  store, wa, sellerTools, operations, failureCode
});
const deliverSellerNotifications = sellerNotificationDelivery.deliverSellerNotifications;

const sellerOrderDiscovery = createSellerOrderDiscovery({
  store, sellerTools, telegramOwner, sellerBackgroundWorkers, sellerShopApi,
  buildSellerOrderScanQueries, orderMightBelong, orderIdPattern, observeShipment,
  itemMoney, jumiaPhoto, ownerPhone: c.ownerPhone, telegramReply, operations,
  failureCode, deliverSellerNotifications
});
const scanSellerAlerts = sellerOrderDiscovery.scanSellerAlerts;

const orderAlertStatus = createOrderAlertStatus({
  store, getShops: user => sellerTools.shops(user), release: process.env.APP_RELEASE_SHA || 'local',
  whatsappOnline: () => wa.online, ownerPhone: c.ownerPhone,
  legacyAlertsDisabled: () => Boolean(store.get('legacyAlertsDisabled')), reply: telegramReply
});

async function scanShipmentWatches() {
  return cancellationAlerts.scan();
}

const sellerDashboardService = createSellerDashboard({
 store,telegramOwner,telegramReply,orderButton,sellerTools,configureAccountAlerts,  sellerOrderLinks,sellerOrderPages,sellerStockDrafts,fulfillmentSessions,handleFulfillment,  sellerShopApi,c,orderIdPattern,readGlobalStock,catalogPhoto,telegram,randomUUID,operations,  failureCode,orderQueuePages,verifiedOrder,shipmentStatuses,observeShipment,sendOrderImages,  pendingUnpacked,itemMoney,shipmentDetails
});
const sellerDashboard = sellerDashboardService.sellerDashboard;


const telegramActiveTenants = new Set();
const telegramWorkers = new TenantExecutor({concurrency:4,capacity:200,sharedActive:telegramActiveTenants});
// Button callbacks have their own capacity and eight concurrent slots. Shared tenant
// locks preserve a seller's action order across both pools.
const telegramCallbackWorkers = new TenantExecutor({concurrency:8,capacity:200,sharedActive:telegramActiveTenants});
const telegramQueueDepth = () => telegramWorkers.pending.length + telegramCallbackWorkers.pending.length;
const processTelegramUpdate = createTelegramUpdateProcessor({
  navigation, vendorProgress, sellerTools, store, navigationContext,
  processBody: incoming => processTelegramUpdateBody(incoming)
});

let telegramUpdateRouter;
async function processTelegramUpdateBody(incoming) {
 return telegramUpdateRouter.processTelegramUpdateBody(incoming);
}

const telegramPolling = createTelegramPollingService({
 c,store,processTelegramUpdate,operations,failureCode,telegramReply,telegram,telegramOwner,  telegramStop,telegramWorkers,telegramCallbackWorkers,telegramQueueDepth,telegramActiveTenants,delay
});
const executeTelegramJob = telegramPolling.executeTelegramJob;
const pollTelegram = telegramPolling.pollTelegram;


async function sendOrderImages(chat, items) {
  const images = new Map();
  for (const item of items) {
    const photo = jumiaPhoto(item.product?.imageUrl);
    if (photo) images.set(photo, [item.product?.name, item.product?.variation, item.product?.sellerSku].filter(Boolean).join(' · '));
  }
  for (const [photo, caption] of [...images].slice(0, 5)) {
    await telegram('sendPhoto', { chat_id: chat, photo, caption: caption.slice(0, 700) }).catch(() => {});
  }
}

let commands;
const wa = new WhatsApp(c, store, async (owner, text) => {
  const parts = text.trim().split(/\s+/);
  if (parts[0] === '!j' && parts[1] === 'labels') {
    if (!telegramOwner) throw Error('Set up the seller dashboard before exporting labels.');
    const shops = (await sellerTools.shops(telegramOwner)).filter(shop => shop.owner === telegramOwner);
    const shop = parts.length === 2 && shops.length === 1 ? shops[0] : parts.length === 3 ? shops.find(shop => shop.id === parts[2].toLowerCase()) : undefined;
    if (!shop) return 'Use !j labels SHOP_UUID. Your shops:\n' + (shops.map(shop => shop.name + ' · ' + shop.id).join('\n') || 'No connected shops.');
    return sellerTools.readyLabels(telegramOwner, telegramOwner, shop.id, 'whatsapp');
  }
  return commands.handle(owner, text);
});
const sendWhatsAppNotice = createWhatsAppOrderAlert({
  wa, store, api, telegramEnabled, telegramOwner, ownerPhone: c.ownerPhone,
  orderIdPattern, jumiaPhoto, catalogPhoto, itemMoney
});
const monitor = new Monitor(api, store, c, sendWhatsAppNotice);
commands = new Commands(api, store, c, monitor);
const sellerTools = new SellerTools({
  store, config: c, owner: telegramOwner, ownerApi: api, wa, reply: telegramReply, telegram,
  getApi: sellerShopApi, stock: readGlobalStock, photo: catalogPhoto,
  dashboard: sellerDashboard, begin: user => onboarding.begin(user), cancel:user=>onboarding.cancel(user), alerts: configureAccountAlerts
});
const bulkFulfillment=new BulkFulfillment({store,owner:telegramOwner,shops:user=>sellerTools.shops(user),getApi:sellerShopApi,writeError:user=>sellerTools.writeError(user),reply:telegramReply,providers:availableProviders,sendLabel:sendShippingLabel,record:(...args)=>sellerTools.record(...args)});
const cancellationAlerts=new CancellationAlerts({store,getApi:sellerShopApi,observe:observeShipment,shops:()=>store.db.prepare("SELECT k FROM kv WHERE k LIKE 'sellerShop:%'").all().map(row=>store.get(row.k))});

telegramUpdateRouter = createTelegramUpdateRouter({
 store,telegram,telegramReply,telegramOwner,vendorProgress,telegramPanels,homeButton,sellerTools,  bulkFulfillment,c,orderIdPattern,api,onboarding,sellerDashboard,fulfillmentSessions,  configureAccountAlerts,wa,orderAlertStatus,stockUpdateFlow,monitor,homeText,startMenu,  showNeedsAttention,showActivity,showFeedStatus,feedButtons,handleFulfillment,orderButton,  pendingOrders,showPendingOrder,resumeFulfillment,handleStock,commands,feedActivity,watchStock
});


async function recoverWriteFeeds() {
  for(const row of store.db.prepare("SELECT id,body FROM write_operations WHERE state='accepted'").all()) {
    const event=JSON.parse(store.unseal(row.body)),id=event.result?.feedId;
    if(!id||!orderIdPattern.test(id)||!event.path.startsWith('/feeds/products/'))continue;
    const product=event.payload?.products?.[0];if(!product?.sellerSku)continue;
    store.transaction(()=>{
      if(event.account && event.shopId) {
        const shop=store.get('sellerShop:'+event.shopId);if(!shop||shop.owner!==(event.account||telegramOwner))return;
        if(!store.get('toolFeed:'+id)&&!store.get('sellerFeed:'+id))store.set('toolFeed:'+id,{createdAt:event.at,user:shop.owner,shopId:shop.id,kind:'Recovered '+event.path.split('/').at(-1)+' submission',variant:{id:product.id,sku:product.sellerSku},target:product.stock??''});
      }else {
        const pending=store.get('pendingFeeds')||[];
        if(!pending.some(feed=>feed.id===id))store.set('pendingFeeds',[...pending,{id,label:'Recovered '+product.sellerSku,createdAt:event.at}]);
      }
      store.db.prepare("UPDATE write_operations SET state='tracked' WHERE id=?").run(row.id);
    });
  }
}

const outboxDelivery = createOutboxDelivery({
 store, orderIdPattern, stockReadback, feedActivity, telegramReply, telegramOwner, feedButtons,
 telegramEnabled, sellerTools, wa, ownerPhone: c.ownerPhone, sendWhatsAppNotice
});
const {deliverTelegramNotices,deliverOrderPhotos,discardLegacyOrderNotices,deliverOrderNotices} = outboxDelivery;


const heartbeat = setInterval(() => { if (!store.heartbeat()) { console.error('Lost database lease'); shutdown(1); } }, 30000);
let stopped = false, initialized = false, timer, running = Promise.resolve();
const processStarted=Date.now(),backupInterval=21600000;
const supervisor = new Supervisor((name,error)=>{operations.fail(name,error);console.error('Background service deferred',name,failureCode(error));});
function tick() {
  registerBackgroundServices({
    supervisor, intervalMs: c.pollSeconds * 1000, operations, telegramEnabled, wa, monitor,
    recoverWriteFeeds, configureTelegramProfile, deliverTelegramReplies, deliverTelegramNotices: deliverTelegramNotices,
    discardLegacyOrderNotices, scanShipmentWatches, scanSellerAlerts, deliverSellerNotifications,
    automaticFulfillment: () => sellerTools.autoFulfillment.tick(),
    deliverAdminAlerts: () => sellerTools.autoFulfillment.deliverAdminAlerts(),
    scanStockWatches, scanStockCatalog, sellerToolsTick: () => sellerTools.tick(),
    deliverOrderPhotos, checkReliability, scheduledBackup, prune: () => store.prune()
  });
}
const backupDirectory = resolve(process.env.BACKUP_DIR || process.env.DATA_DIR || './data', process.env.BACKUP_DIR ? '.' : 'backups');
let backupTask;
async function scheduledBackup() {
  if (backupTask) return backupTask;
  const last = store.get('operations:lastBackup');
  const remote=store.get('operations:remoteBackup');
  if (last?.at > Date.now() - backupInterval && remote?.verified && remote?.at >= last.at) return;
  // Failure backoff prevents a full disk from causing a backup storm every polling cycle.
  if (store.get('operations:backupRetry') > Date.now()) return;
  backupTask = verifiedBackup(store, backupDirectory).then(async path => {
    operations.success('backup');
    const bundle=await buildRecoveryBundle(path,store.key,resolve('.env'),process.env.APP_RELEASE_SHA||'local');
    const restored=await restoreRecoveryBundle(bundle,store.key,backupDirectory);
    await rm(restored.directory,{recursive:true,force:true});
    store.set('operations:restoreDrill',{at:Date.now(),verified:true,counts:restored.counts});
    await writeFile(resolve(process.env.DATA_DIR||'./data','recovery-key.txt'),store.key.toString('base64')+'\n',{mode:0o600});
    await writeFile(path+'.recovery.enc',bundle,{mode:0o600});
    // Always verify an independently downloadable off-host copy in the owner's existing Telegram account.
    if(telegramEnabled){const receipt=await sendRecoveryToTelegram(bundle,telegram,telegramToken,telegramOwner);store.set('operations:remoteBackup',{...receipt,at:Date.now()});operations.success('remoteBackup');}
    else if(process.env.BACKUP_UPLOAD_URL){await uploadSnapshot(path,store.key,process.env.BACKUP_UPLOAD_URL,fetch,c.signal);store.set('operations:remoteBackup',{at:Date.now(),uploaded:true,verified:false});}
    console.log('Recovery backup:',telegramEnabled?'off-host upload and readback verified':'local only', 'restore drill verified');
  }).catch(error => {
    store.set('operations:backupRetry', Date.now() + 3600000); operations.fail('backup', error);
    console.error('Verified backup failed', failureCode(error));
  }).finally(() => { backupTask = undefined; });
  return backupTask;
}
const healthSnapshot=()=>serviceHealth({store,operations,supervisor,wa,monitor,telegramEnabled,initialized,stopped,pollSeconds:c.pollSeconds,backupInterval,started:processStarted});
const ownerIncidents=new OwnerIncidents(store,{sendTelegram:text=>telegram('sendMessage',{chat_id:telegramOwner,text}),sendWhatsApp:text=>wa.send(text,c.ownerPhone+'@s.whatsapp.net')});
operations.health=healthSnapshot;
async function checkReliability(){
  try{const storage=JSON.parse(await readFile(resolve('.updates/storage-health.json'),'utf8'));if(Date.now()-storage.at<3600000)store.set('operations:storage',storage);}catch{/* No updater storage sample yet. */}
  const issues=healthSnapshot().issues;
  try{const event=JSON.parse(await readFile(resolve('.updates/watchdog-event.json'),'utf8'));if(Date.now()-event.at<300000)issues.push({code:'WORKER_STALL_RESTART',count:1});}catch{}
  await ownerIncidents.tick(issues);
}
const server = startHealthServer({
  operations, token: process.env.OPERATIONS_TOKEN,
  status: () => ({...healthSnapshot(),whatsapp:wa.online,lastOrderCheck:monitor.health.lastSuccess}),
  port: readInteger(process.env, 'PORT', 3000, 1, 65535),
  host: process.env.HEALTH_HOST || '127.0.0.1'
});
async function shutdown(code = 0) {
  if (stopped) return;
  stopped = true; c.closing=true; telegramStop.abort(); dashboardRefresh.close(); clearInterval(heartbeat); clearTimeout(timer); wa.stop(); server.close();
  await telegramTask; await supervisor.stop(); await running.catch(() => {}); if (backupTask) await backupTask; await wa.serial.catch(() => {});
  store.release(); store.close(); process.exit(code);
}
process.on('SIGINT', () => shutdown()); process.on('SIGTERM', () => shutdown());
await legacyImportPromise;
if (legacyImportError) throw legacyImportError;
if (!c.clientId || !c.refreshToken) throw new Error('Set JUMIA_CLIENT_ID/JUMIA_REFRESH_TOKEN or provide the legacy jumia-saas.db and CREDENTIAL_ENCRYPTION_KEY.');
if (!/^[A-Z]{2}$/.test(c.country) || !/^jumia-[a-z]{2}$/.test(c.businessClient)) throw new Error('Invalid country/business-client configuration');
const telegramTask = telegramEnabled ? pollTelegram() : Promise.resolve();
if (c.ownerPhone || c.pairingPhone) await wa.connect();
else console.log('WhatsApp is not configured; Telegram is the active delivery channel.');
await tick(); initialized=true;


