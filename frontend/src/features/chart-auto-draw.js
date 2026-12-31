'use strict';
(function(root){
 const steps={'1m':60000,'5m':300000,'15m':900000,'30m':1800000,'1h':3600000,'2h':7200000,'4h':14400000,'8h':28800000,'1d':86400000,'1w':604800000};
 const labels={'1m':'M1','5m':'M5','15m':'M15','30m':'M30','1h':'H1','2h':'H2','4h':'H4','8h':'H8','1d':'D1','1w':'W1'};
 const valid=b=>b&&b.closed===true&&Number.isSafeInteger(b.t)&&[b.o,b.h,b.l,b.c].every(x=>Number.isFinite(x)&&x>0)&&b.h>=Math.max(b.o,b.l,b.c)&&b.l<=Math.min(b.o,b.h,b.c);
 const sec=b=>b.t/1000;
 const dep=(path,name)=>typeof module==="object"&&module.exports?require(path):root[name];
 function analyze(raw,tf,scope={}){
  const label=labels[tf],empty={tf,label,trend:'RANGING',structurePoints:[],breaks:[],breakerBlocks:[],retests:[],continuations:[],levels:[],zones:[],sweeps:[],segments:[],fibonacci:[],fibZones:[],trendlines:[],crt:[],reason:'Historique clôturé insuffisant ou non chronologique'};
  if(!label||!Array.isArray(raw))return empty;
  const b=raw.filter(x=>x?.closed===true).slice(-240);
  if(b.length<30||b.some((x,i)=>!valid(x)||(i&&x.t<=b[i-1].t)))return empty;
  const end=b.at(-1),pivots=[],a=b.slice(-14).reduce((s,x,i)=>{const prev=b[b.length-15+i].c;return s+Math.max(x.h-x.l,Math.abs(x.h-prev),Math.abs(x.l-prev));},0)/14;
  if(!(a>0))return empty;
  // A pivot is available only after two closed bars on its right.
  for(let i=2;i<b.length-2;i++){
   const x=b[i],neighbors=[b[i-2],b[i-1],b[i+1],b[i+2]];
   if(neighbors.some((y,j)=>y.t!==x.t+[-2,-1,1,2][j]*steps[tf]))continue;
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
  const fib=dep('./chart-fibonacci','FiveTradeChartFibonacci').analyze({bars:b,pivots,tf,label,atr:a,config:scope.fibonacci,scope});
  const trendlines=dep('./chart-trendlines','FiveTradeChartTrendlines').analyze({bars:b,pivots,tf,label,atr:a,scope});
  const crtEngine=dep('./chart-crt','FiveTradeChartCRT');
  const crtInput={referenceBars:b,triggerBars:b,referenceTf:tf,triggerTf:tf,instrument:scope.symbol,provider:scope.provider,nowMs:end.t+steps[tf]};
  const latest=crtEngine.analyze(crtInput);
  let crtStudy=latest;
  // Local browsing keeps a recent swept reference long enough for a later
  // confirmation. This is a chart observation, not a strategy profile.
  for(const ref of b.slice(-9,-1).reverse()){
   const observed=crtEngine.analyze({...crtInput,config:{referenceOpenMs:ref.t,maxTriggerBars:8}});
   if(observed.sweep){crtStudy=observed;break;}
  }
  const structurePoints=[];
  let prevHigh=null,prevLow=null;
  for(const p of pivots){
   if(p.kind==='high'){
    const tag=prevHigh?(p.price>prevHigh.price?'HH':'LH'):'H';
    structurePoints.push({at:p.at,i:p.i,price:p.price,kind:'high',tag});
    prevHigh=p;
   }else{
    const tag=prevLow?(p.price>prevLow.price?'HL':'LL'):'L';
    structurePoints.push({at:p.at,i:p.i,price:p.price,kind:'low',tag});
    prevLow=p;
   }
  }
  const lastH=structurePoints.filter(s=>s.kind==='high').at(-1);
  const lastL=structurePoints.filter(s=>s.kind==='low').at(-1);
  const trend=lastH?.tag==='HH'&&lastL?.tag==='HL'?'HAUSSIER':lastH?.tag==='LH'&&lastL?.tag==='LL'?'BAISSIER':'RANGING';

  const breaks=[];
  for(let i=4;i<b.length;i++){
   const x=b[i],prevBar=b[i-1];
   const ph=pivots.filter(p=>p.kind==='high'&&p.confirmed<i).at(-1);
   if(ph&&prevBar.c<=ph.price&&x.c>ph.price){
    breaks.push({at:sec(x),i,level:ph.price,direction:'BULLISH',label:'BOS + '+label});
   }
   const pl=pivots.filter(p=>p.kind==='low'&&p.confirmed<i).at(-1);
   if(pl&&prevBar.c>=pl.price&&x.c<pl.price){
    breaks.push({at:sec(x),i,level:pl.price,direction:'BEARISH',label:'BOS - '+label});
   }
  }

  const breakerBlocks=[];
  for(let i=2;i<b.length-3;i++){
   const ob=b[i];
   if(ob.c<ob.o){
    const brk=b.slice(i+1).find(y=>y.c>ob.h);
    if(brk&&!b.slice(b.indexOf(brk)+1).some(y=>y.c<ob.l)){
     breakerBlocks.push({kind:'demand',direction:'BULLISH',from:sec(ob),to:sec(end),at:sec(brk),low:ob.l,high:ob.h,label:'Breaker + '+label,color:'#38bdf8',fill:'rgba(56,189,248,.12)'});
    }
   }else if(ob.c>ob.o){
    const brk=b.slice(i+1).find(y=>y.c<ob.l);
    if(brk&&!b.slice(b.indexOf(brk)+1).some(y=>y.c>ob.h)){
     breakerBlocks.push({kind:'supply',direction:'BEARISH',from:sec(ob),to:sec(end),at:sec(brk),low:ob.l,high:ob.h,label:'Breaker - '+label,color:'#f59e0b',fill:'rgba(245,158,11,.12)'});
    }
   }
  }

  const retests=[],continuations=[];
  for(const brk of breaks.slice(-6)){
   for(let j=brk.i+1;j<b.length;j++){
    const y=b[j];
    const touched=brk.direction==='BULLISH'?(y.l<=brk.level&&y.c>=brk.level):(y.h>=brk.level&&y.c<=brk.level);
    if(!touched)continue;
    retests.push({at:sec(y),i:j,level:brk.level,direction:brk.direction,label:'Retest '+label});
    const next=b[j+1]||y;
    if(brk.direction==='BULLISH'?next.c>next.o&&next.c>brk.level:next.c<next.o&&next.c<brk.level){
     continuations.push({at:sec(next),i:j+1,level:brk.level,direction:brk.direction,label:'Continuation '+label});
    }
    break;
   }
  }

  return {tf,label,trend,structurePoints:structurePoints.slice(-8),breaks:breaks.slice(-4),breakerBlocks:breakerBlocks.slice(-2),retests:retests.slice(-4),continuations:continuations.slice(-4),
   fibonacci:[...fib.levels,...fib.projections],fibZones:fib.zones,trendlines,
   crt:crtStudy.levels,crtStudy,levels,zones:zones.slice(-2),sweeps:sweeps.slice(-3),segments,reason:null,closedAt:end.t+steps[tf]};
 }
 function narrateLiveStructure({ symbol = '', tf = '', candles = [], report = null, marketIntel = null, playbooks = [], htfTrend = null } = {}) {
  const closed = Array.isArray(candles) ? candles.filter(b => b?.closed === true) : [];
  if (closed.length < 30) return [];
  const auto = analyze(closed, tf, { symbol });
  const last = closed.at(-1);
  const label = labels[tf] || String(tf || '').toUpperCase();
  const actives = (Array.isArray(playbooks) ? playbooks : []).filter(p => p && p.actif !== false);
  const sourceTag = actives.length
    ? `Stratégie (${actives.slice(0, 2).map(p => p.title || p.titre || p.id).join(', ')})`
    : 'Hypothèse IA (aucune stratégie active)';
  const htfInfo = htfTrend || marketIntel?.mtf?.bias || null;
  const mtfText = htfInfo ? `MTF ${htfInfo} → ${label} ${auto.trend}` : `${label} ${auto.trend}`;
  const events = [];
  const now = last.t + (steps[tf] || 0);

  const obs = [...(report?.orderBlocks || []), ...(auto.breakerBlocks || []), ...(auto.zones || [])];
  const nearOb = obs.find(z => Number.isFinite(z.low) && Number.isFinite(z.high) && last.l <= z.high * 1.001 && last.h >= z.low * 0.999);
  const nearFvg = (report?.fvgs || []).find(f => Number.isFinite(f.low) && Number.isFinite(f.high) && last.l <= f.high && last.h >= f.low);
  const atrVal = closed.slice(-14).reduce((s, x, i) => {
    const prev = closed[closed.length - 15 + i]?.c ?? x.o;
    return s + Math.max(x.h - x.l, Math.abs(x.h - prev), Math.abs(x.l - prev));
  }, 0) / 14;
  const fmtPx = (v) => Number.isFinite(v) ? (Math.abs(v) >= 100 ? v.toFixed(2) : v.toFixed(5)) : '—';
  const buildPlan = (zone, dirHint) => {
    const isBull = dirHint === 'HAUSSIER' || dirHint === 'BULLISH';
    const isBear = dirHint === 'BAISSIER' || dirHint === 'BEARISH';
    if (!isBull && !isBear) return null;
    const entry = zone ? (isBull ? zone.high : zone.low) : last.c;
    const distBase = zone ? Math.abs(zone.high - zone.low) : atrVal;
    const stop = isBull ? (zone ? zone.low : entry - atrVal) - 0.2 * atrVal : (zone ? zone.high : entry + atrVal) + 0.2 * atrVal;
    const risk = Math.max(1e-8, Math.abs(entry - stop), 0.3 * distBase);
    const tp1 = isBull ? entry + 1.5 * risk : entry - 1.5 * risk;
    const tp2 = isBull ? entry + 2.5 * risk : entry - 2.5 * risk;
    return { sens: isBull ? 'ACHAT' : 'VENTE', entry, stop, tp1, tp2, zoneText: zone ? `${fmtPx(zone.low)}–${fmtPx(zone.high)}` : fmtPx(entry) };
  };
  const activeZone = nearOb || nearFvg || obs.at(-1) || null;
  const plan = buildPlan(activeZone, auto.trend);

  if (!actives.length) {
    let proposition = `Suivi de structure (${label} ${auto.trend}) : attendre cassure BOS + retest confirmé, SL structurel, TP 2R.`;
    if (plan) {
      proposition = `${plan.sens} sur zone ${plan.zoneText} (${mtfText}) · Entrée ${fmtPx(plan.entry)} · SL ${fmtPx(plan.stop)} · TP1 ${fmtPx(plan.tp1)} (1.5R) · TP2 ${fmtPx(plan.tp2)} (2.5R).`;
    } else if (auto.sweeps?.length || auto.trend === 'RANGING') {
      proposition = `Liquidity Sweep + CHoCH (${mtfText}) : prise de liquidité + réintégration en clôture + BOS inverse, SL au-delà du sweep, TP 2R.`;
    }
    events.push({
      at: now,
      type: 'PROPOSITION IA',
      tone: plan ? (plan.sens === 'ACHAT' ? 'ok' : 'bad') : 'info',
      label: `Hypothèse IA (aucune stratégie active) · ${proposition}`
    });
  } else if (plan && (nearOb || nearFvg)) {
    events.push({
      at: now,
      type: 'PLAN ZONE',
      tone: plan.sens === 'ACHAT' ? 'ok' : 'bad',
      label: `${sourceTag} · ${plan.sens} possible sur zone ${plan.zoneText} · Entrée ${fmtPx(plan.entry)} · SL ${fmtPx(plan.stop)} · TP1 ${fmtPx(plan.tp1)} · TP2 ${fmtPx(plan.tp2)}`
    });
  }

  // 1. Cassure (BOS) récente + projection conditionnelle OB / FVG
  const lastBrk = auto.breaks?.at(-1);
  if (lastBrk) {
    const dir = lastBrk.direction === 'BULLISH' ? 'haussière' : 'baissière';
    events.push({
      at: lastBrk.at * 1000,
      type: 'CASSURE BOS',
      tone: lastBrk.direction === 'BULLISH' ? 'ok' : 'bad',
      label: `${sourceTag} · Cassure ${dir} (${mtfText}) — attente de retour sur zone OB ou FVG pour continuation.`
    });
  }

  // 2. Test d'une zone OB ou Breaker Block -> continuation dans le sens du marché
  if (nearOb) {
    const isBreaker = String(nearOb.label || '').includes('Breaker');
    events.push({
      at: now,
      type: isBreaker ? 'BREAKER' : 'ZONE OB',
      tone: 'warn',
      label: `${sourceTag} · Prix sur ${isBreaker ? 'Breaker Block' : 'zone OB'} (${mtfText}) — test de zone, continuation probable si clôture confirmée.`
    });
  }

  // 3. Retour sur zone FVG
  if (nearFvg) {
    events.push({
      at: now,
      type: 'ZONE FVG',
      tone: 'info',
      label: `${sourceTag} · Retour sur FVG (${mtfText}) — réaction conditionnelle selon la structure ${label}.`
    });
  }

  // 4. Retest & Continuation confirmés
  const lastCont = auto.continuations?.at(-1);
  if (lastCont) {
    events.push({
      at: lastCont.at * 1000,
      type: 'CONTINUATION',
      tone: lastCont.direction === 'BULLISH' ? 'ok' : 'bad',
      label: `${sourceTag} · Continuation ${lastCont.direction === 'BULLISH' ? 'haussière' : 'baissière'} après retest (${mtfText}).`
    });
  } else if (auto.retests?.at(-1)) {
    const rt = auto.retests.at(-1);
    events.push({
      at: rt.at * 1000,
      type: 'RETEST',
      tone: 'warn',
      label: `${sourceTag} · Retest de cassure (${mtfText}) — validation en attente sur clôture ${label}.`
    });
  }

  if (!events.length) {
    events.push({
      at: now,
      type: 'STRUCTURE',
      tone: 'info',
      label: `${sourceTag} · Tendance ${mtfText} — observation des cassures, zones OB et FVG en direct.`
    });
  }
  return events.slice(0, 6);
}
 const methods={analyze,narrateLiveStructure,labels,steps};
 if(typeof module==='object'&&module.exports)module.exports=methods;else root.FiveTradeAutoDraw=methods;
})(typeof window!=='undefined'?window:globalThis);
