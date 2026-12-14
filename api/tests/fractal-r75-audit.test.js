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

const {setup,sortie}=require('../tools/fractal-r75-scenario.cjs');
test('pullback may not come from any candle before the pivot was confirmed or from the breakout itself',()=>{
 const c={sens:'haussiere',pivotOppose:{price:100,confirmedAt:base+loStep}};
 const prefix=[{t:base,l:99,h:101},{t:base+loStep,l:103,h:107},{t:base+2*loStep,l:99,h:111}];
 assert.equal(setup(c,prefix,2),null);
 prefix[1]={...prefix[1],l:100.5};
 assert.deepEqual(setup(c,prefix,2),{up:true,stop:99.8});
});
test('simulated entry is the following open and ambiguity never assumes first target',()=>{
 const signal={t:base,o:103,h:115,l:102,c:110};
 const next={t:base+loStep,o:110,h:131,l:98,c:120};
 assert.deepEqual(sortie({up:true,stop:100},[signal,next],0,base+2*loStep),
    {status:'double_touche_stop_prioritaire',next:1,brutR:-1});
 assert.deepEqual(sortie({up:true,stop:100},[signal,{...next,l:102}],0,base+2*loStep),
    {status:'objectif',next:1,brutR:2});
 assert.equal(sortie({up:true,stop:100},[signal,{...next,t:base+2*loStep}],0,base+3*loStep).status,'censure');
});
test('adverse gap through an existing stop uses next opening rather than the preferred stop price',()=>{
 const rows=[{t:base,o:110,h:119,l:101,c:110},{t:base+loStep,o:110,h:119,l:104,c:107},
  {t:base+2*loStep,o:96,h:105,l:93,c:103}];
 assert.deepEqual(sortie({up:true,stop:100},rows,0,base+3*loStep),{status:'stop',next:2,brutR:-1.4});
});
