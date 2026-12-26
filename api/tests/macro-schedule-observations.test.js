'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const B=require('../sources/bls-schedule'),M=require('../data-engine/macro-schedule-observations');
const day=Date.UTC(2027,0,8),min=60000,hour=60*min;
const at=(h,m=0)=>day+h*hour+m*min;
const tz=['BEGIN:VTIMEZONE','TZID:US-Eastern','BEGIN:DAYLIGHT','TZOFFSETFROM:-0500','TZOFFSETTO:-0400','DTSTART:20070311T020000','RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU','END:DAYLIGHT',
 'BEGIN:STANDARD','TZOFFSETFROM:-0400','TZOFFSETTO:-0500','DTSTART:20071104T020000','RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU','END:STANDARD','END:VTIMEZONE'];
const ev=({uid='ppi',title='Producer Price Index',date='20270108T083000',params=';TZID=US-Eastern',status,seq=1,extra=[]}={})=>
 ['BEGIN:VEVENT','UID:'+uid,'SEQUENCE:'+seq,'SUMMARY:'+title,...(date?['DTSTART'+params+':'+date]:[]),...(status?['STATUS:'+status]:[]),...extra,'END:VEVENT'];
const ics=(events,zone=true)=>['BEGIN:VCALENDAR','PRODID:-//Department of Labor//Bureau of Labor Statistics//EN','VERSION:2.0',...(zone?tz:[]),...events.flat(),'END:VCALENDAR',''].join('\r\n');
const snapshot=(observedAt,events=[ev()])=>B.parseSnapshot(ics(events),observedAt);
const scope={symbol:'frxEURUSD',provider:'deriv',start:day,end:day+24*hour,step:5*min,asOf:day+48*hour};
const candle=close=>({t:close-scope.step,o:1,h:2,l:1,c:2,closed:true,provider:'deriv'});
const sessions=[{date:'2027-01-08',etat:'archive',windows:[{from:day,to:day+24*hour}]}];
const audit=(decisions,observations,overrides={})=>M.audit({...scope,...overrides},decisions.map(candle),sessions,observations);
test('official BLS selected families and exact UTC/DST conversion; local policy, no actual/forecast',()=>{
 const body=ics([ev(),ev({uid:'employment',title:'Employment Situation',date:'20270108T083000'}),ev({uid:'cpi',title:'Consumer Price Index',date:'20270112T083000'}),
  ev({uid:'veterans',title:'Employment Situation of Veterans',date:'20270108T083000'}),ev({uid:'gdp',title:'GDP'})]);
 const a=B.parseSnapshot(body,at(12));
 assert.equal(a.bodySha256,crypto.createHash('sha256').update(body).digest('hex'));
 assert.equal(a.sourceEventCount,5);assert.equal(a.eventCount,3);
 assert.equal(a.events[0].scheduledAt,'2027-01-08T13:30:00.000Z');
 assert.ok(a.events.every(e=>e.knownAt==='2027-01-08T12:00:00.000Z'&&e.impact==='high'&&e.actual===undefined&&e.forecast===undefined));
 assert.match(a.policy.impactClassification,/local_research/);assert.equal(a.calendarComplete,false);
 const summer=B.parseSnapshot(ics([ev({date:'20270708T083000'})]),Date.UTC(2027,6,8,11));
 assert.equal(summer.events[0].scheduledAt,'2027-07-08T12:30:00.000Z');
 const publicProof=B.publicSnapshot(a);assert.equal(publicProof.body,undefined);assert.equal(publicProof.bodySha256,a.bodySha256);
});
test('unknown or ambiguous timezone, impossible dates, duplicate event identity, recurring events and non-BLS source fail closed',()=>{
 for(const [events,zone] of [
  [[ev({date:'20270314T023000'})],true],[[ev({date:'20271107T013000'})],true],
  [[ev({date:'20270230T083000'})],true],[[ev({params:''})],true],[[ev({params:';TZID=Etc/UNKNOWN'})],true],
  [[ev()],false],[[ev(),ev({date:'20270108T093000'})],true],[[ev({extra:['RRULE:FREQ=MONTHLY']})],true],
  [[ev({status:'UNKNOWN'})],true]
 ])assert.throws(()=>B.parseSnapshot(ics(events,zone),at(12)),/incomplet|ambigu/);
 assert.throws(()=>B.parseSnapshot(ics([ev()]).replace('Department of Labor','Untrusted'),at(12)),/incomplet|ambigu/);
 const utc=B.parseSnapshot(ics([ev({date:'20270108T133000Z',params:''})],false),at(12));
 assert.equal(utc.events[0].scheduledAt,'2027-01-08T13:30:00.000Z');
});
test('collection never backdates to event dates and validates bounded HTTP body/official endpoint',async()=>{
 const body=ics([ev()]);
 const s=await B.observe({clock:()=>at(12),fetcher:async(url,options)=>{
  assert.equal(url,B.URL);assert.equal(options.redirect,'error');assert.ok(options.signal);
  return new Response(body,{headers:{'Content-Type':'text/calendar'}});
 }});
 assert.equal(s.observedAt,at(12));assert.equal(s.body,body);
 const old=B.parseSnapshot(body,day+24*hour);assert.equal(old.eventCount,0);
 assert.equal(old.sourceSelectedEventCount,1);assert.equal(old.sourceSelectedEventBounds.last,'2027-01-08T13:30:00.000Z');
 assert.equal(old.selectionStatus,'aucun_evenement_prospectif_confirme_dans_le_flux');assert.equal(old.calendarComplete,false);
 await assert.rejects(B.observe({clock:()=>at(12),fetcher:async()=>new Response('',{status:403})}),/indisponible/);
 await assert.rejects(B.observe({clock:()=>at(12),fetcher:async()=>new Response(body,{headers:{'Content-Length':String(B.MAX_BYTES+1)}})}),/incomplet|ambigu/);
 await assert.rejects(B.observe({clock:()=>at(12),fetcher:async()=>new Response('x'.repeat(B.MAX_BYTES+1))}),/incomplet|ambigu/);
});
test('historical decisions use only latest already observed schedule; changed and explicit cancelled revision are visible',()=>{
 const a=snapshot(at(12,55)),b=snapshot(at(13,15),[ev({date:'20270108T093000',seq:2})]),
  c=snapshot(at(14,5),[ev({date:'20270108T093000',seq:3,status:'CANCELLED'})]);
 const times=[at(12,50),at(13),at(13,10),at(13,20),at(14),at(14,10)];
 const result=audit(times,[c,a,b]);
 assert.deepEqual(result.restricted.map(x=>Date.parse(x.decisionAt)),[at(13),at(13,10),at(14)]);
 assert.equal(result.restricted[0].snapshotSha256,a.bodySha256);assert.equal(result.restricted.at(-1).snapshotSha256,b.bodySha256);
 assert.equal(result.withoutRecentObservation,1);assert.equal(result.unknown,3);
 assert.deepEqual(result.revisionEvents.map(e=>e.change),['modifie','annulation_explicite']);
 assert.equal(result.calendarComplete,false);assert.equal(result.qualification,false);
 assert.equal(result.coverage.currencies.join(','),'USD');assert.ok(result.coverage.missing.some(x=>x.startsWith('EUR')));
});
test('new snapshot omission is not cancellation or a green light; future snapshot strictly excluded',()=>{
 const a=snapshot(at(12,55)),b=snapshot(at(13,15),[ev({uid:'cpi',title:'Consumer Price Index',date:'20270112T083000'})]);
 const later=snapshot(day+24*hour+min,[ev({uid:'late',date:'20270109T100000'})]);
 const result=audit([at(13),at(13,20)],[a,b,later]);
 assert.equal(result.restricted.length,1);assert.equal(result.unknown,1);
 assert.equal(result.excludedFutureObservations,1);
 assert.ok(result.revisionEvents.some(e=>e.id==='bls-ics:ppi'&&e.change==='absent_de_la_nouvelle_observation_non_annule'));
 assert.equal(result.snapshots.some(v=>v.bodySha256===later.bodySha256),false);
});
test('stale, absent, conflicting or corrupt snapshots never excuse a missing macro window',()=>{
 const old=snapshot(at(13)-M.MAX_AGE),recent=snapshot(at(12,55)),other=snapshot(at(12,55),[ev({date:'20270108T093000'})]);
 const no=audit([at(13)],[]);assert.equal(no.status,'aucune_observation');assert.equal(no.unknown,1);
 const stale=audit([at(13)],[old]);assert.equal(stale.withoutRecentObservation,1);assert.equal(stale.unknown,1);
 const conflict=audit([at(13)],[recent,other]);assert.equal(conflict.ambiguousDecisions,1);assert.equal(conflict.restricted.length,0);
 assert.equal(audit([at(13)],[{...recent,bodySha256:'0'.repeat(64)}]).status,'indisponible');
 assert.equal(audit([at(13)],null).status,'indisponible');
 const excluded=M.audit(scope,[candle(at(13))],[],[recent]);assert.equal(excluded.sessionExcluded,1);assert.equal(excluded.restricted.length,0);
 assert.match(audit([at(13)],[recent],{end:day+8*24*hour}).reason,/sept jours/);
});
test('capture cooldown and append-only evidence: no redundant fetch, no source body exposed, no future observation',async()=>{
 const rows=[];let time=at(12),calls=0;
 const repo={latest:async()=>rows.at(-1)||null,save:async s=>{rows.push(s);return s;}};
 const opts={clock:()=>time,observer:async()=>{calls++;return snapshot(time);}};
 const first=await M.capture(repo,opts);assert.equal(first.reused,false);assert.equal(calls,1);assert.equal(first.snapshot.body,undefined);
 time+=M.COOLDOWN-1;assert.equal((await M.capture(repo,opts)).reused,true);assert.equal(calls,1);
 time+=1;assert.equal((await M.capture(repo,opts)).reused,false);assert.equal(rows.length,2);
 assert.equal(rows[0].bodySha256,rows[1].bodySha256);assert.notEqual(rows[0].observedAt,rows[1].observedAt);
 time+=M.COOLDOWN;await assert.rejects(M.capture(repo,{clock:()=>time,observer:async()=>snapshot(time+1)}),/chronologie/);
 await assert.rejects(M.capture(repo,{clock:()=>time,observer:async()=>snapshot(time-1)}),/chronologie/);
});
test('authenticated route collects only explicit fixed source; historical reading never fetches BLS',async()=>{
 const register=require('../routes/research-market-sessions').registerResearchMarketSessions;
 const Sessions=require('../data-engine/deriv-session-archive'),normalize=require('../sources/deriv-historical-sessions').normalize;
 const routes={};const app={get:(p,...f)=>routes['GET '+p]=f,post:(p,...f)=>routes['POST '+p]=f},auth=()=>{};
 const row=normalize({msg_type:'trading_times',echo_req:{trading_times:'2027-01-08'},
  trading_times:{markets:[{name:'Forex',submarkets:[{symbols:[{underlying_symbol:'frxEURUSD',times:{open:['00:00:00'],close:['23:59:59']}}]}]}]}},{date:'2027-01-08',symbol:'frxEURUSD'});
 const now=day+48*hour;
 let calls=0,dbCalls=0;
 register(app,{requireAuth:auth,clock:()=>now,sessionRepository:async()=>({read:async()=>[{date:row.date,etat:'archive',row,sha256:Sessions.hash(row),observedAt:now}]}),
   candleArchive:async()=>({read:async()=>[candle(at(13))]}),macroRepository:async()=>{dbCalls++;return {
    readRange:async()=>[snapshot(at(12,55))],latest:async()=>null,save:async p=>p};},
   observer:async()=>{calls++;return snapshot(now);}});
 const path='/api/backtest/imported-research/market-sessions',macro=routes['POST '+path+'/macro-observation'],get=routes['GET '+path];
 assert.equal(macro[0],auth);assert.equal(get[0],auth);
 function reply(){return {code:200,set(){return this},status(n){this.code=n;return this},json(x){this.body=x;return this;}}}
 const bad=reply();await macro[1]({body:{source:'bls',observedAt:at(1)}},bad);assert.equal(bad.code,422);assert.equal(dbCalls,0);assert.equal(calls,0);
 const hist=reply();await get[1]({query:{provider:'deriv',symbol:'frxEURUSD',tf:'5m',from:'2027-01-08',to:'2027-01-09'}},hist);
 assert.equal(hist.code,200);assert.equal(hist.body.result.macroObservationAudit.restricted.length,1);assert.equal(calls,0);
 const fresh=reply();await macro[1]({body:{source:'bls'}},fresh);
 assert.equal(fresh.code,200);assert.equal(fresh.body.calendarComplete,false);assert.equal(fresh.body.qualification,false);assert.equal(calls,1);
});
test('CI PostgreSQL append-only observed schedules preserve raw proof and reject ambiguous same-time snapshots',{skip:!process.env.TEST_DATABASE_URL},async()=>{
 const url=new URL(process.env.TEST_DATABASE_URL);
 assert.ok(['localhost','127.0.0.1','[::1]'].includes(url.hostname)&&url.username==='5trade_ci'&&url.pathname==='/5trade_test');
 const sql=require('postgres')(url.href,{max:1,onnotice:()=>{}}),repo=M.repository(sql);
 const a=snapshot(at(12)),b=snapshot(at(13,15),[ev({date:'20270108T093000',seq:2})]);
 try{
  await repo.init();await repo.save(a,at(14));await repo.save(b,at(14));
  const rows=await repo.readRange({start:day,end:day+24*hour,asOf:day+24*hour});
  assert.equal(rows.length,2);assert.deepEqual(rows.map(x=>x.bodySha256),[a.bodySha256,b.bodySha256]);
  assert.equal(rows[0].body,a.body);assert.equal((await repo.latest(at(14))).bodySha256,b.bodySha256);
  assert.equal(audit([at(13),at(13,20)],rows).restricted.length,1);
  const conflict=snapshot(at(13,15),[ev({date:'20270108T103000',seq:3})]);
  await assert.rejects(repo.save(conflict,at(14)),/Relecture/);
  assert.deepEqual(await repo.latest(at(14)),{observedAt:b.observedAt,conflict:true});
  const recovered=await M.capture(repo,{clock:()=>b.observedAt+M.COOLDOWN,observer:async({clock})=>snapshot(clock())});
  assert.equal(recovered.reused,false);assert.equal(recovered.snapshot.observedAt,b.observedAt+M.COOLDOWN);
  const count=await sql`select count(*)::int as n from macro_research_schedule_payloads where source=${B.SOURCE} and body_sha256=${a.bodySha256}`;
  assert.equal(count[0].n,1);
 }finally{try{await sql`delete from macro_research_schedule_observations where source=${B.SOURCE} and observed_at in (${a.observedAt},${b.observedAt},${b.observedAt+M.COOLDOWN})`;await sql`delete from macro_research_schedule_payloads p where p.source=${B.SOURCE} and not exists(select 1 from macro_research_schedule_observations o where o.source=p.source and o.body_sha256=p.body_sha256)`;}finally{await sql.end({timeout:5});}}
});
