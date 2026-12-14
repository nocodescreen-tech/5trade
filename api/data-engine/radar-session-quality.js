'use strict';

const { analyser, TF_MS, GRAVITE } = require('./quality');
const { symbolSchedule, disposition, sessionStatus } = require('../tools/radar-session-evidence');
const DAY=86400000, TTL=6*3600000, FAILED=120000, MAX_DAYS=5;
const utcDay=t=>new Date(t).toISOString().slice(0,10);
const exactScope=({symbol,requestedProvider,feed,tf}) =>
  symbol==='frxEURUSD' && requestedProvider==='deriv' && feed?.provider==='deriv' &&
  ['5m','15m'].includes(tf) && ['rest','live'].includes(feed?.source) && !feed.offline && !feed.proxy;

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

function createCalendarCache(ask,clock=Date.now) {
  const cache=new Map();
  return async day=>{
    const cached=cache.get(day),now=clock();
    if(cached&&cached.until>now)return cached.task;
    if(cache.size>=16)cache.delete(cache.keys().next().value);
    const entry={until:now+FAILED,task:null};
    entry.task=Promise.resolve().then(()=>ask(day)).then(reply=>{
      const exact=reply?.echo_req?.trading_times===day ? symbolSchedule(reply):null;
      if(exact){entry.until=clock()+TTL;return {day,...exact};}
      return {day,error:'Horaire Deriv exact non confirmé'};
    }).catch(()=>({day,error:'Horaire Deriv indisponible'}));
    cache.set(day,entry);
    return entry.task;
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

async function radarSessionQuality({market,symbol,requestedProvider,feed,tf,closes,now,clock=Date.now,mode,baseline,qualityOptions}) {
  if(!['shadow','1'].includes(mode)||!exactScope({symbol,requestedProvider,feed,tf}))return {quality:baseline};
  const critical=baseline.problemes.filter(p=>p.gravite===GRAVITE.critique);
  // A confirmed closure changes the human-facing reason, never eligibility.
  // Do not replace other independent failures with a closure label.
  if(mode==='1'&&critical.length===1&&critical[0].type==='peremption'){
    const entry=await calendarFor(market)(utcDay(now));
    if(sessionStatus(entry,clock())==='ferme'){
      return {quality:baseline,closedSession:true};
    }
    return {quality:baseline};
  }
  if(critical.length!==1||critical[0].type!=='trous'||closes.length<20)return {quality:baseline};
  const step=TF_MS[tf], days=gapDays(closes,step,now);
  if(!days.length)return {quality:baseline};
  const calendar=await Promise.all(days.map(calendarFor(market)));
  let evidence;
  try {evidence=disposition(closes,step,calendar,now);}
  catch {return {quality:baseline};}
  const proven=evidence.retained===0&&evidence.closedConfirmed>0&&evidence.closedConfirmed===baseline.mesures.manquantes;
  const updated=analyser(feed.candles,{...qualityOptions,maintenant:clock()});
  const current=updated.problemes.filter(p=>p.gravite===GRAVITE.critique);
  const apply=mode==='1'&&proven&&current.length===1&&current[0].type==='trous';
  const details={...evidence,status:!proven?'non_confirme':apply?'applique':'observation'};
  if(!apply)return {quality:updated,details};
  // All raw gaps, on the same unmodified candles, are accounted for. Keep
  // every other check (in particular freshness) and all warnings.
  const problemes=updated.problemes.filter(p=>p.type!=='trous');
  const avertissements=problemes.length;
  const score=Math.round((1-Math.min(0.35,avertissements*0.08))*100)/100;
  return {quality:{...updated,ok:true,critiques:0,avertissements,score,problemes,
    mesures:{...updated.mesures,trous:0,manquantes:0,fermeturesConfirmees:evidence.closedConfirmed}},details};
}

// The caller submits only the bounded history it intends to evaluate.
async function verifiedClosedGaps({market,symbol,requestedProvider,feed,tf,rows,now,mode}) {
  if(mode!=='1'||!exactScope({symbol,requestedProvider,feed,tf}))return null;
  const step=TF_MS[tf],days=gapDays(rows,step,now);
  if(!days.length)return null;
  try {
    const evidence=disposition(rows,step,await Promise.all(days.map(calendarFor(market))),now);
    return evidence.aligned===rows.length&&evidence.retained===0&&evidence.closedConfirmed>0&&
      evidence.missing===evidence.closedConfirmed ? evidence : null;
  } catch {return null;}
}

module.exports={radarSessionQuality,createCalendarCache,gapDays,verifiedClosedGaps};
