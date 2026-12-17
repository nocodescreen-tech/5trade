'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {analyze}=require('../../frontend/src/features/chart-auto-draw');
const step=300000;
const mk=(i,o,h,l,c)=>({t:step*i,o,h,l,c,closed:true});
function fixture(){
 const b=Array.from({length:44},(_,i)=>mk(i,100,101,99,100));
 b[25]=mk(25,100,104,99,101);b[31]=mk(31,100,101,96,98);
 b[37]=mk(37,101,105,100,102);b[40]=mk(40,101,102,98,100);
 return b;
}
test('local chart annotates observed closed pivots and sweep prices in the selected timeframe',()=>{
 const b=fixture(),r=analyze(b,'5m');
 assert.deepEqual(r.levels.map(x=>[x.label,x.price]),[['Support M5',98],['Support M5',96],['Résistance M5',102],['Résistance M5',104],['Résistance M5',105]]);
 assert.ok(r.zones.every(x=>['supply','demand'].includes(x.kind)));
 assert.deepEqual([r.sweeps[0].at,r.sweeps[0].level,r.sweeps[0].price],[37*300,104,105]);
 assert.equal(r.sweeps[0].label,'Liquidité haute prise M5');
 assert.equal(r.closedAt,44*step);
 assert.deepEqual(analyze([...b,{...mk(44,100,999,1,500),closed:false}],'5m'),r);
 const h4=analyze(b.map(x=>({...x,t:x.t*48})),'4h');
 assert.deepEqual(h4.levels.map(x=>x.label),r.levels.map(x=>x.label.replace('M5','H4')));
 assert.equal(h4.sweeps[0].label,'Liquidité haute prise H4');
});
test('insufficient or non-chronological bars never produce drawings',()=>{
 for(const b of [fixture().slice(0,15),fixture().reverse(),fixture().map((x,i)=>i===10?{...x,h:0}:x)]){
  const r=analyze(b,'5m');assert.ok(r.reason);assert.equal(r.levels.length,0);assert.equal(r.zones.length,0);
 }
});

test('triangle uses three confirmed converging highs and lows, with observed timestamps only',()=>{
 const b=Array.from({length:44},(_,i)=>mk(i,100,101,99,100));
 for(const [i,h] of [[20,110],[28,108],[36,106]])b[i].h=h;
 for(const [i,l] of [[23,90],[31,92],[39,94]])b[i].l=l;
 const r=analyze(b,'5m');assert.equal(r.segments.length,2);
 assert.equal(r.segments[0].label,'Triangle possible M5');
 assert.ok(r.segments[0].p1>r.segments[0].p2&&r.segments[1].p1<r.segments[1].p2);
 assert.ok(r.segments.every(s=>b.some(x=>x.t/1000===s.from)&&b.some(x=>x.t/1000===s.to)));
 assert.equal(analyze(b.slice(0,40),'5m').segments.length,0);
});
