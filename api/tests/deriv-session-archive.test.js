'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {normalize}=require('../sources/deriv-historical-sessions');
const Sessions=require('../data-engine/deriv-session-archive');
const {registerResearchMarketSessions}=require('../routes/research-market-sessions');
const scope={symbol:'frxEURUSD',provider:'deriv',tf:'5m',from:'2026-12-11',to:'2026-12-15'};
const now=Date.parse('2026-12-16T12:00:00Z');
const interval=(date,open,close)=>normalize({msg_type:'trading_times',echo_req:{trading_times:date},
 trading_times:{markets:[{name:'Forex',submarkets:[{symbols:[{underlying_symbol:scope.symbol,times:{open:[open],close:[close]}}]}]}]}},
 {date,symbol:scope.symbol});
const known=[interval('2026-12-11','00:00:00','22:00:00'),interval('2026-12-12','--','--'),
 interval('2026-12-13','22:00:00','23:59:59'),interval('2026-12-14','00:00:00','23:59:59')];
const receipts=known.map(row=>({date:row.date,etat:'archive',observedAt:now,sha256:Sessions.hash(row),row}));
const candle=t=>({provider:'deriv',closed:true,t,o:1.28,h:1.29,l:1.27,c:1.281});
const exact=Sessions.scope(scope,now);
const rows=known.flatMap(row=>row.windows.flatMap(({from,to})=>
 Array.from({length:(to-from)/exact.step},(_,i)=>candle(from+i*exact.step))));

test('known full-day and weekend closures are not missing OHLC; a one-bar in-session gap is',()=>{
 const complete=Sessions.inspect(exact,receipts,rows);
 assert.equal(complete.summary.clotures,576);
 assert.equal(complete.summary.fermeturesConfirmees,576);
 assert.equal(complete.summary.absentesNonVerifiees,0);
 assert.equal(complete.summary.absentesPendantOuverture,0);
 assert.equal(complete.couvertureVerifiee,true);
 assert.equal(complete.qualification,false);assert.equal(complete.publication,false);
 assert.equal(complete.ordres,false);assert.equal(complete.macroPointInTime,false);
 const gap=Sessions.inspect(exact,receipts,rows.filter((_,i)=>i!==10));
 assert.equal(gap.summary.absentesPendantOuverture,1);
 assert.equal(gap.couvertureVerifiee,false);
 const mismatch=Sessions.inspect(exact,receipts,[...rows,candle(Date.parse('2026-12-12T12:00:00Z'))].sort((a,b)=>a.t-b.t));
 assert.equal(mismatch.summary.presentsHorsSeance,1);assert.equal(mismatch.couvertureVerifiee,false);
});
test('missing, contradictory, wrong symbol and mutated evidence cannot excuse gaps',()=>{
 for(const days of [receipts.slice(1),[...receipts,receipts[0]],[
  {...receipts[0],row:{...receipts[0].row,symbol:'frxXAUUSD'}},...receipts.slice(1)
 ],[
  {...receipts[0],row:{...receipts[0].row,windows:[]}},...receipts.slice(1)
 ]]){
  const result=Sessions.inspect(exact,days,rows);
  assert.equal(result.sessionsCompletes,false);
  assert.equal(result.couvertureVerifiee,false);
  assert.equal(result.summary.absentesNonVerifiees,24);
 }
 assert.throws(()=>Sessions.inspect(exact,receipts,[{...rows[0],provider:'yahoo'}]),/hors de la source/);
 assert.throws(()=>Sessions.inspect(exact,receipts,[rows[0],rows[0]]),/chronologie/);
 assert.throws(()=>Sessions.scope({...scope,tf:'1w'},now));
 assert.throws(()=>Sessions.scope({...scope,to:'2026-12-17'},now));
});
test('any overlap with an official session requires a real candle at that grid slot',()=>{
 const one=Sessions.scope({...scope,to:'2026-12-12'},now);
 const row=interval(scope.from,'00:02:00','00:06:00');
 const proof={date:row.date,etat:'archive',row,sha256:Sessions.hash(row),observedAt:now};
 const result=Sessions.inspect(one,[proof],[candle(one.start)]);
 assert.equal(result.summary.ouvertAttendu,2);
 assert.equal(result.summary.absentesPendantOuverture,1);
 assert.equal(result.couvertureVerifiee,false);
});
test('public data adapter failures preserve absent evidence, never a closed session',async()=>{
 const saved=[],repo=memoryRepo();
 const save=repo.save;
 repo.save=async(r,x)=>{saved.push([r,x]);return save(r,x);};
 const result=await Sessions.sync(exact,repo,{clock:()=>now,readDay:async({date})=>{
  if(date===known[1].date)throw Error('provider unavailable');
  return known.find(x=>x.date===date);
 }});
 assert.deepEqual(result,[known[1].date]);
 assert.equal(saved.length,3);assert.ok(saved.every(([row,expected])=>row.date===expected.date&&row.symbol===expected.symbol));
});
test('authenticated observation endpoint uses exact PostgreSQL scope and cannot promote a fixture',async()=>{
 const paths={};const app={get:(p,...f)=>paths.GET=f,post:(p,...f)=>paths.POST=f};const auth=()=>{};
 let dbCalls=0;
 registerResearchMarketSessions(app,{requireAuth:auth,clock:()=>now,sessionRepository:async()=>({read:async(s)=>{
  assert.deepEqual(s,exact);return receipts;
 }}),candleArchive:async()=>({read:async(symbol,tf,provider,q)=>{
  assert.deepEqual([symbol,tf,provider],[scope.symbol,scope.tf,scope.provider]);assert.equal(q.jusqua,exact.end-exact.step);assert.equal(q.limite,(exact.end-exact.start)/exact.step);
  dbCalls++;return rows;
 }})});
 const reply=()=>({code:200,set(){return this},status(n){this.code=n;return this},json(body){this.body=body;return this;}});
 assert.equal(paths.GET[0],auth);assert.equal(paths.POST[0],auth);
 const ok=reply();await paths.GET[1]({query:scope},ok);
 assert.equal(ok.code,200);assert.equal(ok.body.result.couvertureVerifiee,true);
 assert.equal(ok.body.result.qualification,false);assert.equal(ok.body.result.ordres,false);
 const bad=reply();await paths.GET[1]({query:{...scope,provider:'binance'}},bad);
 assert.equal(bad.code,422);assert.equal(dbCalls,1);
});

test('PostgreSQL keeps immutable receipts and refuses two different provider schedules',
 {skip:!process.env.TEST_DERIV_SESSION_DATABASE_URL},async()=>{
 const url=new URL(process.env.TEST_DERIV_SESSION_DATABASE_URL);
 assert.equal(url.hostname,'127.0.0.1');
 const sql=require('postgres')(url.href,{max:1,onnotice:()=>{}});
 try{
  const [existing]=await sql`select count(*)::int as n from pg_tables where schemaname not in ('pg_catalog','information_schema')`;
  assert.equal(existing.n,0,'La recette nécessite une base localhost dédiée et vide.');
  const repo=Sessions.repository(sql);await repo.init();
  assert.equal(await repo.save(known[0],{symbol:scope.symbol,date:known[0].date,observedAt:now}),receipts[0].sha256);
  await repo.save(known[0],{symbol:scope.symbol,date:known[0].date,observedAt:now+1000});
  const reread=await Sessions.repository(sql).read({...exact,asOf:now+1000});
  assert.deepEqual(reread[0].row,receipts[0].row);
  assert.equal(reread[0].observedAt,now);
  assert.equal(reread[0].lastObservedAt,now+1000);
  assert.equal(reread[0].sha256,receipts[0].sha256);
  assert.equal(reread[0].receiptVersion,Sessions.RECEIPT_VERSION);
  assert.equal(reread[1].etat,'absent');
  const changed=interval(known[0].date,'00:00:00','22:10:00');
  await repo.save(changed,{symbol:scope.symbol,date:changed.date,observedAt:now});
  const conflicted=await Sessions.repository(sql).read({...exact,asOf:now+1000});
  assert.equal(conflicted[0].etat,'contradictoire');assert.equal(conflicted[0].empreintes.length,2);
  assert.equal(Sessions.inspect(exact,conflicted,rows).couvertureVerifiee,false);
 }finally{await sql.end();}
});

test('macro pilot uses only archived close times inside an attested session; never qualifies',()=>{
 const selected=Sessions.scope({...scope,from:'2026-12-15',to:'2026-12-16'},now);
 const row=interval('2026-12-15','13:02:00','14:00:00');
 const proof={date:row.date,etat:'archive',row,sha256:Sessions.hash(row),observedAt:now};
 // 13:00 open crosses the start and is excluded; the 13:25 candle is missing.
 const times=['13:00','13:05','13:20','13:30','13:40','13:45','14:00'];
 const sample=times.map(t=>candle(Date.parse('2026-12-15T'+t+':00Z')));
 const result=Sessions.inspect(selected,[proof],sample);
 assert.deepEqual(result.macroPilot.restrictedAt.map(s=>s.slice(11,16)),['13:10','13:25','13:35','13:45']);
 assert.deepEqual([result.macroPilot.evaluated,result.macroPilot.excluded,result.macroPilot.unknown],[5,2,1]);
 assert.equal(result.macroPilot.calendarComplete,false);
 assert.equal(result.macroPointInTime,false);
 assert.equal(result.qualification,false);
 assert.equal(result.publication,false);
 assert.equal(result.ordres,false);
 assert.equal(Sessions.inspect(selected,[],sample).macroPilot.restrictedAt.length,0);
 assert.equal(Sessions.inspect(exact,receipts,rows).macroPilot,null);
});


function memoryRepo(){
 const map=new Map();
 const key=(symbol,date)=>symbol+':'+date;
 return {
  async read({symbol,dates,asOf}){
   return dates.map(date=>{
    const rows=map.get(key(symbol,date))||[];
    if(!rows.length)return {date,etat:'absent'};
    if(rows.length!==1)return {date,etat:'contradictoire',empreintes:rows.map(r=>r.sha256)};
    const r=rows[0];return {...r,etat:asOf<r.lastObservedAt+Sessions.TTL_MS?'archive':'perime'};
   });
  },
  async save(row,{symbol,date,observedAt}){
   const k=key(symbol,date),sha256=Sessions.hash(row),rows=map.get(k)||[];
   const old=rows.find(r=>r.sha256===sha256);
   if(old)old.lastObservedAt=Math.max(old.lastObservedAt,observedAt);
   else rows.push({date,row,sha256,observedAt,lastObservedAt:observedAt});
   map.set(k,rows);return sha256;
  }
 };
}
test('completed UTC scopes support native units and bounded historical depth; never W1 or open day',()=>{
 for(const tf of ['1m','5m','15m','30m','1h','2h','4h','8h','1d'])
  assert.equal(Sessions.scope({...scope,tf},now).tf,tf);
 assert.equal(Sessions.scope({...scope,tf:'1h',from:'2026-10-20',to:'2026-12-15'},now).dates.length,56);
 assert.throws(()=>Sessions.scope({...scope,tf:'1m',from:'2026-11-01',to:'2026-12-15'},now),/50 000/);
 assert.throws(()=>Sessions.scope({...scope,tf:'1h',from:'2026-10-01',to:'2026-12-15'},now),/60 jours/);
});
test('only explicit dates determine holiday and DST-like shifted UTC sessions; any partially open H1/D1 slot requires data',()=>{
 const selected=Sessions.scope({...scope,tf:'1h',from:'2026-03-06',to:'2026-03-09'},now);
 // Reproducible fixture, not a claim of these actual market hours.
 const dated=[interval('2026-03-06','00:00:00','22:00:00'),interval('2026-03-07','--','--'),interval('2026-03-08','21:30:00','23:59:59')];
 const proof=dated.map(row=>({date:row.date,etat:'archive',row,sha256:Sessions.hash(row),observedAt:now}));
 const bars=selected.dates.flatMap((date,i)=>Array.from({length:24},(_,h)=>Date.parse(date+'T00:00:00Z')+h*3600000)
  .filter(t=>dated[i].windows.some(w=>t<w.to&&t+3600000>w.from)).map(candle));
 const result=Sessions.inspect(selected,proof,bars);
 assert.equal(result.summary.ouvertAttendu,25);assert.equal(result.summary.fermeturesConfirmees,47);
 assert.equal(result.summary.absentesPendantOuverture,0);assert.equal(result.couvertureVerifiee,true);
 const noDate=Sessions.inspect(selected,proof.slice(0,2),bars);
 assert.equal(noDate.perDay[2].etat,'absent');assert.equal(noDate.perDay[2].absentesNonVerifiees,21);
 // D1 can cover an intraday opening; absence cannot be labelled a full closure.
 const daily=Sessions.scope({...scope,tf:'1d',from:'2026-03-08',to:'2026-03-09'},now);
 const d=Sessions.inspect(daily,[proof[2]],[]);
 assert.equal(d.summary.ouvertAttendu,1);assert.equal(d.summary.absentesPendantOuverture,1);
});
test('fresh receipts reuse without fetching; TTL refresh preserves first hash and invalidates conflict',async()=>{
 const repo=memoryRepo(),day=known[0],date=day.date,symbol=scope.symbol;
 let time=now,requests=0,source=day;
 const input={repo,symbol,date,clock:()=>time,readDay:async()=>{requests++;return source;}};
 const initial=await Sessions.freshDay(input);
 assert.equal(requests,1);assert.equal(initial.sha256,Sessions.hash(day));
 assert.equal(initial.receiptVersion,Sessions.RECEIPT_VERSION);
 assert.deepEqual(initial.sourceWindow,{from:Date.parse(date+'T00:00:00Z'),to:Date.parse(date+'T00:00:00Z')+86400000});
 assert.equal(initial.pointInTime,false);
 time+=Sessions.TTL_MS-1;assert.equal((await Sessions.freshDay(input)).lastObservedAt,now);assert.equal(requests,1);
 time+=1;const renewed=await Sessions.freshDay(input);
 assert.equal(requests,2);assert.equal(renewed.observedAt,now);assert.equal(renewed.lastObservedAt,time);
 assert.equal(renewed.sha256,initial.sha256);assert.equal(renewed.expiresAt,time+Sessions.TTL_MS);
 time+=Sessions.TTL_MS;
 source=interval(date,'00:00:00','21:00:00');
 await assert.rejects(Sessions.freshDay(input),/Relecture/);
 assert.equal(requests,3);
 await assert.rejects(Sessions.freshDay(input),/contradictoire/);
 assert.equal(requests,3);
});
test('stale or future receipt is never mistaken for a closed market',()=>{
 const expired={...receipts[1],observedAt:Date.parse('2026-12-13T00:00:00Z')};
 const check={...exact,asOf:now+Sessions.TTL_MS};
 const stale=Sessions.inspect(check,[...receipts.slice(0,1),expired,...receipts.slice(2)],rows);
 assert.equal(stale.perDay[1].etat,'perime');
 assert.equal(stale.perDay[1].absentesNonVerifiees,288);
 const bad=Sessions.inspect(exact,[{...receipts[1],observedAt:now+1}],rows);
 assert.equal(bad.perDay[1].etat,'non_verifie');
 assert.equal(bad.couvertureVerifiee,false);
});
test('sync progressively fetches at most seven new days, skips fresh and reports pending unknown dates',async()=>{
 const selected=Sessions.scope({...scope,tf:'1h',from:'2026-12-01',to:'2026-12-12'},now),repo=memoryRepo();
 let calls=0;
 const opts={clock:()=>now,readDay:async({date})=>{calls++;return interval(date,'--','--');}};
 const first=await Sessions.sync(selected,repo,opts);
 assert.equal(calls,7);assert.equal(first.length,4);assert.match(first.reasons[first[0]],/prochain lot/);
 const second=await Sessions.sync(selected,repo,opts);
 assert.equal(calls,11);assert.equal(second.length,0);
 await Sessions.sync(selected,repo,opts);assert.equal(calls,11);
});
test('research MTF reuses exact persisted completed-day receipt; gap conflict is not bypassed',async()=>{
 const gaps=require('../strategy-engine/research-session-gaps'),Q=require('../data-engine/quality'),repo=memoryRepo();
 const date='2026-12-12',start=Date.parse(date+'T00:00:00Z');
 const closed=interval(date,'--','--');await repo.save(closed,{symbol:scope.symbol,date,observedAt:now});
 let requests=0;
 const market={providerById:()=>({id:'deriv',symbols:[{symbol:scope.symbol,kind:'forex'}],historicalSession:async()=>{requests++;return closed;}})};
 const calendar=new Map();
 const run=(step,tf)=>{const bars=[candle(start-step),candle(start+86400000)];const quality=Q.analyserClotures(bars,{timeframe:tf,maintenant:bars.at(-1).t+step,historique:true});
  return gaps.inspect({market,symbol:scope.symbol,provider:'deriv',rows:bars,step,quality,calendar,sessionArchive:repo,clock:()=>now});};
 const a=await run(3600000,'1h'),b=await run(1800000,'30m');
 assert.equal(requests,0);assert.equal(a.receipts.length,1);assert.equal(b.receipts.length,1);
 for(const result of [a,b]){
  const proof=result.receipts[0].calendarObservations[0];
  assert.equal(proof.source,'archive_postgresql');assert.equal(proof.sha256,Sessions.hash(closed));
  assert.equal(proof.receiptVersion,Sessions.RECEIPT_VERSION);assert.equal(proof.pointInTime,false);
 }
 // New request cannot fall back to direct source when two immutable receipts conflict.
 await repo.save(interval(date,'01:00:00','02:00:00'),{symbol:scope.symbol,date,observedAt:now});calendar.clear();
 const conflict=await run(3600000,'1h');
 assert.equal(conflict.receipts.length,0);assert.equal(conflict.trousNonVerifies.length,1);assert.equal(requests,0);
});
test('CI PostgreSQL receipt TTL revalidation preserves first observation and immutable conflicting rows',{skip:!process.env.TEST_DATABASE_URL},async()=>{
 const url=new URL(process.env.TEST_DATABASE_URL);
 assert.ok(['localhost','127.0.0.1','[::1]'].includes(url.hostname)&&url.username==='5trade_ci'&&url.pathname==='/5trade_test','base CI jetable requise');
 const sql=require('postgres')(url.href,{max:1,onnotice:()=>{}});
 const date='2021-05-01',symbol=scope.symbol,day=interval(date,'--','--'),observedAt=Date.parse('2021-05-02T01:00:00Z'),next=observedAt+Sessions.TTL_MS;
 try{
  const repo=Sessions.repository(sql);await repo.init();
  const first=await repo.save(day,{date,symbol,observedAt});
  assert.equal((await repo.read({symbol,dates:[date],asOf:next}))[0].etat,'perime');
  await repo.save(day,{date,symbol,observedAt:next});
  const reread=(await repo.read({symbol,dates:[date],asOf:next}))[0];
  assert.equal(reread.etat,'archive');assert.equal(reread.sha256,first);assert.equal(reread.observedAt,observedAt);assert.equal(reread.lastObservedAt,next);
  assert.equal(reread.expiresAt,next+Sessions.TTL_MS);assert.equal(reread.pointInTime,false);
  await repo.save(interval(date,'10:00:00','11:00:00'),{date,symbol,observedAt:next});
  assert.equal((await repo.read({symbol,dates:[date],asOf:next+1}))[0].etat,'contradictoire');
 }finally{try{await sql`delete from deriv_research_session_observations where symbol=${symbol} and utc_day=${date}`;}finally{await sql.end({timeout:5});}}
});

test('research MTF caps calendar budget across units and does not open persistent archive without gaps',async()=>{
 const G=require('../strategy-engine/research-session-gaps'),Q=require('../data-engine/quality');
 const start=Date.parse('2026-12-12T00:00:00Z'),step=3600000;
 let requests=0,opens=0;
 const market={providerById:()=>({id:'deriv',symbols:[{symbol:scope.symbol,kind:'forex'}],historicalSession:async()=>{requests++;throw Error('unexpected');}})};
 const calendar=new Map(Array.from({length:60},(_,i)=>['deriv:'+scope.symbol+':'+new Date(Date.UTC(2026,8,1)+i*86400000).toISOString().slice(0,10),null]));
 const sessionArchive=async()=>{opens++;throw Error('unexpected');};
 const run=rows=>G.inspect({market,symbol:scope.symbol,provider:'deriv',rows,step,
  quality:Q.analyserClotures(rows,{timeframe:'1h',maintenant:rows.at(-1).t+step,historique:true}),calendar,sessionArchive,clock:()=>now});
 assert.equal((await run([candle(start-step),candle(start)])).receipts.length,0);
 const gap=await run([candle(start-step),candle(start+86400000)]);
 assert.match(gap.reason,/budget/);assert.equal(gap.receipts.length,0);assert.equal(gap.trousNonVerifies.length,1);
 assert.equal(requests,0);assert.equal(opens,0);
});


test('production or configured PostgreSQL unavailable: research cannot bypass archived session evidence',async()=>{
 const db={isPg:()=>false};
 assert.equal(await Sessions.openForResearch(scope.symbol,'deriv',{db,env:{}}),null);
 for(const env of [{NODE_ENV:'production'},{DATABASE_URL:'configured'}])
  await assert.rejects(Sessions.openForResearch(scope.symbol,'deriv',{db,env}),e=>e.status===503&&/PostgreSQL/.test(e.message));
 await assert.rejects(Sessions.openForResearch(scope.symbol,'deriv',{db:{isPg:()=>true,client:()=>null},env:{NODE_ENV:'production'}}),e=>e.status===503);
 const brokenDb={isPg:()=>true,client:()=>async()=>{throw Error('Erreur PostgreSQL simulée');}};
 await assert.rejects(Sessions.openForResearch(scope.symbol,'deriv',{db:brokenDb,env:{NODE_ENV:'production'}}),/Erreur PostgreSQL simulée/);
 assert.equal(await Sessions.openForResearch('R_75','deriv',{db,env:{NODE_ENV:'production'}}),null);
 const G=require('../strategy-engine/research-session-gaps'),Q=require('../data-engine/quality');
 const start=Date.parse('2026-12-12T00:00:00Z'),step=3600000,rows=[candle(start-step),candle(start+86400000)];
 let requests=0;
 const market={providerById:()=>({id:'deriv',symbols:[{symbol:scope.symbol,kind:'forex'}],historicalSession:async()=>{requests++;return interval('2026-12-12','--','--');}})};
 for(const unavailable of [db,brokenDb]){
  const result=await G.inspect({market,symbol:scope.symbol,provider:'deriv',rows,step,
   quality:Q.analyserClotures(rows,{timeframe:'1h',maintenant:rows.at(-1).t+step,historique:true}),
   sessionArchive:()=>Sessions.openForResearch(scope.symbol,'deriv',{db:unavailable,env:{NODE_ENV:'production'}}),clock:()=>now});
  assert.equal(requests,0);assert.equal(result.receipts.length,0);assert.equal(result.trousNonVerifies.length,1);
  assert.match(result.reason,/archive des reçus de séances indisponible/);
 }
});

test('Deriv reorders event metadata: identical verified session windows do not conflict',()=>{
 const date='2026-12-25',symbol=scope.symbol,asOf=Date.parse('2026-12-28T02:00:00Z');
 const make=events=>normalize({msg_type:'trading_times',echo_req:{trading_times:date},trading_times:{markets:[{name:'Forex',submarkets:[{symbols:[{
  underlying_symbol:symbol,events,times:{open:['--'],close:['--']}
 }]}]}]}},{date,symbol});
 const events=[{dates:'2026-12-25',descrip:'Christmas Day'},{dates:'2026-12-31',descrip:'Closes early (at 22:00)'}];
 const a=make(events),b=make([...events].reverse());assert.notEqual(a.providerRowSha256,b.providerRowSha256);
 const wrap=(row,when)=>({receipt:row,receipt_sha256:Sessions.hash(row),observed_at:when,last_observed_at:when});
 const observations=[wrap(a,asOf-1000),wrap(b,asOf-500)];
 const resolved=Sessions.reconcileObservations(observations,symbol,date,asOf);
 assert.equal(resolved.etat,'archive');assert.equal(resolved.equivalentReceipts,2);
 assert.equal(resolved.sha256,Sessions.hash(b));assert.deepEqual(resolved.row.windows,[]);
 assert.deepEqual(resolved.equivalentReceiptSha256s,observations.map(x=>x.receipt_sha256).sort());
 assert.deepEqual(Sessions.reconcileObservations([...observations].reverse(),symbol,date,asOf),resolved);
 const changed=wrap(interval(date,'10:00:00','11:00:00'),asOf-100);
 assert.equal(Sessions.reconcileObservations([...observations,changed],symbol,date,asOf).etat,'contradictoire');
 assert.equal(Sessions.reconcileObservations([...observations,{...changed,receipt_sha256:'0'.repeat(64)}],symbol,date,asOf).etat,'non_verifie');
 assert.equal(Sessions.reconcileObservations([wrap(a,asOf+1000),observations[1]],symbol,date,asOf).etat,'non_verifie');
 assert.equal(Sessions.reconcileObservations(observations,symbol,date,asOf+Sessions.TTL_MS).etat,'perime');
});

test('calendar gap errors preserve precise UTC day and conflicts without provider bypass',async()=>{
 const G=require('../strategy-engine/research-session-gaps'),Q=require('../data-engine/quality');
 const date='2026-12-25',start=Date.parse(date+'T00:00:00Z'),step=3600000,t=Date.parse('2026-12-28T02:00:00Z'),bars=[candle(start-step),candle(start+86400000)];
 const market={providerById:()=>({id:'deriv',symbols:[{symbol:scope.symbol,kind:'forex'}],historicalSession:async()=>{throw Error('must not call provider');}})};
 const result=await G.inspect({market,symbol:scope.symbol,provider:'deriv',rows:bars,step,quality:Q.analyserClotures(bars,{timeframe:'1h',maintenant:bars.at(-1).t+step,historique:true}),sessionArchive:{read:async()=>[{date,etat:'contradictoire'}]},clock:()=>t});
 assert.equal(result.receipts.length,0);assert.equal(result.trousReels.length,0);
 assert.equal(result.trousNonVerifies[0].from,start);assert.match(result.trousNonVerifies[0].reason,/2026-12-25.*contradictoires/);
 assert.deepEqual(result.trousNonVerifies[0].calendarFailures,[{date,code:'SESSION_RECEIPT_CONFLICT',reason:'horaires contradictoires dans les reçus PostgreSQL'}]);
});
