'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const Monthly=require('../sources/bls-monthly-schedule'),BLS=require('../sources/bls-schedule'),Macro=require('../data-engine/macro-schedule-observations');
const month='2027-01',A=Monthly.adapter(month),obs=Date.UTC(2026,11,26,12),hour=3600000;
const row=(date,time,title,period='')=>'<tr><td class="date-cell"><p>'+date+'</p></td><td class="time-cell"><p>'+time+'</p></td><td class="desc-cell"><p><strong>'+title+'</strong>'+period+'</p></td></tr>';
const jobs=row('Friday, January 08, 2027','08:30 AM','Employment Situation',' for December 2026'),cpi=row('Wednesday, January 13, 2027','08:30 AM','Consumer Price Index',' for December 2026'),ppi=row('Thursday, January 14, 2027','08:30 AM','Producer Price Index',' for December 2026');
const body=(rows=[jobs,cpi,ppi])=>'<html><title>Schedule of Selected Releases for January 2027</title><table class="release-list"><thead><tr><th>Date</th><th>Time</th><th>Release</th></tr></thead><tbody>'+rows.join('')+'</tbody></table><strong>NOTE: All times on calendar are Eastern Time.</strong><p>Last Modified Date: November 09, 2026</p></html>';
const snap=(rows,t=obs)=>A.parseSnapshot(body(rows),t);
test('monthly schedule validates actual Jan date, time, source scope and observedAt, no backdating',()=>{
 const a=snap([jobs,cpi,ppi,row('Monday, January 18, 2027','&nbsp;','Holiday')]);
 assert.equal(a.bodySha256,crypto.createHash('sha256').update(a.body).digest('hex'));
 assert.equal(a.sourceScope,'monthly_selected_releases');assert.equal(a.calendarComplete,false);
 assert.deepEqual(a.events.map(x=>x.scheduledAt),['2027-01-08T13:30:00.000Z','2027-01-13T13:30:00.000Z','2027-01-14T13:30:00.000Z']);
 assert.ok(a.events.every(x=>Date.parse(x.knownAt)===obs&&x.referencePeriod==='December 2026'));
 assert.equal(snap([jobs],Date.UTC(2027,0,10)).eventCount,0);
 assert.equal(Monthly.allowedMonth('2027-02',obs),false);
 assert.equal(Monthly.allowedMonth('2027-01',Date.UTC(2027,0,1,2)),true);
 const summer=Monthly.adapter('2027-07').parseSnapshot(body([row('Thursday, July 08, 2027','08:30 AM','Employment Situation',' for June 2027')]).replace('January','July'),Date.UTC(2027,6,1));
 assert.equal(summer.events[0].scheduledAt,'2027-07-08T12:30:00.000Z');
});
test('malformed month, timezone, impossible weekday, unknown selected schedule and duplicate identities fail closed',()=>{
 for(const invalid of [body().replace('January 2027</title>','February 2027</title>'),body().replace('Eastern Time','UTC'),
 body([jobs.replace('Friday','Monday')]),body([jobs,jobs]),body([jobs.replace('08:30 AM','TBD')]),body([jobs.replace('December 2026','unknown')]),body().replace('release-list','other')])
  assert.throws(()=>A.parseSnapshot(invalid,obs),/non vérifiée/);
 assert.throws(()=>A.parseSnapshot(body(),Date.UTC(2027,1,1,8)),/non vérifiée/);
 assert.throws(()=>Monthly.adapter('../../evil'),/non vérifiée/);
});
test('monthly retrieval is bounded, exact official URL and completion clock',async()=>{
 const result=await A.observe({clock:()=>obs,fetcher:async(url,options)=>{
  assert.equal(url,'https://www.bls.gov/schedule/2027/01_sched_list.htm');assert.equal(options.redirect,'error');assert.ok(options.signal);
  return new Response(body());
 }});
 assert.equal(result.observedAt,obs);assert.equal(result.eventCount,3);
 await assert.rejects(A.observe({clock:()=>obs,fetcher:async()=>new Response('x'.repeat(BLS.MAX_BYTES+1))}));
 await assert.rejects(A.observe({clock:()=>obs,fetcher:async()=>new Response('',{status:403})}),{code:'BLS_MONTHLY_RESPONSE'});
 await assert.rejects(A.observe({clock:()=>obs,fetcher:async()=>{throw new DOMException('private detail','TimeoutError');}}),{code:'BLS_MONTHLY_TIMEOUT'});
 await assert.rejects(A.observe({clock:()=>obs,fetcher:async()=>{throw Error('private network detail');}}),{code:'BLS_MONTHLY_NETWORK'});
});
test('changes, disappeared row and ICS conflicts are precisely distinct; unknown never clear',()=>{
 const a=snap(),b=snap([jobs,cpi.replace('08:30 AM','09:30 AM')],obs+hour);
 assert.deepEqual(Macro.changes(a,b).map(x=>x.change),['modifie','absent_de_la_nouvelle_observation_non_annule']);
 const ics={observedAt:obs,bodySha256:'0'.repeat(64),selectionWindow:{from:obs,to:obs+31*24*hour},events:[
  {...a.events[0],id:'ics:jobs'}, {...a.events[1],id:'ics:cpi'}, {...a.events[2],id:'ics:ppi',status:'cancelled'}]};
 const result=Monthly.compare(a,ics,obs+hour);
 assert.deepEqual(result.result.map(x=>x.status),['horaire_identique','horaire_identique','annulation_ics_non_corroboree']);
 assert.equal(result.qualification,false);assert.equal(result.calendarComplete,false);
 assert.equal(Monthly.compare(b,ics,obs+hour).result[1].status,'horaire_divergent_non_corrobore');
 assert.equal(Monthly.compare(a,{...ics,events:[]},obs).result[0].status,'absent_ics_non_annule');
 assert.equal(Monthly.compare(a,ics,obs-1).status,'comparaison_indisponible');
 assert.equal(Monthly.compare(a,ics,obs+24*hour).status,'comparaison_indisponible');
});
test('monthly capture is separate from ICS and rejects backdating',async()=>{
 const rows=[],repo={latest:async()=>rows.at(-1)||null,save:async s=>{rows.push(s);return s;}};
 const captured=await Macro.capture(repo,{clock:()=>obs,adapter:A,observer:async()=>snap()});
 assert.equal(captured.snapshot.source,'bls-monthly:2027-01');assert.equal(captured.snapshot.body,undefined);
 assert.equal((await Macro.capture(repo,{clock:()=>obs+hour,adapter:A,observer:async()=>{throw Error('not called');}})).reused,true);
 await assert.rejects(Macro.capture(repo,{clock:()=>obs+8*hour,adapter:A,observer:async()=>snap()}),/chronologie/);
});
test('authenticated monthly route only allowed month, explicit collect, never qualification',async()=>{
 const routes={},auth=()=>{},app={get:(p,...f)=>routes['GET '+p]=f,post:(p,...f)=>routes['POST '+p]=f};
 let calls=0,fail=false;
 require('../routes/research-market-sessions').registerResearchMarketSessions(app,{requireAuth:auth,clock:()=>obs,
  monthlyRepository:async adapter=>({latest:async()=>null,save:async s=>s}),
  monthlyObserver:async()=>{calls++;if(fail)throw Object.assign(Error('private token'),{code:'BLS_MONTHLY_NETWORK'});return snap();}});
 const endpoint=routes['POST /api/backtest/imported-research/market-sessions/macro-monthly-observation'];assert.equal(endpoint[0],auth);
 function reply(){return {code:200,set(){return this},status(n){this.code=n;return this},json(x){this.body=x;return this;}}}
 const bad=reply();await endpoint[1]({body:{month:'2027-02'}},bad);assert.equal(bad.code,422);assert.equal(calls,0);
 const injected=reply();await endpoint[1]({body:{month,observedAt:0}},injected);assert.equal(injected.code,422);assert.equal(calls,0);
 const res=reply();await endpoint[1]({body:{month}},res);assert.equal(res.code,200);assert.equal(res.body.qualification,false);assert.equal(res.body.comparison.status,'comparaison_indisponible');assert.equal(calls,1);
 fail=true;const unavailable=reply();await endpoint[1]({body:{month}},unavailable);
 assert.equal(unavailable.code,503);assert.equal(unavailable.body.code,'BLS_MONTHLY_NETWORK');assert.doesNotMatch(unavailable.body.error,/private token/);
});
test('CI PostgreSQL monthly evidence separate from ICS and raw content reconstructed',{skip:!process.env.TEST_DATABASE_URL},async()=>{
 const url=new URL(process.env.TEST_DATABASE_URL);
 assert.ok(['localhost','127.0.0.1','[::1]'].includes(url.hostname)&&url.username==='5trade_ci'&&url.pathname==='/5trade_test');
 const sql=require('postgres')(url.href,{max:1,onnotice:()=>{}}),repo=Macro.repository(sql,A),a=snap(),b=snap([jobs,cpi],obs+7*hour);
 try{
  await repo.init();await repo.save(a,obs);await repo.save(b,b.observedAt);
  assert.equal((await repo.latest(b.observedAt)).bodySha256,b.bodySha256);
  const records=await repo.readRange({start:obs,end:obs+24*hour,asOf:obs+24*hour});
  assert.deepEqual(records.map(x=>x.bodySha256),[a.bodySha256,b.bodySha256]);
  assert.deepEqual(records.map(x=>x.source),[A.SOURCE,A.SOURCE]);
  assert.equal(records[0].body,a.body);
 }finally{try{await sql`delete from macro_research_schedule_observations where source=${A.SOURCE} and observed_at in (${a.observedAt},${b.observedAt})`;await sql`delete from macro_research_schedule_payloads p where p.source=${A.SOURCE} and not exists(select 1 from macro_research_schedule_observations o where o.source=p.source and o.body_sha256=p.body_sha256)`;}finally{await sql.end({timeout:5});}}
});
