'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const O=require('../engine/ob-five-stars');
const R=require('../engine/ob-five-research');
const S=60000;
const bar=(i,o,h,l,c)=>({t:i*S,o,h,l,c,closed:true});
function setup(){
 const p=[101,102,103,104,103,101,99,100,104,108,110,108,105,102,104,107,110,113,111,108,105,109,114];
 const a=p.map((v,i)=>bar(i,v-.3,v+.4,v-.6,v));
 for(const x of [[103,105,96,104.7],[105,106,103,104],[112,125,111,124],[123,124,121,122]])a.push(bar(a.length,...x));
 return a;
}
const analyze=(a,at=a.length*S)=>O.analyser(a,{at,step:S});
test('qualified zone has five ordered, directional and separately auditable stars',()=>{
 const r=analyze(setup()),z=r.candidats[0];
 assert.equal(r.publishable,false);assert.equal(r.ordersExecuted,false);
 assert.equal(z.etoiles,5);assert.equal(z.structure.type,'BOS');assert.equal(z.etat,'fresh');
 assert.deepEqual(z.criteres.map(c=>c.ok),[true,true,true,true,true]);
 assert.equal(z.criteres[2].preuve.side,'SSL');
 const a=setup().map(x=>({...x,o:250-x.o,c:250-x.c,h:250-x.l,l:250-x.h}));
 const y=analyze(a).candidats[0];
 assert.equal(y.etoiles,5);assert.equal(y.direction,'baissier');assert.equal(y.criteres[2].preuve.side,'BSL');
});
test('first return consumes freshness, records prior classification and preserves future isolation',()=>{
 const a=setup(),before=analyze(a);
 a.push({...bar(a.length,112,113,105.5,110),closed:false});
 assert.deepEqual(analyze(a,(a.length-1)*S),before);
 a.at(-1).closed=true;
 const mitigate=analyze(a).candidats[0];
 assert.equal(mitigate.etat,'mitigated');
 assert.equal(mitigate.qualificationAvantRetest.etoiles,5);
 assert.notEqual(mitigate.etoiles,5);assert(mitigate.criteresValides>=mitigate.etoiles);
 a.push(bar(a.length,106,107,101,102));
 assert.equal(analyze(a).candidats[0].etat,'invalidated');
 assert.deepEqual(analyze(a,27*S),before);
});
test('gaps on formation and future entries never promote stars',()=>{
 const a=setup();a.splice(24,1);
 assert.equal(analyze(a,27*S).candidats.length,0);
 assert.equal(R.evaluer({}, {at:1000}).statut,'non_confirme');
 assert.equal(R.evaluer({}, {at:1000}).publishable,false);
});
test('comparison has 2R/3R/4R with independently toggled 1R breakeven and no invented statistics',()=>{
 const missing=R.comparer({M5:[]},{bufferStop:0,coutPrix:1});
 assert.equal(missing.resultats.length,0);
 const result=R.comparer({M5:[]},{bufferStop:.2,coutPrix:.1});
 assert.deepEqual(result.resultats.map(x=>[x.ratio,x.breakeven]),[[2,false],[2,true],[3,false],[3,true],[4,false],[4,true]]);
 assert(result.resultats.every(x=>x.esperanceR===null&&x.cas===0));
 assert.equal(result.configuration.risqueSimulePct,0.5);
});
test('stop and TP in one candle are ambiguous; a level at entry still loses fees',()=>{
 const p={direction:'haussier',at:300000,entree:100,stop:99,target:103.4,risquePrix:1,coutPrix:.1};
 const b=(t,h,l)=>({t,o:100,h,l,c:100,closed:true});
 assert.equal(R.suivi(p,[b(300000,104,98)]).statut,'ambigu');
 const a=R.suivi(p,[b(300000,101.5,99.5),b(600000,101,100)],{breakeven:true});
 assert.equal(a.statut,'seuil_entree');assert(a.rNet<0);
 assert.equal(R.suivi(p,[b(600000,104,99.5)]).statut,'donnees_manquantes');
});

test('the H4/H1/M15/M5 paper path confirms only after all four closed-unit proofs',()=>{
 const T=R.UT,w=Date.UTC(2026,7,1);
 const b=(t,o,h,l,c)=>({t,o,h,l,c,closed:true});
 const p=[101,102,103,104,103,101,99,100,104,108,110,108,105,102,104,107,110,113,111,108,105,109,114];
 const seq=[108,109,110,109,108,109,111,110,109,108,109,110,112];
 const make=(values,start,step)=>values.map((v,i)=>b(start+i*step,v-.3,v+.4,v-.6,v));
 const H1=make(p,w,T.H1);
 for(const x of [[103,105,96,104.7],[105,106,103,104],[112,125,111,124],[123,136,121,130],[114,115,113,114],[112,113,111,112]])H1.push(b(w+H1.length*T.H1,...x));
 const at=w+29*T.H1+2*T.M5;
 const H4=make(p,w+28*T.H1-p.length*T.H4,T.H4),M15=make(seq,w+29*T.H1-seq.length*T.M15,T.M15);
 const M5=Array.from({length:61},(_,i)=>{const v=106.2+i*.02;return b(at-(61-i)*T.M5,v-.02,v+.05,v-.05,v);});
 M5[M5.length-1]=b(at-T.M5,107.3,108.3,105.6,108);
 const inp={H4,H1,M15,M5},opts={at,coutPrix:.1,bufferStop:.1};
 const r=R.evaluer(inp,opts);
 assert.equal(r.statut,'setup_simule');
 const lecture=R.observerFiche(inp,{at});
 assert.equal(lecture.statut,'configuration_recherche_confirmee');
 assert.equal(lecture.clotureAt,at);
 assert.equal(lecture.preuve.note,5);
 assert.equal(lecture.preuve.etat,'fresh');
 assert.deepEqual(lecture.preuve.criteres.map(x=>x.ok),[true,true,true,true,true]);
 assert.deepEqual([lecture.publishable,lecture.ordersExecuted,lecture.contreTendanceEvaluee,lecture.modeleRisqueEvalue],[false,false,false,false]);
 assert.ok(!['direction','entree','stop','target','ratio','configuration'].some(x=>Object.hasOwn(lecture,x)));
 const contrary={...inp,H4:H4.map(x=>({...x,o:250-x.o,c:250-x.c,h:250-x.l,l:250-x.h}))};
 assert.equal(R.observerFiche(contrary,{at}).statut,'non_confirme');
 const missingClose={...inp,M5:M5.slice(0,-1)};
 assert.equal(R.observerFiche(missingClose,{at}).clotureAt,null);
 const missingH1={...inp,H1:H1.slice(0,-1)};
 const staleCache=new Map([[missingH1.H1.at(-1).t,[{direction:'haussier',etat:'fresh',etoiles:5,zone:{low:103,high:106}}]]]);
 const stale=R.evaluer(missingH1,{...opts,zoneCache:staleCache});
 assert.equal(stale.statut,'non_confirme');
 assert.equal(stale.etape,'H1');
 assert.match(stale.raison,/fraîcheur indéterminée/);
 assert(r.preuves.ema20>r.preuves.ema50);
 assert(r.stop<103);
 assert(Math.abs((r.target-r.entree-r.coutPrix)/(r.risquePrix+r.coutPrix)-3)<1e-9);
 assert.equal(R.evaluer({...inp,M5:M5.map(x=>({...x,closed:x.t!==at-T.M5}))},opts).statut,'non_confirme');
 assert.equal(R.evaluer(inp,{...opts,bufferStop:undefined}).etape,'risque');
 const got=R.suivi(r,[b(at,108,125,106,124)]);
 assert.equal(got.statut,'objectif');
 assert(Math.abs(got.rNet-3)<1e-9);
});

test('OB HTTP research requires the selected provider; no cache substitution or hidden archive fallback',async()=>{
 const handlers=new Map(),app={get:(path,auth,h)=>handlers.set(path,{auth,h})},requireAuth=()=>{};
 const calls=[];
 const Market={TF_MS:{'4h':R.UT.H4,'1h':R.UT.H1,'15m':R.UT.M15,'5m':R.UT.M5},async getCandles(s,tf,n,p){
   calls.push([s,tf,n,p]);return {provider:tf==='4h'?'different':p,source:'rest',candles:[]};
 }};
 require('../routes/ob-five-stars')(app,{requireAuth,Market,actifs:()=>[{symbol:'TEST',provider:'fixture'}],archive:()=>{throw Error('archive absente');}});
 const route=handlers.get('/api/market/ob-five-stars/replay');
 assert.equal(route.auth,requireAuth);
 const q={symbol:'TEST',provider:'fixture',coutPrix:'0.10',bufferStop:'0.2'};
 async function request(query){const r={code:200,status(x){this.code=x;return this;},json(x){this.body=x;return this;}};await route.h({query},r);return r;}
 const archive=await request(q);assert.equal(archive.code,503);assert.deepEqual(calls,[]);
 const invalid=await request({...q,provider:'not-selected',source:'direct'});assert.equal(invalid.code,422);assert.deepEqual(calls,[]);
 const direct=await request({...q,source:'direct'});assert.equal(direct.code,503);
 assert.equal(calls.length,4);assert(calls.every(x=>x[3]==='fixture'));
});

test('missing latest expected close cannot award freshness even within the old three-bar allowance',()=>{
 const a=setup(),close=a.length*S;
 assert.equal(analyze(a,close+S-1).candidats[0].etoiles,5);
 const stale=analyze(a,close+S);
 assert.deepEqual(stale.candidats,[]);
 assert.match(stale.raison,/fraîcheur indéterminée/);
});

test('opening gaps through initial and protective stops use actual opening price on both sides',()=>{
 for(const dir of [1,-1]){
  const p={direction:dir===1?'haussier':'baissier',at:300000,entree:100,stop:100-dir,target:100+3*dir,risquePrix:1,coutPrix:.1};
  const b=(t,o,x,y)=>({t,o,h:Math.max(o,x,y),l:Math.min(o,x,y),c:o,closed:true});
  const first=b(p.at,100,100+1.5*dir,100-.5*dir);
  const gap=R.suivi(p,[first,b(600000,100-.5*dir,100+4*dir,100-2*dir)],{breakeven:true});
  assert.equal(gap.statut,'stop');assert.equal(gap.cloture,600000);
  assert(Math.abs(gap.rNet-(-.6/1.1))<1e-9);
  const initial=R.suivi(p,[first,b(600000,100-2*dir,100+4*dir,100-3*dir)]);
  assert.equal(initial.statut,'stop');assert(Math.abs(initial.rNet-(-2.1/1.1))<1e-9);
  const target=R.suivi(p,[first,b(600000,100+4*dir,100+5*dir,100-2*dir)]);
  assert.equal(target.statut,'objectif');assert(Math.abs(target.rNet-2.9/1.1)<1e-9);
 }
});
