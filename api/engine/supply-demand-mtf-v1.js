'use strict';
// A pinned research interpretation of the complete original V1.0 source.
// No generic-rule substitution, publication or broker permissions.
const crypto=require('node:crypto');
const {UT}=require('./supply-demand-research');
const {eligiblePrefix}=require('./fractal-trend-research');
const Fees=require('../core/frais');
const ID='sd-h4-zones-h1-bos-source-v1';
const SCOPE=/^R_(10|25|50|75|100)$/;
const TITLE=/^Supply\s*&\s*Demand MTF\s*(?:[-–—]\s*)?V1\.0(?:\s*[-–—]\s*Deriv)?$/i;
const normalize=s=>s.replace(/^\s*#{1,6}\s+/gm,'').replace(/\s+/g,' ').trim();
const digest=s=>crypto.createHash('sha256').update(normalize(s)).digest('hex');
const SOURCE_SHA='36d7efe42f851b9f964852b7f993725bcfc0073ae5418069b06244eb07640357';
const assumptions=Object.freeze([
 'ATR Wilder 14 calculé à partir des clôtures disponibles ; ATR H4 arrêté avant la base.',
 'Arrivée : sens de la bougie précédant la base. Départ : première clôture à au moins 1,5 ATR au-delà de la base dans les trois bougies ; base la plus longue au même instant de départ.',
 'Premier contact M15 vérifiable : le rejet doit être sur cette bougie. Une zone déjà touchée ne peut pas fournir un nouveau rejet.',
 'BOS : franchissement par clôture du dernier pivot confirmé (deux bougies de chaque côté). Premier BOS M5 après rejet, dans 12 clôtures ; une inversion H1 annule.',
 'Une zone opposée non invalidée constitue un obstacle, y compris si le prix d’ouverture est dans cette zone. TP recalculés à l’ouverture suivante.',
 'Coûts déclarés, stop prioritaire si double touche ; liquidation conservatrice en fin de fenêtre du rejeu. Aucune qualification live.'
]);
const PREP=Object.freeze({id:ID,resume:'Fiche V1.0 : zones H4, dernier BOS H1, premier rejet M15, BOS M5 ≤ 12 bougies, SL 0,2 ATR H1, TP1 30 % à 1R / TP2 70 % à 2R, TP3 désactivé. Hypothèses de recherche documentées.',assumptions});
function matchesTitle(doc){return !!doc?.id&&(!doc.type||doc.type==='strategy')&&TITLE.test(String(doc.title||'').trim());}
function matchesSource(doc){
 if(!doc?.id||(doc.type&&doc.type!=='strategy'))return false;
 const source=String(doc.content||'');
 const parts=source.split(/--- description d'origine ---/i);
 return parts.length<=2&&digest(parts.at(-1))===SOURCE_SHA;
}
function matchesFamily(doc){return matchesSource(doc)||matchesTitle(doc);}
function matches(doc){
 return matchesSource(doc)&&!doc.rechercherSurTexteEdite&&doc.marchesSource!=='manual'&&
  !(doc.actif===false&&(doc.activationManuelle===true||doc.source!=='decrite'));
}
const close=(b,k)=>b.t+UT[k];
const sign=d=>d==='BUY'?1:-1;
const side=b=>b.c>b.o?'BUY':b.c<b.o?'SELL':null;
const touch=(b,z)=>b.h>=z.lo&&b.l<=z.hi;
const invalid=(b,z)=>z.direction==='BUY'?b.c<z.lo:b.c>z.hi;
function indexAt(bars,t,step){let lo=0,hi=bars.length;while(lo<hi){const m=(lo+hi)>>>1;if(bars[m].t+step<=t)lo=m+1;else hi=m;}return lo-1;}
function atrSeries(bars){let v=0;return bars.map((b,i)=>{if(!i)return null;const p=bars[i-1],tr=Math.max(b.h-b.l,Math.abs(b.h-p.c),Math.abs(b.l-p.c));v=i<=14?v+tr:i===15?(v/14*13+tr)/14:(v*13+tr)/14;return i<14?null:i===14?v/14:v;});}
function bosSeries(bars){
 let high=null,low=null,bias=null;
 return bars.map((b,i)=>{
  if(i>=4){
   const j=i-2,p=bars[j],neighbors=[bars[j-2],bars[j-1],bars[j+1],bars[j+2]];
   if(neighbors.every(x=>x.h<p.h))high=p.h;
   if(neighbors.every(x=>x.l>p.l))low=p.l;
  }
  const prev=bars[i-1];let event=null,level=null;
  if(prev&&high!==null&&prev.c<=high&&b.c>high){event='BUY';level=high;}
  if(prev&&low!==null&&prev.c>=low&&b.c<low){event='SELL';level=low;}
  if(event)bias=event;
  return {event,level,bias};
 });
}
function zonesH4(bars){
 const a=atrSeries(bars),zones=[];
 for(let start=16;start<bars.length;start++){
  // One zone per departure, selected without reference to later outcomes.
  const candidates=[];
  for(let n=1;n<=6&&start-n>=15;n++){
   const from=start-n,atr=a[from-1],arrive=side(bars[from-1]);if(!(atr>0)||!arrive)continue;
   const base=bars.slice(from,start),lo=Math.min(...base.map(b=>b.l)),hi=Math.max(...base.map(b=>b.h));
   if(hi-lo>atr)continue;
   for(let j=start;j<Math.min(start+3,bars.length);j++){
    const b=bars[j],d=b.c>=hi+1.5*atr?'BUY':b.c<=lo-1.5*atr?'SELL':null;
    if(!d)continue;
    // Reject a base whose departure traverses the opposite distal boundary.
    if(bars.slice(start,j+1).some(x=>invalid(x,{direction:d,lo,hi})))break;
    candidates.push({id:bars[from].t+':'+bars[start].t+':'+d,direction:d,lo,hi,base:n,type:(arrive==='BUY'?'R':'D')+'B'+(d==='BUY'?'R':'D'),detectee:close(b,'H4'),departure:bars[start].t});
    break;
   }
  }
  // Earliest confirmation wins; never replace an earlier detected zone with hindsight.
  candidates.sort((x,y)=>x.detectee-y.detectee||y.base-x.base);
  if(candidates.length)zones.push(candidates[0]);
 }
 return zones;
}
function rejection(b,z){
 const d=z.direction,body=Math.abs(b.c-b.o),mid=(b.h+b.l)/2;
 return touch(b,z)&&side(b)===d&&(d==='BUY'?(b.o-b.l>=body&&b.c>=mid):(b.h-b.o>=body&&b.c<=mid));
}
function entryPlan(c,prix,symbol,fees){
 const stop=c.stop,sgn=sign(c.direction),risk=(prix-stop)*sgn;
 if(!(prix>0&&stop>0&&risk>0))return {reason:'invalidRisk'};
 const tp1=prix+sgn*risk,tp2=prix+sgn*2*risk;
 if(!(tp1>0&&tp2>0))return {reason:'unavailableTarget'};
 if(c.opposing.some(z=>sgn===1?z.hi>=prix&&z.lo<tp2:z.lo<=prix&&z.hi>tp2))return {reason:'below2R'};
 const f=Fees.fraisPour(symbol,prix,fees);
 if(!f.connu||f.total/risk>.15)return {reason:'costAbove15Percent'};
 return {plan:{entree:prix,stop,tp1,tp2,tp3:null,risquePrix:risk,rrPrincipal:2}};
}
function prepareReplayInspector(input,{asOf}){
 const series=Object.fromEntries(Object.entries(UT).map(([k,step])=>[k,eligiblePrefix(input[k],{step,asOf})]));
 const {H4,H1,M15,M5}=series;
 const h1=bosSeries(H1),m5=bosSeries(M5),a1=atrSeries(H1);
 const zones=zonesH4(H4).map(z=>{
  const h4start=indexAt(H4,z.detectee,UT.H4)+1;
  const broken=H4.slice(h4start).find(b=>invalid(b,z));
  const firstIndex=indexAt(M15,z.detectee,UT.M15)+1;
  // Without coverage from detection, freshness is unknown, not assumed.
  const visit=M15[firstIndex]?.t===z.detectee?M15.slice(firstIndex).find(b=>touch(b,z)):null;
  const visitedAt=visit?close(visit,'M15'):null;
  const rejetAt=visit&&rejection(visit,z)?visitedAt:null;
  return {...z,invalidAt:broken?close(broken,'H4'):Infinity,visitedAt,rejetAt};
 });
 function inspect({asOf:t}){
  const no=(stage,raison)=>({statut:'evalue',stage,raison,candidat:null});
  const indices=Object.fromEntries(Object.entries(UT).map(([k,step])=>[k,indexAt(series[k],t,step)]));
  if(Object.entries(UT).some(([k,step])=>indices[k]<14||t-(series[k][indices[k]].t+step)>=step))return {statut:'non_evalue',raison:'Historique MTF insuffisant ou périmé'};
  const i=indices.M5,j=indices.H1,d=h1[j].bias;
  if(!d)return no('sdv1_h1_bias','Aucun BOS H1 confirmé');
  const valid=zones.filter(z=>z.detectee<=t&&z.invalidAt>t);
  if(!valid.some(z=>z.direction===d))return no('sdv1_h4_zone','Aucune zone H4 valide');
  let stage='sdv1_m15_rejection';
  for(const z of valid.filter(z=>z.direction===d).reverse()){
   const r=z.rejetAt;if(r==null||r>=t||t-r>12*UT.M5)continue;
   stage='sdv1_m5_bos';
   const r1=indexAt(H1,r,UT.H1);
   if(r1<0||h1[r1].bias!==d||h1.slice(r1+1,j+1).some(x=>x.bias!==d))continue;
   const start=indexAt(M5,r,UT.M5)+1;
   if(M5[start]?.t!==r||m5[i].event!==d||m5.slice(start,i).some(x=>x.event===d))continue;
   const atr=a1[j],stop=(d==='BUY'?z.lo:z.hi)-sign(d)*.2*atr;
   if(!(atr>0&&stop>0))continue;
   // Project only zones whose H4 confirmation precedes this decision.
   const opposing=valid.filter(x=>x.direction!==d).map(({lo,hi})=>({lo,hi}));
   return {statut:'evalue',stage:'ready',raison:'Candidat de recherche V1.0',candidat:{direction:d,zone:{id:z.id,detectee:z.detectee,lo:z.lo,hi:z.hi},rejetAt:r,confirmation:{type:'BOS',at:t,niveau:m5[i].level},entreeAt:t,stop,opposing}};
  }
  return no(stage,stage==='sdv1_m15_rejection'?'Aucun premier rejet M15 conforme':'BOS M5, délai ou biais H1 non conforme');
 }
 return {series,inspect};
}
module.exports={ID,SCOPE,PREP,matchesTitle,matchesSource,matchesFamily,matches,digest,assumptions,atrSeries,bosSeries,zonesH4,rejection,entryPlan,prepareReplayInspector};
