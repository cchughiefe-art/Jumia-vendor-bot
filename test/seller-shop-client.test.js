import test from 'node:test';
import assert from 'node:assert/strict';
import {createSellerShopClient} from '../src/jumia/seller-shop-client.js';
class FakeJumia {
 constructor(config,store){this.config=config;this.store=store;this.token=async()=> 'token';}
 static limited(fn){return fn();}
}
test('seller shop client rejects access after shop ownership is revoked',()=>{
 const store={get:key=>key==='sellerShop:shop-1'?{id:'shop-1',owner:'other'}:undefined};
 const api={};
 const client=createSellerShopClient({Jumia:FakeJumia,store,config:{country:'NG'},owner:'admin',api});
 const shop={id:'shop-1',owner:'vendor',legacy:true};
 const scoped=client.sellerShopApi(shop,'vendor');
 assert.throws(()=>scoped.config.beforeRequest('/orders','GET'),/access was revoked/);
});
test('legacy seller shop client delegates token and rate limiting to platform client',async()=>{
 const calls=[];
 const api={token:async force=>{calls.push(['token',force]);return 'platform-token';},limited:fn=>fn()};
 const store={get:key=>key==='sellerShop:legacy'?{id:'legacy',owner:'vendor'}:undefined};
 const client=createSellerShopClient({Jumia:FakeJumia,store,config:{country:'NG'},owner:'admin',api});
 const scoped=client.sellerShopApi({id:'legacy',owner:'vendor',legacy:true});
 assert.equal(await scoped.token(true),'platform-token');
 assert.deepEqual(calls,[['token',true]]);
});
test('connected shop requires its scoped OAuth credential',()=>{
 const client=createSellerShopClient({Jumia:FakeJumia,store:{get:()=>undefined},config:{country:'NG'},owner:'admin',api:{}});
 assert.throws(()=>client.sellerShopApi({id:'shop-1',owner:'vendor',credentialKey:'credential'}),/connection missing/);
});
