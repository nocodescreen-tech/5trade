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
 assert.equal(a.stage,'h4_bias');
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

test('Indexed Supply/Demand matches confirmed close and retest with frozen slices',()=>{
const {UT}=S,end=UT.H4*100,t=end-UT.H1;
const b=(t,o,h,l,c)=>({t,o,h,l,c,closed:true});
const z={H4:Array.from({length:40},(_,i)=>{const p=110+i*.7+[0,1,3,1,0,-2,-3,-2][i%8];return b(end-(40-i)*UT.H4,p,p+1,p-1,p);}),
H1:Array.from({length:36},(_,i)=>{const time=t+(i-35)*UT.H1;return b(time,100,101,99,100);}),
M15:Array.from({length:160},(_,i)=>b(end-(160-i)*UT.M15,103,104,102,103)),
M5:Array.from({length:480},(_,i)=>b(end-(480-i)*UT.M5,102,103,101.3,102))};
z.H1[26]=b(z.H1[26].t,100,104,99,101); z.H1[32]=b(z.H1[32].t,100,102,99,101);z.H1[33]=b(z.H1[33].t,101,101.5,100.5,101.1);z.H1[34]=b(z.H1[34].t,101,109,100.9,107);z.H1[35]=b(z.H1[35].t,106,108,104,107);
let i=z.M15.findIndex(c=>c.t===t);z.M15[i]=b(t,101,103,99,102);
let j=z.M5.findIndex(c=>c.t===t+UT.M15);z.M5[j]=b(z.M5[j].t,102,104,101,103);
z.M5[j+1]=b(z.M5[j+1].t,102.9,103.5,101.5,103.1);
z.M5[j+2]=b(z.M5[j+2].t,103.1,105,103,104.5);
const cfg={pivot:1,baseAtrMax:1,rejetMecheRatio:1,atrStopUT:'H1',modeEntree:'cloture'};

 const at=t+UT.M15+3*UT.M5;
 z.M5[j+3]=b(z.M5[j+3].t,103.8,105,103.7,104.8);
 const ctx=S.autoriserPrefixes(z);
 const report=S.inspecter({series:z,asOf:at,params:cfg},ctx);
 assert.equal(report.stage,'ready');
 const close=report.candidat;
 assert.deepEqual(close.confirmation,{type:'BOS',at,niveau:104});
 assert.equal(close.niveaux.stop,99.86264475);
 for(const params of [cfg,{...cfg,modeEntree:'retest',seuilRetestAtr:.2,delaiRetestM5:6}]){
  const ctx=S.autoriserPrefixes(z);
  for(let n=-2;n<7;n++){
   const input={series:z,asOf:at+n*UT.M5,params};
   assert.deepEqual(S.inspecter(input,ctx),S.inspecter(input));
  }
 }
 const retest=S.inspecter({series:z,asOf:at+UT.M5,params:{...cfg,modeEntree:'retest',seuilRetestAtr:.2,delaiRetestM5:6}},S.autoriserPrefixes(z)).candidat;
 assert.equal(retest?.entreeAt,at+UT.M5);
});

test('an opposing zone between 2R and 3R leaves TP2 valid but removes TP3, symmetrically',()=>{
 const p=S.niveaux({d:'BUY',prix:100,zone:{lo:98,hi:99},atrStop:4,zonesOpposees:[{lo:107.5,hi:108}]});
 assert.equal(p.tp2,106);assert.equal(p.tp3,null);
 const q=S.niveaux({d:'SELL',prix:100,zone:{lo:101,hi:102},atrStop:4,zonesOpposees:[{lo:92,hi:92.5}]});
 assert.equal(q.tp2,94);assert.equal(q.tp3,null);
 const r=S.niveaux({d:'BUY',prix:100,zone:{lo:98,hi:99},atrStop:4,zonesOpposees:[{lo:110,hi:112}]});
 assert.equal(r.tp3,110);
});

test('nonpositive optional SELL TP3 does not invalidate positive TP1/TP2 or change the 2R principal',()=>{
 // Exact zero and negative TP3. ATR margin stays 0.25 ATR, risk 0.5%.
 const zero=S.niveaux({d:'SELL',prix:120,zone:{lo:151,hi:159},atrStop:4,capital:1000});
 assert.deepEqual(zero,{entree:120,stop:160,tp1:80,tp2:40,tp3:null,risquePrix:40,rrPrincipal:2,plafondRisquePct:.5,risqueMonetaireMax:5});
 const input={d:'SELL',prix:100,zone:{lo:130,hi:139},atrStop:4,capital:1000};
 const negative=S.niveaux(input);
 assert.deepEqual(negative,{entree:100,stop:140,tp1:60,tp2:20,tp3:null,risquePrix:40,rrPrincipal:2,plafondRisquePct:.5,risqueMonetaireMax:5});
 assert.deepEqual(S.niveaux({...input,zonesOpposees:[{lo:18,hi:20}]}),negative);
 assert.equal(S.niveaux({...input,zonesOpposees:[{lo:22,hi:23}]}),null); // less than 2R
 assert.equal(S.niveaux({...input,zone:{lo:148,hi:149}}),null); // TP2 at zero
 const buy=S.niveaux({d:'BUY',prix:100,zone:{lo:61,hi:70},atrStop:4,capital:1000});
 assert.deepEqual([buy.stop,buy.tp1,buy.tp2,buy.tp3,buy.risquePrix,buy.rrPrincipal],[60,140,180,220,40,2]);
 assert.equal(S.niveaux({d:'BUY',prix:100,zone:{lo:1,hi:10},atrStop:4}),null); // nonpositive stop
 const positive=S.niveaux({d:'SELL',prix:120,zone:{lo:151,hi:158},atrStop:4});
 assert.equal(positive.tp3,3);
});
