'use strict';

// Read-only research primitives for the original Fractal Trend fiche. A
// structural candidate is deliberately not a strategy verdict or trade plan.
const {swings,atr}=require('./structure');
const {ema}=require('./indicators');
const MISSING=Object.freeze([
 'Association exacte des unités d’exécution et de confirmation',
 'Combinaison exacte des filtres EMA50/EMA200',
 'Définition et tolérance chiffrée de la zone de pullback',
 'Seuils de spread, de distance à la cassure, d’ATR et d’espacement entre fractales',
 'Marge ATR du stop et règle de sélection des objectifs structurels',
 'Allocations TP1/TP2/TP3 et formule du trailing'
]);
const MIN_RR=2, EMA_LONGUE=200;
function eligiblePrefix(bars,{step,asOf}) {
 if(!Array.isArray(bars)||!Number.isSafeInteger(step)||step<=0||!Number.isSafeInteger(asOf)||asOf<0)
  throw Error('Série, durée et instant de référence explicites requis.');
 // Future or forming candles cannot influence either OHLC validation or the pivot.
 if(bars.some(b=>!Number.isSafeInteger(b?.t)||b.t<0||!Number.isSafeInteger(b.t+step)))
  throw Error('Horodatage de bougie non vérifiable.');
 const mature=bars.filter(b=>b.t+step<=asOf);
 for(const [i,b] of mature.entries()){
  if(b.closed!==true||![b.o,b.h,b.l,b.c].every(x=>Number.isFinite(x)&&x>0)||
     b.l>Math.min(b.o,b.c)||b.h<Math.max(b.o,b.c))
   throw Error('Bougie clôturée invalide.');
  if(i>0&&b.t-mature[i-1].t!==step)
   throw Error('Historique non continu ou non chronologique.');
 }
 return mature;
}
function confirmed(bars,step) {
 return swings(bars,2).map(({type,price,i,t})=>({type,price,pivotAt:t,confirmedAt:bars[i+2].t+step}));
}
function describeStructure(pivots) {
 const highs=pivots.filter(p=>p.type==='high').slice(-2);
 const lows=pivots.filter(p=>p.type==='low').slice(-2);
 if(highs.length<2||lows.length<2)return 'indeterminee';
 if(highs[1].price>highs[0].price&&lows[1].price>lows[0].price)return 'haussiere';
 if(highs[1].price<highs[0].price&&lows[1].price<lows[0].price)return 'baissiere';
 return 'mixte';
}
function inspect({bars,higherBars,step,higherStep,asOf}={}){
 if(![60000,300000,900000].includes(step)||![900000,3600000].includes(higherStep)||higherStep<=step)
  throw Error('Unités de recherche incompatibles avec le cadre M1/M5/M15 → M15/H1.');
 const candles=eligiblePrefix(bars,{step,asOf});
 const boundaries={mode:'recherche_partielle',statut:'non_evalue',ficheValidee:false,publication:false,ordres:false,minimumR:MIN_RR,manquants:MISSING};
 const last=candles.at(-1);
 if(!last)return {...boundaries,candidat:null,raison:'Aucune clôture.'};
 const checkedAt=last.t+step;
 const higher=eligiblePrefix(higherBars,{step:higherStep,asOf:checkedAt});
 const pre=candles.slice(0,-1);
 const prev=pre.at(-1);
 const pivots=confirmed(pre,step);
 const trend=describeStructure(pivots);
 const confirmation=describeStructure(confirmed(higher,higherStep));
 const ema50=ema(candles,50).at(-1)??null, ema200=ema(candles,EMA_LONGUE).at(-1)??null;
 const metrics={checkedAt,close:last.c,ema50,ema200,atr14:atr(candles,14),tendance:trend,confirmation};
 const out={...boundaries,metrics,candidat:null};
 if(asOf-checkedAt>=step)return {...out,raison:'Clôture d’exécution périmée.'};
 if(!higher.length||checkedAt-(higher.at(-1).t+higherStep)>=higherStep||confirmation==='indeterminee')
  return {...out,raison:'Structure de confirmation non vérifiable.'};
 if(ema50===null||ema200===null||!(metrics.atr14>0))
  return {...out,raison:'Historique EMA/ATR insuffisant.'};
 out.statut='evalue';
 if(!prev||!['haussiere','baissiere'].includes(trend))
  return {...out,raison:'Structure directionnelle non établie.'};
 if((trend==='haussiere'&&confirmation==='baissiere')||(trend==='baissiere'&&confirmation==='haussiere'))
  return {...out,raison:'Structure supérieure opposée.'};
 const up=trend==='haussiere';
 const reference=pivots.filter(p=>p.type===(up?'high':'low')).at(-1);
 const oppose=pivots.filter(p=>p.type===(up?'low':'high')).at(-1);
 const crossed=up?prev.c<=reference.price&&last.c>reference.price:prev.c>=reference.price&&last.c<reference.price;
 if(!crossed)return {...out,raison:'Aucune cassure stricte à la clôture.'};
 return {...out,candidat:{type:'cassure_structure_seulement',sens:trend,niveau:reference,pivotOppose:oppose,
  conditionPullback:'non_evaluee',conditionsEma:'valeurs_mesurees_regle_exacte_non_specifiee'}};
}
module.exports={inspect,eligiblePrefix,confirmed,describeStructure,MIN_RR,EMA_LONGUE};
