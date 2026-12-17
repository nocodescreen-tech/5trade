'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {inspect,STEP}=require('../engine/m15-sweep-gap-ob');
const row=(i,{o=100,h=101,l=99,c=100}={})=>({t:i*STEP,o,h,l,c,closed:true});
const rules=Object.freeze({displacementMeasure:'directional_body',atrBasis:'before_impulse',obBounds:'wick',fvgFill:'wick',
 minDisplacementAtr:1.4,minFvgAtr:.2,maxRetestCandles:3});
const levels={
 sweep:{kind:'EQL',level:99.5,at:20*STEP,knownAt:19*STEP},
 structure:{kind:'CHOCH',level:103,at:21*STEP,knownAt:19*STEP}
};
function fixture(){
 return [...Array.from({length:20},(_,i)=>row(i)),
  row(20,{o:99.7,h:100.3,l:98,c:100.1}),
  row(21,{o:100,h:103.9,l:99.9,c:103.8}),
  row(22,{o:104.7,h:104.9,l:101,c:102}),
  row(23,{o:102,h:104,l:101.9,c:103.9}),
  row(24,{o:103.9,h:109,l:103.8,c:108.5}),
  row(25,{o:108,h:109,l:105.2,c:107.7}),
  row(26,{o:107.7,h:108,l:104.5,c:106})
 ];
}
function run(over={}){return inspect({bars:fixture(),asOf:27*STEP,direction:'BUY',levels,impulseAt:24*STEP,obSearchFrom:20*STEP,rules,...over});}
test('causal BUY: sweep then close break then three closed candles, overlapping last opposite candle and first retest',()=>{
 const r=run();
 assert.equal(r.status,'RETEST_OBSERVED'); assert.equal(r.retestAt,27*STEP);
 assert.equal(r.evidence.ob.at,22*STEP);
 assert.deepEqual(r.evidence.overlap,{low:104,high:104.9});
 assert.deepEqual(r.evidence.fvg,{low:104,high:105.2,formedAt:26*STEP,candles:[23,24,25].map(i=>i*STEP)});
 assert.equal(r.confirmation,'non_evaluee');
 assert.equal(r.qualificationExacte,false);
 assert.equal(r.publicationAutorisee,false);
 assert.equal(r.ordresAutorises,false);
 const retestAgain=row(27,{o:106,h:107,l:104.4,c:105.8});
 assert.equal(run({asOf:28*STEP,bars:[...fixture(),retestAgain]}).retestAt,27*STEP);
});
test('mirrored SELL executes the same segment and records a BOS',()=>{
 const mirror=200, invert=b=>({t:b.t,o:mirror-b.o,h:mirror-b.l,l:mirror-b.h,c:mirror-b.c,closed:true});
 const r=run({direction:'SELL',bars:fixture().map(invert),levels:{
  sweep:{...levels.sweep,kind:'EQH',level:mirror-levels.sweep.level},
  structure:{...levels.structure,kind:'BOS',level:mirror-levels.structure.level}
 }});
 assert.equal(r.status,'RETEST_OBSERVED');assert.equal(r.evidence.structure.kind,'BOS');
 assert.deepEqual(r.evidence.overlap,{low:mirror-104.9,high:mirror-104});
});
test('unavailable future candles, notes or open prices cannot complete a sequence',()=>{
 assert.equal(run({asOf:25*STEP}).reason,'FVG_THREE_CLOSES_REQUIRED');
 const beforeRetest=run({asOf:26*STEP});
 assert.equal(beforeRetest.status,'PENDING');assert.equal(beforeRetest.retestAt,null);
 assert.deepEqual(run({asOf:26*STEP,bars:fixture().map((b,i)=>i===26?{...b,l:-999,closed:false}:b)}),beforeRetest);
 assert.equal(run({impulseAt:21*STEP}).reason,'CAUSAL_LEVELS_OR_SEQUENCE_REQUIRED');
 assert.equal(run({levels:{...levels,structure:{...levels.structure,knownAt:22*STEP}}}).reason,'CAUSAL_LEVELS_OR_SEQUENCE_REQUIRED');
 assert.equal(run({levels:{...levels,sweep:{...levels.sweep,kind:'BSL'}}}).reason,'CAUSAL_LEVELS_OR_SEQUENCE_REQUIRED');
});
test('no reclaim, a wick-only structure break, insufficient displacement, narrow gap and absent overlap cannot pass',()=>{
 const alter=(i,fields)=>fixture().map((b,j)=>j===i?{...b,...fields}:b);
 assert.equal(run({bars:alter(20,{c:99.5})}).reason,'SWEEP_OR_RECLAIM_ABSENT');
 assert.equal(run({bars:alter(21,{c:102.9})}).reason,'STRUCTURE_CLOSE_CROSSING_ABSENT');
 assert.equal(run({rules:{...rules,minDisplacementAtr:8}}).reason,'DISPLACEMENT_BELOW_THRESHOLD');
 assert.equal(run({rules:{...rules,minFvgAtr:3}}).reason,'FVG_ABSENT_OR_BELOW_THRESHOLD');
 assert.equal(run({bars:alter(22,{h:103.8,o:103.7})}).reason,'OB_FVG_NO_POSITIVE_OVERLAP');
 assert.equal(run({obSearchFrom:23*STEP}).reason,'NO_OPPOSITE_CANDLE_IN_DECLARED_WINDOW');
});
test('expire at the declared deadline; a fill or distal close defeats a retest on the same closed candle',()=>{
 const before=fixture().slice(0,-1);
 const away=[26,27,28].map(i=>row(i,{o:107,h:109,l:106,c:108}));
 const expired=run({asOf:29*STEP,bars:[...before,...away]});
 assert.equal(expired.status,'EXPIRED');assert.equal(expired.retestAt,null);
 const filled=run({bars:[...before,row(26,{o:107,h:108,l:104,c:105})]});
 assert.equal(filled.reason,'FVG_FILLED');assert.equal(filled.retestAt,null);
 const closed=run({bars:[...before,row(26,{o:107,h:108,l:100,c:100.5})]});
 assert.equal(closed.reason,'OB_DISTAL_CLOSE');assert.equal(closed.retestAt,null);
 const afterRetest=run({asOf:28*STEP,bars:[...fixture(),row(27,{o:106,h:107,l:104,c:106})]});
 assert.equal(afterRetest.reason,'FVG_FILLED');assert.equal(afterRetest.retestAt,27*STEP);
});
test('refuses unspecified definitions, gaps and forming or malformed market candles',()=>{
 assert.throws(()=>run({rules:{...rules,obBounds:null}}),/Règles explicites/);
 assert.throws(()=>run({bars:fixture().filter((_,i)=>i!==5)}),/non continu/);
 assert.throws(()=>run({bars:fixture().map((b,i)=>i===10?{...b,closed:false}:b)}),/clôturée invalide/);
});
