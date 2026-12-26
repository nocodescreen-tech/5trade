'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const crypto=require('node:crypto');
const P=require('../data-engine/ohlcv-proof');
const H=require('../strategy-engine/mtf-history');
const Q=require('../data-engine/quality');
const start=Date.UTC(2026,0,2);
const step=60000;
const scope={symbol:'BTCUSDT',provider:'binance',tf:'1m',asOf:start+1000*step};
const bar=(t,i=0)=>({t,o:100+i/100,h:102+i/100,l:99+i/100,c:101+i/100,v:i+1,closed:true});
const candles=[bar(start),bar(start+step,1),bar(start+2*step,2)];
const reordered=b=>({provider:'binance',closed:b.closed,v:b.v,c:b.c,l:b.l,h:b.h,o:b.o,t:b.t});
const oldHash=rows=>crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex');
test('canonical digest binds exact scope, open-to-closed bounds and candle count but not JSON order',()=>{
 const a=P.fingerprint(candles,scope),b=P.fingerprint(candles.map(reordered),scope);
 assert.equal(a.status,'available');assert.equal(a.sha256,b.sha256);
 assert.deepEqual(a.providerEvidence,{explicitRows:0,scopedRows:3,authenticityProven:false});
 assert.deepEqual(b.providerEvidence,{explicitRows:3,scopedRows:0,authenticityProven:false});
 assert.equal(a.version,'ohlcv-closed-v1');assert.match(a.sha256,/^[a-f0-9]{64}$/);
 assert.deepEqual(a.window,{from:start,to:start+3*step,count:3});
 assert.deepEqual(a.scope,{symbol:'BTCUSDT',provider:'binance',timeframe:'1m'});
 assert.notEqual(oldHash(candles),oldHash(candles.map(reordered)));
 for(const diff of [{symbol:'ETHUSDT'},{provider:'deriv'},{tf:'5m'}])
   assert.notEqual(P.fingerprint(candles,{...scope,...diff}).sha256,a.sha256);
 assert.notEqual(P.fingerprint(candles.slice(1),scope).sha256,a.sha256);
});
test('canonical distinguishes null/unavailable volume from zero; malformed closed data are never hashed',()=>{
 const b=candles.map(x=>({...x,v:undefined})),n=b.map(x=>({...x,v:null})),z=b.map(x=>({...x,v:0}));
 assert.equal(P.fingerprint(b,scope).sha256,P.fingerprint(n,scope).sha256);
 assert.notEqual(P.fingerprint(b,scope).sha256,P.fingerprint(z,scope).sha256);
 for(const bad of [{closed:false},{closed:undefined},{provider:'deriv'},{provider:null},{v:-1},{t:start+1001*step},{t:start+.5},{h:1},{o:'100'}]){
   assert.equal(P.fingerprint([{...candles[0],...bad}],scope).status,'unavailable',JSON.stringify(bad));
 }
 for(const bad of [[],[candles[0],candles[0]],[candles[1],candles[0]]])
   assert.equal(P.fingerprint(bad,scope).status,'unavailable');
});
test('comparison inspects values on matching timestamps, rejects different windows even at equal depths',()=>{
 assert.equal(P.compare(candles,candles.map(reordered),scope).status,'identical');
 const revised=candles.map((x,i)=>i!==1?x:{...x,c:x.c+.001,v:0});
 const diff=P.compare(candles,revised,scope);
 assert.equal(diff.status,'different_values');
 assert.deepEqual(diff.firstDifference,{t:start+step,fields:['c','v']});
 assert.notEqual(diff.left.sha256,diff.right.sha256);
 assert.equal(P.compare(candles,[...candles.slice(1),bar(start+3*step)],scope).status,'different_window');
 const disjointInterior=[candles[0],bar(start+step/2),candles[2]];
 assert.equal(P.compare(candles,disjointInterior,scope).status,'different_window');
 assert.equal(P.compare(candles,[],scope).status,'unavailable');
});
test('archive comparison reads one bounded exact window, ignores only outside prefix, never mutates',async()=>{
 let args;
 const repo={read:async(...input)=>{args=input;return [bar(start-step),...candles.map(reordered)];},write:async()=>assert.fail('read only')};
 const r=await P.compareArchiveWindow(candles,scope,repo);
 assert.equal(r.status,'identical');
 assert.deepEqual(args,['BTCUSDT','1m','binance',{limite:4,jusqua:start+2*step}]);
 assert.equal((await P.compareArchiveWindow(candles,scope,{read:async()=>candles.slice(1)})).status,'different_window');
 assert.equal((await P.compareArchiveWindow(candles,scope,{read:async()=>[...candles.slice(0,1),bar(start+step/2),...candles.slice(1)]})).status,'different_window');
 assert.equal((await P.compareArchiveWindow(candles,scope,{read:async()=>{throw Error('private error')}})).status,'unavailable');
});
test('exact MTF replay archives the canonical proof in each input while preserving previous raw hashes',async()=>{
 const end=start+600*step;
 const series=(s,n)=>Array.from({length:n},(_,i)=>({...bar(end-(n-i)*s,i),v:5,provider:'binance'}));
 const base=series(step,120),upper=series(5*step,100);
 const profiles=[{id:'p',regles:['R1'],timeframes:['1m','5m'],seuilAlignes:2}];
 const args={candles:base,profiles,symbol:scope.symbol,tf:'1m',provider:scope.provider,quality:Q,
   market:{TF_MS:Q.TF_MS,getCandles:async()=>({provider:'binance',source:'provider',candles:upper})},
   signals:{detect:()=>({direction:'BUY',status:'confirme',trend:'bullish',confirmations:2})}};
 const live=await H.prepare(args);
 const archive=await H.prepare({...args,candles:base.map(reordered),archive:{read:async()=>upper.map(reordered)}});
 for(const [x,y,rows] of [[live.dataBase,archive.dataBase,base],[live.dataMtf[0],archive.dataMtf[0],upper]]){
   assert.equal(x.sha256,oldHash(rows));
   assert.notEqual(x.sha256,y.sha256);
   assert.deepEqual(x.ohlcvProof,y.ohlcvProof);
   assert.equal(x.ohlcvProof.status,'available');
 }
});
test('canonical fingerprint survives real disposable PostgreSQL round trip and exact MTF replay',{skip:!process.env.TEST_DATABASE_URL},async()=>{
 const url=new URL(process.env.TEST_DATABASE_URL);
 assert.ok(['localhost','127.0.0.1','[::1]'].includes(url.hostname)&&url.username==='5trade_ci'&&url.pathname==='/5trade_test');
 const sql=require('postgres')(url.toString(),{max:1,onnotice:()=>{}});
 const repo=require('../data-engine/provider-candles').repository(sql);
 const symbol='CI_OHLCV_'+process.pid+'_'+Date.now();
 const end=start+600*step;
 const series=(s,n)=>Array.from({length:n},(_,i)=>({...bar(end-(n-i)*s,i),v:5,provider:'binance'}));
 const base=series(step,120),upper=series(step*5,100);
 const profiles=[{id:'p',regles:['R1'],timeframes:['1m','5m'],seuilAlignes:2}];
 const args={profiles,symbol,tf:'1m',provider:'binance',quality:Q,market:{TF_MS:Q.TF_MS},
   signals:{detect:()=>({direction:'BUY',status:'confirme',trend:'bullish',confirmations:2})}};
 try{
   await repo.init();await repo.write(symbol,'1m','binance',base,end);await repo.write(symbol,'5m','binance',upper,end);
   const result=await H.prepare({...args,candles:await repo.read(symbol,'1m','binance',{limite:120}),archive:repo});
   for(const [tf,rows,meta] of [['1m',base,result.dataBase],['5m',upper,result.dataMtf[0]]]){
     const scope={symbol,tf,provider:'binance',asOf:end};
     const parity=await P.compareArchiveWindow(rows,scope,repo);
     assert.equal(parity.status,'identical');
     assert.equal(meta.ohlcvProof.sha256,parity.left.sha256);
     assert.equal(meta.ohlcvProof.sha256,parity.right.sha256);
   }
 }finally{try{await sql`delete from provider_candles where symbol=${symbol}`;}finally{await sql.end({timeout:5});}}
});
test('authenticated chart handler exposes closed proof, only queries archive opt-in and rate-limits diagnostic',async()=>{
 const fs=require('node:fs'),source=fs.readFileSync(require.resolve('../server'),'utf8');
 const snippet=source.slice(source.indexOf('const limitePreuveArchive='),source.indexOf("require('./routes/ob-five-stars')"));
 let handlers,reads=0,feed={source:'rest',provider:'binance',candles:[...candles,{...bar(start+3*step),closed:false}]};
 const auth=()=>{}, app={get:(_path,...f)=>{handlers=f;}};
 const limiter=require('../security/limiteur');
 const mockRepo={read:async()=>{reads++;return candles.map(reordered);}};
 new Function('app','requireAuth','Market','Qualite','DB','limiteurMiddleware','creerLimiteur','projectChartTpo','require',snippet)(
   app,auth,{getCandles:async()=>feed},Q,{isPg:()=>true},limiter.middleware,limiter.creer,()=>null,
   id=>id==='./data-engine/provider-candles'?{repository:()=>mockRepo}:require('../'+id.slice(2)));
 assert.equal(handlers[0],auth);
 async function call(proof=false){
   let status=200,payload;
   const req={ip:'fixture',query:{symbol:scope.symbol,tf:scope.tf,provider:scope.provider,...(proof?{preuveArchive:'1'}:{})}};
   const res={set(){return this;},status(x){status=x;return this;},json(x){payload=x;return this;}};
   let next=false;
   handlers[1](req,res,()=>{next=true;});if(next)await handlers[2](req,res);
   return {status,payload};
 }
 const first=await call();assert.equal(first.status,200);
 assert.equal(first.payload.candles.length,4);assert.equal(first.payload.ohlcvProof.window.count,3);
 assert.equal(first.payload.archiveParity,undefined);assert.equal(reads,0);
 const good=await call(true);assert.equal(good.status,200);assert.equal(good.payload.archiveParity.status,'identical');assert.equal(reads,1);
 feed={...feed,source:'cache',offline:true};
 const cache=await call(true);assert.equal(cache.payload.archiveParity.status,'unavailable');assert.equal(reads,1);
 feed={...feed,source:'rest',offline:false};
 for(let i=0;i<3;i++)assert.equal((await call(true)).payload.archiveParity.status,'identical');
 assert.equal((await call(true)).status,429);
 assert.equal(reads,4);assert.equal((await call()).status,200);assert.equal(reads,4);
});
