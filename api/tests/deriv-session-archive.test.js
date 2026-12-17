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
 assert.throws(()=>Sessions.scope({...scope,tf:'1h'},now));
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
 const saved=[];
 const result=await Sessions.sync(exact,{save:async(r,x)=>saved.push([r,x])},{clock:()=>now,readDay:async({date})=>{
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
  assert.deepEqual([symbol,tf,provider],[scope.symbol,scope.tf,scope.provider]);assert.equal(q.jusqua,exact.end-1);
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
  const reread=await Sessions.repository(sql).read(exact);
  assert.deepEqual(reread[0],receipts[0]);
  assert.equal(reread[1].etat,'absent');
  const changed=interval(known[0].date,'00:00:00','22:10:00');
  await repo.save(changed,{symbol:scope.symbol,date:changed.date,observedAt:now});
  const conflicted=await Sessions.repository(sql).read(exact);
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
