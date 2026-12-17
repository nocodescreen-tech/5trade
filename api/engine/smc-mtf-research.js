'use strict';

const {eligiblePrefix,describeStructure}=require('./fractal-trend-research');
const {swings}=require('./structure');
const M15=require('./m15-sweep-gap-ob');
const TF=Object.freeze({H4:14400000,H1:3600000,M15:900000,M5:300000});
const VERSION='smc-mtf-causal-diagnostic-v1';
const positive=n=>Number.isFinite(n)&&n>0;
const int=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max;
const aligned=(n,step)=>Number.isSafeInteger(n)&&n>=0&&n%step===0;
function validateRules(r){
 const h4=r?.h4,h1=r?.h1,m5=r?.m5;
 if(h4?.bias!=='aligned_swings_and_break'||!int(h4.pivotWidth,1,8)||!int(h4.breakLookback,1,256)||
    !['wick','body'].includes(h1?.bounds)||!['sweep_extreme_inside','sweep_range_intersects'].includes(h1?.relation)||
    h1?.invalidation!=='distal_close'||!positive(m5?.rejectionWickBodyRatio)||!int(m5.pivotWidth,1,8)||
    !int(m5.confirmationWindow,2,144)||m5?.oppositeBreak!=='closed_pivot'||!int(m5.structureLookback,2*m5.pivotWidth+1,600)||!r?.m15)
  throw Error('Déclarer les règles de preuve H4, zone H1, rejet et confirmation M5, et les paramètres M15 du rejeu.');
 return r;
}

function readSeries(series,scope,asOf){
 if(typeof scope?.symbol!=='string'||!scope.symbol||typeof scope?.provider!=='string'||!scope.provider||
    !Number.isSafeInteger(asOf)||asOf<0)throw Error('Identité fournisseur/instrument et date de rejeu requises.');
 return Object.fromEntries(Object.entries(TF).map(([tf,step])=>{
  const source=series?.[tf];
  if(source?.symbol!==scope.symbol||source?.provider!==scope.provider||source?.timeframe!==tf||
      !Array.isArray(source?.candles)||source.candles.length>50000)
   throw Error('Série '+tf+' absente ou hors périmètre ; aucune substitution.');
  const rows=eligiblePrefix(source.candles,{step,asOf});
  if(rows.some(b=>!aligned(b.t,step)))throw Error('Horodatage '+tf+' hors grille.');
  return [tf,rows];
 }));
}

function endIndex(rows,when,step){
 let lo=0,hi=rows.length;
 while(lo<hi){const m=(lo+hi)>>>1;if(rows[m].t+step<=when)lo=m+1;else hi=m;}
 return lo;
}
function fresh(last,at,step){return !!last&&at-(last.t+step)>=0&&at-(last.t+step)<step;}
function crossed(previous,bar,price,sign){
 return !!previous&&Number.isFinite(price)&&(previous.c-price)*sign<=0&&(bar.c-price)*sign>0;
}
function biasProof(rows,n,r){
 const past=rows.slice(0,n);
 const pivots=swings(past,r.pivotWidth);
 const trend=describeStructure(pivots);
 const sign=trend==='haussiere'?1:trend==='baissiere'?-1:0;
 if(!sign)return null;
 for(let i=n-1;i>0&&i>=n-r.breakLookback;i--){
  // Only references confirmed before the breakout. A more recent break
  // in the opposite direction invalidates the concordant-swing reading.
  for(const side of [1,-1]){
   const pivot=pivots.findLast(p=>p.type===(side===1?'high':'low')&&p.i+r.pivotWidth<i);
   if(pivot&&crossed(past[i-1],past[i],pivot.price,side)){
    if(side!==sign)return null;
    return {direction:sign===1?'BUY':'SELL',breakConfirmedAt:past[i].t+TF.H4,
     reference:pivot.price,pivotConfirmedAt:past[pivot.i+r.pivotWidth].t+TF.H4};
   }
  }
 }
 return null;
}
function h1Zone(rows,originAt,r){
 const bar=rows.find(b=>b.t===originAt);
 if(!bar)return null;
 const low=r.bounds==='wick'?bar.l:Math.min(bar.o,bar.c),high=r.bounds==='wick'?bar.h:Math.max(bar.o,bar.c);
 return high>low?{low,high,knownAt:bar.t+TF.H1,originAt}:null;
}
const outside=(bar,zone,sign)=>(bar.c-(sign===1?zone.low:zone.high))*sign<0;
const intersects=(bar,zone)=>bar.l<=zone.high&&bar.h>=zone.low;
function rejection(bar,zone,sign,minRatio){
 const body=(bar.c-bar.o)*sign,wick=sign===1?Math.min(bar.c,bar.o)-bar.l:bar.h-Math.max(bar.c,bar.o);
 return intersects(bar,zone)&&body>0&&wick>=body*minRatio&&(bar.c-(sign===1?zone.high:zone.low))*sign>0;
}

function examine(rows,scope,r,proposal,asOf){
 const dir=proposal?.direction,sign=dir==='BUY'?1:dir==='SELL'?-1:0;
 const sweepAt=proposal?.levels?.sweep?.at;
 const common={id:proposal?.id??null,direction:dir??null,status:'NOT_EVALUATED',version:VERSION,scope,timeframes:['H4','H1','M15','M5'],
  researchOnly:true,qualificationExacte:false,publicationAutorisee:false,ordresAutorises:false,
  planBloque:'Règles de stop, coûts et allocation des objectifs, dont un éventuel objectif inaccessible, à valider séparément.'};
 const reply=(status,reason,extra={})=>({...common,status,reason,...extra});
 if(!sign||!aligned(sweepAt,TF.M15)||!aligned(proposal?.h1OriginAt,TF.H1))
  return reply('NOT_EVALUATED','DIRECTION_AND_DATED_REFERENCES_REQUIRED');
 if(sweepAt+TF.M15>asOf)return reply('PENDING','M15_SWEEP_CANDLE_NOT_CLOSED');
 const h4Cache=new Map();
 const h4At=at=>{
  const n=endIndex(rows.H4,at,TF.H4);
  if(!fresh(rows.H4[n-1],at,TF.H4))return null;
  if(!h4Cache.has(n))h4Cache.set(n,biasProof(rows.H4,n,r.h4));
  return h4Cache.get(n);
 };
 const initial=h4At(sweepAt);
 if(initial?.direction!==dir)return reply('BLOCKED','H4_BIAS_NOT_PROVEN_AT_SWEEP');
 const zone=h1Zone(rows.H1,proposal.h1OriginAt,r.h1);
 if(!zone||zone.knownAt>sweepAt||!fresh(rows.H1[endIndex(rows.H1,sweepAt,TF.H1)-1],sweepAt,TF.H1))
  return reply('BLOCKED','H1_ZONE_NOT_KNOWN_AT_SWEEP');
 const sweepBar=rows.M15.find(b=>b.t===sweepAt);
 if(!sweepBar)return reply('PENDING','M15_SWEEP_CANDLE_NOT_CLOSED');
 const extreme=sign===1?sweepBar.l:sweepBar.h;
 const relation=r.h1.relation==='sweep_extreme_inside'?extreme>=zone.low&&extreme<=zone.high:intersects(sweepBar,zone);
 if(!relation)return reply('BLOCKED','M15_SWEEP_OUTSIDE_DECLARED_H1_ZONE');
 const h1Failure=rows.H1.find(b=>b.t>=zone.knownAt&&outside(b,zone,sign));
 if(h1Failure&&h1Failure.t+TF.H1<=sweepAt)return reply('INVALIDATED','H1_DISTAL_CLOSE_BEFORE_SWEEP');

 const middle=M15.inspect({bars:rows.M15,asOf,direction:dir,levels:proposal.levels,impulseAt:proposal.impulseAt,
  obSearchFrom:proposal.obSearchFrom,rules:r.m15});
 const upper={h4:initial,h1:zone};
 const evidence={...upper,m15:middle.evidence??null,retestAt:middle.retestAt??null};
 if(!middle.retestAt)return reply(middle.status,middle.reason,{evidence});
 // Check every higher closure between the initial setup and this M5 close.
 // First bad H4 is sticky, even if the original bias returns afterwards.
 let nextH4=endIndex(rows.H4,sweepAt,TF.H4);
 let unavailableUntil=null;
 function higherStatus(at){
  while(nextH4<rows.H4.length&&rows.H4[nextH4].t+TF.H4<=at){
   const closedAt=rows.H4[nextH4++].t+TF.H4;
   if(h4At(closedAt)?.direction!==dir)unavailableUntil??=closedAt;
  }
  if(unavailableUntil!==null||h4At(at)?.direction!==dir)return 'H4_BIAS_LOST_OR_UNPROVEN';
  if(!fresh(rows.H1[endIndex(rows.H1,at,TF.H1)-1],at,TF.H1))return 'H1_SERIES_INCOMPLETE';
  if(h1Failure&&h1Failure.t+TF.H1<=at)return 'H1_DISTAL_CLOSE';
  return null;
 }
 const from=endIndex(rows.M5,middle.retestAt,TF.M5);
 if(from<2*r.m5.pivotWidth+1||rows.M5[from]?.t!==middle.retestAt)
  return reply('PENDING','M5_CONTIGUOUS_CONFIRMATION_HISTORY_REQUIRED',{evidence});
 let rejectedAt=null;
 for(let i=from;i<rows.M5.length&&i<from+r.m5.confirmationWindow;i++){
  const bar=rows.M5[i],at=bar.t+TF.M5;
  if(!fresh(rows.M15[endIndex(rows.M15,at,TF.M15)-1],at,TF.M15))
   return reply('BLOCKED','M15_CLOSED_SERIES_INCOMPLETE',{evidence});
  if(middle.invalidatedAt!=null&&middle.invalidatedAt<=at)return reply('INVALIDATED',middle.reason,{evidence,invalidatedAt:middle.invalidatedAt});
  const upperFailure=higherStatus(at);
  if(upperFailure)return reply('INVALIDATED',upperFailure,{evidence,invalidatedAt:at});
  const gap=middle.evidence.fvg;
  const fill=sign===1?bar.l:bar.h;
  if(r.m15.fvgFill==='wick'&&(fill-(sign===1?gap.low:gap.high))*sign<=0)
   return reply('INVALIDATED','FVG_FILLED_ON_M5',{evidence,invalidatedAt:at});
  const pivots=swings(rows.M5.slice(Math.max(0,i-r.m5.structureLookback),i),r.m5.pivotWidth);
  const inDirection=pivots.findLast(p=>p.type===(sign===1?'high':'low'));
  const opposite=pivots.findLast(p=>p.type===(sign===1?'low':'high'));
  const previous=rows.M5[i-1];
  if(crossed(previous,bar,opposite?.price,-sign))
   return reply('INVALIDATED','M5_OPPOSITE_STRUCTURE_BREAK',{evidence,invalidatedAt:at});
  if(!rejectedAt){
   if(rejection(bar,middle.evidence.overlap,sign,r.m5.rejectionWickBodyRatio))rejectedAt=at;
   continue;
  }
  if(crossed(previous,bar,inDirection?.price,sign))
   return reply('CONFIRMATION_OBSERVED','RESEARCH_SEGMENT_ONLY',{evidence:{...evidence,m5:{rejectionConfirmedAt:rejectedAt,
    breakConfirmedAt:at,breakPrice:inDirection.price}},theoreticalNextOpenAt:at,price:null});
 }
 if(middle.invalidatedAt!=null&&middle.invalidatedAt<=asOf)
  return reply('INVALIDATED',middle.reason,{evidence,invalidatedAt:middle.invalidatedAt});
 return reply(rows.M5.length>=from+r.m5.confirmationWindow?'EXPIRED':'PENDING',
  rejectedAt?'M5_DIRECTIONAL_BREAK_REQUIRED':'M5_REJECTION_REQUIRED',{evidence});
}

function replay({series,scope,rules,proposals,asOf}={}){
 const config=validateRules(rules);
 if(!Array.isArray(proposals)||!proposals.length||proposals.length>64)throw Error('Proposer 1 à 64 séquences datées.');
 const rows=readSeries(series,scope,asOf);
 return {mode:'diagnostic_mtf_recherche',version:VERSION,qualificationExacte:false,publicationAutorisee:false,ordresAutorises:false,
  outcomes:proposals.map(p=>examine(rows,{symbol:scope.symbol,provider:scope.provider},config,p,asOf))};
}
module.exports={replay,VERSION,TF};
