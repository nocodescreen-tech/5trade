'use strict';
const crypto=require('node:crypto');
const O=require('./orchestrateur-tf');
const Monitoring=require('./monitoring-profile');
const Sessions=require('./research-session-gaps');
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
async function prepare({candles,profiles,symbol,tf,provider,archive=null,market,quality,signals,fenetre=60,allowVerifiedClosures=false,rolePipeline=signals===require('../engine/signals')}){
  if(!symbol||!provider||!market.TF_MS[tf]||!Number.isInteger(fenetre)||fenetre<60||!Array.isArray(candles)||candles.length<=fenetre)
    throw error('Historique de base ou fournisseur insuffisant');
  const units=sourceUnits(profiles,tf);
  const lastClose=candles.at(-1).t+market.TF_MS[tf];
  const baseQuality=quality.analyserClotures(candles,{timeframe:tf,maintenant:lastClose,historique:true});
  if(lastClose>Date.now()||!baseQuality.ok)
    throw error('Historique de base non fiable : '+tf+' — '+(describe(baseQuality)||'clôture future'));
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
        const feed=await market.getCandles(symbol,unit,needed,provider);
        if(!feed||feed.offline||feed.source==='cache'||feed.provider!==provider)throw error('Historique MTF indisponible : '+unit,503);
        bars=feed.candles;
      }
      bars=O.cloturesA(bars,unit,lastClose);
      if(O.cloturesA(bars,unit,firstDecision).length<20)throw error('Couverture historique MTF insuffisante : '+unit);
      const q=quality.analyserClotures(bars,{timeframe:unit,maintenant:lastClose,historique:true});
      let receipts=[];
      if(!q.ok){
        const proof=allowVerifiedClosures?await Sessions.verify({market,symbol,provider,rows:bars,step:duration,quality:q}):{receipts:[]};
        receipts=proof.receipts;
        if(!Sessions.permit(bars,duration,q,receipts))
          throw error('Historique MTF non fiable : '+unit+' — '+describe(q)+(proof.reason?' ; '+proof.reason:''));
      }
      series[unit]={provider,candles:bars,...(receipts.length?{sessionClosureReceipts:receipts}:{})};
      dataMtf.push({timeframe:unit,count:bars.length,first:bars[0].t,last:bars.at(-1).t,
        sha256:crypto.createHash('sha256').update(JSON.stringify(bars)).digest('hex'),
        ...(receipts.length?{fermeturesConfirmees:receipts}:{})});
    }catch(e){
      if(required)throw e;
      dataMtf.push({timeframe:unit,optional:true,unavailable:true,reason:String(e.message).slice(0,160)});
    }
  }
  return {dataMtf,series,confluenceHistorique:createConfluence({tf,provider,symbol,series,quality,signals,rolePipeline})};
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
function createConfluence({tf,provider,symbol,series,quality,signals,rolePipeline=signals===require('../engine/signals')}){
  const entries=Object.entries(series||{}).map(([unit,feed])=>{
    const step=O.minutes(unit)*60000,bars=feed.candles;
    if(!Number.isFinite(step)||step<=0||!Array.isArray(bars)||bars.some((c,i)=>!c||c.closed!==true||!Number.isFinite(c.t)||(i>0&&c.t<=bars[i-1].t)))throw error('Historique MTF non chronologique : '+unit);
    return {unit,feed,step,bars};
  });
  return (base,at,ps)=>O.confluencesHistoriques(ps,{
    tf,at,provider,base,series:Object.fromEntries(entries.map(({unit,feed,step,bars})=>[unit,{...feed,candles:closedWindow(bars,step,at)}])),
    ...(rolePipeline?{symbol,signals}:{}),
    qualite:(bars,unit,time)=>{
      const q=quality.analyserClotures(bars,{timeframe:unit,maintenant:time});
      const receipts=series?.[unit]?.sessionClosureReceipts;
      return q.ok||(provider==='deriv'&&Array.isArray(receipts)&&receipts.every(r=>r.symbol===symbol)&&
        Sessions.permit(bars,O.minutes(unit)*60000,q,receipts));
    },
    detecter:(bars,unit,profil)=>signals.detect(bars,{symbol,timeframe:unit},{...profil,strict:true})
  });
}
module.exports={requiredUnits,prepare,createConfluence,closedWindow};
