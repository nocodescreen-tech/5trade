'use strict';

const Ob=require('./ob-five-stars');
const Structure=require('./structure');
const UT=Object.freeze({H4:14400000,H1:3600000,M15:900000,M5:300000});
const CONFIG=Object.freeze({H4:'biais',H1:'zone',M15:'structure',M5:'rejet et EMA',
  ema:[20,50],ratioMin:3,risqueSimulePct:0.5,breakeven:'variante 1R',confirmationCloturee:true});
const META=Object.freeze({mode:'recherche_paper',publishable:false,ordersExecuted:false,configuration:CONFIG});
function valid(x){return x?.closed===true&&Number.isFinite(x.t)&&[x.o,x.h,x.l,x.c].every(n=>Number.isFinite(n)&&n>0)&&
 x.l<=Math.min(x.o,x.c)&&x.h>=Math.max(x.o,x.c)&&x.h>=x.l;}
function clos(bars,step,at){
 const out=(Array.isArray(bars)?bars:[]).filter(b=>b?.closed===true&&Number.isFinite(b.t)&&b.t+step<=at);
 return out.every((x,i)=>valid(x)&&(!i||x.t>out[i-1].t))?out:[];
}
function ema(values,p){
 if(values.length<p)return null;
 const a=2/(p+1);
 return values.slice(p).reduce((m,x)=>m+a*(x-m),values.slice(0,p).reduce((n,x)=>n+x,0)/p);
}
const intersects=(b,z)=>b.l<=z.high&&b.h>=z.low;
const side=(d)=>d==='haussier'?1:-1;
// Explicit research convention: the first M5 touch must itself close away
// from the OB in the direction of the bias. Changing this rule is a new test.
function rejet(b,z,d){
 return intersects(b,z) && (d>0? b.c>z.high&&b.c>b.o&&b.l<Math.min(b.o,b.c)
   :b.c<z.low&&b.c<b.o&&b.h>Math.max(b.o,b.c));
}
function qualificationContact(candidats,bar,dir){
 const contacts=candidats.filter(z=>intersects(bar,z.zone));
 const compatibles=contacts.filter(z=>side(z.direction)===dir);
 const fraiches=compatibles.filter(z=>z.etat==='fresh');
 const zone=fraiches.find(z=>z.etoiles===5);
 const motif=zone?null:!contacts.length?'pas_de_contact':!compatibles.length?'sens_oppose':
    !fraiches.length?'pas_de_zone_fraiche':'note_inferieure_a_cinq';
 return {zone,contacts,motif};
}
const CONTACT_REASONS={
 pas_de_contact:'Aucune zone H1 touchée par la dernière clôture M5.',
 sens_oppose:'Zone H1 touchée, mais son sens est opposé au biais H4.',
 pas_de_zone_fraiche:'Zone H1 compatible touchée, mais elle n’est plus fraîche.',
 note_inferieure_a_cinq:'Zone H1 fraîche et compatible touchée, mais elle n’atteint pas cinq étoiles.'
};
function prochaineLiquidite(c,dir,entry){
 const pivots=Structure.swings(c,2).filter(p=>p.type===(dir>0?'high':'low')&&
  dir*(p.price-entry)>0&&!c.slice(p.i+3).some(x=>dir>0?x.h>=p.price:x.l<=p.price));
 return pivots.sort((a,b)=>dir*(a.price-b.price))[0]||null;
}
function evaluer(series,{at,ratio=CONFIG.ratioMin,coutPrix,bufferStop,zoneCache,expliquer=false,diagnosticSeul=false}={}){
 let preuve;
 const no=(etape,raison)=>({...META,statut:'non_confirme',etape,raison,...(expliquer&&preuve?{preuve}:{})});
 if(!Number.isFinite(at)||![2,3,4].includes(ratio))return no('configuration','Horodatage et ratio 2, 3 ou 4 requis.');
 const h4=clos(series?.H4,UT.H4,at),h1=clos(series?.H1,UT.H1,at),m15=clos(series?.M15,UT.M15,at),m5=clos(series?.M5,UT.M5,at);
 if(h4.length<10||h1.length<19||m15.length<8||m5.length<50)return no('donnees','Historique clôturé insuffisant.');
 const b=m5.at(-1);
 if(b.t+UT.M5!==at||at-(h4.at(-1).t+UT.H4)>=UT.H4||at-(m15.at(-1).t+UT.M15)>=UT.M15)
  return no('donnees','Clôtures H4/M15/M5 absentes ou décalées.');
 const biais=Structure.marketStructure(h4,2).trend;
 if(!['bullish','bearish'].includes(biais))return no('H4','Le biais n’est ni haussier ni baissier.');
 const dir=biais==='bullish'?1:-1;
 // Qualification on H1 as it existed before the M5 return began, never
 // using the H1 candle enclosing the entry if it has not yet closed.
 const known=h1.filter(x=>x.t+UT.H1<=b.t);
 const lastH1=known.at(-1);
 const key=lastH1&&b.t-(lastH1.t+UT.H1)<UT.H1?lastH1.t:null;
 if(key===null)return no('H1','Dernière clôture H1 attendue absente : fraîcheur indéterminée.');
 let candidates=zoneCache?.get(key);
 if(!candidates){candidates=Ob.analyser(known,{step:UT.H1,at:b.t}).candidats;zoneCache?.set(key,candidates);}
 const {zone,contacts,motif}=qualificationContact(candidates,b,dir);
 if(expliquer){
  const contact=zone||contacts.sort((a,b)=>b.etoiles-a.etoiles)[0];
  if(contact)preuve={biais,zone:contact.zone,direction:contact.direction,note:contact.etoiles,etat:contact.etat,
    criteres:contact.criteres.map(({label,ok})=>({label,ok}))};
 }
 if(!zone)return {...no('H1',CONTACT_REASONS[motif]),motif};
 const qualification=Math.max(zone.structure.confirmedAt,
  (zone.criteres[3]?.preuve?.at??-Infinity)+UT.H1);
 const depuis=m5.filter(x=>x.t>=qualification);
 if(!depuis.length||depuis[0].t!==qualification||depuis.some((x,i)=>i>0&&x.t-depuis[i-1].t!==UT.M5))
  return no('M5','Historique continu requis entre qualification et premier retour.');
 if(depuis.slice(0,-1).some(x=>intersects(x,zone.zone)||(dir>0?x.c<zone.zone.low:x.c>zone.zone.high)))
  return no('M5','Premier retour déjà consommé ou zone invalidée.');
 const m15avant=m15.filter(x=>x.t+UT.M15<at);
 const structure=Structure.marketStructure(m15avant,2).event;
 if(preuve)preuve.structureM15=structure||null;
 if(!structure||!['BOS','CHoCH'].includes(structure.type)||structure.direction!==biais||
    structure.confirmedAt+UT.M15<qualification)
  return no('M15','Pas de BOS ou CHoCH clôturé dans le sens H4 depuis la qualification H1.');
 const last50=m5.slice(-50);
 if(last50.some((x,i)=>i>0&&x.t-last50[i-1].t!==UT.M5))return no('M5','Historique EMA incomplet.');
 const fast=ema(m5.map(x=>x.c),20),slow=ema(m5.map(x=>x.c),50);
 if(preuve)Object.assign(preuve,{ema20:fast,ema50:slow,cloture:b.c});
 if(dir*(fast-slow)<=0||dir*(b.c-fast)<=0||!rejet(b,zone.zone,dir))
  return no('M5','Le rejet, la clôture et les EMA 20/50 ne confirment pas ensemble.');
 // The imported fiche has no execution model. Stop after technical
 // confirmation: do not invent costs, a stop, a target, or a position.
 if(diagnosticSeul===true)
  return {...META,statut:'configuration_recherche_confirmee',etape:'M5',at,
   raison:'Premier retour compatible avec le biais H4, sans modèle de risque.',
   ...(expliquer&&preuve?{preuve}:{})};
 if(!Number.isFinite(bufferStop)||bufferStop<=0||!Number.isFinite(coutPrix)||coutPrix<0)
  return no('risque','Marge de stop et coût aller-retour en unités de prix requis.');
 const stop=(dir>0?zone.zone.low:zone.zone.high)-dir*bufferStop,r=Math.abs(b.c-stop);
 if(r<=0||stop<=0||dir*(b.c-stop)<=0)return no('risque','Stop invalide ou du mauvais côté.');
 const liquidity=prochaineLiquidite(h1,dir,b.c);
 const target=b.c+dir*(ratio*(r+coutPrix)+coutPrix);
 if(preuve)Object.assign(preuve,{liquidite:liquidity?.price??null,objectifMinimal:target});
 if(!liquidity||target<=0||dir*(liquidity.price-target)<0||((dir*(liquidity.price-b.c)-coutPrix)/(r+coutPrix))<ratio)
  return no('liquidite','La prochaine liquidité ne laisse pas le ratio minimal après coûts.');
 return {...META,statut:'setup_simule',direction:zone.direction,at,entree:b.c,stop,target,
   risquePrix:r,coutPrix,ratio,liquidite:liquidity.price,zoneAt:zone.zone.at,preuves:{biais,structure,ema20:fast,ema50:slow}};
}
function suivi(plan,bars,{breakeven=false,maxBars=60}={}){
 const dir=side(plan.direction),after=bars.filter(x=>valid(x)&&x.t>=plan.at).slice(0,maxBars);
 let stop=plan.stop;
 for(const [i,b] of after.entries()){
  if(b.t!==plan.at+i*UT.M5)return {statut:'donnees_manquantes',rNet:null};
  const close=(statut,sortie,cloture)=>({statut,rNet:(dir*(sortie-plan.entree)-plan.coutPrix)/(plan.risquePrix+plan.coutPrix),cloture});
  // The open precedes the high/low. A stop crossed at the open cannot
  // guarantee its trigger price, including a protective breakeven stop.
  if(dir*(b.o-stop)<=0)return close(stop===plan.entree&&b.o===stop?'seuil_entree':'stop',b.o,b.t);
  if(dir*(b.o-plan.target)>=0)return close('objectif',plan.target,b.t);
  const hitStop=dir>0?b.l<=stop:b.h>=stop,hitTp=dir>0?b.h>=plan.target:b.l<=plan.target;
  const reach1=dir>0?b.h>=plan.entree+plan.risquePrix:b.l<=plan.entree-plan.risquePrix;
  if(hitStop&&(hitTp||breakeven&&stop!==plan.entree&&reach1))return {statut:'ambigu',rNet:null};
  if(hitTp||hitStop)return close(hitTp?'objectif':stop===plan.entree?'seuil_entree':'stop',hitTp?plan.target:stop,b.t+UT.M5);
  // A new protective stop becomes effective for the next candle; an
  // intrabar tie is unrecoverable from OHLC. Never count it as risk free.
  if(breakeven&&reach1)stop=plan.entree;
 }
 return {statut:after.length===maxBars?'expire':'ouvert',rNet:null};
}
function fenetre(bars,step,at){
 return (bars||[]).filter(b=>valid(b)&&b.t+step<=at).slice(-20).map(({t,o,h,l,c})=>({t,o,h,l,c}));
}
function* calculComparatif(series,{coutPrix,bufferStop,maxBars=60}={}){
 // Research only; caller must supply fee/slippage in price points. A fixed
 // simulation risk is reported, not a broker position size or return promise.
 const bars=series?.M5;
 if(!Array.isArray(bars)||bars.length>3000||!Number.isInteger(maxBars)||maxBars<1||maxBars>240||
   !Number.isFinite(coutPrix)||coutPrix<0||!Number.isFinite(bufferStop)||bufferStop<=0)
   return {...META,resultats:[],raison:'Historique borné, coûts et marge de stop requis.'};
 const resultats=[],plans=[],zoneCache=new Map(),refus=new Map();
 let valides=0,invalides=0;
 if(bars.some((x,i)=>i>0&&Number(x?.t)<=Number(bars[i-1]?.t)))
   return {...META,resultats,raison:'Historique M5 non ordonné ou dupliqué.'};
 // Compute the same chronology/EMA/zone for every variant once. A candidate
 // rejected at 2R net cannot reach 3R or 4R net at its nearest liquidity.
 for(const [i,b] of bars.entries()){
  if(i%24===0)yield;
  if(!valid(b)){invalides++;continue;}
  valides++;
  const at=b.t+UT.M5;
  const p=evaluer(series,{at,ratio:2,coutPrix,bufferStop,zoneCache,expliquer:true});
  if(p.statut==='setup_simule')plans.push(p);
  else{
   const k=p.etape,old=refus.get(k)||{etape:k,nombre:0,exemples:new Map()};
   old.nombre++;
   if(old.exemples.has(p.raison)||old.exemples.size<3){
    const avant=old.exemples.get(p.raison);
    if(!avant?.preuve||p.preuve)old.exemples.set(p.raison,{at,raison:p.raison,preuve:p.preuve});
   }
   refus.set(k,old);
  }
 }
 for(const ratio of [2,3,4])for(const breakeven of [false,true]){
  const observations=[];let occupeJusqua=-Infinity;const zonesVues=new Set();
  for(const [i,p] of plans.entries()){
   if(i%24===0)yield;
   if(p.at<occupeJusqua||zonesVues.has(p.zoneAt))continue;
   const dir=side(p.direction),target=p.entree+dir*(ratio*(p.risquePrix+coutPrix)+coutPrix);
   if(target<=0||dir*(p.liquidite-target)<0)continue;
   zonesVues.add(p.zoneAt);
   const issue=suivi({...p,ratio,target},bars,{breakeven,maxBars});
   observations.push({...issue,entreeAt:p.at});
   occupeJusqua=issue.cloture??p.at+maxBars*UT.M5;
  }
  const resolues=observations.filter(x=>Number.isFinite(x.rNet)),net=resolues.reduce((n,x)=>n+x.rNet,0);
  resultats.push({ratio,breakeven,cas:observations.length,resolues:resolues.length,
    ambigues:observations.filter(x=>x.statut==='ambigu').length,netR:resolues.length?net:null,
    esperanceR:resolues.length?net/resolues.length:null,observations});
 }
 const last=bars.filter(valid).at(-1),first=bars.find(valid);
 // Separate H1 audit: this counts breaks, not M5 evaluation passes.
 const atH1=last?tClotureH1(series.H1,last.t+UT.M5):null;
 const trace=first&&atH1?Ob.analyser(series.H1,{step:UT.H1,at:atH1,traceFrom:first.t}).trace:null;
 const auditH1=trace?{nbSortiesRefusees:trace.nbSortiesRefusees,exemples:trace.exemples.map(x=>({...x,tf:'H1',bougies:fenetre(series.H1,UT.H1,x.at)}))}:null;
 const etapes=[...refus.values()].map(r=>({etape:r.etape,nombre:r.nombre,
  exemples:[...r.exemples.values()].map(x=>{
   const tf=r.etape==='M15'?'M15':r.etape==='H4'?'H4':'M5';
   const atChart=tf==='M15'?x.at-1:x.at; // same strict cut as M15 confirmation
   return {...x,tf,bougies:fenetre(series[tf],UT[tf],atChart)};
  })}));
 return {...META,resultats,diagnostic:{ratioDiagnostic:2,bougiesEvaluees:valides,bougiesIgnorees:invalides,
  admissiblesAvantSimulation:plans.length,etapes,auditH1}};

}
function tClotureH1(bars,at){
 const a=(bars||[]).filter(b=>valid(b)&&b.t+UT.H1<=at).at(-1);
 return a?a.t+UT.H1:null;
}
function comparer(series,options) {
 const g=calculComparatif(series,options);let p=g.next();while(!p.done)p=g.next();return p.value;
}
async function comparerAsync(series,options) {
 const g=calculComparatif(series,options);let p=g.next();
 while(!p.done){await new Promise(resolve=>setImmediate(resolve));p=g.next();}
 return p.value;
}
// Edition de recherche explicite et non équivalente au texte libre importé.
// H4/H1/M15/M5 are research defaults, not attributed to the source.
function observerFiche(series,{at}={}){
 const {statut,etape,raison,motif,preuve}=evaluer(series,{at,expliquer:true,diagnosticSeul:true});
 return {mode:'ob5_lecture_fiche_recherche',version:'1.1.0',publishable:false,ordersExecuted:false,
  perimetre:'Retour sur OB 5★ dans le sens H4 uniquement',
  unitesRecherche:{biais:'4h',zone:'1h',structure:'15m',declenchement:'5m'},
  emaRecherche:[20,50],contreTendanceEvaluee:false,modeleRisqueEvalue:false,
  clotureAt:statut==='configuration_recherche_confirmee'?at:null,statut,etape,raison,motif:motif??null,
  ...(preuve?{preuve}:{})};
}
module.exports={evaluer,comparer,comparerAsync,suivi,rejet,observerFiche,qualificationContact,UT,CONFIG};
