'use strict';
(function(root){
 const steps={'1m':60000,'5m':300000,'15m':900000,'30m':1800000,'1h':3600000,'4h':14400000,'1d':86400000};
 const labels={'1m':'M1','5m':'M5','15m':'M15','30m':'M30','1h':'H1','4h':'H4','1d':'D1'};
 const valid=b=>b&&b.closed===true&&Number.isSafeInteger(b.t)&&[b.o,b.h,b.l,b.c].every(x=>Number.isFinite(x)&&x>0)&&b.h>=Math.max(b.o,b.l,b.c)&&b.l<=Math.min(b.o,b.h,b.c);
 const sec=b=>b.t/1000;
 function analyze(raw,tf){
  const label=labels[tf],empty={tf,label,levels:[],zones:[],sweeps:[],segments:[],reason:'Historique clôturé insuffisant ou non chronologique'};
  if(!label||!Array.isArray(raw))return empty;
  const b=raw.filter(x=>x?.closed===true).slice(-240);
  if(b.length<30||b.some((x,i)=>!valid(x)||(i&&x.t<=b[i-1].t)))return empty;
  const end=b.at(-1),pivots=[],a=b.slice(-14).reduce((s,x,i)=>{const prev=b[b.length-15+i].c;return s+Math.max(x.h-x.l,Math.abs(x.h-prev),Math.abs(x.l-prev));},0)/14;
  if(!(a>0))return empty;
  // A pivot is available only after two closed bars on its right.
  for(let i=2;i<b.length-2;i++){
   const x=b[i],neighbors=[b[i-2],b[i-1],b[i+1],b[i+2]];
   if(neighbors.every(y=>x.h>y.h))pivots.push({kind:'high',i,price:x.h,at:sec(x),confirmed:i+2});
   if(neighbors.every(y=>x.l<y.l))pivots.push({kind:'low',i,price:x.l,at:sec(x),confirmed:i+2});
  }
  const nearest=kind=>pivots.filter(p=>p.kind===kind&&(kind==='low'?p.price<end.c:p.price>end.c)&&!b.slice(p.confirmed+1).some(x=>kind==='low'?x.c<p.price:x.c>p.price)).sort((x,y)=>Math.abs(x.price-end.c)-Math.abs(y.price-end.c)).filter((p,i,all)=>!all.slice(0,i).some(q=>Math.abs(q.price-p.price)<.35*a)).slice(0,3);
  const levels=[...nearest('low'),...nearest('high')].map(p=>({...p,label:(p.kind==='low'?'Support ':'Résistance ')+label,from:p.at,to:sec(end),color:p.kind==='low'?'#2dd4bf':'#fb7185'}));
  // Local supply/demand approximation: compact preceding candle, displacement
  // >= 1.5 previous ATR and close beyond a previously confirmed swing.
  // This is NOT the qualified strategy engine's H4/H1/M15/M5 rule.
  const zones=[];
  for(let i=16;i<b.length;i++){
   const base=b[i-1],x=b[i],prev=b.slice(i-14,i);
   if(x.t-base.t!==steps[tf])continue;
   const ar=prev.reduce((sum,y,j)=>{const q=b[i-15+j].c;return sum+Math.max(y.h-y.l,Math.abs(y.h-q),Math.abs(y.l-q));},0)/14;
   if(!(ar>0)||base.h-base.l>ar)continue;
   const bull=x.c>x.o,kind=bull?'demand':'supply';
   const pivot=pivots.filter(p=>p.kind===(bull?'high':'low')&&p.confirmed<i).at(-1);
   if(!pivot||(bull?x.c-base.h:base.l-x.c)<1.5*ar||(bull?!(x.c>pivot.price&&base.c<=pivot.price):!(x.c<pivot.price&&base.c>=pivot.price)))continue;
   if(b.slice(i+1).some(y=>y.l<=base.h&&y.h>=base.l|| (bull?y.c<base.l:y.c>base.h)))continue;
   zones.push({kind,from:sec(base),to:sec(end),low:base.l,high:base.h,label:(bull?'Demande ':'Offre ')+label+' · locale',color:bull?'#2dd4bf':'#fb7185',fill:bull?'rgba(45,212,191,.10)':'rgba(251,113,133,.10)'});
  }
  const sweeps=[],taken=new Set();
  for(let i=4;i<b.length;i++){
   const x=b[i];
   for(const kind of ['high','low']){
    const p=pivots.filter(z=>z.kind===kind&&z.confirmed<i).at(-1);
    if(!p||taken.has(p.kind+':'+p.i))continue;
    const before=b.slice(p.confirmed+1,i);
    if(before.some(y=>kind==='high'?y.h>p.price:y.l<p.price))continue;
    if(kind==='high'?x.h>p.price&&x.c<p.price:x.l<p.price&&x.c>p.price){
     taken.add(p.kind+':'+p.i);sweeps.push({at:sec(x),from:p.at,level:p.price,price:kind==='high'?x.h:x.l,kind,label:'Liquidité '+(kind==='high'?'haute':'basse')+' prise '+label});
    }
   }
  }
  // Converging confirmed swing lines; no extrapolated breakout or future point.
  const highs=pivots.filter(p=>p.kind==='high').slice(-3),lows=pivots.filter(p=>p.kind==='low').slice(-3),segments=[];
  if(highs.length===3&&lows.length===3){
   const [h0,h1,h2]=highs,[l0,l1,l2]=lows;
   const hs=(h2.price-h0.price)/(h2.i-h0.i),ls=(l2.price-l0.price)/(l2.i-l0.i);
   const hy=i=>h0.price+hs*(i-h0.i),ly=i=>l0.price+ls*(i-l0.i),start=Math.max(h0.i,l0.i),last=Math.min(h2.i,l2.i);
   const tolerance=.35*a;
   if(last>start&&hs<0&&ls>0&&Math.abs(h1.price-hy(h1.i))<=tolerance&&Math.abs(l1.price-ly(l1.i))<=tolerance&&hy(start)>ly(start)&&hy(last)>ly(last)&&hy(last)-ly(last)<hy(start)-ly(start)&&b.slice(start,last+1).every((x,j)=>x.c<=hy(start+j)+tolerance&&x.c>=ly(start+j)-tolerance)){
    segments.push({from:sec(b[start]),to:sec(b[last]),p1:hy(start),p2:hy(last),label:'Triangle possible '+label},{from:sec(b[start]),to:sec(b[last]),p1:ly(start),p2:ly(last),label:''});
   }
  }
  // Geometry uses confirmed pivots and closed bars only.
  const fibonacci=[],trendlines=[],crt=[];
  const swing=pivots.filter((p,i,all)=>!all.some(q=>q.i===p.i&&q.kind!==p.kind));
  const tip=swing.at(-1),origin=tip&&swing.slice(0,-1).filter(p=>p.kind!==tip.kind).at(-1);
  if(origin&&tip&&Math.abs(tip.price-origin.price)>=a){
   const price=r=>tip.price+(origin.price-tip.price)*r;
   for(const r of [0,.236,.382,.5,.618,.65,.705,.786,1,-.272,-.618]){
    const p=price(r);if(p<=0)continue;
    const l={kind:'fibonacci',from:origin.at,to:sec(end),price:p,label:'Fib '+r+' '+label,color:'#d6a64f'};
    fibonacci.push(l);levels.push(l);
   }
   for(const [name,r1,r2] of [['Golden Zone',.618,.65],['OTE',.62,.79]]){
    const low=Math.min(price(r1),price(r2)),high=Math.max(price(r1),price(r2));
    if(low>0)zones.push({kind:'fibonacci',from:origin.at,to:sec(end),low,high,label:name+' '+label,color:'#d6a64f',fill:'rgba(214,166,79,.10)'});
   }
  }
  for(const kind of ['low','high']){
   const ps=pivots.filter(p=>p.kind===kind).slice(-3);
   if(ps.length!==3)continue;
   const [p,q,r]=ps, slope=(r.price-p.price)/(r.at-p.at), y=t=>p.price+slope*(t-p.at);
   if(Math.abs(q.price-y(q.at))>.35*a)continue;
   if(b.slice(p.i,r.i+1).some(x=>kind==='low'?x.c<y(sec(x))-.35*a:x.c>y(sec(x))+.35*a))continue;
   const line={kind:'trendline',from:p.at,to:r.at,p1:p.price,p2:r.price,label:'Trendline '+(kind==='low'?'support ':'résistance ')+label};
   trendlines.push(line);segments.push(line);
  }
  // Local CRT observation: reference candle followed by a one-sided sweep and re-entry.
  const ref=b.at(-2);
  if(end.t-ref.t===steps[tf]&&end.c>ref.l&&end.c<ref.h&&((end.l<ref.l)!==(end.h>ref.h))){
   for(const [name,price] of [['High',ref.h],['50%',(ref.h+ref.l)/2],['Low',ref.l]]){
    const l={kind:'crt',from:sec(ref),to:sec(end),price,label:'CRT '+name+' '+label,color:'#a78bfa'};
    crt.push(l);levels.push(l);
   }
  }
  return {tf,label,fibonacci,trendlines,crt,levels,zones:[...zones.filter(z=>z.kind!=='fibonacci').slice(-2),...zones.filter(z=>z.kind==='fibonacci')],sweeps:sweeps.slice(-3),segments,reason:null,closedAt:end.t+steps[tf]};
 }
 const methods={analyze,labels};
 if(typeof module==='object'&&module.exports)module.exports=methods;else root.FiveTradeAutoDraw=methods;
})(typeof window!=='undefined'?window:globalThis);
