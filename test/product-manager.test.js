import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Store } from '../src/store.js';
import { SellerTools } from '../src/seller-tools.js';
import { Jumia } from '../src/jumia.js';
import { ProductManager, imageUrls, attributeValue } from '../src/product-manager.js';
import { referenceScore, suggestedSku } from '../src/product-suggestions.js';
const user='200', other='300', shopId='11111111-1111-1111-1111-111111111111';
const variantId='22222222-2222-2222-2222-222222222222', attributeId='33333333-3333-3333-3333-333333333333', feedId='44444444-4444-4444-4444-444444444444';

const headset={code:77,name:'Bluetooth & Corded Headsets',completePath:'Phones & Tablets / Accessories / Bluetooth & Corded Headsets',hasChildren:false,attributeSet:{sid:attributeId}};
const finishSearch=async f=>{const task=f.tools.catalog.searches.get(user)?.task;if(task)await task;};
function searchDraft(f,step='brandSearch',name='Jamax Maxbuds7 Wireless Earbuds Black'){
  f.tools.catalog.save(user,{id:'search-draft-123',shopId,mode:'create',step,data:{name:{value:name},attributes:[]}});
}
test('product creation is hidden temporarily while existing product tools remain available and saved drafts are preserved',async t=>{
  const f=fixture(t),shop=await f.tools.catalog.shop(user,shopId);
  searchDraft(f);
  const saved=f.tools.catalog.draft(user);
  await f.tools.catalog.menu(user,user,shop);
  const buttons=f.replies.at(-1).buttons.flat();
  assert.ok(!buttons.some(b=>/Add a product|Resume product draft|Check last product update|Review uncertain submission/.test(b.text)));
  assert.ok(buttons.some(b=>b.text==='Browse products'));
  assert.ok(buttons.some(b=>b.text==='Search products'));
  assert.ok(buttons.some(b=>b.text==='Bulk price / stock changes'));
  assert.deepEqual(f.tools.catalog.draft(user),saved);
  const stale=buttons.find(b=>b.callback_data?.includes('catalogNew'));
  assert.equal(stale,undefined);
  await f.tools.catalog.select(user,user,'catalogNew',{shopId});
  assert.match(f.replies.at(-1).text,/temporarily unavailable.*category selection/s);
  assert.deepEqual(f.tools.catalog.draft(user),saved);
});

test('earbuds and wireless earphones suggest real headset categories, never fabricated category codes',()=>{
  for(const query of ['Earbuds','Earphones','Wireless Bluetooth Earphones','Jamax Maxbuds7 Wireless Earbuds Black'])assert.ok(referenceScore('categories',headset,query)>0,query);
  assert.equal(referenceScore('categories',{name:'Running Shoes',completePath:'Fashion / Shoes'},'Earbuds'),0);
  const sku=suggestedSku('Jamax Maxbuds7 Black','ab123456-1234-1234-1234-123456789012');assert.match(sku,/^JAMAX-MAXBUDS7-BLACK-AB123456$/);
});


test('manual category keyword is searched alongside the full product name',async t=>{
  const f=fixture(t);
  const ring={code:81,name:'Ring Lights',completePath:'Electronics / Lighting / Ring Lights',hasChildren:false,attributeSet:{sid:attributeId}};
  const cable={code:82,name:'USB Cables',completePath:'Computing / Computer Accessories / Cables & Interconnects / USB Cables',hasChildren:false,attributeSet:{sid:attributeId}};
  searchDraft(f,'categorySearch','USB Smart Voice Control LED Ring Light - Flexible Gooseneck (LW02) - White');
  f.setReference('categories',()=>({categories:[cable,ring],page:{totalOfPages:1}}));
  await f.tools.catalog.input(user,user,'ring light');
  const body=f.replies.at(-1);
  assert.match(body.text,/Also matched against product name: USB Smart Voice Control LED Ring Light/);
  assert.match(body.text,/Ring Lights/);
  assert.match(body.text,/USB Cables/);
  assert.ok(body.text.indexOf('Ring Lights')<body.text.indexOf('USB Cables'));
  assert.equal(f.tools.catalog.draft(user).data.category,undefined);
});

test('suggested SKU, actual colour and automatic categories advance the wizard without guessing keywords',async t=>{
  const f=fixture(t);f.setReference('categories',()=>({categories:[headset],page:{totalOfPages:1}}));
  await f.tools.catalog.begin(user,user,{shopId});
  await f.tools.handle(user,user,'Jamax Maxbuds7 Wireless Earbuds Black');await f.tools.handle(user,user,'Wireless earphones in black with the accessories shown on the packaging.');
  assert.match(f.replies.at(-1).text,/Suggested: JAMAX-MAXBUDS7/);
  await f.tap('Use JAMAX');assert.ok(f.replies.at(-1).buttons.flat().some(b=>b.text==='Black'));
  await f.tap('Black');assert.match(f.replies.at(-1).text,/Suggested categories/);
  assert.ok(f.replies.at(-1).buttons.flat().some(b=>b.text.startsWith('Bluetooth & Corded Headsets')));
  await f.tap('Bluetooth & Corded');assert.equal(f.tools.catalog.draft(user).data.category.code,77);
  assert.ok(f.replies.at(-1).buttons.flat().some(b=>b.text.includes('Search Jamax')));
  assert.equal(f.tools.catalog.draft(user).data.brand,undefined);assert.equal(f.requests.filter(r=>r.options.method==='POST').length,0);
});

test('Generic beyond page ten is found automatically and selected only with its real Jumia code',async t=>{
  const f=fixture(t);searchDraft(f);let release;const gate=new Promise(resolve=>{release=resolve;});
  f.setReference('brands',async page=>{if(page===3)await gate;return {brands:page===17?[{code:900,name:'Generic'}]:[{code:page,name:'Brand '+page}],page:{totalOfPages:17}};});
  await f.tools.catalog.input(user,user,'Generic');assert.match(f.replies.at(-1).text,/show matches automatically/);
  release();await finishSearch(f);
  assert.ok(f.replies.at(-1).buttons.flat().some(b=>b.text==='Generic'));
  assert.ok(!f.replies.at(-1).buttons.flat().some(b=>/Search more pages/.test(b.text)));
  assert.equal(f.tools.catalog.draft(user).data.brand,undefined);
  await f.tap('Generic');assert.equal(f.tools.catalog.draft(user).data.brand.code,900);
  assert.equal(f.tools.catalog.draft(user).step,'images');assert.equal(f.requests.filter(r=>r.options.method==='POST').length,0);
});

test('automatic category suggestions search beyond the first pages and show the leaf name first',async t=>{
  const f=fixture(t);searchDraft(f,'categorySearch');
  f.setReference('categories',page=>({categories:page===12?[headset]:[{...headset,code:page,name:'Running Shoes',completePath:'Fashion / Shoes'}],page:{totalOfPages:12}}));
  await f.tools.catalog.prompt(user,user);await finishSearch(f);
  const body=f.replies.at(-1);assert.match(body.text,/Phones & Tablets \/ Accessories/);
  assert.ok(body.buttons.flat().some(b=>b.text.startsWith(headset.name)));
});

test('brand typos offer labelled alternatives and never silently replace Jamax with Jamex or Generic',async t=>{
  const f=fixture(t);searchDraft(f);
  f.setReference('brands',()=>({brands:[{code:82,name:'Jamex'},{code:1,name:'Generic'}],page:{totalOfPages:1}}));
  await f.tools.catalog.input(user,user,'Jamax');
  assert.ok(f.replies.at(-1).buttons.flat().some(b=>b.text==='Similar: Jamex'));
  assert.match(f.replies.at(-1).text,/not brand corrections.*Generic is only/s);
  assert.equal(f.tools.catalog.draft(user).data.brand,undefined);
});

test('a genuinely absent brand gives a completed-search explanation instead of recommending a fake brand',async t=>{
  const f=fixture(t);searchDraft(f);f.setReference('brands',page=>({brands:[{code:page,name:'Unrelated '+page}],page:{totalOfPages:13}}));
  await f.tools.catalog.input(user,user,'Jamax');await finishSearch(f);
  assert.match(f.replies.at(-1).text,/No matching registered brand found.*Seller Support/s);
  assert.equal(f.tools.catalog.draft(user).data.brand,undefined);
  assert.equal(f.requests.filter(r=>r.options.method==='POST').length,0);
});

test('Back during a background search cancels late results and preserves earlier product input',async t=>{
  const f=fixture(t);searchDraft(f,'variation');const d=f.tools.catalog.draft(user);d.step='brandSearch';f.tools.catalog.save(user,d);
  let release;const gate=new Promise(resolve=>{release=resolve;});f.setReference('brands',async page=>{if(page===3)await gate;return {brands:page===4?[{code:4,name:'Jamax'}]:[],page:{totalOfPages:4}};});
  await f.tools.catalog.input(user,user,'Jamax');const task=f.tools.catalog.searches.get(user).task;
  await f.tap('⬅️ Back');const before=f.replies.length;release();await task;
  assert.equal(f.replies.length,before);assert.equal(f.tools.catalog.draft(user).step,'variation');
  assert.equal(f.tools.catalog.draft(user).data.name.value,'Jamax Maxbuds7 Wireless Earbuds Black');
});

test('changing the search rejects stale result buttons and keeps manual search input active',async t=>{
  const f=fixture(t);searchDraft(f);f.setReference('brands',()=>({brands:[{code:4,name:'Jamax'},{code:1,name:'Generic'}],page:{totalOfPages:1}}));
  await f.tools.catalog.input(user,user,'Jamax');const old=f.replies.at(-1).buttons.flat().find(b=>b.text==='Jamax').callback_data;
  await f.tools.catalog.input(user,user,'Generic');await f.tools.handle(user,user,'',old);
  assert.match(f.replies.at(-1).text,/Search changed/);assert.equal(f.tools.catalog.draft(user).data.brand,undefined);
  assert.equal(f.tools.flows.get(user).kind,'catalogInput');
  await f.tools.catalog.input(user,user,'Generic');await f.tap('Generic');assert.equal(f.tools.catalog.draft(user).data.brand.code,1);
});

test('duplicate SKU is caught immediately and the vendor can correct it without restarting the draft',async t=>{
  const f=fixture(t);searchDraft(f,'sellerSku');f.current.variation.sellerSku='DUPLICATE';f.setExisting(true);
  f.tools.flows.set(user,{kind:'catalogInput',expires:Date.now()+60000});
  await f.tools.handle(user,user,'DUPLICATE');assert.match(f.replies.at(-1).text,/SKU already exists/);
  assert.equal(f.tools.catalog.draft(user).step,'sellerSku');assert.ok(f.replies.at(-1).buttons.flat().some(b=>b.text==='Resume product draft'));
  await f.tools.handle(user,user,'DIFFERENT-SKU');assert.equal(f.tools.catalog.draft(user).step,'variation');
  assert.equal(f.tools.catalog.draft(user).data.sellerSku,'DIFFERENT-SKU');
});

test('a failed search keeps the draft and Retry uses Jumia results without guessing a brand code',async t=>{
  const f=fixture(t);searchDraft(f);let fail=true;
  f.setReference('brands',()=>{if(fail)throw Error('API unavailable');return {brands:[{code:1,name:'Generic'}],page:{totalOfPages:1}};});
  await f.tools.catalog.input(user,user,'Generic');assert.match(f.replies.at(-1).text,/search was interrupted.*draft is saved/s);
  fail=false;await f.tap('Retry search');await f.tap('Generic');assert.equal(f.tools.catalog.draft(user).data.brand.code,1);
});

test('manual category keyword search does not append the product name',async t=>{
  const f=fixture(t);searchDraft(f,'categorySearch','Unrelated product model ZX-900');
  f.setReference('categories',()=>({categories:[headset],page:{totalOfPages:1}}));
  await f.tools.catalog.input(user,user,'Bluetooth');
  assert.ok(f.replies.at(-1).buttons.flat().some(b=>b.text.startsWith(headset.name)));
  assert.match(f.replies.at(-1).text,/Search: Bluetooth/);
  assert.doesNotMatch(f.replies.at(-1).text,/Also matched against product name/);
  assert.doesNotMatch(f.replies.at(-1).text,/ZX-900/);
});

test('Resume product draft restarts an interrupted automatic search using cached references',async t=>{
  const f=fixture(t);searchDraft(f);const d=f.tools.catalog.draft(user);d.lookup={pending:true,step:d.step,kind:'brands',keyword:'Generic'};f.tools.catalog.save(user,d);
  f.tools.catalog=new ProductManager(f.tools);await f.tools.catalog.prompt(user,user);await finishSearch(f);
  assert.ok(f.replies.at(-1).buttons.flat().some(b=>b.text==='Generic'));assert.equal(f.tools.catalog.draft(user).lookup.pending,false);
});

test('Find more matches retains verified choices when the remaining catalog has no additional matches',async t=>{
  const f=fixture(t);searchDraft(f,'categorySearch');
  f.setReference('categories',page=>({categories:page===1?[headset]:[],page:{totalOfPages:3}}));
  await f.tools.catalog.input(user,user,'Earbuds');assert.ok(f.replies.at(-1).buttons.flat().some(b=>b.text.startsWith(headset.name)));
  await f.tap('Find more matches');await finishSearch(f);
  assert.ok(f.replies.at(-1).buttons.flat().some(b=>b.text.startsWith(headset.name)));assert.doesNotMatch(f.replies.at(-1).text,/No matching category/);
  await f.tap(headset.name);assert.equal(f.tools.catalog.draft(user).data.category.code,77);
});

test('leaving for Dashboard cancels automatic search and prevents later results replacing the current screen',async t=>{
  const f=fixture(t);searchDraft(f);let release;const gate=new Promise(resolve=>{release=resolve;});
  f.setReference('brands',async page=>{if(page===3)await gate;return {brands:page===4?[{code:4,name:'Jamax'}]:[],page:{totalOfPages:4}};});
  await f.tools.catalog.input(user,user,'Jamax');const task=f.tools.catalog.searches.get(user).task;
  await f.tools.handle(user,user,'','home:menu');const count=f.replies.length;release();await task;
  assert.equal(f.replies.length,count);assert.match(f.replies.at(-1).text,/Seller Dashboard/);assert.equal(f.tools.flows.has(user),false);
});

test('product Back restores local input steps and cannot restore an attempted submission',async t=>{
  const f=fixture(t);
  await f.tools.catalog.begin(user,user,{shopId});
  await f.tools.handle(user,user,'Phone Glass Panel');
  assert.equal(f.tools.catalog.draft(user).step,'description');
  await f.tap('⬅️ Back');
  assert.equal(f.tools.catalog.draft(user).step,'name');
  await f.tools.handle(user,user,'Replacement Phone Glass');
  await f.tools.handle(user,user,'A detailed and accurate replacement back glass description.');
  assert.equal(f.tools.catalog.draft(user).step,'sellerSku');
  const stale=f.replies.at(-1).buttons.flat().find(b=>b.text==='⬅️ Back').callback_data;
  await f.tap('⬅️ Back');
  assert.equal(f.tools.catalog.draft(user).step,'description');
  assert.equal(f.tools.catalog.draft(user).data.name.value,'Replacement Phone Glass');
  const d=f.tools.catalog.draft(user);d.attempted=true;f.tools.catalog.save(user,d);
  await f.tools.handle(user,user,'',stale);
  assert.equal(f.tools.catalog.draft(user).attempted,true);
  assert.equal(f.requests.filter(r=>r.options.method==='POST').length,0);
});

test('product Back leaves the first required detail instead of looping on attribute defaults',async t=>{
  const f=fixture(t);
  const d={id:'back-attributes',shopId,mode:'create',step:'stock',data:{attributes:[]}};
  f.tools.catalog.save(user,d);d.step='attribute';d.attributeIndex=0;d.attributes=[{name:'weight',mandatory:true,type:8}];
  f.tools.catalog.save(user,d);await f.tools.catalog.prompt(user,user);
  await f.tap('⬅️ Back');
  assert.equal(f.tools.catalog.draft(user).step,'stock');
  assert.equal(f.requests.filter(r=>r.options.method==='POST').length,0);
});
test('category browser walks Jumia category paths one level at a time and supports Back',async t=>{
  const f=fixture(t);
  const light={code:501,name:'Book Lights',completePath:'Home & Office / Lighting / Novelty Lighting / Book Lights',hasChildren:false,attributeSet:{sid:attributeId}};
  const desk={code:502,name:'Desk Lamps',completePath:'Home & Office / Lighting / Desk Lamps',hasChildren:false,attributeSet:{sid:attributeId}};
  const phone={code:503,name:'Phone Cases',completePath:'Phones & Tablets / Accessories / Phone Cases',hasChildren:false,attributeSet:{sid:attributeId}};
  searchDraft(f,'categorySearch','USB Smart Voice Control LED Ring Light - Flexible Gooseneck (LW02) - White');
  f.setReference('categories',()=>({categories:[light,desk,phone],page:{current:1,totalOfPages:1}}));
  await f.tools.catalog.browseCategories(user,user,[]);
  assert.ok(f.replies.at(-1).buttons.flat().some(b=>b.text==='Home & Office'));
  await f.tap('Home & Office');
  assert.ok(f.replies.at(-1).buttons.flat().some(b=>b.text==='Lighting'));
  await f.tap('Lighting');
  assert.ok(f.replies.at(-1).buttons.flat().some(b=>b.text==='Novelty Lighting'));
  assert.ok(f.replies.at(-1).buttons.flat().some(b=>b.text==='Desk Lamps'));
  await f.tap('⬅️ Back');
  assert.ok(f.replies.at(-1).buttons.flat().some(b=>b.text==='Lighting'));
  await f.tap('Lighting');
  await f.tap('Novelty Lighting');
  assert.ok(f.replies.at(-1).buttons.flat().some(button=>button.text==='Book Lights'));
  await f.tap('Book Lights');
  assert.match(f.replies.at(-1).text,/Home & Office > Lighting > Novelty Lighting > Book Lights/);
  assert.ok(f.replies.at(-1).buttons.flat().some(b=>b.text==='Confirm Book Lights'));
  assert.equal(f.tools.catalog.draft(user).data.category,undefined);
  await f.tap('Confirm Book Lights');
  assert.equal(f.tools.catalog.draft(user).data.category.code,501);
  assert.equal(f.tools.catalog.draft(user).step,'brandSearch');
  assert.equal(f.requests.filter(r=>r.options.method==='POST').length,0);
});

test('oversized category catalogues return to category search without losing the draft',async t=>{
  const f=fixture(t);searchDraft(f,'categorySearch');
  let calls=0;f.setReference('categories',()=>{calls++;return {categories:[headset],page:{current:1,totalOfPages:201}};});
  await f.tools.catalog.browseCategories(user,user,[]);
  assert.equal(calls,1);
  assert.match(f.replies.at(-1).text,/very large category catalogue.*draft is saved.*Search using the product type/s);
  assert.equal(f.tools.catalog.draft(user).step,'categorySearch');
  assert.equal(f.tools.catalog.draft(user).data.category,undefined);
  assert.ok(f.replies.at(-1).buttons.flat().some(b=>b.text==='Search by product type'));
});

function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'product-bot-')),store=new Store(dir,randomBytes(32).toString('base64'));
  const replies=[],requests=[],references={};let failWrite=false,existing=false;
  const category={code:10,name:'Phone accessories',completePath:'Phones / Accessories',hasChildren:false,attributeSet:{sid:attributeId,name:'Accessories'}};
  const attributes=[{name:'product_weight',type:8,mandatory:true,validations:{notZeroOrNegative:true}},{name:'color',type:4,mandatory:true,options:[{name:'Blue',status:'ACTIVE'},{name:'Red',status:'INACTIVE'}]},{name:'model',type:0,mandatory:false}];
  const current={product:{name:'Back glass',description:'Replacement back glass for a compatible phone.',parentSku:'GLASS',brand:{code:1,name:'Generic'},category:{code:10,name:'Phone accessories'},images:[{url:'https://example.com/glass.jpg',primary:true}],attributes:[]},variation:{id:variantId,sellerSku:'GLASS',variation:'Blue',attributes:[],businessClients:[{code:'jumia-ng',qc:{status:'APPROVED'},price:{currency:'NGN',localCurrency:'NGN',value:8000,localValue:8000}}]}};
  const api={variation:async()=>structuredClone(current),async *products(){yield existing?[{...current.product,variations:[current.variation]}]:[];},request:async(path,options={})=>{
    requests.push({path,options});
    if(options.method==='POST'){if(failWrite)throw new TypeError('fetch failed');return {feedId};}
    if(path==='/catalog/categories')return references.categories?references.categories(options.query.page):{categories:[category],page:{current:1,totalOfPages:1}};
    if(path==='/catalog/brands')return references.brands?references.brands(options.query.page):{brands:[{code:1,name:'Generic'}],page:{current:1,totalOfPages:1}};
    if(path==='/catalog/attribute-sets/'+attributeId)return {attributes};
    if(path==='/catalog/products')return {products:[{...current.product,variations:[current.variation]}]};
    throw Error('Unexpected endpoint '+path);
  },feedStatus:async()=>({status:'COMPLETED',failed:0})};
  store.set('sellerShop:'+shopId,{id:shopId,name:'Test shop',owner:user});store.set('sellerMembership:'+user,['sellerShop:'+shopId]);
  const tools=new SellerTools({store,owner:'100',config:{country:'NG',businessClient:'jumia-ng'},reply:async(chat,text,buttons)=>replies.push({chat,text,buttons}),getApi:()=>api,stock:async()=>7,photo:()=>undefined,telegram:async()=>true});
  t.after(async()=>{const jobs=[...tools.catalog.searches.values()];for(const job of jobs)tools.catalog.cancelLookup(job.user);await Promise.allSettled(jobs.map(job=>job.task));store.close();rmSync(dir,{recursive:true,force:true});});
  const tap=async label=>{const button=replies.at(-1).buttons.flat().find(b=>b.text.includes(label));assert.ok(button,'button '+label);return tools.handle(user,user,'',button.callback_data);};
  return {tools,store,replies,requests,current,attributes,tap,api,setExisting:v=>existing=v,setFailure:v=>failWrite=v,setReference:(kind,fn)=>{references[kind]=fn;}};
}
async function createPreview(f) {
  await f.tools.handle(user,user,'','tools:catalog');await f.tap('Add a product');
  for(const input of ['Phone back glass','A replacement blue glass panel for compatible phones.','NEW-GLASS','Blue','Phone'])await f.tools.handle(user,user,input);
  await f.tap('Accessories');await f.tools.handle(user,user,'Generic');await f.tap('Generic');
  for(const input of ['https://example.com/glass.jpg','6500','10','0.05','Blue'])await f.tools.handle(user,user,input);
  assert.match(f.replies.at(-1).text,/New product preview/);
}
test('guided creation builds category-specific local currency payload and submits once',async t=>{
  const f=fixture(t);await createPreview(f);
  const button=f.replies.at(-1).buttons.flat().find(b=>b.text.includes('Confirm')).callback_data;
  await f.tools.handle(other,other,'',button);assert.equal(f.requests.filter(r=>r.options.method==='POST').length,0);
  await f.tools.handle(user,user,'',button);await f.tools.handle(user,user,'',button);
  const writes=f.requests.filter(r=>r.options.method==='POST');assert.equal(writes.length,1);
  assert.equal(writes[0].path,'/feeds/products/create');assert.equal(writes[0].options.body.shopId,shopId);
  const p=writes[0].options.body.products[0];assert.equal(p.parentSku,p.sellerSku);assert.deepEqual(p.price,{currency:'NGN',value:6500});assert.equal(p.stock,10);assert.equal(p.images[0].primary,true);assert.deepEqual(p.attributes,[{name:'product_weight',value:'0.05'},{name:'color',value:'Blue'}]);
  assert.equal(f.store.get('toolFeed:'+feedId).kind,'Product create');await f.tools.checkFeeds();assert.match(f.store.get('serviceNotice:'+feedId).text,/Product create completed/);
});
test('creation rechecks mandatory attributes and detects duplicate SKU',async t=>{
  const f=fixture(t);await createPreview(f);f.setExisting(true);f.current.variation.sellerSku='NEW-GLASS';await f.tap('Confirm');assert.equal(f.requests.filter(r=>r.options.method==='POST').length,0);assert.match(f.replies.at(-1).text,/SKU already exists/);
  f.setExisting(false);const d=f.store.get('productDraft:'+user);d.data.attributes=[];f.tools.catalog.save(user,d);await f.tools.catalog.preview(user,user,d);await f.tap('Confirm');assert.match(f.replies.at(-1).text,/Missing required/);
});
test('uncertain creation persists attempt marker and cannot be replayed or recreated',async t=>{
  const f=fixture(t);await createPreview(f);f.setFailure(true);await f.tap('Confirm');assert.equal(f.store.get('productDraft:'+user).attempted,true);
  await f.tools.handle(user,user,'','tools:catalog');await f.tap('Review uncertain');assert.match(f.replies.at(-1).text,/uncertain/);
  await f.tools.catalog.begin(user,user,{shopId});
  for(const input of ['Phone back glass','A replacement blue glass panel for compatible phones.','NEW-GLASS'])await f.tools.handle(user,user,input);
  assert.match(f.replies.at(-1).text,/earlier submission/);assert.equal(f.tools.catalog.draft(user).step,'sellerSku');assert.equal(f.requests.filter(r=>r.options.method==='POST').length,1);
});
test('price edits use explicit verified NGN, show discount clearing and detect stale data',async t=>{
  const f=fixture(t),value={shopId,id:variantId,sku:'GLASS'};
  await f.tools.catalog.edit(user,user,'catalogPrice',value);await f.tools.handle(user,user,'9000');assert.match(f.replies.at(-1).text,/discount will be cleared/);await f.tap('Confirm');
  const write=f.requests.find(r=>r.options.method==='POST');assert.equal(write.path,'/feeds/products/price');assert.deepEqual(write.options.body.products[0].price,{currency:'NGN',value:9000,salePrice:{value:null,startAt:null,endAt:null}});
  await f.tools.catalog.edit(user,user,'catalogPrice',value);await f.tools.handle(user,user,'9500');f.current.variation.variation='Black';await f.tap('Confirm');assert.match(f.replies.at(-1).text,/changed since preview/);assert.equal(f.requests.filter(r=>r.options.method==='POST').length,1);
  f.current.variation.businessClients[0].price.localCurrency='USD';await assert.rejects(f.tools.catalog.edit(user,user,'catalogPrice',value),/currency/);
});
test('content editing preserves required product metadata and forbids non-owner writes',async t=>{
  const f=fixture(t),value={shopId,id:variantId,sku:'GLASS',field:'description'};
  await assert.rejects(f.tools.catalog.edit(other,other,'catalogEdit',value),/owner/);
  await f.tools.catalog.edit(user,user,'catalogEdit',value);await f.tools.handle(user,user,'An accurate replacement panel description for this device.');await f.tap('Confirm');
  const payload=f.requests.find(r=>r.options.method==='POST').options.body.products[0];assert.equal(payload.id,variantId);assert.deepEqual(payload.images,f.current.product.images);assert.deepEqual(payload.category,f.current.product.category);assert.equal(payload.parentSku,'GLASS');assert.match(payload.description.value,/accurate/);assert.equal(payload.price,undefined);
});
test('status writes require approval and are owner-scoped',async t=>{
  const f=fixture(t),value={shopId,id:variantId,sku:'GLASS',status:'INACTIVE'};
  await f.tools.catalog.edit(user,user,'catalogStatus',value);await f.tap('Confirm');assert.deepEqual(f.requests.find(r=>r.options.method==='POST').options.body.products[0].businessClients,[{businessClientCode:'jumia-ng',status:'INACTIVE'}]);
  f.current.variation.businessClients[0].qc.status='PENDING';await f.tools.catalog.edit(user,user,'catalogStatus',{...value,status:'ACTIVE'});await f.tap('Confirm');assert.match(f.replies.at(-1).text,/QC approved/);
});
test('attribute and image validation reject invalid values without leaking Telegram tokens',()=>{
  assert.throws(()=>imageUrls('https://api.telegram.org/file/botSECRET/photo.jpg'),/tokens/);assert.throws(()=>imageUrls('http://example.com/x.jpg'),/HTTPS/);assert.throws(()=>imageUrls('https://127.0.0.1/x'),/public/);assert.equal(imageUrls('https://example.com/a https://example.com/b')[1].primary,false);
  assert.throws(()=>attributeValue({type:2},'1.2'),/whole/);assert.throws(()=>attributeValue({type:8,validations:{notZeroOrNegative:true}},'0'),/greater/);assert.throws(()=>attributeValue({type:5},'2026-02-30'),/valid date/);assert.throws(()=>attributeValue({type:4,options:[{name:'Blue',status:'ACTIVE'}]},'Red'),/allowed/);
});
test('catalog allowlist permits documented metadata and create/update endpoints only',async()=>{
  const store={get:()=>({access_token:'token',expiresAt:Date.now()+3600000})};const called=[];
  const api=new Jumia({},store,async(url,options)=>{called.push(String(url));return Response.json({feedId});});api.limited=fn=>fn();
  for(const path of ['/catalog/brands','/catalog/categories','/catalog/attribute-sets/'+attributeId,'/feeds/products/create','/feeds/products/update'])await api.request(path,{method:path.startsWith('/feeds')?'POST':'GET'});
  assert.equal(called.length,5);await assert.rejects(api.request('/catalog/attribute-sets/../../token'),/allowlisted/);
});
test('local price changes preserve a different global currency offer',async t=>{
  const f=fixture(t);f.current.variation.globalPrice={currency:'USD',value:12,salePrice:{value:10,startAt:'2026-11-01',endAt:'2026-11-30'}};
  await f.tools.catalog.edit(user,user,'catalogPrice',{shopId,id:variantId,sku:'GLASS'});await f.tools.handle(user,user,'12000');assert.match(f.replies.at(-1).text,/Price: NGN 12000/);await f.tap('Confirm');
  const p=f.requests.find(r=>r.options.method==='POST').options.body.products[0];assert.deepEqual(p.price,f.current.variation.globalPrice);assert.equal(p.businessClients[0].price.currency,'NGN');assert.equal(p.businessClients[0].price.value,12000);
});
test('brand and specification editors preserve immutable fields and revalidate values',async t=>{
  const f=fixture(t);f.current.product.attributeSetId=attributeId;
  await f.tools.catalog.edit(user,user,'catalogEdit',{shopId,id:variantId,sku:'GLASS',field:'attributes'});
  await f.tools.handle(user,user,'0.1');await f.tools.handle(user,user,'Blue');await f.tap('Confirm');
  let p=f.requests.filter(r=>r.options.method==='POST').at(-1).options.body.products[0];assert.equal(p.attributes[0].value,'0.1');assert.deepEqual(p.category,f.current.product.category);
  await f.tools.catalog.edit(user,user,'catalogEdit',{shopId,id:variantId,sku:'GLASS',field:'brand'});await f.tools.handle(user,user,'Generic');await f.tap('Generic');await f.tap('Confirm');p=f.requests.filter(r=>r.options.method==='POST').at(-1).options.body.products[0];assert.equal(p.brand.code,1);assert.deepEqual(p.images,f.current.product.images);
});

test('required details skip the optional catalog list and optional editing is opt-in',async t=>{
  const f=fixture(t);f.attributes.unshift({name:'blender_type',description:'Blender Type',type:0,mandatory:false});
  await createPreview(f);
  assert.equal(f.replies.some(r=>/blender_type|Blender Type/.test(r.text)),false);
  assert.equal(f.replies.some(r=>/Required detail 1\/2/.test(r.text)),true);
  await f.tap('Add optional');assert.match(f.replies.at(-1).text,/Blender Type/);
  await f.tap('Finish optional');assert.match(f.replies.at(-1).text,/New product preview/);
});
test('product form ignores navigation callbacks instead of validating an empty value',async t=>{
  const f=fixture(t);await f.tools.catalog.begin(user,user,{shopId});
  f.tools.flows.set(user,{kind:'catalogInput',expires:Date.now()+600000});
  const handled=await f.tools.handle(user,user,'','home:menu');
  assert.equal(handled,true);assert.equal(f.tools.flows.has(user),false);
  assert.equal(f.replies.some(r=>/Enter a value up to/.test(r.text)),false);
  await f.tools.catalog.prompt(user,user);await f.tools.handle(user,user,'');
  assert.match(f.replies.at(-1).text,/text reply/);assert.equal(f.tools.flows.has(user),true);
  await f.tools.handle(user,user,'','tools:catalog');assert.match(f.replies.at(-1).text,/Manage products/);
});


test('bulk stock supports one shared value with an explicit review and one feed',async t=>{
  const f=fixture(t);
  await f.tools.catalog.bulkStart(user,user,shopId);
  await f.tap('Bulk stock');
  await f.tap('Same value');
  await f.tools.handle(user,user,'GLASS');
  await f.tools.handle(user,user,'12');
  assert.match(f.replies.at(-1).text,/Bulk stock review/);
  assert.equal(f.requests.filter(r=>r.options.method==='POST').length,0);
  await f.tap('Confirm all');
  const write=f.requests.find(r=>r.options.method==='POST');
  assert.equal(write.path,'/feeds/products/stock');
  assert.deepEqual(Object.keys(write.options.body),['products']);
  assert.deepEqual(write.options.body.products,[{id:variantId,sellerSku:'GLASS',stock:12}]);
  assert.equal(f.store.get('toolFeed:'+feedId).variants[0].sku,'GLASS');
  assert.equal(f.tools.flows.has(user),false);
});
test('bulk price supports different values per SKU and preserves the global price',async t=>{
  const f=fixture(t);
  f.current.variation.globalPrice={currency:'USD',value:12};
  f.api.variation=async sku=>{const current=structuredClone(f.current);current.variation.sellerSku=sku;if(sku==='GLASS2')current.variation.id='55555555-5555-5555-5555-555555555555';return current;};
  await f.tools.catalog.bulkStart(user,user,shopId);
  await f.tap('Bulk price');
  await f.tap('Different value');
  await f.tools.handle(user,user,'GLASS=9500\nGLASS2=10200');
  assert.match(f.replies.at(-1).text,/NGN 8000 → NGN 9500/);
  assert.match(f.replies.at(-1).text,/GLASS2: NGN 8000 → NGN 10200/);
  await f.tap('Confirm all');
  const write=f.requests.find(r=>r.options.method==='POST');
  assert.equal(write.path,'/feeds/products/price');
  assert.equal(write.options.body.products.length,2);
  assert.deepEqual(write.options.body.products[0].price,{currency:'USD',value:12});
  assert.deepEqual(write.options.body.products.map(x=>x.businessClients[0].price.value),[9500,10200]);
});
test('bulk input rejects duplicate SKUs and invalid per-SKU prices before any write',async t=>{
  const f=fixture(t);
  await f.tools.catalog.bulkStart(user,user,shopId);await f.tap('Bulk price');await f.tap('Different value');
  await assert.rejects(f.tools.catalog.bulkInput(user,user,'GLASS=10\nGLASS=20'),/unique/);
  await assert.rejects(f.tools.catalog.bulkInput(user,user,'GLASS=0'),/positive/);
  assert.equal(f.requests.filter(r=>r.options.method==='POST').length,0);
});

test('shared bulk stock value applies to every selected SKU',async t=>{
  const f=fixture(t);
  f.api.variation=async sku=>{const current=structuredClone(f.current);current.variation.sellerSku=sku;if(sku==='GLASS2')current.variation.id='55555555-5555-5555-5555-555555555555';return current;};
  await f.tools.catalog.bulkStart(user,user,shopId);await f.tap('Bulk stock');await f.tap('Same value');
  await f.tools.handle(user,user,'GLASS\nGLASS2');await f.tools.handle(user,user,'18');await f.tap('Confirm all');
  const write=f.requests.find(r=>r.options.method==='POST');
  assert.deepEqual(write.options.body.products.map(x=>[x.sellerSku,x.stock]),[['GLASS',18],['GLASS2',18]]);
});
test('uncertain bulk write blocks another bulk batch until reviewed',async t=>{
  const f=fixture(t);
  await f.tools.catalog.bulkStart(user,user,shopId);await f.tap('Bulk stock');await f.tap('Different value');
  await f.tools.handle(user,user,'GLASS=12');f.setFailure(true);await f.tap('Confirm all');
  assert.equal(f.tools.catalog.bulkDraft(user).attempted,true);
  await assert.rejects(f.tools.catalog.bulkStart(user,user,shopId),/uncertain result/);
});


test('selected-product bulk price offers one shared price or ordered individual prices',async t=>{
  const f=fixture(t),secondId='55555555-5555-5555-5555-555555555555';
  const second={...structuredClone(f.current.variation),id:secondId,sellerSku:'GLASS2',variation:'Black'};
  f.api.request=async(path,options={})=>{
    f.requests.push({path,options});
    if(options.method==='POST')return {feedId};
    if(path==='/catalog/products')return {products:[{...f.current.product,variations:[f.current.variation,second]}]};
    throw Error('Unexpected endpoint '+path);
  };
  f.api.variation=async sku=>{const v=sku==='GLASS2'?second:f.current.variation;return {product:structuredClone(f.current.product),variation:structuredClone(v)};};
  await f.tools.catalog.bulkPriceStart(user,user,shopId);
  await f.tap('Back glass');
  assert.match(f.replies.at(-1).text,/Selected: 1/);
  await f.tap('GLASS2');
  assert.match(f.replies.at(-1).text,/Selected: 2/);
  await f.tap('Bulk price change');
  await f.tap('Individual prices');
  assert.match(f.replies.at(-1).text,/1\. Back glass.*GLASS/s);
  assert.match(f.replies.at(-1).text,/2\. Back glass.*GLASS2/s);
  await f.tools.handle(user,user,'9500\n10200');
  assert.match(f.replies.at(-1).text,/GLASS: NGN 8000 → NGN 9500/);
  assert.match(f.replies.at(-1).text,/GLASS2: NGN 8000 → NGN 10200/);
  assert.equal(f.requests.filter(x=>x.options.method==='POST').length,0);
  await f.tap('Confirm all');
  const write=f.requests.find(x=>x.options.method==='POST');
  assert.equal(write.path,'/feeds/products/price');
  assert.deepEqual(write.options.body.products.map(x=>x.businessClients[0].price.value),[9500,10200]);
});

test('selected-product bulk price applies one entered amount to every ticked product',async t=>{
  const f=fixture(t),second={...structuredClone(f.current.variation),id:'55555555-5555-5555-5555-555555555555',sellerSku:'GLASS2'};
  f.api.request=async(path,options={})=>{
    f.requests.push({path,options});
    if(options.method==='POST')return {feedId};
    if(path==='/catalog/products')return {products:[{...f.current.product,variations:[f.current.variation,second]}]};
    throw Error('Unexpected endpoint '+path);
  };
  f.api.variation=async sku=>({product:structuredClone(f.current.product),variation:structuredClone(sku==='GLASS2'?second:f.current.variation)});
  await f.tools.catalog.bulkPriceStart(user,user,shopId);
  await f.tap('Back glass');await f.tap('GLASS2');await f.tap('Bulk price change');
  await f.tap('Single price for all');
  await f.tools.handle(user,user,'8000');
  assert.match(f.replies.at(-1).text,/GLASS: NGN 8000 → NGN 8000/);
  assert.match(f.replies.at(-1).text,/GLASS2: NGN 8000 → NGN 8000/);
  await f.tap('Confirm all');
  const write=f.requests.find(x=>x.options.method==='POST');
  assert.deepEqual(write.options.body.products.map(x=>x.businessClients[0].price.value),[8000,8000]);
});


test('Telegram product photos upload into the current draft and Done advances to price',async t=>{
  const f=fixture(t),uploaded=[];
  f.tools.uploadProductImage=async fileId=>{uploaded.push(fileId);return 'https://res.cloudinary.com/demo/image/upload/product-'+uploaded.length+'.jpg';};
  f.tools.catalog.save(user,{id:'photo-draft',shopId,mode:'create',step:'images',data:{attributes:[],images:[]}});
  f.tools.flows.set(user,{kind:'catalogInput',expires:Date.now()+600000});
  await f.tools.handle(user,user,'','',undefined,undefined,{photo:[{file_id:'small'},{file_id:'large'}]});
  assert.deepEqual(uploaded,['large']);
  assert.equal(f.tools.catalog.draft(user).data.images[0].primary,true);
  assert.equal(f.tools.catalog.draft(user).step,'images');
  await f.tap('Done with images');
  assert.equal(f.tools.catalog.draft(user).step,'price');
  assert.equal(f.tools.catalog.draft(user).data.images.length,1);
});

test('Telegram product photo upload enforces the eight-image limit',async t=>{
  const f=fixture(t);f.tools.uploadProductImage=async()=> 'https://res.cloudinary.com/demo/image/upload/extra.jpg';
  f.tools.catalog.save(user,{id:'photo-draft',shopId,mode:'create',step:'images',data:{attributes:[],images:Array.from({length:8},(_,i)=>({url:'https://res.cloudinary.com/demo/image/upload/'+i+'.jpg',primary:i===0}))}});
  await assert.rejects(f.tools.catalog.addPhoto(user,user,{photo:[{file_id:'photo'}]}),/8 images/);
});
