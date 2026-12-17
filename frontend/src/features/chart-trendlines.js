'use strict';
(function(root){
 function analyze({bars,pivots,tf,label,atr,scope={}}){
  const out=[], tolerance=.35*atr;
  const sec=x=>x.t/1000;
  for(const kind of ['low','high']){
   const same=pivots.filter(p=>p.kind===kind).slice(-8);
   let best=null;
   for(let i=0;i<same.length-1;i++) for(let j=i+1;j<same.length;j++){
    const a=same[i], b=same[j];
    const slope=(b.price-a.price)/(b.at-a.at);
    if(kind==='low'?slope<=0:slope>=0)continue;
    const value=t=>a.price+slope*(t-a.at);
    const beyond=c=>kind==='low'?c.c<value(sec(c))-tolerance:c.c>value(sec(c))+tolerance;
    const touches=c=>c.l<=value(sec(c))+tolerance&&c.h>=value(sec(c))-tolerance;
    if(bars.slice(a.i,b.confirmed+1).some(beyond))continue;
    const confirms=same.slice(j+1).find(p=>p.i>b.confirmed&&Math.abs(p.price-value(p.at))<=tolerance);
    let state='candidate',stop=bars.at(-1),breakAt=null;
    const events=[{status:state,at:sec(bars[b.confirmed])}];
    for(let k=b.confirmed+1;k<bars.length;k++){
     const c=bars[k], t=sec(c);
     let next=state;
     if(state==='broken'){
      if(!beyond(c)&&touches(c))next='false_break';
      else if(beyond(c)&&touches(c))next='retested';
     }else if(beyond(c)){next='broken';breakAt=t;}
     else if(state==='candidate'&&confirms?.confirmed===k)next='confirmed';
     if(next!==state){state=next;events.push({status:state,at:t});}
     if(state==='false_break'||state==='retested'){stop=c;break;}
    }
    const record={id:JSON.stringify([scope.provider||null,scope.symbol||null,tf,'trendline-v1',kind,a.at,b.at]),kind:'trendline',sourceTf:tf,displayTf:tf,ruleVersion:'trendline-v1',provider:scope.provider||null,symbol:scope.symbol||null,status:state,events,breakAt,tolerance,
      anchors:[{time:a.at,price:a.price},{time:b.at,price:b.price}],from:a.at,to:sec(stop),p1:a.price,p2:value(sec(stop)),
      label:'Trendline '+(kind==='low'?'support ':'résistance ')+label};
    const rank=[confirms?1:0,b.at,a.at];
    if(!best||rank.some((x,k)=>x>best.rank[k]&&rank.slice(0,k).every((y,n)=>y===best.rank[n])))best={rank,record};
   }
   if(best)out.push(best.record);
  }
  return out;
 }
 const methods={analyze};
 if(typeof module==='object'&&module.exports)module.exports=methods;else root.FiveTradeChartTrendlines=methods;
})(typeof window!=='undefined'?window:globalThis);
