'use strict';
const crypto=require('node:crypto');
const OHLCV=require('../data-engine/ohlcv-proof');
const O=require('./orchestrateur-tf');
const Monitoring=require('./monitoring-profile');
const Sessions=require('./research-session-gaps');
async function fetchResearchSeries(market,symbol,tf,count,provider){
  return typeof market.getResearchCandles==='function'?market.getResearchCandles(symbol,tf,count,provider):market.getCandles(symbol,tf,count,provider);
}
const describe=q=>q.problemes.filter(p=>p.gravite==='critique').map(p=>p.detail).join(' ; ');
const error=(message,code=422)=>Object.assign(new Error(message),{code});
function sourceUnits(profiles,tf){
  if(!Array.isArray(profiles)||!profiles.length||profiles.length>4)throw error('1 à 4 profils exécutables requis');
  const units=new Map();
  for(const p of profiles){
    const contract=O.contratParcours({timeframes:p.timeframesDeclares??p.timeframes},tf);
    if(!Monitoring.executable(p)||!p.id||contract.erreur)throw error('Contrat MTF incompatible ou incomplet : '+p.id+(contract.erreur?' ('+contract.erreur+')':''));
    for(const {tf:raw,role} of contract.unites){
      const unit=O.tfCanonique(raw);
      if(unit!==tf){
        const required=!O.isOptionalRole(role)||units.get(unit)?.required===true;
        units.set(unit,{unit,required});
      }
    }
  }
  return [...units.values()];
}
function requiredUnits(profiles,tf){return sourceUnits(profiles,tf).filter(unit=>unit.required).map(x=>x.unit);}
async function prepare({candles,profiles,symbol,tf,provider,archive=null,market,quality,signals,fenetre=60,allowVerifiedClosures=false,fetchSeries=null,calendar=new Map(),repairEvidence={},sessionArchive=null,rolePipeline=signals===require('../engine/signals')}){
  if(!symbol||!provider||!market.TF_MS[tf]||!Number.isInteger(fenetre)||fenetre<60||!Array.isArray(candles)||candles.length<=fenetre)
    throw error('Historique de base ou fournisseur insuffisant');
  const units=sourceUnits(profiles,tf);
  const lastClose=candles.at(-1).t+market.TF_MS[tf];
  const baseQuality=quality.analyserClotures(candles,{timeframe:tf,maintenant:lastClose,historique:true});
  async function checked(bars,unit,q,kind,requested){
    const duration=market.TF_MS[unit];
    const proof=allowVerifiedClosures?await Sessions.inspect({market,symbol,provider,rows:bars,step:duration,quality:q,calendar,sessionArchive}):{receipts:[]};
    const aligned=!allowVerifiedClosures||!['deriv','binance'].includes(provider)||bars.every(b=>b.t%duration===0);
    const tailCovered=unit===tf||!allowVerifiedClosures||lastClose-(bars.at(-1)?.t+duration)<duration;
    const ok=aligned&&tailCovered&&Sessions.permit(bars,duration,q,proof.receipts,{strict:allowVerifiedClosures,symbol});
    const meta={timeframe:unit,requested,count:bars.length,first:bars[0]?.t,last:bars.at(-1)?.t,
      sha256:crypto.createHash('sha256').update(JSON.stringify(bars)).digest('hex'),
      ohlcvProof:OHLCV.fingerprint(bars,{symbol,provider,tf:unit,asOf:lastClose}),
      ...(allowVerifiedClosures?{fermeturesConfirmees:proof.receipts,trousReels:proof.trousReels,trousNonVerifies:proof.trousNonVerifies,
        segmentsRepares:repairEvidence[unit]||[],etatSynchronisation:ok?'verifie':'incomplet'}:{})};
    if(!ok||lastClose>Date.now())throw Object.assign(error(kind+' non fiable : '+unit+' — '+(describe(q)||proof.reason||(!aligned?'horodatage UTC hors grille':!tailCovered?'couverture de fin insuffisante':'clôture future'))+(describe(q)&&proof.reason?' ; '+proof.reason:'')),{historyQuality:meta});
    return {meta,receipts:proof.receipts};
  }
  const base=await checked(candles,tf,baseQuality,'Historique de base',candles.length);
  const firstDecision=candles[fenetre-1].t+market.TF_MS[tf];
  const series=Object.create(null),dataMtf=[];
  for(const {unit,required} of units){
    try{
      const duration=market.TF_MS[unit];
      if(!duration)throw error('Unité non supportée : '+unit);
      const needed=Math.ceil((lastClose-candles[0].t)/duration)+300;
      if(needed>(archive?50000:10000))throw error('Couverture MTF trop large : '+unit);
      let bars;
      if(archive)bars=await archive.read(symbol,unit,provider,{limite:needed,jusqua:lastClose-duration});
      else{
        const feed=await (fetchSeries?fetchSeries(symbol,unit,needed,provider):market.getCandles(symbol,unit,needed,provider));
        if(!feed||feed.offline||feed.source==='cache'||feed.provider!==provider)throw error('Historique MTF indisponible : '+unit,503);
        bars=feed.candles;
      }
      bars=O.cloturesA(bars,unit,lastClose);
      if(O.cloturesA(bars,unit,firstDecision).length<20)throw error('Couverture historique MTF insuffisante : '+unit);
      const q=quality.analyserClotures(bars,{timeframe:unit,maintenant:lastClose,historique:true});
      const {meta,receipts}=await checked(bars,unit,q,'Historique MTF',needed);
      series[unit]={provider,candles:bars,...(allowVerifiedClosures?{sessionClosureReceipts:receipts,strictSessionCoverage:true}:{})};
      dataMtf.push(meta);
    }catch(e){
      if(required)throw e;
      dataMtf.push({...e.historyQuality,timeframe:unit,optional:true,unavailable:true,reason:String(e.message).slice(0,160)});
    }
  }
  return {dataBase:base.meta,dataMtf,series,baseReceipts:allowVerifiedClosures?base.receipts:undefined,confluenceHistorique:createConfluence({tf,provider,symbol,series,baseReceipts:allowVerifiedClosures?base.receipts:undefined,quality,signals,rolePipeline})};
}
// Validated archives are strictly chronological. Limit each lookup to the
// exact same last 300 closed bars consumed by the historical orchestrator.
function closedWindow(bars,step,at,limit=300){
  let lo=0,hi=bars.length;
  while(lo<hi){
    const mid=lo+Math.floor((hi-lo)/2);
    if(bars[mid].t+step<=at)lo=mid+1;else hi=mid;
  }
  return bars.slice(Math.max(0,lo-limit),lo);
}
function createConfluence({tf,provider,symbol,series,baseReceipts,quality,signals,rolePipeline=signals===require('../engine/signals')}){
  const entries=Object.entries(series||{}).map(([unit,feed])=>{
    const step=O.minutes(unit)*60000,bars=feed.candles;
    if(!Number.isFinite(step)||step<=0||!Array.isArray(bars)||bars.some((c,i)=>!c||c.closed!==true||!Number.isFinite(c.t)||(i>0&&c.t<=bars[i-1].t)))throw error('Historique MTF non chronologique : '+unit);
    return {unit,feed,step,bars};
  });
  const qualityCache=new Map();
  const etapeCache=new Map();
  const stepOf=Object.fromEntries(entries.map(e=>[e.unit,e.step]));
  return (base,at,ps)=>O.confluencesHistoriques(ps,{
    tf,at,provider,base,series:Object.fromEntries(entries.map(({unit,feed,step,bars})=>[unit,{...feed,candles:closedWindow(bars,step,at)}])),
    ...(rolePipeline?{symbol,signals}:{}),
    etapeCache,
    qualite:(bars,unit,time)=>{
      const unitStep=stepOf[unit];
      const cacheKey=unit!==tf&&unitStep&&bars.length?`${unit}|${bars[0].t}|${bars.at(-1).t}|${bars.length}|${Math.floor((time-bars.at(-1).t)/unitStep)}`:null;
      if(cacheKey&&qualityCache.has(cacheKey))return qualityCache.get(cacheKey);
      const q=quality.analyserClotures(bars,{timeframe:unit,maintenant:time});
      const receipts=unit===tf?baseReceipts:series?.[unit]?.sessionClosureReceipts;
      const strict=unit===tf?Array.isArray(baseReceipts):series?.[unit]?.strictSessionCoverage===true;
      const ok=strict?Array.isArray(receipts)&&receipts.every(r=>r.symbol===symbol)&&Sessions.permit(bars,O.minutes(unit)*60000,q,receipts,{strict:true,symbol}):
        q.ok||(provider==='deriv'&&Array.isArray(receipts)&&receipts.every(r=>r.symbol===symbol)&&Sessions.permit(bars,O.minutes(unit)*60000,q,receipts));
      const critical=q.problemes.filter(p=>p.gravite==='critique');
      const nonVolatility=q.problemes.filter(p=>p.type!=='amplitude');
      const withoutRange={...q,problemes:nonVolatility,ok:!nonVolatility.some(p=>p.gravite==='critique')};
      const volatilityBlocked=strict&&!ok&&critical.some(p=>p.type==='amplitude')&&
        critical.every(p=>['amplitude','trous'].includes(p.type))&&Array.isArray(receipts)&&receipts.every(r=>r.symbol===symbol)&&
        Sessions.permit(bars,O.minutes(unit)*60000,withoutRange,receipts,{strict:true,symbol});
      const res={ok,volatilityBlocked,reason:ok?null:(describe(q)||q.problemes.filter(p=>p.type==='trous').map(p=>p.detail).join(' ; ')||'Couverture de fermeture non attestée')};
      if(cacheKey)qualityCache.set(cacheKey,res);
      return res;
    },
    detecter:(bars,unit,profil)=>signals.detect(bars,{symbol,timeframe:unit},{...profil,strict:true})
  });
}
module.exports={requiredUnits,prepare,createConfluence,closedWindow,fetchResearchSeries};
