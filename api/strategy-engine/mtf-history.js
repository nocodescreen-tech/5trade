'use strict';
const crypto=require('node:crypto');
const O=require('./orchestrateur-tf');
const Monitoring=require('./monitoring-profile');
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
async function prepare({candles,profiles,symbol,tf,provider,archive=null,market,quality,signals,fenetre=60,rolePipeline=signals===require('../engine/signals')}){
  if(!symbol||!provider||!market.TF_MS[tf]||!Number.isInteger(fenetre)||fenetre<60||!Array.isArray(candles)||candles.length<=fenetre)
    throw error('Historique de base ou fournisseur insuffisant');
  const units=sourceUnits(profiles,tf);
  const lastClose=candles.at(-1).t+market.TF_MS[tf];
  if(lastClose>Date.now()||!quality.analyserClotures(candles,{timeframe:tf,maintenant:lastClose,historique:true}).ok)
    throw error('Historique de base non fiable');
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
      if(!quality.analyserClotures(bars,{timeframe:unit,maintenant:lastClose,historique:true}).ok)throw error('Historique MTF non fiable : '+unit);
      series[unit]={provider,candles:bars};
      dataMtf.push({timeframe:unit,count:bars.length,first:bars[0].t,last:bars.at(-1).t,
        sha256:crypto.createHash('sha256').update(JSON.stringify(bars)).digest('hex')});
    }catch(e){
      if(required)throw e;
      dataMtf.push({timeframe:unit,optional:true,unavailable:true,reason:String(e.message).slice(0,160)});
    }
  }
  return {dataMtf,series,confluenceHistorique:createConfluence({tf,provider,symbol,series,quality,signals,rolePipeline})};
}
function createConfluence({tf,provider,symbol,series,quality,signals,rolePipeline=signals===require('../engine/signals')}){
  return (base,at,ps)=>O.confluencesHistoriques(ps,{
    tf,at,provider,base,series,
    ...(rolePipeline?{symbol,signals}:{}),
    qualite:(bars,unit,time)=>quality.analyserClotures(bars,{timeframe:unit,maintenant:time}).ok,
    detecter:(bars,unit,profil)=>signals.detect(bars,{symbol,timeframe:unit},{...profil,strict:true})
  });
}
module.exports={requiredUnits,prepare,createConfluence};
