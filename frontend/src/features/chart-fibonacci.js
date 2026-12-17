'use strict';
(function(root){
 const VERSION='chart-fibonacci/1';
 const RETRACEMENTS=Object.freeze([0,.236,.382,.5,.618,.65,.705,.786,.886,1]);
 const EXTENSIONS=Object.freeze([1.272,1.618,2,2.618,4.236]);
 const validBar=b=>b?.closed===true&&Number.isSafeInteger(b.t)&&b.t>=0&&[b.o,b.h,b.l,b.c].every(n=>Number.isFinite(n)&&n>0)&&b.h>=Math.max(b.o,b.l,b.c)&&b.l<=Math.min(b.o,b.h,b.c);
 const retracement=(a,b,r)=>b+(a-b)*r;
 const extension=(a,b,r)=>a+(b-a)*r;
 const projection=(a,b,c,r)=>c+(b-a)*r;
 const sec=b=>b.t/1000;
 const invalidReason='Pas d’impulsion avec cassure structurelle clôturée et seuil ATR atteint';
 function ratios(raw, defaults, filter){
  return [...new Set((Array.isArray(raw)?raw:defaults).filter(v=>Number.isFinite(v)&&filter(v)))].sort((a,b)=>a-b);
 }
 function isBand(raw){return Array.isArray(raw)&&raw.length===2&&raw.every(x=>Number.isFinite(x)&&x>=0&&x<=1)&&raw[0]<raw[1];}
 function analyze({bars,pivots,tf,label=tf,config={},scope={}}={}){
  const empty=reason=>({impulse:null,levels:[],zones:[],projections:[],status:'unavailable',reason});
  if(!Array.isArray(bars)||!Array.isArray(pivots)||bars.length<16||!tf||
     bars.some((b,i)=>!validBar(b)||(i>0&&b.t<=bars[i-1].t)))return empty('Bougies clôturées, valides et chronologiques requises');
  config=config??{};
  const minimumAtr=config.minImpulseAtr??1.5;
  const golden=config.goldenZone??[.618,.65],ote=config.ote??[.62,.79];
  if(!(Number.isFinite(minimumAtr)&&minimumAtr>0)||!isBand(golden)||!isBand(ote))return empty('Paramètres Fibonacci invalides');
  const local=pivots.filter(p=>p&&['high','low'].includes(p.kind)&&Number.isInteger(p.i)&&p.i>=2&&
   p.confirmed===p.i+2&&p.confirmed<bars.length&&p.at===sec(bars[p.i])&&p.price===bars[p.i][p.kind==='high'?'h':'l']&&
   [p.i-2,p.i-1,p.i+1,p.i+2].every(j=>p.kind==='high'?bars[j].h<p.price:bars[j].l>p.price))
   .sort((a,b)=>a.i-b.i);
  const single=local.filter((p,i,all)=>all[i-1]?.i!==p.i&&all[i+1]?.i!==p.i);
  const tr=bars.map((b,i)=>i?Math.max(b.h-b.l,Math.abs(b.h-bars[i-1].c),Math.abs(b.l-bars[i-1].c)):b.h-b.l);
  const atrBefore=i=>i<15?null:tr.slice(i-14,i).reduce((a,b)=>a+b,0)/14;
  let leg;
  for(let i=0;i<single.length;i++){
   const tip=single[i], origin=single.slice(0,i).findLast(p=>p.kind!==tip.kind);
   if(!origin||origin.confirmed>=tip.i)continue;
   const structure=single.findLast(p=>p.kind===tip.kind&&p.confirmed<=origin.i);
   if(!structure)continue;
   const bull=tip.kind==='high',measure=tip.price-origin.price;
   if(bull?measure<=0:measure>=0)continue;
   const breakIndex=bars.findIndex((b,k)=>k>origin.confirmed&&k<=tip.i&&
    (bull?b.c>structure.price&&bars[k-1].c<=structure.price:b.c<structure.price&&bars[k-1].c>=structure.price));
   const a=atrBefore(breakIndex);
   if(breakIndex<0||!(a>0)||Math.abs(measure)<a*minimumAtr)continue;
   if(bars.slice(origin.i+1,tip.i+1).some(b=>bull?b.l<origin.price:b.h>origin.price))continue;
   leg={origin,tip,structure,breakIndex,bull,atr:a};
  }
  if(!leg)return {...empty(invalidReason),status:'no-impulse'};
  const {origin,tip,structure,breakIndex,bull}=leg;
  const invalidIndex=bars.findIndex((b,i)=>i>breakIndex&&(bull?b.c<origin.price:b.c>origin.price));
  const invalidatedAt=invalidIndex<0?null:sec(bars[invalidIndex]);
  const status=invalidatedAt===null?'confirmed':'invalidated';
  const to=invalidatedAt??sec(bars.at(-1));
  const from=origin.at, anchors={origin:{time:origin.at,price:origin.price},tip:{time:tip.at,price:tip.price}};
  const scopeId=[scope?.provider??'',scope?.symbol??scope?.instrument??'',tf].map(encodeURIComponent).join(':');
  const id=[VERSION,scopeId,origin.at,tip.at,bull?'bull':'bear'].join(':');
  const meta={instrument:scope?.symbol??scope?.instrument??null,provider:scope?.provider??null,sourceTf:tf,displayTf:scope?.displayTf??tf,version:VERSION,
   confirmedAt:sec(bars[tip.confirmed]),detectedAt:sec(bars[breakIndex]),status,invalidatedAt,anchors,from,to,
   provenance:'closed-candles',invalidation:{type:'close-beyond-origin',price:origin.price}};
  const line=(kind,ratio,price,extra={})=>({...meta,id:id+':'+kind+':'+ratio,kind,ratio,price,color:'#d6a64f',
   label:(kind==='fibonacci-retracement'?'Fib':kind==='fibonacci-extension'?'Ext. Fib':'Proj. Fib')+' '+ratio+' '+label,...extra});
  const retraces=ratios(config.retracements,RETRACEMENTS,v=>v>=0&&v<=1).map(r=>line('fibonacci-retracement',r,retracement(origin.price,tip.price,r)));
  const extendsBy=ratios(config.extensions,EXTENSIONS,v=>v>1);
  const extensions=extendsBy.map(r=>line('fibonacci-extension',r,extension(origin.price,tip.price,r))).filter(x=>x.price>0);
  const zone=(kind,band,title)=>{
   const [p,q]=band.map(r=>retracement(origin.price,tip.price,r));
   return {...meta,id:id+':'+kind,kind,ratios:[...band],low:Math.min(p,q),high:Math.max(p,q),label:title+' '+label,color:'#d6a64f',fill:'rgba(214,166,79,.10)'};
  };
  const c=single.find(p=>p.i>tip.i&&p.kind===origin.kind&&p.confirmed>tip.confirmed&&
   (invalidIndex<0||p.confirmed<invalidIndex)&&p.price>Math.min(origin.price,tip.price)&&p.price<Math.max(origin.price,tip.price));
  const projections=c?extendsBy.map(r=>line('fibonacci-projection',r,projection(origin.price,tip.price,c.price,r),
   {id:id+':fibonacci-projection:'+c.at+':'+r,from:c.at,confirmedAt:sec(bars[c.confirmed]),anchors:{...anchors,correction:{time:c.at,price:c.price}}})).filter(x=>x.price>0):[];
  const impulse={...meta,id,direction:bull?'bullish':'bearish',atrAtBreak:leg.atr,breakLevel:structure.price,
   transitions:[{status:'confirmed',at:meta.confirmedAt},...(invalidatedAt===null?[]:[{status:'invalidated',at:Math.max(meta.confirmedAt,invalidatedAt),observedAt:invalidatedAt}])]};
  return {impulse,levels:[...retraces,...extensions],zones:[zone('golden-zone',golden,'Golden Zone'),zone('ote',ote,'OTE')],projections,status,reason:null};
 }
 const methods={analyze,retracement,extension,projection,RETRACEMENTS,EXTENSIONS,VERSION};
 if(typeof module==='object'&&module.exports)module.exports=methods;else root.FiveTradeChartFibonacci=methods;
})(typeof window!=='undefined'?window:globalThis);
