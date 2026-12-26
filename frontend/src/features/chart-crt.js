'use strict';
(function(root){
 const durations={'1m':60e3,'5m':300e3,'15m':900e3,'30m':1800e3,'1h':3600e3,'2h':7200e3,'4h':14400e3,'8h':28800e3,'1d':86400e3,'1w':604800e3};
 const labels={'1m':'M1','5m':'M5','15m':'M15','30m':'M30','1h':'H1','2h':'H2','4h':'H4','8h':'H8','1d':'D1','1w':'W1'};
 const version='crt-observation-v1';
 const sane=x=>Number.isSafeInteger(x.t)&&[x.o,x.h,x.l,x.c].every(p=>Number.isFinite(p)&&p>0)&&x.h>=Math.max(x.o,x.c,x.l)&&x.l<=Math.min(x.o,x.c,x.h);
 function closedAt(bars,d,now){
  if(!Array.isArray(bars))return null;
  const out=bars.filter(b=>b?.closed===true&&(Number.isSafeInteger(b.t)?b.t+d<=now:true));
  return out.every((b,i)=>sane(b)&&(!i||b.t>out[i-1].t))?out:null;
 }
 function analyze({referenceBars,triggerBars,referenceTf,triggerTf,nowMs,config={},instrument=null,provider=null}={}){
  const r=durations[referenceTf],d=durations[triggerTf],
   {referenceOpenMs=null,referenceUtcHour=null,referenceUtcWeekday=null,pivotWidth=2,maxTriggerBars=24,tickSize=null,gapPolicy='reject',invalidation='close'}=config??{};
  const none=(status,reason)=>({id:null,status,reason,reference:null,sweep:null,confirmation:null,levels:[],transitions:[]});
  if(!r||!d||r<d||r%d||!Number.isSafeInteger(nowMs)||!Number.isInteger(pivotWidth)||pivotWidth<1||pivotWidth>10||
   !Number.isInteger(maxTriggerBars)||maxTriggerBars<1||maxTriggerBars>500||!(tickSize===null||Number.isFinite(tickSize)&&tickSize>0)||
   !['reject','allow'].includes(gapPolicy)||!['close','wick'].includes(invalidation)||
   !(referenceOpenMs===null||Number.isSafeInteger(referenceOpenMs))||
   !(referenceUtcHour===null||Number.isInteger(referenceUtcHour)&&referenceUtcHour>=0&&referenceUtcHour<=23)||
   !(referenceUtcWeekday===null||Number.isInteger(referenceUtcWeekday)&&referenceUtcWeekday>=0&&referenceUtcWeekday<=6))return none('UNAVAILABLE','INVALID_PROFILE');
  const references=closedAt(referenceBars,r,nowMs),triggers=closedAt(triggerBars,d,nowMs);
  if(!references||!triggers)return none('UNAVAILABLE','INVALID_CANDLES');
  if(!triggers.length)return none('UNAVAILABLE','NO_CLOSED_TRIGGER');
  const last=triggers.at(-1);
  const ref=references.filter(x=>x.t+r<=last.t&&(referenceOpenMs===null||x.t===referenceOpenMs)&&
   (referenceUtcHour===null||new Date(x.t).getUTCHours()===referenceUtcHour)&&
   (referenceUtcWeekday===null||new Date(x.t).getUTCDay()===referenceUtcWeekday)).at(-1);
  if(!ref)return none('UNAVAILABLE','NO_CLOSED_REFERENCE');
  if(ref.h===ref.l)return none('UNAVAILABLE','ZERO_REFERENCE_RANGE');
  const after=triggers.filter(x=>x.t>=ref.t+r);
  if(after.some(x=>(x.t-(ref.t+r))%d!==0)||(gapPolicy==='reject'&&after.some((x,i)=>x.t!==(i?after[i-1].t+d:ref.t+r))))return none('UNAVAILABLE','TRIGGER_GAP_OR_MISALIGNMENT');
  const reference={instrument,provider,tf:referenceTf,openTime:ref.t,closeTime:ref.t+r,high:ref.h,low:ref.l,mid:(ref.h+ref.l)/2,open:ref.o,close:ref.c};
  const id=JSON.stringify([version,provider,instrument,referenceTf,triggerTf,ref.t,pivotWidth,maxTriggerBars,tickSize,gapPolicy,invalidation]);
  const levels=[['high','High'],['mid','50 %'],['low','Low'],['open','Ouverture'],['close','Clôture']].map(([kind,label])=>({
   id:id+'#'+kind,kind:'crt',level:kind,price:reference[kind],from:ref.t/1000,to:last.t/1000,
   color:'#a78bfa',sourceTf:referenceTf,displayTf:triggerTf,label:'CRT '+label+' '+labels[referenceTf]+(referenceTf===triggerTf?'':' → '+labels[triggerTf]),instrument,provider,version
  }));
  const transitions=[];
  const transition=(status,time,reason)=>transitions.push({status,time,reason});
  transition('AWAITING_SWEEP',ref.t+r,'REFERENCE_CLOSED');
  let sweep=null,confirmation=null,pendingPivot=null;
  const changed=(above,a,b)=>tickSize===null?(above?a>b:a<b):(above?a-b:b-a)>=tickSize*(1-1e-8);
  const inside=price=>price>ref.l&&price<ref.h;
  // Search only the trigger candles whose closing times precede the sweep.
  // A pivot requires all of its right-hand neighbours then, not at replay end.
  function structureBefore(time,side){
   const prefix=triggers.filter(x=>x.t+d<=time);
   for(let i=prefix.length-1-pivotWidth;i>=pivotWidth;i--){
    const p=prefix[i],near=prefix.slice(i-pivotWidth,i+pivotWidth+1).filter((_,j)=>j!==pivotWidth);
    if(near.some((x,j)=>x.t!==p.t+(j+(j>=pivotWidth?1:0)-pivotWidth)*d))continue;
    const bullish=side==='low',price=bullish?p.h:p.l;
    if(near.every(x=>changed(bullish,price,bullish?x.h:x.l))&&
      !prefix.slice(i+pivotWidth+1).some(x=>changed(bullish,x.c,price)))return {price,anchorTime:p.t,knownTime:prefix[i+pivotWidth].t+d};
   }
   return null;
  }
  const limit=ref.t+r+maxTriggerBars*d;
  for(const x of after){
   const at=x.t+d;
   if(at>limit){transition('EXPIRED',limit,'WINDOW_ELAPSED');break;}
   const down=changed(false,x.l,ref.l),up=changed(true,x.h,ref.h);
   if(down&&up){transition('INVALIDATED',at,'AMBIGUOUS_TWO_SIDED_SWEEP');break;}
   if(!sweep){
    if(!down&&!up)continue;
    // A single explicitly declared rule: same-bar reclaim from an inside open.
    // An outside close is not a sweep, nor can a later reclaim rescue it.
    if(!inside(x.c)||x.o<ref.l||x.o>ref.h){
     if((down&&x.c<=ref.l)||(up&&x.c>=ref.h)){transition('INVALIDATED',at,'NO_SAME_BAR_REENTRY');break;}
     continue;
    }
    const side=down?'low':'high',direction=down?'bullish':'bearish';
    pendingPivot=structureBefore(x.t,side);
    sweep={side,direction,time:at,openTime:x.t,price:down?x.l:x.h,reentryClose:x.c,tf:triggerTf,
     intermediateTarget:(ref.h+ref.l)/2,oppositeTarget:down?ref.h:ref.l,invalidationPrice:down?x.l:x.h};
    transition('AWAITING_CONFIRMATION',at,pendingPivot?'ONE_SIDED_SWEEP_REENTERED':'NO_PRE_SWEEP_CONFIRMED_PIVOT');
    continue;
   }
   const bullish=sweep.direction==='bullish';
   if(changed(!bullish,invalidation==='wick'?(bullish?x.l:x.h):x.c,sweep.invalidationPrice)){
    transition('INVALIDATED',at,'SWEEP_EXTREME_BROKEN');break;
   }
   if(!confirmation&&pendingPivot&&changed(bullish,x.c,pendingPivot.price)){
    confirmation={time:at,openTime:x.t,close:x.c,tf:triggerTf,structure:pendingPivot};
    transition('CONFIRMED',at,'CLOSE_BEYOND_PRE_SWEEP_STRUCTURE');
   }
   if(confirmation&&x.t>=confirmation.time&&(bullish?x.h>=sweep.oppositeTarget:x.l<=sweep.oppositeTarget)){
    transition('COMPLETED',at,'OPPOSITE_RANGE_REACHED');break;
   }
  }
  if(nowMs>=limit&&['AWAITING_SWEEP','AWAITING_CONFIRMATION'].includes(transitions.at(-1).status))transition('EXPIRED',limit,'WINDOW_ELAPSED');
  const {status,reason}=transitions.at(-1);
  return {id,status,reason,reference,sweep,confirmation,levels,transitions,version,observationOnly:true};
 }
 const methods={analyze,durations,version};
 if(typeof module==='object'&&module.exports)module.exports=methods;else root.FiveTradeChartCRT=methods;
})(typeof window!=='undefined'?window:globalThis);
