'use strict';

const {createHash}=require('node:crypto');
const { analyser, TF_MS, GRAVITE } = require('./quality');
const { symbolSchedule, disposition, sessionStatus, dayIntervals } = require('../tools/radar-session-evidence');
const DAY=86400000, TTL=6*3600000, FAILED=120000, MAX_DAYS=5;
const exactProofs=new WeakMap();
const utcDay=t=>new Date(t).toISOString().slice(0,10);
// Contract allowlist: Deriv spot metals and FX only; no synthetic, index, proxy
// or alternative provider inherits a schedule from another instrument.
const RADAR_SESSION_SYMBOLS=new Set([
  'frxXAUUSD','frxXAGUSD','frxXPTUSD','frxXPDUSD',
  'frxEURUSD','frxGBPUSD','frxUSDJPY','frxUSDCHF','frxUSDCAD','frxAUDUSD','frxNZDUSD',
  'frxEURGBP','frxEURJPY','frxGBPJPY','frxEURCHF','frxAUDJPY','frxGBPCHF'
]);
const trustedScope=({symbol,requestedProvider,feed,tf}) =>
  requestedProvider==='deriv' && feed?.provider==='deriv' &&
  Object.hasOwn(TF_MS,tf) && ['rest','live'].includes(feed?.source) && !feed.offline && !feed.proxy &&
  Array.isArray(feed.candles) && !feed.candles.some(b=>b?.provider&&b.provider!=='deriv');
// The existing exception for historical gaps remains strictly M5/M15.
const exactScope=args=>['5m','15m'].includes(args.tf)&&trustedScope(args);

function gapDays(rows,step,now) {
  const aligned=rows.filter(b=>b?.closed===true&&Number.isSafeInteger(b.t)&&b.t>0&&b.t%step===0&&b.t+step<=now);
  const dates=new Set();
  for(let i=1;i<aligned.length;i++){
    const from=aligned[i-1].t+step,to=aligned[i].t;
    if(from>=to)continue;
    if(to-from>MAX_DAYS*DAY)return [];
    for(let t=Math.floor(from/DAY)*DAY;t<to;t+=DAY){
      dates.add(utcDay(t));
      if(dates.size>MAX_DAYS)return [];
    }
  }
  return [...dates];
}

const dayIntervalsTrusted=(entry,day)=>/^\d{4}-\d\d-\d\d$/.test(day)&&
  Number.isFinite(Date.parse(day+'T00:00:00Z'))&&dayIntervals(entry,Date.parse(day+'T00:00:00Z'))!==null;

function createCalendarCache(ask,clock=Date.now) {
  const cache=new Map();
  return async (day,symbol='frxEURUSD')=>{
    let entry=cache.get(day);
    if(!entry||entry.until<=clock()){
      if(cache.size>=16)cache.delete(cache.keys().next().value);
      entry={until:clock()+FAILED,task:null,bySymbol:new Map()};
      entry.task=Promise.resolve().then(()=>ask(day)).then(reply=>{
        if(reply?.echo_req?.trading_times!==day||!Array.isArray(reply?.trading_times?.markets))return null;
        entry.observedAt=clock();return reply;
      }).catch(()=>null);
      // Cache the single dated provider response, but require exact independent
      // evidence for each symbol. An invalid response retains the short TTL.
      cache.set(day,entry);
    }
    const reply=await entry.task;
    if(!entry.bySymbol.has(symbol)){
      const exact=reply?symbolSchedule(reply,symbol):null;
      if(exact&&dayIntervalsTrusted(exact,day)){
        entry.until=clock()+TTL;
        entry.bySymbol.set(symbol,{day,...exact,observedAt:entry.observedAt});
      }else{
        entry.bySymbol.set(symbol,{day,error:'Horaire Deriv exact non confirmé'});
      }
    }
    return entry.bySymbol.get(symbol);
  };
}

let currentMarket, cachedCalendar;
function calendarFor(market) {
  if(market===currentMarket)return cachedCalendar;
  currentMarket=market;
  cachedCalendar=createCalendarCache(day=>{
    const provider=market?.providerById?.('deriv');
    if(provider?.id!=='deriv'||typeof provider._askOnce!=='function')throw Error('Source non vérifiée');
    return provider._askOnce({trading_times:day,req_id:913},'trading_times',2500);
  });
  return cachedCalendar;
}

async function radarSessionQuality({market,symbol,requestedProvider,feed,tf,closes,now,clock=Date.now,mode,broaderMode='1',baseline,qualityOptions}) {
  if(symbol!=='frxEURUSD')mode=mode==='1'?broaderMode:mode;
  if(!RADAR_SESSION_SYMBOLS.has(symbol)||!['shadow','1'].includes(mode)||!trustedScope({symbol,requestedProvider,feed,tf}))return {quality:baseline};
  const critical=baseline.problemes.filter(p=>p.gravite===GRAVITE.critique);
  // A confirmed closure changes the human-facing reason, never eligibility.
  // Do not replace other independent failures with a closure label.
  if(mode==='1'&&critical.length===1&&critical[0].type==='peremption'){
    const entry=await calendarFor(market)(utcDay(now),symbol);
    const checkedAt=clock();
    if(sessionStatus(entry,checkedAt)==='ferme'){
      const exact={provider:'deriv',source:'trading_times',symbol,day:entry.day,times:entry.times,trading_days:entry.trading_days,events:entry.events};
      const calendarSha256=createHash('sha256').update(JSON.stringify(exact)).digest('hex');
      return {quality:baseline,closedSession:true,closedSessionEvidence:{provider:'deriv',source:'trading_times',symbol,tf,day:entry.day,calendarSha256,observedAt:entry.observedAt,checkedAt,status:'ferme',qualificationAutorisee:false}};
    }
    return {quality:baseline};
  }
  if(!exactScope({symbol,requestedProvider,feed,tf})||critical.length!==1||critical[0].type!=='trous'||closes.length<20)return {quality:baseline};
  const step=TF_MS[tf], days=gapDays(closes,step,now);
  if(!days.length)return {quality:baseline};
  const calendar=await Promise.all(days.map(day=>calendarFor(market)(day,symbol)));
  let evidence;
  try {evidence=disposition(closes,step,calendar,now);}
  catch {return {quality:baseline};}
  const proven=evidence.retained===0&&evidence.closedConfirmed>0&&evidence.closedConfirmed===baseline.mesures.manquantes;
  const updated=analyser(feed.candles,{...qualityOptions,maintenant:clock()});
  const current=updated.problemes.filter(p=>p.gravite===GRAVITE.critique);
  const apply=mode==='1'&&proven&&current.length===1&&current[0].type==='trous';
  const details={...evidence,symbol,provider:requestedProvider,status:!proven?'non_confirme':apply?'applique':'observation'};
  if(!apply)return {quality:updated,details};
  const proof=Object.freeze({});
  exactProofs.set(proof,{rows:closes,symbol,provider:requestedProvider,tf,confirmed:evidence.closedConfirmed});
  return {quality:applyRadarClosure(updated,proof,{rows:closes,symbol,provider:requestedProvider,tf}),details,proof};
}

// A diagnostic JSON object is not a proof. Only a calendar-verified token
// for the same live array, contract and timeframe can clear this one refusal.
function applyRadarClosure(quality,proof,{rows,symbol,provider,tf}){
  const receipt=exactProofs.get(proof);
  if(!receipt||receipt.rows!==rows||receipt.symbol!==symbol||receipt.provider!==provider||receipt.tf!==tf||
      receipt.confirmed!==quality.mesures.manquantes)return quality;
  const critical=quality.problemes.filter(p=>p.gravite===GRAVITE.critique);
  if(critical.length!==1||critical[0].type!=='trous')return quality;
  const problemes=quality.problemes.filter(p=>p.type!=='trous');
  const avertissements=problemes.length;
  const score=Math.round((1-Math.min(0.35,avertissements*0.08))*100)/100;
  return {...quality,ok:true,critiques:0,avertissements,score,problemes,
    mesures:{...quality.mesures,trous:0,manquantes:0,fermeturesConfirmees:receipt.confirmed}};
}

// The caller submits only the bounded history it intends to evaluate.
async function verifiedClosedGaps({market,symbol,requestedProvider,feed,tf,rows,now,mode}) {
  if(symbol!=='frxEURUSD'||mode!=='1'||!exactScope({symbol,requestedProvider,feed,tf}))return null;
  const step=TF_MS[tf],days=gapDays(rows,step,now);
  if(!days.length)return null;
  try {
    const evidence=disposition(rows,step,await Promise.all(days.map(day=>calendarFor(market)(day,symbol))),now);
    return evidence.aligned===rows.length&&evidence.retained===0&&evidence.closedConfirmed>0&&
      evidence.missing===evidence.closedConfirmed ? evidence : null;
  } catch {return null;}
}

module.exports={radarSessionQuality,applyRadarClosure,createCalendarCache,gapDays,verifiedClosedGaps};
