'use strict';
const Moteurs=require('./index');
const {classifier}=require('../market-intelligence/instrument-classifier');
const Qualite=require('../data-engine/quality');
const TF_MS=Qualite.TF_MS||require('../sources/market').TF_MS;
const crypto=require('node:crypto');
function build(candles,meta,{macro=null,now=Date.now(),historical=false,goldMacro=null}={}){
 const info=classifier(meta.symbol,meta),tf=meta.timeframe,step=TF_MS[tf];
 const refus=[];
 const rows=Array.isArray(candles)?candles:[];
 if(!info.reconnu)refus.push('Instrument non reconnu');
 if(!step||!Number.isFinite(now)||rows.some(c=>!c||c.closed===false||!Number.isFinite(c.t)||c.t+step>now))refus.push('Bougie non clôturée ou horodatage invalide');
 const quality=Qualite.analyser(rows,{timeframe:tf,maintenant:now,historique:historical});
 if(!quality.ok)refus.push('Qualité des cotations insuffisante');
 if(rows.some((c,i)=>!c||![c.t,c.o,c.h,c.l,c.c].every(Number.isFinite)||c.l<=0||c.h<Math.max(c.o,c.c,c.l)||c.l>Math.min(c.o,c.c)||(i>0&&c.t<=rows[i-1].t)))refus.push('OHLC ou ordre chronologique invalide');
 const diagnostic=Moteurs.analyser(info.classe,rows.map(c=>c?.c),{...meta,candles:rows,now,live:!historical,macro,goldMacro});
 if(diagnostic?.convient===false)refus.push(...(diagnostic.refus||[]));
 if(!historical&&macro?.applicable===true&&(!macro.verifie||macro.bloque||macro.ok===false))refus.push(macro.detail||'Calendrier non vérifié');
 return {ok:refus.length===0,instrument:info,provider:meta.provider||null,timeframe:tf,at:now,quality,diagnostic,macro,refus:[...new Set(refus)],calibre:false,directionPredictive:false,hash:crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex')};
}
async function collect(candles,meta,{calendar,now=Date.now(),goldMacro=null}={}){
 let macro=null;
 if(calendar){
  try{macro=await calendar(meta.symbol,{strict:true});}
  catch{macro={applicable:true,verifie:false,bloque:true,ok:false,detail:'Calendrier indisponible'};}
 }
 return build(candles,meta,{macro,now,goldMacro});
}
module.exports={build,collect};
