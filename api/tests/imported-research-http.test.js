'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const mount=require('../routes/imported-research');
const now=Date.UTC(2026,11,13,9,0,5), step={'1m':60000,'5m':300000,'15m':900000,'1h':3600000,'4h':14400000};
function bars(tf){
 const at=Math.floor(now/step[tf])*step[tf];
 return Array.from({length:250},(_,i)=>{
  const c=100+Math.sin(i/3)+(i/100);
  return {t:at-(250-i)*step[tf],o:c,h:c+.4,l:c-.4,c,closed:true};
 });
}
function fixture(fn=(tf)=>({provider:'deriv',candles:bars(tf)})){
 const calls=[], routes=new Map(), requireAuth=()=>{};
 mount({get(path,auth,handler){assert.equal(auth,requireAuth);routes.set(path.split('/').at(-1),handler);}},{
  requireAuth,actifs:()=>[{symbol:'R_75',provider:'deriv'},{symbol:'BTCUSDT',provider:'binance'}],
  clock:()=>now,Market:{TF_MS:step, async getCandles(symbol,tf,count,provider){
   calls.push([symbol,tf,count,provider]);return fn(tf);
  }}
 });
 return {calls,async read(id,q){
  const out={status:200,headers:{}}, res={status(n){out.status=n;return this;},set(k,v){out.headers[k]=v;return this;},json(b){out.body=b;return this;}};
  await routes.get(id)({query:{symbol:'R_75',provider:'deriv',...q}},res);return out;
 }};
}
test('three manual strategy reports retain exact source and cannot publish a signal or order',async()=>{
 const f=fixture();
 for(const [id,q,tfs] of [['ema-structure',{tf:'5m',width:'2'},['5m']],['ob5',{},['4h','1h','15m','5m']],['fractal',{tf:'1m',higherTf:'15m'},['1m','15m']]]){
  f.calls.length=0;
  const r=await f.read(id,q);
  assert.equal(r.status,200,JSON.stringify(r.body));
  assert.deepEqual(f.calls,tfs.map(tf=>['R_75',tf,300,'deriv']));
  assert.deepEqual([r.body.publication,r.body.ordres,r.body.ficheValidee],[false,false,false]);
  assert.equal(r.headers['Cache-Control'],'no-store');
  assert.equal(r.body.id,id);
  assert.equal(r.body.clotureAt,Date.UTC(2026,11,13,9));
  assert.ok(r.body.rapport);
 }
});
test('invalid option, unsupported market, stale quotes and a substituted provider cannot produce a report',async()=>{
 const f=fixture();
 assert.equal((await f.read('ema-structure',{tf:'5m'})).status,400);
 assert.equal((await f.read('ob5',{symbol:'XAUUSD'})).status,422);
 assert.equal((await f.read('fractal',{tf:'15m',higherTf:'15m'})).status,400);
 assert.equal((await f.read('fractal',{tf:'5m',higherTf:'15m',symbol:'BTCUSDT',provider:'binance'})).status,422);
 assert.deepEqual(f.calls,[]);
 for(const [payload,code] of [
  [{provider:'deriv',source:'cache',candles:bars('5m')},503],
  [{provider:'another',candles:bars('5m')},503],
  [{provider:'deriv',candles:bars('5m').slice(0,-1)},422],
 ]){
  const r=await fixture(()=>payload).read('ema-structure',{tf:'5m',width:'2'});
  assert.equal(r.status,code);
  assert.equal(r.body.rapport,undefined);
 }
});
