'use strict';

// A pure M15 segment, not a detector for the full trading methodology. The
// caller supplies explicitly dated levels chosen by its own, separately
// validated logic. No feed access, implicit execution parameters, or order.
const {eligiblePrefix}=require('./fractal-trend-research');
const {atr}=require('./structure');
const STEP=15*60_000;
const VERSION='m15-sweep-gap-ob-component-v1';
const sweepKinds={BUY:new Set(['EQL','SSL','SWING_LOW']),SELL:new Set(['EQH','BSL','SWING_HIGH'])};
const breakKinds=new Set(['CHOCH','BOS']);
const pending=Object.freeze([
 'Vérifier indépendamment la provenance des niveaux, le biais supérieur et la zone d’intérêt.',
 'Vérifier les invalidations externes, puis le rejet et le franchissement sur l’unité de confirmation.',
 'Résoudre le risque, le stop, les coûts et toutes les allocations d’objectif avant une simulation complète.'
]);

function explicitRules(r){
 if(!r||r.displacementMeasure!=='directional_body'||
    !['before_impulse','close_impulse'].includes(r.atrBasis)||
    !['wick','body'].includes(r.obBounds)||!['wick','close'].includes(r.fvgFill)||
    !Number.isFinite(r.minDisplacementAtr)||r.minDisplacementAtr<=0||
    !Number.isFinite(r.minFvgAtr)||r.minFvgAtr<=0||
    !Number.isInteger(r.maxRetestCandles)||r.maxRetestCandles<1)
  throw Error('Règles explicites requises : mesure du déplacement, ATR, seuils, bornes OB, comblement FVG et délai.');
 return {displacementMeasure:r.displacementMeasure,atrBasis:r.atrBasis,obBounds:r.obBounds,fvgFill:r.fvgFill,
  minDisplacementAtr:r.minDisplacementAtr,minFvgAtr:r.minFvgAtr,maxRetestCandles:r.maxRetestCandles};
}

function m15Open(v){return Number.isSafeInteger(v)&&v>=0&&v%STEP===0;}
function knownLevel(r,kinds){
 return !!r&&kinds.has(r.kind)&&m15Open(r.at)&&m15Open(r.knownAt)&&r.knownAt<=r.at&&Number.isFinite(r.level)&&r.level>0;
}

function inspect({bars,asOf,direction,levels,impulseAt,obSearchFrom,rules}={}){
 const bound=explicitRules(rules);
 const base={implementationVersion:VERSION,mode:'composant_recherche',timeframe:'15m',direction,
  qualificationExacte:false,publicationAutorisee:false,ordresAutorises:false,confirmation:'non_evaluee',pending,rules:bound};
 const state=(status,reason,details={})=>({...base,status,reason,...details});
 if(!Object.hasOwn(sweepKinds,direction)||!knownLevel(levels?.sweep,sweepKinds[direction])||
    !knownLevel(levels?.structure,breakKinds)||!m15Open(impulseAt)||!m15Open(obSearchFrom)||
    !(levels.sweep.at<levels.structure.at&&levels.structure.at<impulseAt&&obSearchFrom<impulseAt))
  return state('NOT_EVALUATED','CAUSAL_LEVELS_OR_SEQUENCE_REQUIRED');

 const rows=eligiblePrefix(bars,{step:STEP,asOf});
 if(rows.some(b=>!m15Open(b.t)))return state('NOT_EVALUATED','MISALIGNED_M15');
 const index=new Map(rows.map((b,i)=>[b.t,i]));
 const si=index.get(levels.sweep.at),bi=index.get(levels.structure.at),ii=index.get(impulseAt),oi=index.get(obSearchFrom);
 if(!Number.isInteger(si)||!Number.isInteger(bi)||!Number.isInteger(ii)||!Number.isInteger(oi))
  return state('NOT_EVALUATED','DECLARED_CANDLES_NOT_CLOSED_OR_MISSING');
 const buy=direction==='BUY',sign=buy?1:-1;
 const swept=rows[si], broken=rows[bi], beforeBreak=rows[bi-1], impulse=rows[ii];
 const sweepLevel=levels.sweep.level, breakLevel=levels.structure.level;
 const extremum=buy?swept.l:swept.h;
 if((extremum-sweepLevel)*sign>=0||(swept.c-sweepLevel)*sign<=0)
  return state('REJECTED','SWEEP_OR_RECLAIM_ABSENT');
 if(!beforeBreak||(beforeBreak.c-breakLevel)*sign>0||(broken.c-breakLevel)*sign<=0)
  return state('REJECTED','STRUCTURE_CLOSE_CROSSING_ABSENT');

 const left=rows[ii-1],right=rows[ii+1];
 if(!left||!right)return state('PENDING','FVG_THREE_CLOSES_REQUIRED');
 const basis=rows.slice(0,ii+(bound.atrBasis==='close_impulse'?1:0));
 const a=atr(basis,14);
 if(!(a>0))return state('NOT_EVALUATED','ATR_14_UNAVAILABLE');
 const displacement=(impulse.c-impulse.o)*sign;
 if(displacement<bound.minDisplacementAtr*a)return state('REJECTED','DISPLACEMENT_BELOW_THRESHOLD');
 const fvg={low:buy?left.h:right.h,high:buy?right.l:left.l,formedAt:right.t+STEP,
  candles:[left.t,impulse.t,right.t]};
 if(fvg.high<=fvg.low||fvg.high-fvg.low<bound.minFvgAtr*a)
  return state('REJECTED','FVG_ABSENT_OR_BELOW_THRESHOLD');

 let origin=null;
 for(let i=ii-1;i>=oi;i--)if((rows[i].c-rows[i].o)*sign<0){origin=rows[i];break;}
 if(!origin)return state('REJECTED','NO_OPPOSITE_CANDLE_IN_DECLARED_WINDOW');
 const ob={at:origin.t,low:bound.obBounds==='wick'?origin.l:Math.min(origin.o,origin.c),
  high:bound.obBounds==='wick'?origin.h:Math.max(origin.o,origin.c)};
 const overlap={low:Math.max(ob.low,fvg.low),high:Math.min(ob.high,fvg.high)};
 if(overlap.high<=overlap.low)return state('REJECTED','OB_FVG_NO_POSITIVE_OVERLAP');

 const details={evidence:{sweep:{at:swept.t,knownAt:levels.sweep.knownAt,level:sweepLevel,kind:levels.sweep.kind,extremum},
  structure:{at:broken.t,knownAt:levels.structure.knownAt,level:breakLevel,kind:levels.structure.kind},
  impulseAt,atr14:a,atrBasis:bound.atrBasis,displacement,fvg,ob,overlap},retestAt:null};
 for(let j=ii+2;j<rows.length;j++){
  const bar=rows[j],count=j-ii-1,distal=buy?ob.low:ob.high;
  // If OHLC cannot order multiple events, a visible invalidation is never
  // converted into a favorable first retest.
  if((bar.c-distal)*sign<0)return state('INVALIDATED','OB_DISTAL_CLOSE',{...details,invalidatedAt:bar.t+STEP});
  const fill=bound.fvgFill==='close'?bar.c:(buy?bar.l:bar.h);
  if((fill-(buy?fvg.low:fvg.high))*sign<=0)
   return state('INVALIDATED','FVG_FILLED',{...details,invalidatedAt:bar.t+STEP});
  if(!details.retestAt&&count<=bound.maxRetestCandles&&bar.l<=overlap.high&&bar.h>=overlap.low)
   details.retestAt=bar.t+STEP;
  if(!details.retestAt&&count>=bound.maxRetestCandles)return state('EXPIRED','NO_RETEST_IN_DECLARED_WINDOW',details);
 }
 return details.retestAt?state('RETEST_OBSERVED','LOWER_TIMEFRAME_CONFIRMATION_REQUIRED',details):
  state('PENDING','FIRST_RETEST_REQUIRED',details);
}

module.exports={inspect,STEP,VERSION};
