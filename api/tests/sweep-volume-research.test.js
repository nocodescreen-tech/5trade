'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validate,setup,replay}=require('../engine/sweep-volume-research');
const p={swingWindow:1,swingLookback:10,volatilityWindow:3,contractionRatio:.8,minBodyRatio:.1,profileWindow:20,stopBuffer:.1,tp1Fraction:.5,maxHolding:10,costPoints:.05};
const bar=(t,o,h,l,c,v=10)=>({t,o,h,l,c,v,closed:true});
const history=Array.from({length:40},(_,i)=>bar(i,10,11,9,10));
test('refuses incomplete, unbounded and fabricated volume inputs',()=>{
  assert.throws(()=>validate({...p,costPoints:undefined}),/costPoints/);
  assert.throws(()=>validate({...p,volatilityWindow:100}),/volatilityWindow/);
  assert.throws(()=>replay(history.map(b=>({...b,v:0})),p),/Volume absent/);
  assert.throws(()=>replay(history.map((b,i)=>i===0?{...b,closed:false}:b),p),/clôturées/);
  assert.throws(()=>replay([...history].reverse(),p),/chronologiques/);
});
test('flat history does not manufacture trades or a win rate',()=>{
  const r=replay(history,p);assert.equal(r.closed,0);assert.equal(r.winRate,null);assert.equal(r.expectancyR,null);assert.equal(r.researchOnly,true);
});
test('confirmed sweep uses only closed past candles and correct target side',()=>{
  const a=Array.from({length:20},(_,i)=>bar(i,13,14,12,13,100));
  a.push(bar(20,11,14,8,11),bar(21,11,14,8,11),bar(22,11,14,9.6,11),bar(23,10,10.5,9,10),bar(24,10,10.5,9.5,10),bar(25,10,10.5,9.4,10),bar(26,9,11,8.5,10.8));
  const s=setup(a,p);
  assert.ok(s);assert.equal(s.side,1);assert.equal(s.swing.price,9);assert.ok(s.stop<8.5&&s.tp1>10.8&&s.tp2>s.tp1);
  const r=replay([...a,bar(27,10.8,16,8,12),bar(28,12,13,11,12)],p);
  assert.equal(r.closed,1);assert.equal(r.trades[0].reason,'stop');assert.equal(r.trades[0].entryTime,27);assert.ok(r.trades[0].netR<0);
});

test('opening gap through TP1 precedes intrabar SL and gap through TP2 closes both legs',()=>{
  const a=Array.from({length:20},(_,i)=>bar(i,13,14,12,13,100));
  a.push(bar(20,11,14,8,11),bar(21,11,14,8,11),bar(22,11,14,9.6,11),bar(23,10,10.5,9,10),bar(24,10,10.5,9.5,10),bar(25,10,10.5,9.4,10),bar(26,9,11,8.5,10.8));
  const s=setup(a,p),entry=10.8,risk=entry-s.stop;
  const fill=bar(27,entry,entry+.01,entry-.01,entry);
  const gap=(s.tp1+s.tp2)/2;
  const r=replay([...a,fill,bar(28,gap,s.tp2+1,s.stop-1,entry)],p).trades[0];
  assert.equal(r.reason,'stop');assert.equal(r.partial,true);
  assert(Math.abs(r.netR-(p.tp1Fraction*(s.tp1-entry)-(1-p.tp1Fraction)*risk-p.costPoints)/risk)<1e-9);
  const gap2=replay([...a,fill,bar(28,s.tp2+1,s.tp2+2,s.stop-1,entry)],p).trades[0];
  assert.equal(gap2.reason,'tp2');
  assert(Math.abs(gap2.netR-(p.tp1Fraction*(s.tp1-entry)+(1-p.tp1Fraction)*(s.tp2-entry)-p.costPoints)/risk)<1e-9);
});
