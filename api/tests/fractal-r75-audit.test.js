'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {replay}=require('../tools/audit-fractal-r75.cjs');
const base=Date.UTC(2026,11,7),loStep=300000,hiStep=900000;
function make(n,step){
 return Array.from({length:n},(_,i)=>{const c=500+i*.015+2*Math.sin(i*.36);
  return {t:base+i*step,o:c,h:c+.2,l:c-.2,c,closed:true};});
}
test('replay is unchanged by rows after the audited interval',()=>{
 const a=make(360,loStep),b=make(120,hiStep),from=base+210*loStep,to=base+300*loStep;
 const got=replay(a,b,from,to);
 assert.equal(got.m5Observees,90);
 assert.equal(got.moteurEvalue,90);
 assert.deepEqual(replay(a.slice(0,300),b.slice(0,100),from,to),got);
});
test('a real gap cannot be silently included in EMA warmup',()=>{
 const a=make(300,loStep).filter((_,i)=>i!==220),b=make(100,hiStep);
 const got=replay(a,b,base+220*loStep,base+290*loStep);
 assert.equal(got.m5Observees,69);
 assert.equal(got.donneesIncompletes,69);
 assert.equal(got.moteurEvalue,0);
});
