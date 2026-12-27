'use strict';

const {swings,atr}=require('./structure');
const {eligiblePrefix,describeStructure}=require('./fractal-trend-research');
const UT={H4:14400000,H1:3600000,M15:900000,M5:300000};
const inverse=d=>d==='BUY'?'SELL':'BUY';
const ferme=(b,step)=>b.t+step;
const touche=(b,z)=>b.l<=z.hi&&b.h>=z.lo;
const enDehors=(b,z)=>z.direction==='BUY'?b.c<z.lo:b.c>z.hi;
const corps=b=>Math.abs(b.c-b.o);
const direction=b=>b.c>b.o?'BUY':b.c<b.o?'SELL':null;
const decalage=(a,b,d)=>d==='BUY'?a-b:b-a;

function configurer(params={}){
 const {pivot,baseAtrMax,rejetMecheRatio,atrStopUT,modeEntree,seuilRetestAtr,delaiRetestM5}=params;
 if(!Number.isInteger(pivot)||pivot<1||pivot>8||
   !Number.isFinite(baseAtrMax)||baseAtrMax<=0||baseAtrMax>2||
   !Number.isFinite(rejetMecheRatio)||rejetMecheRatio<=0||rejetMecheRatio>5||
   !Object.hasOwn(UT,atrStopUT)||!['cloture','retest'].includes(modeEntree))
   throw Error('Définir les pivots, la taille maximale de la base, le rejet, l’unité ATR du stop et le mode d’entrée.');
 if(modeEntree==='retest'&&(!Number.isInteger(delaiRetestM5)||delaiRetestM5<1||delaiRetestM5>12||
   !Number.isFinite(seuilRetestAtr)||seuilRetestAtr<0||seuilRetestAtr>1))
   throw Error('Définir le délai et la tolérance ATR du retest.');
 return {pivot,baseAtrMax,rejetMecheRatio,atrStopUT,modeEntree,seuilRetestAtr,delaiRetestM5};
}
function pivots(bars,n){return swings(bars,n);}
function cassure(pre,bar,d,pivot){
 const prev=pre.at(-1);
 const ref=pivots(pre,pivot).filter(p=>p.type===(d==='BUY'?'high':'low')).at(-1);
 return prev&&ref&&decalage(prev.c,ref.price,d)<=0&&decalage(bar.c,ref.price,d)>0?ref:null;
}
function zonesH1(h1,cfg){
 const zones=[];
 for(let i=15;i<h1.length;i++){
  const sortie=h1[i],d=direction(sortie),pre=h1.slice(Math.max(0,i-120),i);
  if(!d)continue;
  const a=atr(pre,14);
  const ref=cassure(pre,sortie,d,cfg.pivot);
  if(!(a>0)||!ref)continue;
  for(let n=1;n<=6&&i-n-1>=0;n++){
   const base=h1.slice(i-n,i),avant=h1[i-n-1],arrivee=direction(avant);
   if(!arrivee||base.some(b=>b.h-b.l>a*cfg.baseAtrMax))continue;
   const lo=Math.min(...base.map(b=>b.l)),hi=Math.max(...base.map(b=>b.h));
   if(hi-lo>a*cfg.baseAtrMax||decalage(sortie.c,d==='BUY'?hi:lo,d)<1.5*a)continue;
   const type=(arrivee==='BUY'?'R':'D')+'B'+(d==='BUY'?'R':'D');
   zones.push({type,direction:d,lo,hi,base:n,detectee:ferme(sortie,UT.H1),reference:ref.price,impulsionATR:decalage(sortie.c,d==='BUY'?hi:lo,d)/a});
   break; // shortest valid base ending at the same departure; no duplicate setup.
  }
 }
 return zones;
}
function rejet(b,z,cfg){
 if(!touche(b,z)||direction(b)!==z.direction)return false;
 const wick=z.direction==='BUY'?Math.min(b.o,b.c)-b.l:b.h-Math.max(b.o,b.c);
 return wick>=corps(b)*cfg.rejetMecheRatio&&decalage(b.c,z.direction==='BUY'?z.hi:z.lo,z.direction)>0;
}
function niveaux({d,prix,zone,atrStop,zonesOpposees=[],capital=null}){
 if(!Number.isFinite(prix)||!Number.isFinite(atrStop)||atrStop<=0)return null;
 const signe=d==='BUY'?1:-1;
 const stop=(d==='BUY'?zone.lo:zone.hi)-signe*.25*atrStop;
 const r=(prix-stop)*signe;
 if(!(stop>0&&r>0))return null;
 const tp1=prix+signe*r,tp2=prix+signe*2*r,tp3Fixe=prix+signe*3*r;
 // TP3 is optional: a nonpositive 3R projection must not invalidate
 // the independently admissible principal TP2 (2R).
 if(!(tp1>0&&tp2>0))return null;
 const opposees=zonesOpposees.map(z=>d==='BUY'?z.lo:z.hi)
  .filter(p=>decalage(p,prix,d)>0).sort((a,b)=>decalage(a,b,d));
 // A nearer opposing barrier invalidates the required 2R potential.
 if(opposees[0]!=null&&decalage(opposees[0],prix,d)<2*r)return null;
 // If the first opposing zone allows TP2 but blocks 3R, the plan
 // must not project a TP3 through it. TP2 stays eligible.
 const distance=opposees[0]==null?null:decalage(opposees[0],prix,d);
 const cibleOptionnelle=distance===null?tp3Fixe:distance>=3*r?opposees[0]:null;
 const tp3=Number.isFinite(cibleOptionnelle)&&cibleOptionnelle>0?cibleOptionnelle:null;
 return {entree:prix,stop,tp1,tp2,tp3,risquePrix:r,rrPrincipal:2,plafondRisquePct:.5,
  risqueMonetaireMax:Number.isFinite(capital)&&capital>0?capital*.005:null};
}
// eligiblePrefix has already verified contiguity and chronological order.
function debutPour(bars,t){
 let lo=0,hi=bars.length;
 while(lo<hi){const mid=(lo+hi)>>>1;if(bars[mid].t<t)lo=mid+1;else hi=mid;}
 return lo;
}
// Used only after the replay has validated every prefix up to its final close.
function autoriserPrefixes(series){
 const biais=new Map(),zones=new Map();
 return {series,biais,zones};
}
function inspecter({series,asOf,params,capital=null}={},historique=null){
 const cfg=configurer(params);
 const etat={mode:'recherche',publication:false,ordres:false,candidat:null};
 let b;
 try{b=Object.fromEntries(Object.entries(UT).map(([k,step])=>[k,historique
  ?historique.series[k].slice(0,debutPour(historique.series[k],asOf-step+1))
  :eligiblePrefix(series?.[k],{step,asOf})]));}
 catch(e){return {...etat,statut:'non_evalue',raison:e.message};}
 for(const [k,step] of Object.entries(UT))if(b[k].length<15||asOf-ferme(b[k].at(-1),step)>=step)
   return {...etat,statut:'non_evalue',raison:'Série '+k+' insuffisante ou périmée'};
 const m5=b.M5.at(-1);
 const h4Key=b.H4.length;
 if(historique&&!historique.biais.has(h4Key))historique.biais.set(h4Key,describeStructure(pivots(b.H4,cfg.pivot)));
 const biais=historique?historique.biais.get(h4Key):describeStructure(pivots(b.H4,cfg.pivot));
 const d=biais==='haussiere'?'BUY':biais==='baissiere'?'SELL':null;
 const out={...etat,statut:'evalue',biais};
 if(!d)return {...out,stage:'h4_bias',raison:'Pas de biais H4 directionnel'};
 const h1Key=b.H1.length;
 const valides=()=>zonesH1(b.H1,cfg).filter(z=>!b.H1.some(c=>c.t>=z.detectee&&enDehors(c,z)));
 if(historique&&!historique.zones.has(h1Key))historique.zones.set(h1Key,valides());
 const encoreValides=historique?historique.zones.get(h1Key):valides();
 const stages=['h1_zone','m15_history','m15_touch','m15_rejection','m5_history','m5_confirmation','m5_trigger'];
 let stageIndex=0;
 const reached=n=>{stageIndex=Math.max(stageIndex,n);};
 for(const zone of encoreValides.filter(z=>z.direction===d).reverse()){
  reached(1);
  // Reject zones whose first observed return cannot be proven from this series.
  const posM15=debutPour(b.M15,zone.detectee);
  if(b.M15[posM15]?.t!==zone.detectee)continue;
  reached(2);
  // Follow the first visit into the fresh zone (up to 4 consecutive M15 bars
  // while price stays valid and does not close beyond the zone), so an arriving
  // counter-candle followed by the rejection candle on the next bar is accepted.
  let premierIdx=-1;
  for(let i=posM15;i<b.M15.length;i++)if(touche(b.M15[i],zone)){premierIdx=i;break;}
  if(premierIdx<0)continue;
  reached(3);
  let premier=null;
  const maxVisite=Math.min(b.M15.length,premierIdx+4);
  for(let i=premierIdx;i<maxVisite;i++){
   const barM15=b.M15[i];
   if(enDehors(barM15,zone))break;
   if(rejet(barM15,zone,cfg)){premier=barM15;break;}
  }
  if(!premier)continue;
  reached(4);
  const rejetAt=ferme(premier,UT.M15);
  const posM5=debutPour(b.M5,rejetAt);
  if(b.M5[posM5]?.t!==rejetAt)continue;
  reached(5);
  let conf=null,confIndex=-1;
  for(let i=posM5;i<b.M5.length;i++){
   const c=b.M5[i];
   if(enDehors(c,zone)){conf=null;break;}
   const pre=b.M5.slice(Math.max(0,i-120),i);
   const r=cassure(pre,c,d,cfg.pivot);
   if(r){confIndex=i;const tendance=describeStructure(pivots(pre,cfg.pivot));
     conf={bar:c,cassure:r,type:(d==='BUY'&&tendance==='baissiere')||(d==='SELL'&&tendance==='haussiere')?'CHoCH':'BOS'};break;}
  }
  if(!conf)continue;
  reached(6);
  if(cfg.modeEntree==='cloture'&&conf.bar.t!==m5.t)continue;
  if(cfg.modeEntree==='retest'){
   const nbDepuis=b.M5.length-confIndex-1;
   if(nbDepuis===0||nbDepuis>cfg.delaiRetestM5)continue;
   const depuis=b.M5.slice(confIndex+1);
   const a5=atr(b.M5.slice(0,confIndex+1),14);
   const max=cfg.seuilRetestAtr*a5,ref=conf.cassure.price;
   const ret=depuis.find(x=>x.l<=ref+max&&x.h>=ref-max&&direction(x)===d&&decalage(x.c,ref,d)>0);
   if(!ret||ret.t!==m5.t||
     depuis.some(x=>enDehors(x,zone)||decalage(x.c,ref,d)<-max))continue;
  }
  const a=atr(b[cfg.atrStopUT],14);
  const plan=niveaux({d,prix:m5.c,zone,atrStop:a,zonesOpposees:encoreValides.filter(z=>z.direction===inverse(d)),capital});
  if(!plan)return {...out,stage:'risk_plan',raison:'Stop ou potentiel de 2R non mesurable'};
  return {...out,stage:'ready',raison:'Candidat historique uniquement',candidat:{direction:d,zone,rejetAt,confirmation:{type:conf.type,at:ferme(conf.bar,UT.M5),niveau:conf.cassure.price},
    entreeAt:ferme(m5,UT.M5),modeEntree:cfg.modeEntree,niveaux:plan,
    confluencesFacultatives:{alignementH4:true}}};
 }
 return {...out,stage:stages[stageIndex],raison:'Pas de séquence zone fraîche → rejet M15 → confirmation M5'};
}
module.exports={autoriserPrefixes,UT,configurer,cassure,zonesH1,rejet,niveaux,inspecter};
