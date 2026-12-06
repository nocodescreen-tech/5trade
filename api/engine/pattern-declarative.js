'use strict';

/** V1: comparaison bornée de métriques d'une bougie et de son ATR14.
 * Aucun script/regex/import, aucune exécution du texte ou des objets utilisateur.
 */
const METRICS=Object.freeze({
 bodyPct:{label:'Corps (% du range)',min:0,max:100},
 upperWickPct:{label:'Mèche haute (% du range)',min:0,max:100},
 lowerWickPct:{label:'Mèche basse (% du range)',min:0,max:100},
 closePct:{label:'Clôture (% depuis le bas)',min:0,max:100},
 rangeAtr:{label:'Range / ATR14',min:0,max:50}
});
const compare={gte:(a,b)=>a>=b,lte:(a,b)=>a<=b,gt:(a,b)=>a>b,lt:(a,b)=>a<b};
const OPS=Object.freeze({gte:'≥',lte:'≤',gt:'>',lt:'<'});

function validateSpec(raw) {
 if(!raw||raw.version!==1||!Array.isArray(raw.conditions)||!raw.conditions.length||raw.conditions.length>4)return null;
 const conditions=[];
 for(const c of raw.conditions) {
  if(!c||!Object.hasOwn(METRICS,c.metric)||!Object.hasOwn(OPS,c.op)||!Number.isFinite(c.value))return null;
  const m=METRICS[c.metric];
  if(c.value<m.min||c.value>m.max)return null;
  conditions.push({metric:c.metric,op:c.op,value:c.value});
 }
 return {version:1,conditions};
}

function evaluateDocument(doc,c,atr){
 const spec=doc?.enabled!==false&&validateSpec(doc?.declarative);
 if(!spec||!c||!Number.isFinite(atr)||atr<=0||typeof doc.id!=='string'||!/^pat_[a-z0-9-]{1,48}$/i.test(doc.id))return null;
 const range=c.h-c.l,max=Math.max(c.c,c.o),min=Math.min(c.c,c.o);
 if(!(range>0))return null;
 const values={
  bodyPct:100*(max-min)/range,upperWickPct:100*(c.h-max)/range,lowerWickPct:100*(min-c.l)/range,
  closePct:100*(c.c-c.l)/range,rangeAtr:range/atr
 };
 const conditions=spec.conditions.map(({metric,op,value})=>{
  const v=values[metric];
  return {nom:METRICS[metric].label,valeur:+v.toFixed(4),seuil:OPS[op]+' '+value,ok:compare[op](v,value),obligatoire:true};
 });
 const ok=conditions.every(x=>x.ok);
 return {id:doc.id,catalogueId:doc.id,nom:String(doc.name||'Motif personnalisé').slice(0,100),famille:'personnalise',
  sens:'neutre',directionDeclaree:doc.direction==='BUY'||doc.direction==='SELL'?doc.direction:'NEUTRAL',
  ok,force:0,forceNature:'non_notee',diagnosticOnly:true,autorisationExecution:false,conditions,
  preuves:conditions.map(x=>x.nom+' : '+x.valeur+' ('+x.seuil+')'),chiffres:values,
  raison:ok?'Conditions mesurées. Aucun sens ni niveau de transaction validé.':'Une ou plusieurs conditions mesurées ne sont pas remplies.'};
}

module.exports={METRICS,OPS,validateSpec,evaluateDocument};
