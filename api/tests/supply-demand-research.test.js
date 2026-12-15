'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const S=require('../engine/supply-demand-research');
const cfg={pivot:1,baseAtrMax:1,rejetMecheRatio:1,atrStopUT:'H1',modeEntree:'cloture'};
const bar=(i,o,h,l,c,step=3600000)=>({t:i*step,closed:true,o,h,l,c});
test('all four zone labels require a closed structural break and a 1–6 bar base with 1.5 ATR departure',()=>{
 const fixture=(up,continuation)=>{
  const b=(i,o,h,l,c)=>up?bar(i,o,h,l,c):bar(i,200-o,200-l,200-h,200-c);
  const a=Array.from({length:18},(_,i)=>b(i,100,101,99,100));
  a[10]=b(10,100,104,99,101);
  a[16]=continuation?b(16,100,102,99,101):b(16,102,103,99,101);
  a[17]=b(17,101,101.5,100.5,101.1);
  return [...a,b(18,101,109,100.9,107)];
 };
 assert.deepEqual([fixture(true,true),fixture(true,false),fixture(false,true),fixture(false,false)].map(x=>S.zonesH1(x,cfg).at(-1)?.type),
   ['RBR','DBR','DBD','RBD']);
 const no=fixture(true,true);no[18]={...no[18],c:104.01};
 assert.equal(S.zonesH1(no,cfg).length,0);
});
test('a zone touch alone is not a rejection; inverse plans keep 0.25 ATR, 2R and 0.5 percent cap',()=>{
 const d={lo:98,hi:99,direction:'BUY'};
 assert.equal(S.rejet(bar(1,98,99.4,97.7,98.9),d,cfg),false);
 assert.equal(S.rejet(bar(1,99,100.2,97,100),d,cfg),true);
 const p=S.niveaux({d:'BUY',prix:100,zone:d,atrStop:4,capital:1000});
 assert.deepEqual([p.stop,p.tp1,p.tp2,p.tp3,p.risqueMonetaireMax],[97,103,106,109,5]);
 const sell=S.niveaux({d:'SELL',prix:100,zone:{lo:101,hi:102},atrStop:4});
 assert.deepEqual([sell.stop,sell.tp1,sell.tp2,sell.tp3],[103,97,94,91]);
 assert.equal(S.niveaux({d:'BUY',prix:100,zone:d,atrStop:4,zonesOpposees:[{lo:104,hi:105}]}),null);
});
test('future and unclosed candles cannot produce a candidate, retest parameters cannot be invented',()=>{
 assert.throws(()=>S.configurer({...cfg,modeEntree:'retest'}),/délai/);
 const asOf=S.UT.H4*25, series=Object.fromEntries(Object.entries(S.UT).map(([k,step])=>
   [k,Array.from({length:20},(_,i)=>bar(asOf/step-20+i,100,101,99,100,step))]));
 const a=S.inspecter({series,asOf,params:cfg});
 const b=S.inspecter({series:{...series,M5:[...series.M5,{t:asOf,closed:false, c:900}]},asOf,params:cfg});
 assert.deepEqual(a,b);
 assert.equal(a.candidat,null);
 assert.equal(a.publication,false);
 const invalid=[...series.M5];invalid.at(-1).closed=false;
 assert.equal(S.inspecter({series:{...series,M5:invalid},asOf,params:cfg}).statut,'non_evalue');
});
test('research route refuses a scope mismatch before any provider read',async()=>{
 let handler, reads=0;
 require('../routes/supply-demand-research')({get:(path,auth,h)=>{assert.match(path,/research$/);handler=h;}},{
  requireAuth(){},actifs:()=>[{symbol:'R_75',provider:'deriv'}],Market:{getCandles(){reads++;}}
 });
 const res={status(s){this.s=s;return this;},json(d){this.body=d;return this;}};
 await handler({query:{symbol:'frxXAUUSD',provider:'deriv'}},res);
 assert.equal(res.s,422);
 await handler({query:{symbol:'R_75',provider:'deriv'}},res);
 assert.equal(res.s,400);
 assert.equal(reads,0);
});
