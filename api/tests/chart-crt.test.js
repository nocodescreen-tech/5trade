'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {analyze}=require('../../frontend/src/features/chart-crt');
const t=Date.UTC(2026,10,2,12),m=900000,h=14400000;
const bar=(t,o,h,l,c,closed=true)=>({t,o,h,l,c,closed});
const before=[
 bar(t-3*m,110,126,106,120),
 bar(t-2*m,120,140,115,133),
 bar(t-m,126,132,114,125),
];
const range=bar(t-h,120,160,100,130),sweep=bar(t,125,130,95,110),
 confirm=bar(t+m,110,155,105,145),hit=bar(t+2*m,145,160,125,150);
const reflect=x=>bar(x.t,260-x.o,260-x.l,260-x.h,260-x.c,x.closed);
const replay=(rows=[sweep,confirm],opts={})=>analyze({referenceTf:'4h',triggerTf:'15m',referenceBars:[range],triggerBars:[...before,...rows],instrument:'fixture',provider:'fixture',nowMs:t+3*m,...opts,config:{referenceOpenMs:range.t,pivotWidth:1,...opts.config}});

test('H4/M15 projects exact reference OHLC, equilibrium and chronological bullish states',()=>{
 const result=replay([sweep,confirm,hit]);
 assert.equal(result.status,'COMPLETED');
 assert.deepEqual(result.levels.map(x=>x.price),[160,130,100,120,130]);
 assert.ok(result.levels.every(x=>x.sourceTf==='4h'&&x.displayTf==='15m'&&x.from===range.t/1000&&x.instrument==='fixture'));
 assert.deepEqual(result.transitions.map(s=>s.status),['AWAITING_SWEEP','AWAITING_CONFIRMATION','CONFIRMED','COMPLETED']);
 assert.equal(result.sweep.side,'low');
 assert.equal(result.confirmation.structure.price,140);
 assert.equal(result.confirmation.structure.knownTime,t);
 assert.equal(result.sweep.invalidationPrice,95);
 assert.equal(result.observationOnly,true);
});

test('bearish inverse needs a close through a confirmed low',()=>{
 const result=replay(undefined,{referenceBars:[reflect(range)],triggerBars:[...before,sweep,confirm].map(reflect)});
 assert.equal(result.status,'CONFIRMED');
 assert.equal(result.sweep.side,'high');
 assert.equal(result.sweep.oppositeTarget,100);
 assert.equal(result.confirmation.structure.price,120);
});

test('an open candle and closed flag stamped before its actual close cannot confirm',()=>{
 assert.equal(replay([sweep,{...confirm,closed:false}]).status,'AWAITING_CONFIRMATION');
 const partial=replay([sweep,confirm,hit],{nowMs:t+m+11});
 assert.equal(partial.status,'AWAITING_CONFIRMATION');
 assert.equal(partial.confirmation,null);
 assert.deepEqual(partial.transitions,replay([sweep],{nowMs:t+m+11}).transitions);
});

test('a reclaim candle is not also its own structure confirmation',()=>{
 assert.equal(replay([{...sweep,h:156,c:153}]).status,'AWAITING_CONFIRMATION');
 assert.equal(replay([sweep,{...confirm,c:138}]).status,'AWAITING_CONFIRMATION');
});

test('dual-sided sweep, late reclaim, and a closed breach of sweep extreme are rejected',()=>{
 assert.equal(replay([{...sweep,h:161}]).reason,'AMBIGUOUS_TWO_SIDED_SWEEP');
 const bad=bar(t,125,130,90,96),late=bar(t+m,96,130,90,115);
 assert.equal(replay([bad,late]).reason,'NO_SAME_BAR_REENTRY');
 assert.equal(replay([sweep,bar(t+m,110,120,92,94)]).reason,'SWEEP_EXTREME_BROKEN');
});

test('no confirmed presweep pivot is not repaired by future bars',()=>{
 const result=replay(undefined,{triggerBars:[sweep,confirm,hit]});
 assert.equal(result.status,'AWAITING_CONFIRMATION');
 assert.equal(result.reason,'NO_PRE_SWEEP_CONFIRMED_PIVOT');
});

test('missing, future, overlapping, duplicate and gapped inputs fail closed',()=>{
 assert.equal(replay(undefined,{referenceBars:[]}).reason,'NO_CLOSED_REFERENCE');
 assert.equal(replay(undefined,{referenceBars:[{...range,t:t-h+3*m}],config:{referenceOpenMs:t-h+3*m}}).reason,'NO_CLOSED_REFERENCE');
 assert.equal(replay([sweep,sweep]).reason,'INVALID_CANDLES');
 assert.equal(replay([sweep,hit]).reason,'TRIGGER_GAP_OR_MISALIGNMENT');
 assert.equal(replay([sweep,confirm],{config:{referenceUtcHour:12}}).reason,'NO_CLOSED_REFERENCE');
});

test('local M15 reference can be selected explicitly without turning a sweep into a confirmation',()=>{
 const local=bar(t-m,120,160,100,130);
 const result=replay([sweep],{referenceTf:'15m',referenceBars:[local],config:{referenceOpenMs:local.t}});
 assert.equal(result.status,'AWAITING_CONFIRMATION');
 assert.ok(result.levels.every(x=>x.sourceTf===x.displayTf));
});

test('declared tick tolerance and tracked expiry do not invent sweeps',()=>{
 assert.equal(replay([{...sweep,l:99.75}],{config:{tickSize:.5,maxTriggerBars:2}}).status,'EXPIRED');
 const result=replay([sweep],{config:{maxTriggerBars:2}});
 assert.equal(result.status,'EXPIRED');
 assert.equal(result.transitions.at(-1).time,t+2*m);
});
