'use strict';
const {createHash}=require('node:crypto');
const {attestGap, fetchDay}=require('../sources/deriv-historical-sessions');
const {prepare}=require('./research-candles');
const MacroPilot=require('./deriv-macro-pilot');
const MacroObservations=require('./macro-schedule-observations');
const Boundary=require('./session-boundary-diagnostic');
const DAY=86_400_000;
const MAX_DAYS=60,MAX_SLOTS=50000,MAX_SYNC_DAYS=7;
const RECEIPT_VERSION='deriv-trading-times-utc-v1';
const TTL_MS=7*DAY;
const UNITS=require('../core/timeframes').TF_MS;
const SYMBOLS=new Set(['frxEURUSD','frxXAUUSD']);
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const iso=t=>new Date(t).toISOString().slice(0,10);
const invalid=message=>Object.assign(Error(message),{status:422});

function dateStart(date){
 const t=typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)?Date.parse(date+'T00:00:00Z'):NaN;
 if(!Number.isSafeInteger(t)||iso(t)!==date)throw invalid('Date UTC invalide.');
 return t;
}
function scope(value,now=Date.now()){
 const {provider,symbol,tf,from,to}=value||{};
 if(provider!=='deriv'||!SYMBOLS.has(symbol)||!Object.hasOwn(UNITS,tf))throw invalid('Diagnostic réservé à Deriv EUR/USD ou XAU/USD dans une unité native prise en charge.');
 const start=dateStart(from),end=dateStart(to);
 if(!Number.isSafeInteger(now)||start>=end||end-start>MAX_DAYS*DAY||end>Math.floor(now/DAY)*DAY||(end-start)/UNITS[tf]>MAX_SLOTS)throw invalid('Sélectionne de 1 à 60 jours UTC terminés et au plus 50 000 créneaux ; fin exclue.');
 return {provider,symbol,tf,from,to,start,end,step:UNITS[tf],asOf:now,
  dates:Array.from({length:(end-start)/DAY},(_,i)=>iso(start+i*DAY))};
}

function verifiedDay(row,symbol,date){
 if(!row||row.date!==date||row.responseDate!==date||typeof row.market!=='string'||!row.market||
    !Array.isArray(row.windows)||row.windows.length>20)return false;
 const start=dateStart(date);
 // The helper validates all windows, exact provider, symbol, response date
 // and provider checksum before deciding whether the tested span is open.
 const result=attestGap({symbol,from:start,to:start+DAY,days:[row]});
 return result.ok||result.reason==='marche_ouvert_dans_le_trou';
}
const canonical=row=>({provider:row.provider,source:row.source,date:row.date,symbol:row.symbol,market:row.market,
 windows:row.windows.map(w=>({from:w.from,to:w.to})),providerRowSha256:row.providerRowSha256,responseDate:row.responseDate});
function evidence(date,observedAt,lastObservedAt,asOf){
 const start=dateStart(date);
 if(!Number.isSafeInteger(asOf)||!Number.isSafeInteger(observedAt)||!Number.isSafeInteger(lastObservedAt)||
    observedAt<start+DAY||lastObservedAt<observedAt||lastObservedAt>asOf)return null;
 const expiresAt=lastObservedAt+TTL_MS;
 if(!Number.isSafeInteger(expiresAt))return null;
 return {receiptVersion:RECEIPT_VERSION,sourceWindow:{from:start,to:start+DAY},observedAt,lastObservedAt,expiresAt,
  // Schedule observed after requested session; this is not an independent
  // point-in-time calendar, nor a claim that the market actually traded.
  pointInTime:false,fresh:asOf<expiresAt};
}
function storedReceipt(day,symbol,date,asOf){
 if(!day||day.date!==date||!verifiedDay(day.row,symbol,date)||hash(canonical(day.row))!==day.sha256)return null;
 const meta=evidence(date,day.observedAt,day.lastObservedAt??day.observedAt,asOf);
 if(!meta)return null;
 return {...meta};
}
// Vendor row digests include unordered events and unrelated metadata. Keep
// every original receipt immutable, but compare the *verified exact schedule*
// rather than treating a different raw fingerprint as different trading hours.
// A single corrupted receipt or any real change of hours remains fail-closed.
function reconcileObservations(rows,symbol,date,asOf){
 if(!rows.length)return {date,etat:'absent'};
 const verified=rows.map(({receipt:row,receipt_sha256:sha256,observed_at,last_observed_at})=>{
  const observedAt=Number(observed_at),lastObservedAt=last_observed_at==null?observedAt:Number(last_observed_at);
  const meta=storedReceipt({date,row,sha256,observedAt,lastObservedAt},symbol,date,asOf);
  return meta?{sha256,row:canonical(row),...meta}:null;
 });
 const empreintes=rows.map(r=>r.receipt_sha256).sort();
 if(verified.some(x=>!x))return {date,etat:'non_verifie',empreintes};
 const semantic=x=>hash([x.row.provider,x.row.source,x.row.date,x.row.symbol,x.row.market,x.row.responseDate,x.row.windows]);
 const calendars=new Set(verified.map(semantic));
 if(calendars.size!==1)return {date,etat:'contradictoire',empreintes};
 verified.sort((a,b)=>b.lastObservedAt-a.lastObservedAt||a.sha256.localeCompare(b.sha256));
 const chosen=verified[0];
 return {date,etat:chosen.fresh?'archive':'perime',...chosen,
  ...(verified.length>1?{equivalentReceipts:verified.length,calendarSha256:semantic(chosen),equivalentReceiptSha256s:empreintes.slice(0,20)}:{})};
}
function repository(sql){
 if(!sql)throw Object.assign(Error('PostgreSQL requis pour l’archive des séances.'),{status:503});
 async function init(){
  await sql`create table if not exists deriv_research_session_observations (
   symbol text not null, utc_day text not null, receipt_sha256 text not null,
   receipt jsonb not null, observed_at bigint not null, primary key(symbol,utc_day,receipt_sha256)
  )`;
  // Existing receipts and hashes remain immutable. Refreshing the same exact
  // observation only advances its revalidation timestamp.
  await sql`alter table deriv_research_session_observations add column if not exists last_observed_at bigint`;
 }
 async function save(exact,{symbol,date,observedAt}){
  if(!SYMBOLS.has(symbol)||!Number.isSafeInteger(observedAt)||dateStart(date)+DAY>observedAt||
     !verifiedDay(exact,symbol,date))throw invalid('Séance Deriv exacte non attestée.');
  const row=canonical(exact),sha256=hash(row);
  await sql`insert into deriv_research_session_observations(symbol,utc_day,receipt_sha256,receipt,observed_at,last_observed_at)
   values(${symbol},${date},${sha256},${sql.json(row)},${observedAt},${observedAt})
   on conflict(symbol,utc_day,receipt_sha256) do update set last_observed_at=greatest(
    coalesce(deriv_research_session_observations.last_observed_at,deriv_research_session_observations.observed_at),excluded.last_observed_at)`;
  return sha256;
 }
 async function read(selected){
  const asOf=selected.asOf??Date.now();
  if(!SYMBOLS.has(selected.symbol)||!Array.isArray(selected.dates)||!selected.dates.length||selected.dates.length>MAX_DAYS||new Set(selected.dates).size!==selected.dates.length||selected.dates.some(date=>dateStart(date)+DAY>asOf))throw invalid('Périmètre de reçus clôturés invalide.');
  const seen=await sql`select utc_day,receipt_sha256,receipt,observed_at,last_observed_at from deriv_research_session_observations
   where symbol=${selected.symbol} and utc_day=any(${selected.dates}::text[]) order by utc_day,receipt_sha256`;
  return selected.dates.map(date=>{
   const rows=seen.filter(r=>r.utc_day===date);
   return reconcileObservations(rows,selected.symbol,date,asOf);
  });
 }
 return {init,save,read};
}

async function freshDay({repo,symbol,date,readDay=fetchDay,clock=Date.now}){
 const before=clock(),start=dateStart(date);
 if(!SYMBOLS.has(symbol)||start+DAY>before)throw invalid('Seuls les jours UTC terminés peuvent être archivés.');
 const read=async()=>{const days=await repo.read({symbol,dates:[date],asOf:clock()});return days?.length===1&&days[0].date===date?days[0]:null;};
 let day=await read();
 const usable=d=>d?.etat==='archive'&&storedReceipt(d,symbol,date,clock())?.fresh===true;
 if(usable(day))return {...day,...storedReceipt(day,symbol,date,clock())};
 if(!day||!['absent','perime'].includes(day.etat))throw Object.assign(invalid('Reçu de séance '+(day?.etat==='contradictoire'?'contradictoire':'non vérifié')+' : '+date+'.'),{code:day?.etat==='contradictoire'?'SESSION_RECEIPT_CONFLICT':'SESSION_RECEIPT_INVALID'});
 const row=await readDay({symbol,date});
 await repo.save(row,{date,symbol,observedAt:clock()});
 day=await read();
 if(!usable(day))throw Object.assign(invalid('Relecture du reçu de séance non confirmée : '+date+'.'),{code:day?.etat==='contradictoire'?'SESSION_RECEIPT_CONFLICT':'SESSION_RECEIPT_INVALID'});
 return {...day,...storedReceipt(day,symbol,date,clock())};
}
async function sync(selected,repo,{readDay=({symbol,date})=>fetchDay({symbol,date},{timeoutMs:6000}),clock=Date.now}={}){
 const failures=[],failureReasons={};
 const known=new Map((await repo.read({...selected,asOf:clock()})).map(d=>[d.date,d]));
 let attempts=0;
 // Pull sequentially, with a bounded number of new fetches per request.
 // Already fresh dates are reused; repeated sync advances pending dates.
 for(const date of selected.dates){
  const d=known.get(date);
  try{
   if(d?.etat==='archive'&&storedReceipt(d,selected.symbol,date,clock())?.fresh)continue;
   if(!d||!['absent','perime'].includes(d.etat))throw invalid('Reçu contradictoire ou non vérifié.');
   if(attempts>=MAX_SYNC_DAYS)throw invalid('En attente du prochain lot de synchronisation.');
   attempts++;
   await freshDay({repo,symbol:selected.symbol,date,readDay,clock});
  }catch(e){
   failures.push(date);failureReasons[date]=e?.message||'Erreur inconnue';
  }
 }
 Object.defineProperty(failures,'reasons',{value:failureReasons,enumerable:false});
 return failures;
}
// Shared exclusively by research routes; no qualification/admission change.
async function openForResearch(symbol,provider,{db=null,env=process.env}={}){
 if(provider!=='deriv'||!SYMBOLS.has(symbol))return null;
 const DB=db||require('../core/db');
 if(!DB.isPg()){
  // In production a disabled/uninitialized archive is a failed proof, not
  // permission to replace a possibly conflicting receipt with a direct call.
  if(env.NODE_ENV==='production'||env.DATABASE_URL)throw Object.assign(Error('PostgreSQL de séances indisponible.'),{status:503});
  return null;
 }
 const repo=repository(DB.client());await repo.init();return repo;
}
function inspect(selected,days,raw,{macroObservations=null}={}){
 const {symbol,provider,tf,start,end,step}=selected;
 if(!Array.isArray(raw)||raw.some(b=>b?.provider!==provider||b.closed!==true||b.t<start||b.t>=end))
  throw invalid('Archive OHLC hors de la source, de la période ou non clôturée.');
 let data;try{data=prepare(raw,{provider,step,now:end});}catch(e){throw invalid(e.message);}
 const {candles,horsGrille}=data;
 const index=new Map(candles.map(b=>[b.t,b]));
 if(!Array.isArray(days))throw invalid('Archive de séances illisible.');
 const receipts=new Map();
 for(const day of days)if(day?.date)receipts.set(day.date,receipts.has(day.date)?{etat:'contradictoire'}:day);
 const perDay=selected.dates.map(date=>{
  const receipt=receipts.get(date);
  const meta=storedReceipt(receipt,symbol,date,selected.asOf);
  const valid=receipt?.etat==='archive'&&meta?.fresh===true;
  const day={date,etat:valid?'archive':receipt?.etat==='archive'?(meta?'perime':'non_verifie'):receipt?.etat??'absent',
   ...(meta?{sha256:receipt.sha256,...meta,windows:receipt.row.windows,...(receipt.equivalentReceipts?{equivalentReceipts:receipt.equivalentReceipts,calendarSha256:receipt.calendarSha256,equivalentReceiptSha256s:receipt.equivalentReceiptSha256s}:{})}:
    Array.isArray(receipt?.empreintes)?{empreintes:receipt.empreintes}:{}),
   clotures:0,ouvertAttendu:0,absentesPendantOuverture:0,fermeturesConfirmees:0,
   absentesNonVerifiees:0,presentsHorsSeance:0,presentsBorneFermeture:0,presentsHorsSeanceDetails:[],horsSeanceDetailsOmis:0};
  const boundarySamples=[],otherSamples=[];
  const begin=dateStart(date);
  for(let t=begin;t<begin+DAY;t+=step){
   const exists=index.has(t);
   if(exists)day.clotures++;
   if(!valid){if(!exists)day.absentesNonVerifiees++;continue;}
   // A slot even partly open requires a real candle. Never mark the boundary
   // as closed merely because candle open precedes the venue's session open.
   const available=receipt.row.windows.some(w=>t<w.to&&t+step>w.from);
   if(available){day.ouvertAttendu++;if(!exists)day.absentesPendantOuverture++;}
   else if(exists){
    day.presentsHorsSeance++;
    const detail=Boundary.describe({symbol,provider,tf,step,candle:index.get(t),day});
    if(detail){
     const boundary=detail.sessionCloseUtc===t;if(boundary)day.presentsBorneFermeture++;
     const sample=boundary?boundarySamples:otherSamples;if(sample.length<4)sample.push(detail);
    }
   }
   else day.fermeturesConfirmees++;
  }
  day.presentsHorsSeanceDetails=[...boundarySamples,...otherSamples];
  day.horsSeanceDetailsOmis=day.presentsHorsSeance-day.presentsHorsSeanceDetails.length;
  return day;
 });
 const summary=Object.fromEntries(['clotures','ouvertAttendu','absentesPendantOuverture','fermeturesConfirmees',
  'absentesNonVerifiees','presentsHorsSeance','presentsBorneFermeture','horsSeanceDetailsOmis'].map(key=>[key,perDay.reduce((sum,row)=>sum+row[key],0)]));
 const sessionsCompletes=perDay.every(day=>day.etat==='archive');
 return {mode:'diagnostic_structurel_sessions',provider,symbol,tf,from:selected.from,to:selected.to,
  calendrier:'Deriv trading_times UTC, archivé après la séance',receiptVersion:RECEIPT_VERSION,receiptTtlMs:TTL_MS,asOf:selected.asOf,pointInTime:false,sessionsCompletes,horsGrille,
  couvertureVerifiee:sessionsCompletes&&horsGrille===0&&summary.ouvertAttendu>0&&summary.absentesPendantOuverture===0&&summary.presentsHorsSeance===0,
  historySha256:hash(candles),summary,perDay,boundaryDiagnostic:{endpoint:'/api/backtest/imported-research/market-sessions/boundary-evidence',method:'GET',tf:'1m',requiresFreshCalendar:true,requiresExactTimestampUtcMs:true,exemptsCoverage:false,qualification:false},macroPilot:MacroPilot.audit(selected,candles,perDay,hash),macroObservationAudit:MacroObservations.audit(selected,candles,perDay,macroObservations),macroPointInTime:false,qualification:false,publication:false,ordres:false};
}
module.exports={repository,reconcileObservations,scope,sync,inspect,hash,freshDay,openForResearch,SYMBOLS,MAX_DAYS,MAX_SYNC_DAYS,MAX_SLOTS,RECEIPT_VERSION,TTL_MS};
