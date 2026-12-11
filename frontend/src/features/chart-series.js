'use strict';
(function(root){
  const valid=x=>x&&Number.isSafeInteger(x.t)&&[x.o,x.h,x.l,x.c].every(n=>Number.isFinite(n)&&n>0)&&
    x.l<=Math.min(x.o,x.c)&&x.h>=Math.max(x.o,x.c);
  const eq=(a,b)=>a.t===b.t&&a.o===b.o&&a.h===b.h&&a.l===b.l&&a.c===b.c&&a.v===b.v&&a.closed===b.closed;
  const clean=raw=>(Array.isArray(raw)?raw:[]).filter(valid).reduce((all,x)=>{
    const last=all.at(-1);
    if(!last||x.t>last.t)all.push(x);
    else if(x.t===last.t)all[all.length-1]=x;
    return all;
  },[]);
  function snapshot(previous,raw,scope){
    const bars=clean(raw);
    if(!bars.length)return {mode:'clear',state:{scope,bars},fit:false};
    const same=previous?.scope===scope&&previous.bars?.length>0,old=same?previous.bars:[];
    const newBar=bars.length===old.length+1;
    const canAppend=!!same&&(bars.length===old.length||newBar)&&
      old.slice(0,-1).every((x,i)=>eq(x,bars[i]))&&
      (newBar?eq(old.at(-1),bars.at(-2)):old.at(-1).t===bars.at(-1).t);
    const mode=canAppend?(newBar||!eq(old.at(-1),bars.at(-1))?'update':'unchanged'):'replace';
    return {mode,state:{scope,bars},fit:!same};
  }
  const toTime=b=>Math.floor(b.t/1000);
  const volume=b=>Number.isFinite(b.v)&&b.v>=0?{time:toTime(b),value:b.v,color:b.c>=b.o?'rgba(34,211,138,.32)':'rgba(242,84,91,.32)'}:{time:toTime(b)};
  function ema(candles,period){
    const bars=clean(candles).filter(b=>b.closed===true);
    if(!Number.isInteger(period)||period<1||bars.length<period)return [];
    const k=2/(period+1);
    let x=bars.slice(0,period).reduce((sum,b)=>sum+b.c,0)/period;
    return bars.slice(period-1).map((b,i)=>{
      if(i)x=b.c*k+x*(1-k);
      return {time:toTime(b),value:+x.toFixed(6)};
    });
  }
  function markerTime(bars,{candleOpenAt,candleCloseAt,at,timestamp}={},step){
    const exactOpen=Number.isSafeInteger(candleOpenAt)?candleOpenAt:
      Number.isSafeInteger(candleCloseAt)&&Number.isSafeInteger(step)?candleCloseAt-step:at??timestamp;
    const match=Number.isSafeInteger(exactOpen)&&(bars||[]).find(x=>valid(x)&&x.closed===true&&x.t===exactOpen);
    return match?toTime(match):null;
  }
  const methods={snapshot,volume,ema,markerTime,toTime};
  if(typeof module==='object'&&module.exports)module.exports=methods;
  else root.FiveTradeChartSeries=methods;
})(typeof window!=='undefined'?window:globalThis);
