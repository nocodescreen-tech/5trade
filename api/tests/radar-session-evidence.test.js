'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {symbolSchedule,disposition}=require('../tools/radar-session-evidence');
const s=300000, time=t=>Date.parse(t+'Z'), rows=(...times)=>times.map(t=>({t:time(t),closed:true}));
const day=(day,open,close)=>({day,times:{open:[open],close:[close]},trading_days:['Mon','Tue','Wed','Thu','Fri']});
const calendar=[day('2026-12-04','00:00:00','20:55:00'),day('2026-12-05','--','--'),day('2026-12-06','--','--'),day('2026-12-07','00:00:00','23:59:59')];
const wrap=symbols=>({trading_times:{markets:[{submarkets:[{symbols}]}]}});
test('accepts exact current and legacy fields, not a label, conflicting identity, or duplicate',()=>{
  const a={times:calendar[0].times,trading_days:calendar[0].trading_days};
  assert.equal(symbolSchedule(wrap([{...a,underlying_symbol:'frxEURUSD'}])).times.close[0],'20:55:00');
  assert.ok(symbolSchedule(wrap([{...a,symbol:'frxEURUSD'}])));
  assert.equal(symbolSchedule(wrap([{...a,name:'EUR/USD'}])),null);
  assert.equal(symbolSchedule(wrap([{...a,symbol:'frxEURUSD',underlying_symbol:'frxGBPUSD'}])),null);
  assert.equal(symbolSchedule(wrap([{...a,symbol:'frxEURUSD'},{...a,underlying_symbol:'frxEURUSD'}])),null);
});
test('counts only confirmed closure across the documented weekend',()=>{
  const result=disposition(rows('2026-12-04T20:55:00','2026-12-07T00:00:00'),s,calendar,time('2026-12-07T01:00:00'));
  assert.ok(result.closedConfirmed>600);
  assert.equal(result.retained,0);
  assert.equal(result.missing,result.closedConfirmed);
});
test('retains a true missing Monday bar alongside the weekend',()=>{
  const r=disposition(rows('2026-12-04T20:55:00','2026-12-07T00:05:00'),s,calendar,time('2026-12-07T01:00:00'));
  assert.equal(r.missingDuringOpen,1);
  assert.equal(r.retained,1);
});
test('missing or duplicate daily evidence leaves all corresponding intervals unverified',()=>{
  const bars=rows('2026-12-04T20:55:00','2026-12-07T00:00:00'), now=time('2026-12-07T01:00:00');
  assert.equal(disposition(bars,s,[],now).unverified,disposition(bars,s,[],now).missing);
  assert.equal(disposition(bars,s,[...calendar,calendar[1]],now).unverified,288);
});
test('an M15 bar overlapping 5 minutes of Friday trading still counts as expected',()=>{
  const r=disposition(rows('2026-12-04T20:30:00','2026-12-07T00:00:00'),900000,calendar,time('2026-12-07T01:00:00'));
  assert.equal(r.missingDuringOpen,1);
});
test('weekday placeholders and overnight/malformed calendar fail closed',()=>{
  const bars=rows('2026-12-07T00:00:00','2026-12-07T00:10:00'),now=time('2026-12-07T01:00:00');
  for(const e of [day('2026-12-07','--','--'),day('2026-12-07','21:00:00','04:00:00'),day('2026-12-07','27:00:00','28:00:00')])
    assert.equal(disposition(bars,s,[e],now).unverified,1);
});
