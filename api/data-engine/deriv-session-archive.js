'use strict';
const {createHash}=require('node:crypto');
const {attestGap, fetchDay}=require('../sources/deriv-historical-sessions');
const {prepare}=require('./research-candles');
const MacroPilot=require('./deriv-macro-pilot');
const DAY=86_400_000;
const MAX_DAYS=7;
const UNITS={'5m':300_000,'15m':900_000};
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
 if(provider!=='deriv'||!SYMBOLS.has(symbol)||!Object.hasOwn(UNITS,tf))throw invalid('Diagnostic réservé à Deriv EUR/USD ou XAU/USD en M5/M15.');
 const start=dateStart(from),end=dateStart(to);
 if(start>=end||end-start>MAX_DAYS*DAY||end>Math.floor(now/DAY)*DAY)throw invalid('Sélectionne de 1 à 7 jours UTC terminés ; la date de fin est exclue.');
 return {provider,symbol,tf,from,to,start,end,step:UNITS[tf],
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
function repository(sql){
 if(!sql)throw Object.assign(Error('PostgreSQL requis pour l’archive des séances.'),{status:503});
 async function init(){
  await sql`create table if not exists deriv_research_session_observations (
   symbol text not null, utc_day text not null, receipt_sha256 text not null,
   receipt jsonb not null, observed_at bigint not null, primary key(symbol,utc_day,receipt_sha256)
  )`;
 }
 async function save(exact,{symbol,date,observedAt}){
  if(!SYMBOLS.has(symbol)||!Number.isSafeInteger(observedAt)||dateStart(date)+DAY>observedAt||
     !verifiedDay(exact,symbol,date))throw invalid('Séance Deriv exacte non attestée.');
  const row=canonical(exact),sha256=hash(row);
  await sql`insert into deriv_research_session_observations(symbol,utc_day,receipt_sha256,receipt,observed_at)
   values(${symbol},${date},${sha256},${sql.json(row)},${observedAt}) on conflict do nothing`;
  return sha256;
 }
 async function read(selected){
  const seen=await sql`select utc_day,receipt_sha256,receipt,observed_at from deriv_research_session_observations
   where symbol=${selected.symbol} and utc_day=any(${selected.dates}::text[]) order by utc_day,receipt_sha256`;
  return selected.dates.map(date=>{
   const rows=seen.filter(r=>r.utc_day===date);
   if(!rows.length)return {date,etat:'absent'};
   if(rows.length!==1)return {date,etat:'contradictoire',empreintes:rows.map(r=>r.receipt_sha256)};
   const {receipt:row,receipt_sha256:sha256,observed_at}=rows[0];
   const observedAt=Number(observed_at);
   if(!Number.isSafeInteger(observedAt)||observedAt<dateStart(date)+DAY||!verifiedDay(row,selected.symbol,date)||
      hash(canonical(row))!==sha256)return {date,etat:'non_verifie'};
   return {date,etat:'archive',sha256,observedAt,row:canonical(row)};
  });
 }
 return {init,save,read};
}

async function sync(selected,repo,{readDay=fetchDay,clock=Date.now}={}){
 const failures=[];
 const failureReasons={};
 // Pull sequentially, so two instrument histories never cause a socket fan-out.
 for(const date of selected.dates){
  try{
   const row=await readDay({symbol:selected.symbol,date});
   await repo.save(row,{date,symbol:selected.symbol,observedAt:clock()});
  }catch(e){
   failures.push(date);
   failureReasons[date]=e?.message||'Erreur inconnue';
  }
 }
 Object.defineProperty(failures,'reasons',{value:failureReasons,enumerable:false});
 return failures;
}
function inspect(selected,days,raw){
 const {symbol,provider,tf,start,end,step}=selected;
 if(!Array.isArray(raw)||raw.some(b=>b?.provider!==provider||b.closed!==true||b.t<start||b.t>=end))
  throw invalid('Archive OHLC hors de la source, de la période ou non clôturée.');
 let data;try{data=prepare(raw,{provider,step,now:end});}catch(e){throw invalid(e.message);}
 const {candles,horsGrille}=data;
 const index=new Set(candles.map(b=>b.t));
 if(!Array.isArray(days))throw invalid('Archive de séances illisible.');
 const receipts=new Map();
 for(const day of days)if(day?.date)receipts.set(day.date,receipts.has(day.date)?{etat:'contradictoire'}:day);
 const perDay=selected.dates.map(date=>{
  const receipt=receipts.get(date);
  const valid=receipt?.etat==='archive'&&verifiedDay(receipt.row,symbol,date)&&hash(canonical(receipt.row))===receipt.sha256;
  const day={date,etat:valid?'archive':receipt?.etat==='archive'?'non_verifie':receipt?.etat??'absent',
   ...(valid?{sha256:receipt.sha256,observedAt:receipt.observedAt,windows:receipt.row.windows}:
    Array.isArray(receipt?.empreintes)?{empreintes:receipt.empreintes}:{}),
   clotures:0,ouvertAttendu:0,absentesPendantOuverture:0,fermeturesConfirmees:0,
   absentesNonVerifiees:0,presentsHorsSeance:0};
  const begin=dateStart(date);
  for(let t=begin;t<begin+DAY;t+=step){
   const exists=index.has(t);
   if(exists)day.clotures++;
   if(!valid){if(!exists)day.absentesNonVerifiees++;continue;}
   // A slot even partly open requires a real candle. Never mark the boundary
   // as closed merely because candle open precedes the venue's session open.
   const available=receipt.row.windows.some(w=>t<w.to&&t+step>w.from);
   if(available){day.ouvertAttendu++;if(!exists)day.absentesPendantOuverture++;}
   else if(exists)day.presentsHorsSeance++;
   else day.fermeturesConfirmees++;
  }
  return day;
 });
 const summary=Object.fromEntries(['clotures','ouvertAttendu','absentesPendantOuverture','fermeturesConfirmees',
  'absentesNonVerifiees','presentsHorsSeance'].map(key=>[key,perDay.reduce((sum,row)=>sum+row[key],0)]));
 const sessionsCompletes=perDay.every(day=>day.etat==='archive');
 return {mode:'diagnostic_structurel_sessions',provider,symbol,tf,from:selected.from,to:selected.to,
  calendrier:'Deriv trading_times UTC, archivé après la séance',sessionsCompletes,horsGrille,
  couvertureVerifiee:sessionsCompletes&&summary.ouvertAttendu>0&&summary.absentesPendantOuverture===0&&summary.presentsHorsSeance===0,
  historySha256:hash(candles),summary,perDay,macroPilot:MacroPilot.audit(selected,candles,perDay,hash),macroPointInTime:false,qualification:false,publication:false,ordres:false};
}
module.exports={repository,scope,sync,inspect,hash};
