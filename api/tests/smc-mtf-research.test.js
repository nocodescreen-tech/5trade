'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const S=require('../engine/smc-mtf-research');
const {H4,H1,M15,M5}=S.TF;
const scope={symbol:'QA_INSTRUMENT',provider:'fixture'};
const start=20*H4,ret= start+27*M15,confirm=ret+2*M5;
const anchor=21*H4;
const quote=(t,o=100,h=101,l=99,c=100)=>({t,o,h,l,c,closed:true});
const rules={h4:{bias:'aligned_swings_and_break',pivotWidth:1,breakLookback:4},
 h1:{bounds:'wick',relation:'sweep_extreme_inside',invalidation:'distal_close'},
 m15:{displacementMeasure:'directional_body',atrBasis:'before_impulse',obBounds:'wick',fvgFill:'wick',
  minDisplacementAtr:1.4,minFvgAtr:.2,maxRetestCandles:3},
 m5:{rejectionWickBodyRatio:.8,pivotWidth:1,structureLookback:24,confirmationWindow:6,oppositeBreak:'closed_pivot'}};
const proposal={id:'fixture',direction:'BUY',h1OriginAt:anchor,
 levels:{sweep:{at:start+20*M15,knownAt:start+19*M15,kind:'EQL',level:99.5},
  structure:{at:start+21*M15,knownAt:start+19*M15,kind:'CHOCH',level:103}},
 impulseAt:start+24*M15,obSearchFrom:start+20*M15};
function fixture(){
 const series={
  H4:[quote(14*H4),quote(15*H4,100,105,100,103),quote(16*H4,103,104,95,98),
   quote(17*H4,100,108,100,105),quote(18*H4,105,106,98,101),
   quote(19*H4,101,112,101,109),quote(20*H4,109,111,102,110)],
  H1:[quote(anchor-H1),quote(anchor,100,101,97.5,100.5),quote(anchor+H1,100.5,108,99,104),quote(anchor+2*H1,104,111,103,107)],
  M15:[...Array.from({length:20},(_,i)=>quote(start+i*M15)),
   quote(start+20*M15,99.7,100.3,98,100.1),quote(start+21*M15,100,103.9,99.9,103.8),
   quote(start+22*M15,104.7,104.9,101,102),quote(start+23*M15,102,104,101.9,103.9),
   quote(start+24*M15,103.9,109,103.8,108.5),quote(start+25*M15,108,109,105.2,107.7),quote(start+26*M15,107.7,108,104.5,106)],
  M5:[quote(ret-4*M5,105,106,105,105.5),quote(ret-3*M5,105.5,108,105,107),
   quote(ret-2*M5,107,107,105.2,106),quote(ret-M5,106,106.6,105.3,106.2),
   quote(ret,105.2,106.8,104.4,106),quote(ret+M5,106,109,105.9,108.2)]
 };
 return {series:Object.fromEntries(Object.entries(series).map(([timeframe,candles])=>[timeframe,{...scope,timeframe,candles}])),
  scope,rules,asOf:confirm,proposals:[proposal]};
}
const result=x=>S.replay(x).outcomes[0];
const update=(input,tf,f)=>input.series[tf].candles=f(input.series[tf].candles);
test('compose H4 bias, prior H1 range, M15 and ordered M5 closes; never set a tradable price or permission',()=>{
 const input=fixture(),seen=result(input);
 assert.equal(seen.status,'CONFIRMATION_OBSERVED',JSON.stringify(seen));
 assert.ok(seen.evidence.h4.pivotConfirmedAt<seen.evidence.h4.breakConfirmedAt);
 assert.ok(seen.evidence.h4.breakConfirmedAt<=proposal.levels.sweep.at);
 assert.equal(seen.evidence.h1.knownAt,proposal.levels.sweep.at);
 assert.equal(seen.evidence.retestAt,ret);
 assert.equal(seen.evidence.m5.rejectionConfirmedAt,ret+M5);
 assert.equal(seen.evidence.m5.breakConfirmedAt,confirm);
 assert.equal(seen.theoreticalNextOpenAt,confirm);
 assert.equal(seen.price,null);
 assert.equal(seen.qualificationExacte,false);
 assert.equal(seen.publicationAutorisee,false);
 assert.equal(seen.ordresAutorises,false);
 const mirror=(b)=>({t:b.t,closed:b.closed,o:200-b.o,h:200-b.l,l:200-b.h,c:200-b.c});
 for(const tf of Object.keys(S.TF))update(input,tf,rows=>rows.map(mirror));
 input.proposals=[{...proposal,direction:'SELL',levels:{sweep:{...proposal.levels.sweep,level:100.5,kind:'EQH'},
  structure:{...proposal.levels.structure,level:97,kind:'BOS'}}}];
 assert.equal(result(input).status,'CONFIRMATION_OBSERVED');
});
test('H4 proof and H1 zone must exist before the sweep; do not use a foreign or substituted timeframe',()=>{
 const future=fixture();
 future.proposals=[{...proposal,h1OriginAt:anchor+H1}];
 assert.equal(result(future).reason,'H1_ZONE_NOT_KNOWN_AT_SWEEP');
 const missingBos=fixture();
 update(missingBos,'H4',rows=>rows.map((b,i)=>i>=5?{...b,c:106}:b));
 assert.equal(result(missingBos).reason,'H4_BIAS_NOT_PROVEN_AT_SWEEP');
 const foreign=fixture();foreign.series.H1.provider='other';
 assert.throws(()=>result(foreign),/hors périmètre/);
 const misaligned=fixture();misaligned.series.M5.timeframe='M15';
 assert.throws(()=>result(misaligned),/aucune substitution/);
 const noRules=fixture();noRules.rules={...noRules.rules,m5:{...noRules.rules.m5,rejectionWickBodyRatio:null}};
 assert.throws(()=>result(noRules),/Déclarer les règles/);
});
test('reject gaps, open future confirmations, ambiguous hits, and no rejection on a one-bar break',()=>{
 const input=fixture();input.asOf=ret+M5;
 assert.equal(result(input).reason,'M5_DIRECTIONAL_BREAK_REQUIRED');
 const open=fixture();open.asOf=ret+M5;
 update(open,'M5',rows=>rows.map((b,i)=>i===5?{...b,c:999,closed:false}:b));
 assert.deepEqual(result(open),result(input));
 const gap=fixture();update(gap,'M5',rows=>rows.filter((_,i)=>i!==2));
 assert.throws(()=>result(gap),/non continu/);
 const filled=fixture();update(filled,'M5',rows=>rows.map((b,i)=>i===4?{...b,l:104}:b));
 assert.equal(result(filled).reason,'FVG_FILLED_ON_M5');
 const noRejection=fixture();update(noRejection,'M5',rows=>rows.map((b,i)=>i===4?{...b,l:105}:b));
 assert.equal(result(noRejection).reason,'M5_REJECTION_REQUIRED');
 const oneBar=fixture();update(oneBar,'M5',rows=>rows.map((b,i)=>i===4?{...b,h:109,c:108.2}:i===5?{...b,o:108.2,c:108.4,l:106}:b));
 oneBar.rules={...rules,m5:{...rules.m5,rejectionWickBodyRatio:.15}};
 assert.equal(result(oneBar).reason,'M5_DIRECTIONAL_BREAK_REQUIRED');
});
test('a later M15 invalidation cannot erase the already closed earlier confirmation',()=>{
 const input=fixture(),before=result(input);
 assert.equal(before.status,'CONFIRMATION_OBSERVED');
 input.asOf=ret+M15;
 update(input,'M15',rows=>[...rows,quote(ret,106,110,103.5,105.1)]);
 update(input,'M5',rows=>[...rows,quote(ret+2*M5,108.2,109,103.5,105.1)]);
 assert.deepEqual(result(input),before);
});
test('isolated worker executes the four-frame diagnostic and rejects cancellation',async()=>{
 const W=require('../engine/walk-forward-worker'),input={kind:'smc-mtf-research',...fixture()};
 const isolated=await W.runIsolated(input,{timeoutMs:10000});
 assert.deepEqual(isolated,S.replay(input));
 const c=new AbortController();c.abort();
 await assert.rejects(W.runIsolated(input,{signal:c.signal}),/annulé/);
});
test('a timely upper-frame invalidation or missing M15 close takes priority over M5 confirmation',()=>{
 const input=fixture();
 input.asOf=ret+M15;
 update(input,'M5',rows=>[...rows.slice(0,-1),quote(ret+M5,106,107.5,105.9,107),quote(ret+2*M5,107,109,106,108.5)]);
 assert.equal(result(input).reason,'M15_CLOSED_SERIES_INCOMPLETE');
 update(input,'M15',rows=>[...rows,quote(ret,106,109,104.4,108.5)]);
 update(input,'H1',rows=>rows.map((b,i)=>i===3?{...b,l:97,c:97.3}:b));
 assert.equal(result(input).reason,'H1_DISTAL_CLOSE');
});
