'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const Chart=require('../../frontend/src/features/chart-series');
const I=require('../engine/indicators');
const bar=(i,c=100,closed=true)=>({t:300000*i,o:c,h:c+1,l:c-1,c,v:5,closed});
const scope='gold|deriv|5m';
test('provider and timeframe change forces replacement; empty data clears old scope',()=>{
 const first=Chart.snapshot(null,[bar(1)],scope);
 assert.equal(first.mode,'replace');
 assert.equal(first.fit,true);
 const other=Chart.snapshot(first.state,[bar(1)],'gold|yahoo|5m');
 assert.equal(other.mode,'replace');assert.equal(other.fit,true);
 const cleared=Chart.snapshot(other.state,[],'gold|yahoo|15m');
 assert.equal(cleared.mode,'clear');assert.deepEqual(cleared.state.bars,[]);
});
test('same market uses incremental updates only when prior candles are unchanged',()=>{
 const a=[bar(2),bar(3)],x=Chart.snapshot(null,a,scope);
 assert.equal(Chart.snapshot(x.state,a,scope).mode,'unchanged');
 assert.equal(Chart.snapshot(x.state,[bar(2),bar(3,101)],scope).mode,'update');
 assert.equal(Chart.snapshot(x.state,[...a,bar(4)],scope).mode,'update');
 for(const change of [[bar(1),...a],[bar(2,101),bar(3)],[bar(2),bar(3,101),bar(4)],[bar(3),bar(4)]]){
  const read=Chart.snapshot(x.state,change,scope);
  assert.equal(read.mode,'replace');assert.equal(read.fit,false);
 }
});
test('EMA 9/21 identiques au moteur et inchangées si la bougie ouverte change',()=>{
 const bars=Array.from({length:40},(_,i)=>bar(i,100+i*.7));
 for(const p of [9,21]){
  const expected=I.ema(bars,p),line=Chart.ema([...bars,bar(40,999,false)],p);
  assert.deepEqual(line.map(x=>x.value),expected);
  assert.deepEqual(line.map(x=>x.time),bars.slice(p-1).map(x=>x.t/1000));
  assert.deepEqual(line,Chart.ema([...bars,bar(40,2000,false)],p));
 }
});
test('absence de volume ne vaut pas zéro ; repère seulement sur une vraie clôture',()=>{
 assert.deepEqual(Chart.volume({...bar(1),v:null}),{time:300});
 assert.equal(Chart.volume({...bar(1),v:0}).value,0);
 const bars=[bar(2),bar(3,100,false)];
 assert.equal(Chart.markerTime(bars,{candleCloseAt:900000},300000),600);
 assert.equal(Chart.markerTime(bars,{at:900000},300000),null);
 assert.equal(Chart.markerTime(bars,{},300000),null);
});
