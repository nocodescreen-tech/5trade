'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {analyze,retracement,extension,projection}=require('../../frontend/src/features/chart-fibonacci');
const step=300000;
const bar=(i,[o,h,l,c])=>({t:i*step,o,h,l,c,closed:true});
function fixture(){
 const b=Array.from({length:40},(_,i)=>bar(i,[100,101,99,100]));
 const changes={18:[100,103,99,101],23:[99,101,94,98],25:[99,102,98,101],26:[101,107,100,106],27:[106,111,105,110],28:[110,116,109,115],29:[114,115,109,112],30:[112,113,107,109],31:[109,110,106,107],32:[107,110,104,108],33:[108,111,106,110],34:[110,112,109,111]};
 for(const [i,ohlc] of Object.entries(changes))b[i]=bar(+i,ohlc);
 for(let i=35;i<40;i++)b[i]=bar(i,[110,112,109,110]);
 return b;
}
function mirror(b){return b.map(x=>({...x,o:200-x.o,h:200-x.l,l:200-x.h,c:200-x.c}));}
function pivots(b){
 return b.flatMap((x,i)=>i<2||i+2>=b.length?[]:['high','low'].flatMap(kind=>{
  const key=kind==='high'?'h':'l',neighbors=[b[i-2],b[i-1],b[i+1],b[i+2]];
  return neighbors.every(y=>kind==='high'?y[key]<x[key]:y[key]>x[key])?[{kind,i,price:x[key],at:x.t/1000,confirmed:i+2}]:[];
 }));
}
const run=(b,params={})=>analyze({bars:b,pivots:pivots(b),tf:'5m',label:'M5',scope:{symbol:'R_75',provider:'deriv'},...params});
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-10,a+' != '+b);
test('bullish retracements and bands use the confirmed tip-to-origin direction',()=>{
 const x=run(fixture());assert.equal(x.status,'confirmed');assert.equal(x.impulse.direction,'bullish');
 assert.deepEqual(x.impulse.anchors,{origin:{time:23*300,price:94},tip:{time:28*300,price:116}});
 assert.equal(x.impulse.detectedAt,26*300);assert.equal(x.impulse.confirmedAt,30*300);
 assert.equal(x.impulse.breakLevel,103);
 const price=r=>x.levels.find(y=>y.kind==='fibonacci-retracement'&&y.ratio===r).price;
 assert.equal(price(0),116);assert.equal(price(1),94);
 const [g,o]=x.zones;assert.equal(g.kind,'golden-zone');assert.equal(o.kind,'ote');
 near(g.high,102.404);near(g.low,101.7);near(o.high,102.36);near(o.low,98.62);
 assert.equal(g.provider,'deriv');assert.equal(g.instrument,'R_75');assert.equal(g.sourceTf,'5m');
});
test('bearish retracement orientation is mirrored and bands are configurable',()=>{
 const x=run(mirror(fixture()),{config:{goldenZone:[.6,.66],ote:[.61,.72]}});
 assert.equal(x.impulse.direction,'bearish');
 assert.equal(x.levels.find(o=>o.ratio===0).price,84);
 assert.equal(x.levels.find(o=>o.ratio===1).price,106);
 near(x.zones[0].low,97.2);near(x.zones[0].high,98.52);
 assert.equal(run(fixture(),{config:{ote:[.8,.6]}}).status,'unavailable');
});
test('extension from origin and three-point projection from correction are distinct',()=>{
 assert.equal(retracement(94,116,.5),105);assert.equal(extension(94,116,2),138);assert.equal(projection(94,116,104,2),148);
 const x=run(fixture(),{config:{extensions:[2]}});
 assert.equal(x.levels.find(y=>y.kind==='fibonacci-extension').price,138);
 assert.equal(x.projections[0].price,148);
 assert.equal(x.projections[0].confirmedAt,34*300);
 assert.deepEqual(x.projections[0].anchors.correction,{time:32*300,price:104});
 assert.equal(run(fixture().slice(0,34)).projections.length,0);
});
test('no drawing on unconfirmed pivot, absent history, wick-only break, or very high ATR threshold',()=>{
 const b=fixture();
 assert.equal(run(b.slice(0,30)).status,'no-impulse');
 assert.equal(run(b.slice(0,30).concat({...b[30],closed:false})).status,'unavailable');
 assert.equal(run(b.slice(0,9)).status,'unavailable');
 assert.equal(run(b,{config:{minImpulseAtr:100}}).status,'no-impulse');
 const wickOnly=b.map((x,i)=>i>=26&&i<=28?{...x,o:102,c:102,l:Math.min(101,x.l)}:x);
 assert.equal(run(wickOnly).status,'no-impulse');
});
test('later closes invalidate without moving anchors; wick on its own does not',()=>{
 const b=fixture();
 const original=run(b);
 const wick=bar(40,[110,112,92,108]);
 assert.equal(run([...b,wick]).status,'confirmed');
 const invalid=run([...b,wick,bar(41,[108,109,91,93])]);
 assert.equal(invalid.status,'invalidated');assert.equal(invalid.impulse.invalidatedAt,41*300);
 assert.equal(invalid.impulse.id,original.impulse.id);
 assert.deepEqual(invalid.impulse.anchors,original.impulse.anchors);
 assert.equal(invalid.impulse.atrAtBreak,original.impulse.atrAtBreak);
 assert.equal(invalid.zones[0].to,41*300);
});
test('duplicates and mismatched pivot data do not produce price levels',()=>{
 const b=fixture();assert.equal(run([...b,b.at(-1)]).status,'unavailable');
 assert.equal(run(b,{pivots:pivots(b).map(p=>({...p,price:p.price+1}))}).status,'no-impulse');
});
