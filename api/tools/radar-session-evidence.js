'use strict';

// Diagnostic only. An absent or ambiguous calendar never excuses a gap.
const DAY=86400000;
const WEEK=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const TIMES=/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/;
const ms=t=>t.split(':').reduce((n,s)=>n*60+Number(s),0)*1000;
const isoDay=t=>new Date(t).toISOString().slice(0,10);

function symbolSchedule(reply, symbol='frxEURUSD') {
  const markets=reply?.trading_times?.markets;
  // A changed response shape is unknown, not evidence of a closure.
  if(!Array.isArray(markets))return null;
  const entries=[];
  for(const market of markets){
    if(!Array.isArray(market?.submarkets))return null;
    for(const submarket of market.submarkets){
      if(!Array.isArray(submarket?.symbols))return null;
      for(const entry of submarket.symbols){
        if(!entry||typeof entry!=='object'||Array.isArray(entry))return null;
        entries.push(entry);
      }
    }
  }
  const matches=entries.filter(e=>e?.symbol===symbol||e?.underlying_symbol===symbol);
  if(matches.length!==1)return null;
  const entry=matches[0];
  // Reject an envelope whose legacy and current identifiers disagree.
  if((entry.symbol&&entry.symbol!==symbol)||(entry.underlying_symbol&&entry.underlying_symbol!==symbol)) return null;
  const {times,trading_days,events}=entry;
  if(!times||!Array.isArray(trading_days))return null;
  return {times,trading_days,events:Array.isArray(events)?events:null};
}

function dayIntervals(e, dayStart) {
  if(!e||e.error||!Array.isArray(e.trading_days)||!e.trading_days.length||
     e.trading_days.some(d=>!WEEK.includes(d)))return null;
  const {open,close}=e.times||{};
  if(!Array.isArray(open)||!Array.isArray(close)||!open.length||open.length!==close.length)return null;
  const trading=e.trading_days.includes(WEEK[new Date(dayStart).getUTCDay()]);
  if(open.length===1&&open[0]==='--'&&close[0]==='--') return trading?null:[];
  if(!trading||[...open,...close].some(t=>typeof t!=='string'||!TIMES.test(t))) return null;
  const intervals=open.map((s,i)=>[dayStart+ms(s),dayStart+ms(close[i])+(close[i]==='23:59:59'?1000:0)]);
  return intervals.every(([s,e],i)=>e>s&&(i===0||s>=intervals[i-1][1]))?intervals:null;
}

function sessionStatus(entry,now) {
  if(!Number.isSafeInteger(now)||entry?.day!==isoDay(now))return 'non_confirme';
  const intervals=dayIntervals(entry,Math.floor(now/DAY)*DAY);
  if(intervals===null)return 'non_confirme';
  return intervals.some(([start,end])=>start<=now&&now<end)?'ouvert':'ferme';
}

function disposition(rows,step,calendar,now) {
  if(![300000,900000].includes(step)||!Number.isSafeInteger(now)||!Array.isArray(rows)||rows.length>800)
    throw Error('Deriv M5/M15: série de diagnostic non conforme.');
  const aligned=rows.filter(b=>b?.closed===true&&Number.isSafeInteger(b.t)&&b.t>0&&b.t%step===0&&b.t+step<=now);
  if(aligned.some((b,i)=>i>0&&b.t<=aligned[i-1].t)) throw Error('Chronologie des clôtures non fiable.');
  const days=new Map();
  for(const item of calendar||[]){
    if(!/^\d{4}-\d\d-\d\d$/.test(item?.day||''))continue;
    const start=Date.parse(item.day+'T00:00:00Z');
    if(!Number.isFinite(start)||isoDay(start)!==item.day)continue;
    days.set(item.day,days.has(item.day)?null:dayIntervals(item,start));
  }
  const result={aligned:aligned.length,missing:0,closedConfirmed:0,missingDuringOpen:0,unverified:0};
  for(let i=1;i<aligned.length;i++){
    const from=aligned[i-1].t+step,to=aligned[i].t;
    const count=(to-from)/step;
    result.missing+=count;
    if(to-from>8*DAY){result.unverified+=count;continue;}
    for(let t=from;t<to;t+=step){
      const windows=days.get(isoDay(t));
      if(windows==null)result.unverified++;
      else if(windows.some(([s,e])=>t<e&&t+step>s))result.missingDuringOpen++;
      else result.closedConfirmed++;
    }
  }
  return {...result,retained:result.missingDuringOpen+result.unverified,
    excludedOffGrid:rows.filter(b=>b?.closed===true&&Number.isSafeInteger(b.t)&&b.t>0&&b.t+step<=now&&b.t%step!==0).length};
}
module.exports={symbolSchedule,disposition,sessionStatus,dayIntervals};
