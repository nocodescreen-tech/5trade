'use strict';
const BLS=require('../sources/bls-schedule');
const {evaluateHistoricalMacro}=require('../market-intelligence/historical-macro');
const DAY=86400000,MAX_AGE=DAY,COOLDOWN=6*3600000,MAX_AUDIT_DAYS=7,MAX_SNAPSHOTS=64;
const unavailable=message=>Object.assign(Error(message),{status:503});
const SOURCE_COVERAGE=Object.freeze({source:BLS.SOURCE,sourceUrl:BLS.URL,currencies:['USD'],families:BLS.FAMILIES,
 calendarComplete:false,method:'observations prospectives de familles sélectionnées',
 missing:['EUR : BCE/Eurostat et autres annonces','USD : BEA GDP/PCE, Fed FOMC/taux, autres annonces high impact',
  'Révisions entre deux observations et couverture historique antérieure à la première collecte']});
function reconstruct(row,adapter=BLS){
 const observedAt=Number(row.observed_at),parsed=adapter.parseSnapshot(row.body,observedAt);
 if(parsed.bodySha256!==row.body_sha256||row.source!==adapter.SOURCE)throw unavailable('Empreinte du calendrier macro non vérifiée.');
 return parsed;
}
function repository(sql,adapter=BLS){
 if(!sql)throw unavailable('PostgreSQL requis pour les observations macro.');
 async function init(){
  // Preserve each observation time, but store unchanged source bytes only
  // once to bound archive growth over repeated observations.
  await sql`create table if not exists macro_research_schedule_payloads (
    source text not null, body_sha256 text not null, body text not null,
    primary key(source,body_sha256), check(octet_length(body)<=524288), check(body_sha256 ~ '^[a-f0-9]{64}$')
  )`;
  await sql`create table if not exists macro_research_schedule_observations (
    source text not null, observed_at bigint not null, body_sha256 text not null,
    primary key(source,observed_at,body_sha256), check(observed_at>=0),
    foreign key(source,body_sha256) references macro_research_schedule_payloads(source,body_sha256)
  )`;
 }
 async function latest(maxAt){
  if(!Number.isSafeInteger(maxAt))throw unavailable('Instant d’observation invalide.');
  const rows=await sql`select o.source,o.observed_at,o.body_sha256,p.body from macro_research_schedule_observations o join macro_research_schedule_payloads p using(source,body_sha256)
    where o.source=${adapter.SOURCE} order by o.observed_at desc,o.body_sha256 limit 2`;
  if(!rows.length)return null;
  const observedAt=Number(rows[0].observed_at);
  if(observedAt>maxAt)throw unavailable('Observation macro future.');
  if(rows.length>1&&observedAt===Number(rows[1].observed_at))return {observedAt,conflict:true};
  return reconstruct(rows[0],adapter);
 }
 async function save(snapshot,maxAt){
  // The stored raw body, not the supplied event list, is the evidence.
  if(!Number.isSafeInteger(maxAt)||!snapshot||snapshot.observedAt>maxAt)throw unavailable('Observation macro future.');
  const parsed=adapter.parseSnapshot(snapshot.body,snapshot.observedAt);
  if(parsed.bodySha256!==snapshot.bodySha256||parsed.source!==snapshot.source)throw unavailable('Observation macro non vérifiée.');
  await sql`insert into macro_research_schedule_payloads(source,body_sha256,body)
    values(${adapter.SOURCE},${parsed.bodySha256},${parsed.body}) on conflict do nothing`;
  const [payload]=await sql`select body from macro_research_schedule_payloads where source=${adapter.SOURCE} and body_sha256=${parsed.bodySha256}`;
  if(payload?.body!==parsed.body)throw unavailable('Relecture de la source brute non confirmée.');
  await sql`insert into macro_research_schedule_observations(source,observed_at,body_sha256)
    values(${adapter.SOURCE},${parsed.observedAt},${parsed.bodySha256}) on conflict do nothing`;
  const rows=await sql`select o.source,o.observed_at,o.body_sha256,p.body from macro_research_schedule_observations o join macro_research_schedule_payloads p using(source,body_sha256)
    where o.source=${adapter.SOURCE} and o.observed_at=${parsed.observedAt}`;
  if(rows.length!==1||reconstruct(rows[0],adapter).bodySha256!==parsed.bodySha256)throw unavailable('Relecture de l’observation macro non confirmée.');
  return reconstruct(rows[0],adapter);
 }
 async function readRange({start,end,asOf}){
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||!Number.isSafeInteger(asOf)||
     end<=start||end>asOf||end-start>MAX_AUDIT_DAYS*DAY)throw unavailable('Période macro à découper en fenêtres de sept jours.');
  const rows=await sql`select o.source,o.observed_at,o.body_sha256,p.body from macro_research_schedule_observations o join macro_research_schedule_payloads p using(source,body_sha256)
    where o.source=${adapter.SOURCE} and o.observed_at>=${start-MAX_AGE} and o.observed_at<=${end}
    order by o.observed_at,o.body_sha256 limit ${MAX_SNAPSHOTS+1}`;
  if(rows.length>MAX_SNAPSHOTS)throw unavailable('Trop d’observations macro pour cette fenêtre.');
  return rows.map(row=>reconstruct(row,adapter));
 }
 return {init,latest,save,readRange};
}
async function capture(repo,{clock=Date.now,observer=BLS.observe,adapter=BLS}={}){
 const latest=await repo.latest(clock());
 if(latest&&clock()-latest.observedAt<COOLDOWN){
  if(latest.conflict)throw unavailable('Observations macro contradictoires ; prochaine collecte différée.');
  return {reused:true,snapshot:adapter.publicSnapshot(latest)};
 }
 const started=clock(),candidate=await observer({clock});
 const now=clock();
 if(!Number.isSafeInteger(candidate?.observedAt)||candidate.observedAt<started||candidate.observedAt>now||
    latest&&candidate.observedAt<=latest.observedAt)throw unavailable('Observation macro hors chronologie.');
 return {reused:false,snapshot:adapter.publicSnapshot(await repo.save(candidate,now))};
}
const revisionView=e=>({status:e.status,scheduledAt:e.scheduledAt,sequence:e.sequence});
function changes(before,after){
 if(!before)return [];
 const old=new Map(before.events.map(e=>[e.id,e])),next=new Map(after.events.map(e=>[e.id,e])),out=[];
 for(const [id,e] of next){
  const a=old.get(id);
  if(!a)out.push({id,change:'nouveau_dans_observation',after:revisionView(e)});
  else if(JSON.stringify(revisionView(a))!==JSON.stringify(revisionView(e)))
   out.push({id,change:e.status==='cancelled'?'annulation_explicite':'modifie',before:revisionView(a),after:revisionView(e)});
 }
 for(const id of old.keys())if(!next.has(id))out.push({id,change:'absent_de_la_nouvelle_observation_non_annule'});
 return out.map(x=>({...x,observedAt:after.observedAt,fromSha256:before.bodySha256,toSha256:after.bodySha256}));
}
function audit(selected,candles,days,observations){
 const common={mode:'observations_prospectives_bls',researchOnly:true,calendarComplete:false,qualification:false,
  publication:false,ordres:false,coverage:SOURCE_COVERAGE,observationMaxAgeMs:MAX_AGE};
 if(selected.end-selected.start>MAX_AUDIT_DAYS*DAY)return {...common,status:'indisponible',reason:'fenêtre macro supérieure à sept jours UTC'};
 if(!Array.isArray(observations))return {...common,status:'indisponible',reason:'archive des observations macro non confirmée'};
 if(observations.length>MAX_SNAPSHOTS)return {...common,status:'indisponible',reason:'trop d’observations macro'};
 let snapshots,excludedFutureObservations=0;
 try{
  const applicable=observations.filter(row=>{if(!Number.isSafeInteger(row?.observedAt))throw unavailable('Instant non vérifié.');if(row.observedAt>selected.end){excludedFutureObservations++;return false;}return true;});
  snapshots=applicable.map(row=>{
   const p=BLS.parseSnapshot(row.body,row.observedAt);
   if(p.bodySha256!==row.bodySha256)throw unavailable('Observation invalide.');
   return p;
  }).sort((a,b)=>a.observedAt-b.observedAt||a.bodySha256.localeCompare(b.bodySha256));
 }catch{return {...common,status:'indisponible',reason:'observation macro non vérifiée'};}
 // At the same observation timestamp two different bytes are ambiguous.
 const slots=[];
 for(const p of snapshots){
  if(slots.length&&slots.at(-1).observedAt===p.observedAt){
   if(slots.at(-1).snapshot?.bodySha256!==p.bodySha256)slots.at(-1).snapshot=null;
  }else slots.push({observedAt:p.observedAt,snapshot:p});
 }
 const known=new Map(days.filter(d=>d.etat==='archive').map(d=>[d.date,d]));
 const restricted=[],used=new Set(),revisionEvents=[];
 let cursor=-1,sessionVerified=0,sessionExcluded=0,observedDecisions=0,ambiguousDecisions=0,withoutRecentObservation=0;
 for(const candle of candles){
  const at=candle.t+selected.step,date=new Date(candle.t).toISOString().slice(0,10);
  if(!known.get(date)?.windows.some(w=>candle.t>=w.from&&at<=w.to)){sessionExcluded++;continue;}
  sessionVerified++;
  while(cursor+1<slots.length&&slots[cursor+1].observedAt<=at)cursor++;
  const slot=slots[cursor];
  if(!slot||at-slot.observedAt>=MAX_AGE){withoutRecentObservation++;continue;}
  if(!slot.snapshot){ambiguousDecisions++;continue;}
  const snapshot=slot.snapshot;
  used.add(snapshot.bodySha256+':'+snapshot.observedAt);observedDecisions++;
  // Do not merge older events into a newer snapshot. Absence in the latest
  // feed is unknown, not a cancellation and not permission to trade.
  const decision=evaluateHistoricalMacro({provider:selected.provider,instrument:selected.symbol,
   decisionAt:new Date(at).toISOString(),...BLS.POLICY,revisions:snapshot.events});
  if(decision.state==='restricted')restricted.push({decisionAt:new Date(at).toISOString(),
    snapshotSha256:snapshot.bodySha256,observedAt:snapshot.observedAt,eventIds:decision.activeEvents.map(e=>e.id)});
 }
 for(let i=1;i<slots.length;i++)if(slots[i-1].snapshot&&slots[i].snapshot)
  revisionEvents.push(...changes(slots[i-1].snapshot,slots[i].snapshot));
 return {...common,status:snapshots.length?'partiel':'aucune_observation',observationCount:snapshots.length,excludedFutureObservations,
  snapshots:snapshots.map(p=>({...BLS.publicSnapshot(p),used:used.has(p.bodySha256+':'+p.observedAt)})),
  sessionVerified,sessionExcluded,observedDecisions,withoutRecentObservation,ambiguousDecisions,restricted,
  unknown:sessionVerified-restricted.length,revisionEvents:revisionEvents.slice(0,100),additionalRevisionEvents:Math.max(0,revisionEvents.length-100),
  reason:'Une observation ne s’applique qu’après sa récupération et expire après 24h. Absence d’événement ou d’observation ≠ feu vert.'};
}
module.exports={repository,capture,audit,changes,SOURCE_COVERAGE,MAX_AGE,COOLDOWN,MAX_AUDIT_DAYS,MAX_SNAPSHOTS};
