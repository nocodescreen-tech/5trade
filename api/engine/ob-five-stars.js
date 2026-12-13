'use strict';

const Structure=require('./structure');
const RECHERCHE=Object.freeze({pivotBars:2,atrBars:14,displacementAtr:1.5,
  originLookback:8,sweepLookback:8,oteLow:0.618,otePreferred:0.705,oteHigh:0.79,
  invalidation:'clôture au-delà du bord distal',otePolicy:'zone entière dans la bande'});
const LABELS=['Structure et déplacement','OB frais','Balayage de liquidité','FVG actif et superposé','Retracement OTE'];
const confirmations=['Biais de l’unité supérieure','Confirmation EMA','Premier retour dans l’OB',
  'Bougie de rejet clôturée','Prochaine liquidité cible','Ratio risque/rendement','Stop au-delà de l’invalidation'];
const no=(raison)=>({mode:'ob5_observation',publishable:false,ordersExecuted:false,
  raison,parametresRecherche:RECHERCHE,confirmations,candidats:[]});
function cote(c){return c.c>c.o?1:c.c<c.o?-1:0;}
function inside(a,b){return a.low>=b.low&&a.high<=b.high;}
function overlap(a,b){return Math.min(a.high,b.high)>Math.max(a.low,b.low);}
function medianTrend(highs,lows){
 const h=highs.slice(-2),l=lows.slice(-2);
 if(h.length!==2||l.length!==2)return 0;
 return h[1].price>h[0].price&&l[1].price>l[0].price?1:
   h[1].price<h[0].price&&l[1].price<l[0].price?-1:0;
}
function etoiles(checks){
 let n=0,raw=0;
 checks.forEach((c,i)=>{if(c.ok){raw++;if(n===i)n++;}});
 return {etoiles:n,criteresValides:raw};
}
function preuveFvg(candles,origin,breakIndex,stop,dir,zone){
 // A gap belongs to the displacement leg, not an unrelated historical gap.
 for(let j=Math.min(breakIndex+1,stop);j>=Math.max(2,origin+1);j--){
  const a=candles[j-2],c=candles[j];
  if(dir>0?a.h>=c.l:a.l<=c.h)continue;
  const gap=dir>0?{low:a.h,high:c.l}:{low:c.h,high:a.l};
  const after=candles.slice(j+1,stop+1);
  const rest=dir>0?{low:gap.low,high:Math.min(gap.high,...after.map(x=>x.l))}:
    {low:Math.max(gap.low,...after.map(x=>x.h)),high:gap.high};
  if(rest.high>rest.low&&overlap(rest,zone))return {at:c.t,zone:gap,portionActive:rest};
 }
 return null;
}
function bandeOte(c,depart,arrivee,dir){
 const leg=c.slice(depart,arrivee+1);
 const deb=dir>0?Math.min(...leg.map(x=>x.l)):Math.max(...leg.map(x=>x.h));
 const fin=dir>0?Math.max(...leg.map(x=>x.h)):Math.min(...leg.map(x=>x.l));
 let start,stop;
 for(let i=depart;i<=arrivee;i++){
  if(start===undefined&&(dir>0?c[i].l:c[i].h)===deb)start=i;
  if((dir>0?c[i].h:c[i].l)===fin)stop=i;
 }
 if(start>=stop||Math.abs(fin-deb)===0)return null;
 const n=r=>fin+(deb-fin)*r;
 return {low:Math.min(n(RECHERCHE.oteLow),n(RECHERCHE.oteHigh)),
  high:Math.max(n(RECHERCHE.oteLow),n(RECHERCHE.oteHigh)),
  preferred:n(RECHERCHE.otePreferred),startAt:c[start].t,endAt:c[stop].t};
}
function analyser(candles,{step,at=Date.now(),traceFrom=null}={}){
 if(!Number.isFinite(step)||step<=0||!Number.isFinite(at))return no('horloge ou unité invalide');
 // Never let the current (unfinished) bar or a future bar complete a setup.
 const c=(Array.isArray(candles)?candles:[]).filter(x=>x?.closed===true&&Number.isFinite(x.t)&&x.t+step<=at).slice(-300);
 if(c.length<RECHERCHE.atrBars+RECHERCHE.pivotBars+3)return no('bougies clôturées insuffisantes');
 const valid=c.every((b,i)=>[b.o,b.h,b.l,b.c].every(n=>Number.isFinite(n)&&n>0)&&
   b.l<=Math.min(b.o,b.c)&&b.h>=Math.max(b.o,b.c)&&b.l<=b.h&&(!i||b.t>c[i-1].t));
 if(!valid)return no('bougies invalides, dupliquées ou dans le mauvais ordre');
 if(at-(c.at(-1).t+step)>=step)return no('dernière bougie clôturée attendue absente : fraîcheur indéterminée');
 const w=RECHERCHE.pivotBars,p=RECHERCHE.atrBars;
 const pivots=Structure.swings(c,w);
 const history=i=>pivots.filter(s=>s.i+w<i);
 const trs=c.map((b,i)=>i?Math.max(b.h-b.l,Math.abs(b.h-c[i-1].c),Math.abs(b.l-c[i-1].c)):b.h-b.l);
 const candidates=[],zones=new Set(),traceCases=[];
 for(let i=p+1;i<c.length;i++){
  const b=c[i],hi=history(i).filter(s=>s.type==='high'),lo=history(i).filter(s=>s.type==='low');
  const regime=medianTrend(hi,lo);
  if(!regime)continue; // A range breakout is not silently labelled BOS or CHoCH.
  const refH=hi.at(-1),refL=lo.at(-1);
  const up=c[i-1].c<=refH.price&&b.c>refH.price,down=c[i-1].c>=refL.price&&b.c<refL.price;
  if(up===down)continue;
  const dir=up?1:-1,atr=trs.slice(i-p,i).reduce((a,x)=>a+x,0)/p;
  if(cote(b)!==dir||atr<=0||Math.abs(b.c-b.o)<RECHERCHE.displacementAtr*atr)continue;
  let j=i-1;
  while(j>=Math.max(0,i-RECHERCHE.originLookback)&&cote(c[j])!==-dir)j--;
  if(j<Math.max(0,i-RECHERCHE.originLookback)||zones.has(dir+':'+c[j].t))continue;
  const zone={low:c[j].l,high:c[j].h,at:c[j].t};
  const firstDeparture=c.findIndex((x,k)=>k>j&&k<=i&&(up?x.l>zone.high:x.h<zone.low));
  if(firstDeparture<0){
   if(Number.isFinite(traceFrom)&&b.t+step>=traceFrom){
    const niveaux=c.slice(j+1,i+1).map(x=>up?x.l:x.h);
    traceCases.push({at:b.t+step,direction:up?'haussier':'baissier',zone,
     structure:{type:regime===dir?'BOS':'CHoCH',level:up?refH.price:refL.price,
       displacementMultiple:+(Math.abs(b.c-b.o)/atr).toFixed(3)},
     meilleurExtreme:up?Math.max(...niveaux):Math.min(...niveaux),
     bordRequis:up?zone.high:zone.low,raison:'Aucune bougie entière hors de la zone au plus tard à la cassure.'});
   }
   continue;
  }
  // Reject an observed data hole inside the setup's own formation window.
  // After formation, a gap makes freshness indeterminate, never an awarded star.
  if(c.slice(Math.max(0,j-RECHERCHE.sweepLookback),i+1).some((x,k,a)=>k>0&&x.t-a[k-1].t!==step))continue;
  zones.add(dir+':'+c[j].t);
  let sweep=null;
  for(let k=j;k>=Math.max(0,j-RECHERCHE.sweepLookback);k--){
   const before=history(k),h=before.filter(x=>x.type==='high').at(-1),l=before.filter(x=>x.type==='low').at(-1);
   const bar=c[k],ssl=l&&bar.l<l.price&&bar.c>l.price,bsl=h&&bar.h>h.price&&bar.c<h.price;
   if(ssl&&bsl)continue;
   if(dir>0?ssl:bsl){sweep={at:bar.t,index:k,side:up?'SSL':'BSL',level:up?l.price:h.price};break;}
  }
  const touches=(x)=>x.l<=zone.high&&x.h>=zone.low;
  const invalide=(x)=>up?x.c<zone.low:x.c>zone.high;
  const ret=c.findIndex((x,k)=>k>firstDeparture&&touches(x));
  const inv=c.findIndex((x,k)=>k>firstDeparture&&invalide(x));
  const trou=c.findIndex((x,k)=>k>firstDeparture&&x.t-c[k-1].t!==step);
  const state=inv>=0?'invalidated':trou>=0?'unknown':ret>=0?'mitigated':'fresh';
  const structure={type:regime===dir?'BOS':'CHoCH',at:b.t,confirmedAt:b.t+step,level:up?refH.price:refL.price,
    displacementMultiple:+(Math.abs(b.c-b.o)/atr).toFixed(3)};
  const ote=bandeOte(c,sweep?.index??j,i,dir);
  const grade=(stop,fresh)=>{
    const fvg=preuveFvg(c,j,i,stop,dir,zone);
    const evidence=[structure,fresh?{departureAt:c[firstDeparture].t}:null,sweep,fvg,ote&&inside(zone,ote)?ote:null];
    const checks=evidence.map((data,k)=>({label:LABELS[k],ok:!!data,preuve:data}));
    return {...etoiles(checks),criteres:checks};
  };
  const prior=ret>i&&(inv<0||inv>=ret)&&(trou<0||trou>ret)?
     {at:c[ret].t,...grade(ret-1,true)}:null;
  candidates.push({direction:up?'haussier':'baissier',zone,structure,etat:state,
    premierRetourAt:ret>=0?c[ret].t:null,invalidationAt:inv>=0?c[inv].t:null,
    qualificationAvantRetest:prior,ote, ...grade(c.length-1,state==='fresh')});
 }
 const trace=Number.isFinite(traceFrom)?{nbSortiesRefusees:traceCases.length,exemples:traceCases.slice(-3).reverse()}:undefined;
 return {...no(null),candidats:candidates.reverse().slice(0,8),...(trace?{trace}:{})};
}
module.exports={analyser,etoiles,bandeOte,preuveFvg,RECHERCHE};
