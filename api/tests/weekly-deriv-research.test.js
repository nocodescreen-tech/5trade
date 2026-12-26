'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const W=require('../strategy-engine/weekly-deriv-research');
const day=86400000,week=7*day,start=Date.UTC(2026,11,14),to=start+week,asOf=to+day;
const symbol='R_75',rows=Array.from({length:7},(_,i)=>({t:start+i*day,o:100+i,h:105+i,l:95+i,c:102+i,v:0,provider:'deriv',closed:true}));
const receipt=t=>{const date=new Date(t).toISOString().slice(0,10);return {date,responseDate:date,symbol,provider:'deriv',source:'trading_times',market:'Derived',windows:[{from:t,to:t+day}],providerRowSha256:'a'.repeat(64)};};
const calendar=new Map(rows.map(r=>[r.t,receipt(r.t)])),opts={from:start,to,asOf,symbol,calendar};
test('Deriv W1 aggregates exactly seven closed native D1, never real volume or a native weekly candle',()=>{
 const result=W.derive(rows,opts);
 assert.deepEqual(result.candles,[{t:start,o:100,h:111,l:95,c:108,v:null,provider:'deriv',closed:true}]);
 assert.equal(result.weeks[0].dailyCount,7);assert.equal(result.weeks[0].to,to);
 assert.match(result.weeks[0].d1Sha256,/^[a-f0-9]{64}$/);
 assert.match(result.weeks[0].calendarSha256,/^[a-f0-9]{64}$/);
 for(const bad of [rows.slice(1),[...rows.slice(1),rows[1]],rows.map((r,i)=>i? r:{...r,closed:false}),rows.map((r,i)=>i?r:{...r,t:r.t+3600000}),rows.map((r,i)=>i?r:{...r,provider:'binance'})])assert.throws(()=>W.derive(bad,opts));
 assert.throws(()=>W.derive(rows,{...opts,calendar:new Map(rows.slice(1).map(r=>[r.t,receipt(r.t)]))}),/non attesté/);
 assert.throws(()=>W.derive(rows,{...opts,calendar:new Map([...calendar,[start,{...receipt(start),windows:[]} ]])}),/non attesté/);
});
test('Deriv W1 service validates scope, globally limits concurrency, caches calendar then rereads only native D1',async()=>{
 let calls=0,hist=0,writes=0,stored=[];
 const market={providerById:()=>({id:'deriv',symbols:[{symbol,kind:'synthétique'},{symbol:'frxEURUSD',kind:'forex'}],async historicalSession(date,s){calls++;assert.equal(s,symbol);return receipt(Date.parse(date+'T00:00:00Z'));}})};
 const history={async telechargerSegment(q){hist++;assert.deepEqual(q,{symbol,provider:'deriv',tf:'1d',from:start,to});return rows;}};
 const repo={async init(){},async write(s,tf,p,r){assert.equal(tf,'1d');writes++;stored=r;return {ok:true,ecrites:r.length};},async read(s,tf,p,q){assert.equal(tf,'1d');return stored;}};
 const service=W.createService({market,history,clock:()=>asOf});
 const input={provider:'deriv',symbol,count:1};
 const first=service.request(input);await assert.rejects(service.request(input),e=>e.code===429);
 const live=await first;assert.equal(live.history.derived,true);assert.equal(live.history.volumeAvailable,false);assert.equal(live.history.qualification.eligible,false);assert.equal(calls,7);
 const sync=await service.request(input,{repo,sync:true});assert.equal(sync.pgSynced,true);assert.equal(sync.history.sha256,live.history.sha256);assert.equal(writes,1);assert.equal(calls,7);
 const archive=await service.request({...input,source:'archive'},{repo});assert.equal(archive.history.sha256,live.history.sha256);assert.equal(hist,2);assert.equal(calls,7);
 await assert.rejects(service.request({...input,count:5}),e=>e.code===400);
 await assert.rejects(service.request({...input,symbol:'frxEURUSD'}),e=>e.code===400);
 repo.read=async()=>stored.map((r,i)=>i?r:{...r,c:103});
 await assert.rejects(service.request(input,{repo,sync:true}),/différente/);
});
test('public calendar client uses one socket and correlates every exact trading_times date',async()=>{
 const {fetchDays}=require('../sources/weekly-deriv-calendar');
 const dates=rows.map(r=>new Date(r.t).toISOString().slice(0,10)),sent=[];
 let opened=0,closed=0;
 const socketFactory=()=>{opened++;const socket={
   send(payload){const msg=JSON.parse(payload);sent.push(msg);queueMicrotask(()=>socket.onmessage({data:JSON.stringify({req_id:msg.req_id,msg_type:'trading_times',echo_req:{trading_times:msg.trading_times},trading_times:{markets:[{name:'Derived',submarkets:[{symbols:[{underlying_symbol:symbol,times:{open:['00:00:00'],close:['23:59:59']}}]}]}]}})}));},
   close(){closed++;}
 };queueMicrotask(()=>socket.onopen());return socket;};
 const got=await fetchDays({dates,symbol},{socketFactory,timeoutMs:1000});
 assert.equal(opened,1);assert.equal(closed,1);assert.equal(got.length,7);assert.deepEqual(sent.map(x=>x.trading_times),dates);
 assert.throws(()=>fetchDays({dates:Array.from({length:29},(_,i)=>'2026-12-'+String(i+1).padStart(2,'0')),symbol}),/hors limite/);
});
test('route Deriv research bound, source and exclusion of non-Volatility instruments',async()=>{
 const {registerWeeklyResearchRoutes}=require('../routes/weekly-research');
 const {verifyPacket,weeklyDataAvailable}=require('../../frontend/src/pages/weekly-native-panel');
 const routes={},auth=()=>{},app={get:(p,...h)=>routes[p]=h,post:(p,...h)=>routes[p]=h};
 const market={providerById:()=>({id:'deriv',symbols:[{symbol,kind:'synthétique'},{symbol:'frxEURUSD',kind:'forex'}]})};
 let calls=0;
 registerWeeklyResearchRoutes(app,{requireAuth:auth,market,clock:()=>asOf,archiveFor:()=>null,history:{async telechargerSegment(){calls++;return rows;}},calendarReader:async({dates})=>dates.map(d=>receipt(Date.parse(d+'T00:00:00Z')))});
 const path='/api/market/weekly/candles',call=async q=>{let code=200,data;assert.equal(routes[path][0],auth);await routes[path][1]({query:q},{set(){},status(x){code=x;return this;},json(x){data=x;return this;}});return {code,data};};
 assert.equal((await call({symbol:'frxEURUSD',provider:'deriv',count:'1'})).code,400);assert.equal(calls,0);
 assert.equal((await call({symbol,provider:'deriv',count:'5'})).code,400);assert.equal(calls,0);
 const r=await call({symbol,provider:'deriv',count:'1',closedOnly:'0'});
 assert.equal(r.code,200);assert.equal(r.data.history.openWeekAvailable,false);assert.equal(r.data.history.requestedBasis,'closed');assert.equal(verifyPacket(r.data,symbol,'deriv'),r.data);
 assert.equal(weeklyDataAvailable('deriv',symbol),true);assert.equal(weeklyDataAvailable('deriv','frxEURUSD'),false);
 assert.throws(()=>verifyPacket({...r.data,history:{...r.data.history,volumeAvailable:true}},symbol,'deriv'));
});
test('calendar batch cache expires after six hours, incomplete or invalid receipts never write',async()=>{
 let now=asOf,batches=0,writes=0,mode='complete';
 const market={providerById:()=>({id:'deriv',symbols:[{symbol,kind:'synthétique'}]})};
 const history={async telechargerSegment(){return rows;}};
 const calendarReader=async({dates})=>{batches++;const days=dates.map(d=>receipt(Date.parse(d+'T00:00:00Z')));return mode==='incomplete'?days.slice(1):mode==='wrong-day'?days.map((d,i)=>i?d:{...d,windows:[]}):days;};
 const input={provider:'deriv',symbol,count:1};
 const service=W.createService({market,history,clock:()=>now,calendarReader});
 await service.request(input);assert.equal(batches,1);
 now+=6*3600000-1;await service.request(input);assert.equal(batches,1);
 now+=2;await service.request(input);assert.equal(batches,2);
 now+=6*3600000+1;mode='incomplete';
 const repo={async init(){},async write(){writes++;assert.fail('No D1 write on incomplete calendar');}};
 await assert.rejects(service.request(input,{repo,sync:true}),e=>e.code===503&&/incomplets/.test(e.message));
 assert.equal(writes,0);assert.equal(batches,3);
 mode='wrong-day';
 await assert.rejects(service.request(input,{repo,sync:true}),e=>e.code===422&&/non attesté/.test(e.message));
 assert.equal(writes,0);assert.equal(batches,4);
 mode='complete';await service.request(input);assert.equal(batches,5);
});
