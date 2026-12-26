'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const Weekly=require('../strategy-engine/weekly-research');
const {registerWeeklyResearchRoutes}=require('../routes/weekly-research');
const {verifyPacket,depthEvidence}=require('../../frontend/src/pages/weekly-native-panel');
const week=7*86400000,start=Date.UTC(2025,10,3),asOf=start+40*week+86400000,open=start+40*week;
const row=(t,closed=true)=>({t,o:100,h:102,l:99,c:101,v:5,closed,provider:'binance'});
const input={symbol:'BTCUSDT',provider:'binance',count:20};
const marketFor=(rows)=>({providerById:()=>({symbols:[{symbol:'BTCUSDT'}]}),getNativeWeeklyCandles:async(symbol,count,provider,{closedOnly})=>{
 assert.equal(symbol,input.symbol);assert.equal(count,input.count);assert.equal(provider,'binance');return {source:closedOnly?'provider':'rest',provider,candles:closedOnly?rows.filter(b=>b.closed):rows};}});
const closed=Array.from({length:20},(_,i)=>row(open-(20-i)*week));
function repoFor(rows=[]){
 const map=new Map(rows.map(b=>[b.t,b]));let calls=0;
 return {async init(){},async write(symbol,tf,p,rows){assert.equal(symbol,input.symbol);assert.equal(tf,'1w');assert.equal(p,'binance');calls++;for(const r of rows)map.set(r.t,r);return{ok:true,ecrites:rows.length};},
 async read(symbol,tf,p,{limite,jusqua}){assert.equal(tf,'1w');assert.equal(p,'binance');return [...map.values()].filter(b=>b.t<=jusqua).sort((a,b)=>a.t-b.t).slice(-limite);},writes:()=>calls};
}
test('W1 strict quality gaps and current open week, no off-grid/future/wrong-source/duplicate candle',()=>{
 const good=Weekly.inspect(closed,{count:20,asOf,closedOnly:true,source:'postgresql'});
 assert.equal(good.count,20);assert.equal(good.lastClose,open);assert.equal(good.continuity,true);assert.equal(good.qualification.eligible,false);
 const chart=Weekly.inspect([...closed.slice(1),row(open,false)],{count:20,asOf,source:'binance-native'});
 assert.equal(chart.openWeeks,1);assert.equal(chart.count,19);assert.equal(chart.total,20);assert.equal(chart.requestedBasis,'total');assert.equal(chart.requestedComplete,true);assert.equal(chart.missingWeeks,0); assert.deepEqual(depthEvidence(chart),{summary:'20/20 barres W1 demandées · 19 clôtures · 1 en formation',missing:false});
 const insufficient=Weekly.inspect(closed.slice(1),{count:20,asOf,closedOnly:true,source:'postgresql'}); assert.equal(insufficient.requestedBasis,'closed');assert.equal(insufficient.requestedComplete,false);assert.equal(depthEvidence(insufficient).missing,true);
 const gap=Weekly.inspect(closed.filter((_,i)=>i!==5&&i!==19),{count:20,asOf,closedOnly:true,source:'binance-native'});
 assert.equal(gap.missingWeeks,2);assert.equal(gap.continuity,false);
 for(const invalid of [[{...closed[0],t:closed[0].t+3*86400000}],[{...closed[0],provider:'deriv'}],[closed[0],closed[0]],[row(open,true)],[row(open,false)],[{...closed[0],h:98}]])
  assert.throws(()=>Weekly.inspect(invalid,{count:20,asOf,closedOnly:true,source:'archive'}),/Bougie W1/);
});
test('W1 sync repairs actual gaps, rereads immutable provider scope, hashes exact rows and never qualifies',async()=>{
 const incomplete=closed.filter((_,i)=>i!==5&&i!==19),repo=repoFor(),calls=[];
 const got=await Weekly.sync(input,{market:marketFor(incomplete),repo,clock:()=>asOf,history:{async telechargerSegment(args){calls.push(args);return closed.filter(b=>b.t>=args.from&&b.t<args.to);}}});
 assert.equal(got.history.count,20);assert.equal(got.history.continuity,true);assert.equal(got.history.segmentsRepares.length,2);assert.ok(got.history.repairEvidence.every(x=>x.complete&&x.expected===x.verified&&x.expected===x.count));assert.equal(repo.writes(),3);assert.equal(calls.length,2);
 assert.equal(got.publicationAutorisee,false);assert.equal(got.engineSupported,false);assert.equal(got.history.qualification.eligible,false);
 const read=await Weekly.read({...input,source:'archive',closedOnly:true},{market:marketFor([]),repo,clock:()=>asOf});
 assert.deepEqual(read.candles,closed);assert.equal(read.history.sha256,got.history.sha256);
 assert.equal(verifyPacket(got,input.symbol,input.provider),got);
 for(const p of [{...got,provider:'deriv'},{...got,timeframe:'4h'},{...got,engineSupported:true}])assert.throws(()=>verifyPacket(p,input.symbol,input.provider));
});
test('missing provider week remains explicit; out-of-bounds repair and mismatching archive reject',async()=>{
 const incomplete=closed.filter((_,i)=>i!==5),repo=repoFor();
 const result=await Weekly.sync(input,{market:marketFor(incomplete),repo,clock:()=>asOf,history:{telechargerSegment:async()=>[]}});
 assert.equal(result.history.continuity,false);assert.equal(result.history.missingWeeks,1);assert.equal(result.history.requestedComplete,false);assert.equal(result.history.segmentsRepares.length,0);assert.equal(result.history.repairEvidence[0].status,'non_repare');
 await assert.rejects(Weekly.sync(input,{market:marketFor(incomplete),repo:repoFor(),clock:()=>asOf,history:{telechargerSegment:async()=>[row(closed[4].t)]}}),/hors périmètre/);
 const corrupted=repoFor(),orig=corrupted.read;corrupted.read=async(...args)=>(await orig(...args)).map(b=>({...b,c:100}));
 await assert.rejects(Weekly.sync(input,{market:marketFor(closed),repo:corrupted,clock:()=>asOf,history:{telechargerSegment:async()=>[]}}),/différente de la source/);
});
test('W1 HTTP routes require auth and validate provider and data-only scope before external/DB access',async()=>{
 const auth=()=>{},routes={},app={get:(p,...h)=>routes[p]=h,post:(p,...h)=>routes[p]=h};
 let calls=0;registerWeeklyResearchRoutes(app,{requireAuth:auth,market:marketFor(closed),archiveFor:()=>{calls++;return repoFor();},history:{telechargerSegment:async()=>[]},clock:()=>asOf});
 const call=async(p,req)=>{assert.equal(routes[p][0],auth);let code=200,data;
  await routes[p][1](req,{status(x){code=x;return this;},json(x){data=x;return this;},set(k,v){assert.equal(k,'Cache-Control');assert.equal(v,'no-store');}});return {code,data};};
 const read='/api/market/weekly/candles',sync='/api/market/weekly/archive/sync';
 assert.equal((await call(read,{query:{...input,provider:'deriv'}})).code,400);
 assert.equal((await call(sync,{body:{...input,provider:'deriv'}})).code,400);
 assert.equal((await call(sync,{body:{...input,publication:true}})).code,400);
 assert.equal(calls,0);
 const live=await call(read,{query:{...input,closedOnly:'1'}});assert.equal(live.code,200);assert.equal(live.data.history.count,20);assert.equal(live.data.publicationAutorisee,false);
 const s=await call(sync,{body:input});assert.equal(s.code,200);assert.equal(s.data.history.qualification.eligible,false);assert.equal(calls,1);
});

test('W1 partial segment is evidence of an incomplete repair, never a repaired segment',async()=>{
 const incomplete=closed.filter((_,i)=>i!==5&&i!==6),repo=repoFor();
 const result=await Weekly.sync(input,{market:marketFor(incomplete),repo,clock:()=>asOf,history:{telechargerSegment:async()=>[closed[5]]}});
 assert.equal(result.history.continuity,false);assert.equal(result.history.missingWeeks,1);assert.deepEqual(result.history.segmentsRepares,[]);
 assert.deepEqual(result.history.repairEvidence,[{from:closed[5].t,to:closed[7].t,expected:2,count:1,verified:1,complete:false,status:'partiel_verifie'}]);
 const corrupt=repoFor(),r=corrupt.read;corrupt.read=async(...args)=>(await r(...args)).map(b=>b.t===closed[5].t?{...b,c:100}:b);
 await assert.rejects(Weekly.sync(input,{market:marketFor(incomplete),repo:corrupt,clock:()=>asOf,history:{telechargerSegment:async()=>[closed[5]]}}),/segment différente de la source/);
});
