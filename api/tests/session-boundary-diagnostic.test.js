'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const B=require('../data-engine/session-boundary-diagnostic'),S=require('../data-engine/deriv-session-archive');
const {normalize}=require('../sources/deriv-historical-sessions');
const {registerResearchMarketSessions}=require('../routes/research-market-sessions');
const symbol='frxEURUSD',provider='deriv',tf='1m',step=60000,date='2026-12-24',from=Date.parse(date+'T00:00:00Z'),t=from+22*3600000,now=Date.parse('2026-12-26T10:00:00Z');
const selection={provider,symbol,tf,from:date,to:'2026-12-25'};
const row=normalize({msg_type:'trading_times',echo_req:{trading_times:date},trading_times:{markets:[{name:'Forex',submarkets:[{symbols:[{underlying_symbol:symbol,times:{open:['00:00:00'],close:['22:00:00']}}]}]}]}},{date,symbol});
const receipt={date,etat:'archive',row,sha256:S.hash(row),observedAt:now};
const candle=(ts=t)=>({t:ts,o:1.07034,h:1.07034,l:1.07034,c:1.07034,v:0,provider,closed:true});
const input=S.scope(selection,now),rows=Array.from({length:1320},(_,i)=>candle(from+i*step)).concat(candle(t));
const baseResult=()=>S.inspect(input,[receipt],rows);
const candidate=()=>baseResult().perDay[0].presentsHorsSeanceDetails[0];
const packet=(c=candidate(),times=[t/1000],prices=[1.07034])=>{const q=B.requestFor(c);return {msg_type:'history',req_id:q.req_id,echo_req:q,history:{times,prices}};};
test('1320 open slots plus one flat close print stays an out-of-session anomaly',()=>{
 const before=JSON.stringify(rows),r=baseResult(),detail=candidate();
 assert.equal(r.summary.ouvertAttendu,1320);assert.equal(r.summary.absentesPendantOuverture,0);
 assert.equal(r.summary.presentsHorsSeance,1);assert.equal(r.summary.presentsBorneFermeture,1);
 assert.equal(detail.code,'SESSION_CLOSE_BOUNDARY_CANDIDATE');assert.equal(detail.scope.t,t);
 assert.deepEqual(detail.candle,candle());assert.equal(detail.tickReviewEligible,true);
 assert.equal(detail.volumeAvailable,false);assert.equal(detail.conventionAttested,false);assert.equal(detail.exemptsCoverage,false);
 assert.equal(r.couvertureVerifiee,false);assert.equal(r.qualification,false);assert.equal(r.publication,false);assert.equal(r.ordres,false);assert.equal(JSON.stringify(rows),before);
 const later=S.inspect(input,[receipt],[...rows,candle(t+step)]);
 assert.equal(later.summary.presentsHorsSeance,2);
 assert.equal(later.perDay[0].presentsHorsSeanceDetails[1].code,'OUTSIDE_SESSION_CANDLE');
 const nonFlat=S.inspect(input,[receipt],[...rows.slice(0,-1),{...candle(),h:1.071}]);
 assert.equal(nonFlat.perDay[0].presentsHorsSeanceDetails[0].code,'SESSION_CLOSE_BOUNDARY_NON_FLAT');
 assert.equal(nonFlat.perDay[0].presentsHorsSeanceDetails[0].tickReviewEligible,false);
 const stale=S.inspect({...input,asOf:now+S.TTL_MS},[receipt],rows);
 assert.deepEqual(stale.perDay[0].presentsHorsSeanceDetails,[]);assert.equal(stale.couvertureVerifiee,false);
});
test('exact public tick at closing timestamp corroborates observed print only, never provider convention or gate',()=>{
 const c=candidate(),q=B.requestFor(c);
 assert.deepEqual(q,{ticks_history:symbol,start:t/1000,end:String(t/1000+59),style:'ticks',count:1000,req_id:911});
 const proof=B.checkTicks(c,packet(c),now);
 assert.equal(proof.status,'BOUNDARY_CLOSE_PRINT_OBSERVED');assert.equal(proof.exactTickPrice,1.07034);
 assert.equal(proof.returnedCount,1);assert.equal(proof.returnedAfterBoundaryCount,0);assert.equal(proof.lastTickUtc,t);
 assert.equal(proof.conventionAttested,false);assert.equal(proof.exemptsCoverage,false);assert.equal(proof.qualification,false);
 assert.equal(proof.calendarReceiptSha256,c.calendarReceiptSha256);assert.equal(proof.candleSha256,c.candleSha256);
 assert.match(proof.tickEvidenceSha256,/^[a-f0-9]{64}$/);
 assert.equal(baseResult().couvertureVerifiee,false);
 for(const reply of [
  {...packet(c),echo_req:{...q,ticks_history:'frxXAUUSD'}},{...packet(c),echo_req:{...q,adjust_start_time:1}},
  packet(c,[t/1000+1],[1.07034]),packet(c,[t/1000,t/1000+1],[1.07034,1.07034]),
  packet(c,[t/1000],[1.072]),packet(c,[],[]),packet(c,[t/1000-1],[1.07034]),
  packet(c,Array(1001).fill(t/1000),Array(1001).fill(1.07034)),
  {...packet(c),req_id:7},{...packet(c),error:{message:'unavailable'}}
 ])assert.equal(B.checkTicks(c,reply,now).status,'NON_PROUVE');
 const atQuota=B.checkTicks(c,packet(c,Array(1000).fill(t/1000),Array(1000).fill(1.07034)),now);
 assert.equal(atQuota.returnedAtQuota,true);assert.equal(atQuota.status,'NON_PROUVE');
 assert.throws(()=>B.requestFor({...c,candle:{...c.candle,c:1.07}}),/non vérifié/);
});
test('one exact scope cache, finite rate quota, no retry or inference on provider failure',async()=>{
 let ms=now,calls=0,mode='ok';
 const review=B.createReviewer({clock:()=>ms,reader:async q=>{calls++;if(mode==='fail')throw Error('timed out');return {msg_type:'history',req_id:q.req_id,echo_req:q,history:{times:[q.start],prices:[1.07034]}};}});
 const c=candidate();
 const original=await review(c);assert.equal(calls,1);
 assert.equal(await review(c),original);assert.equal(calls,1);
 for(let i=0;i<3;i++)await review({...c,calendarReceiptSha256:String(i+1).repeat(64)});
 assert.equal(calls,4);await assert.rejects(review({...c,calendarReceiptSha256:'f'.repeat(64)}),e=>e.status===429);
 ms+=B.TTL+1;mode='fail';const failure=await review(c);
 assert.equal(calls,5);assert.equal(failure.status,'NON_PROUVE');assert.equal(failure.reason,'timed out');
});
test('authenticated exact one-day M1 proof route never writes, rejects incorrect scope before provider access',async()=>{
 const routes={},auth=()=>{},app={get:(p,...h)=>routes[p]=h,post:(p,...h)=>routes[p]=h};
 let db=0,ticks=0;
 registerResearchMarketSessions(app,{requireAuth:auth,clock:()=>now,sessionRepository:async()=>({read:async()=>[receipt],save:()=>assert.fail('no calendar write')}),candleArchive:async()=>({read:async(...args)=>{db++;assert.deepEqual(args,[symbol,tf,provider,{limite:1440,jusqua:from+86400000-step}]);return rows;},write:()=>assert.fail('no candle write')}),boundaryTickReader:async q=>{ticks++;return {msg_type:'history',req_id:q.req_id,echo_req:q,history:{times:[q.start],prices:[1.07034]}};}});
 const endpoint='/api/backtest/imported-research/market-sessions/boundary-evidence';
 const call=async q=>{let status=200,data;assert.equal(routes[endpoint][0],auth);await routes[endpoint][1]({query:q},{set(k,v){assert.equal(k,'Cache-Control');assert.equal(v,'no-store');return this;},status(s){status=s;return this;},json(x){data=x;return this;}});return {status,data};};
 assert.equal((await call({...selection,boundaryT:String(t),tf:'5m'})).status,422);assert.equal(db,0);assert.equal(ticks,0);
 assert.equal((await call({...selection,boundaryT:String(t),to:'2026-12-26'})).status,422);assert.equal(db,0);assert.equal(ticks,0);
 assert.equal((await call({...selection,boundaryT:String(t+step)})).status,422);assert.equal(ticks,0);
 const verified=await call({...selection,boundaryT:String(t)});
 assert.equal(verified.status,200);assert.equal(verified.data.proof.status,'BOUNDARY_CLOSE_PRINT_OBSERVED');assert.equal(verified.data.coverage.couvertureVerifiee,false);assert.equal(verified.data.coverage.anomalieConservee,true);assert.equal(verified.data.qualification,false);assert.equal(verified.data.ordres,false);
 assert.equal(ticks,1);await call({...selection,boundaryT:String(t)});assert.equal(ticks,1);
});
