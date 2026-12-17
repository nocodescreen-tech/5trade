'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {analyze}=require('../../frontend/src/features/chart-trendlines');
const bars=Array.from({length:18},(_,i)=>({t:i*1000,o:107+i/2,h:110+i/2,l:101+i/2,c:106+i/2}));
const p=(i,price)=>({kind:'low',i,price,at:i,confirmed:i+2});
const scope={symbol:'R_75',provider:'deriv'};
const run=(bars,pivots)=>analyze({bars,pivots,tf:'5m',label:'M5',atr:1,scope})[0];
test('candidate and third independent contact, stable ID and immutable anchors',()=>{
 const first=run(bars.slice(0,7),[p(1,100),p(4,103)]);
 assert.equal(first.status,'candidate'); assert.deepEqual(first.anchors,[{time:1,price:100},{time:4,price:103}]);
 const accepted=run(bars.slice(0,11),[p(1,100),p(4,103),p(8,107)]);
 assert.equal(accepted.status,'confirmed'); assert.equal(accepted.id,first.id);
 assert.equal(accepted.events[1].at,10);
});
test('wick, break and opposite-side retest remain separate',()=>{
 const seq=bars.slice(0,13).map(x=>({...x}));
 seq[9].l=90;
 assert.equal(run(seq.slice(0,11),[p(1,100),p(4,103)]).status,'candidate');
 Object.assign(seq[11],{c:106,l:105});Object.assign(seq[12],{o:108,h:111.1,l:106,c:109});
 const line=run(seq,[p(1,100),p(4,103)]);assert.equal(line.status,'retested');assert.equal(line.breakAt,11);
 assert.deepEqual(line.events.map(e=>e.status),['candidate','broken','retested']);
});
