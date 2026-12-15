'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const W=require('../engine/supply-demand-walk-forward');
const S=require('../engine/supply-demand-research');
const doc={id:'persisted-fixture',title:'Supply/Demand Deriv Indices H4-M5',content:'H4 · H1 · M15 · M5 · ATR · RBR DBR DBD RBD'};
const input={pivot:2,baseAtrMax:.8,rejetMecheRatio:1.25,atrStopUT:'H1',modeEntree:'cloture',sorties:[30,70,0]};
const mk=(t,hi=100.5,lo=99.5)=>({t,o:100,c:100,h:hi,l:lo,closed:true});
const fees={parSymbole:{R_75:{spread:.2,commissionPct:0,glissement:.05}}};
test('selects the actual scoped fiche, freezes precise settings and refuses invented partial exits',()=>{
 assert(W.correspond(doc));
 assert(!W.correspond({...doc,actif:false}));
 assert(!W.correspond({...doc,content:'H4 M5 ATR'}));
 assert.throws(()=>W.configurer({...input,sorties:[30,60,0]}),/100/);
 assert.throws(()=>W.configurer({...input,sorties:[100,0,0]}),/objectif/);
 const cfg=W.configurer(input);
 assert.notEqual(W.version(doc,cfg).version,W.version({...doc,content:doc.content+' edit'},cfg).version);
 assert.notEqual(W.version(doc,cfg).version,W.version(doc,W.configurer({...input,sorties:[50,50,0]})).version);
});
test('replay starts after the trigger, charges fees, and resolves ambiguous OHLC at the stop',()=>{
 const step=S.UT.M5;
 const window=[mk(0,200,1),mk(step,105,97),mk(2*step),mk(3*step)];
 const cfg=W.configurer(input);
 const result=W.rejouer(window,{},cfg,{symbol:'R_75',fees,inspect:({asOf})=>({statut:'evalue',candidat:asOf===step?
  {entreeAt:asOf,direction:'BUY',zone:{detectee:0},niveaux:{stop:98,tp1:102,tp2:104,tp3:106}}:null})});
 assert.equal(result.trades.length,1);
 assert.deepEqual(result.trades[0],{at:step,clotureAt:2*step,resultat:'sl',rNet:-1.15,fraisConnus:true});
 const p={side:1,p:{stop:98,tp1:102,tp2:104,tp3:106},entree:100,risk:2,gross:0,reste:100,pris:new Set()};
 assert.equal(W.avancer(p,mk(step,102.5),cfg.sorties),null);
 assert.equal(W.avancer(p,mk(2*step,104.5),cfg.sorties),'tp2');
 assert.equal(p.gross,1.7);
});
test('registered backend exposes the saved fiche but refuses unknown fees without fetching candles',async()=>{
 const routes=new Map();let reads=0;
 const app={get:(p,m,f)=>routes.set(p,f),post:(p,m,f)=>routes.set(p,f)};
 require('../routes/supply-demand-research')(app,{requireAuth(){},listStrategies:async()=>[doc],feeConfig:()=>({}),
  actifs:()=>[{symbol:'R_75',provider:'deriv'}],Market:{getCandles(){reads++;}}});
 const res={status(s){this.s=s;return this;},json(d){this.body=d;return this;}};
 const path='/api/backtest/walk-forward/supply-demand',scope={symbol:'R_75',tf:'5m',provider:'deriv'};
 await routes.get(path+'/candidates')({query:scope},res);
 assert.deepEqual(res.body.candidats.map(c=>[c.id,c.eligible]),[[doc.id,true]]);
 await routes.get(path)({body:{...scope,source:'live',strategyId:doc.id,reglages:input}},res);
 assert.equal(res.s,422);
 assert.match(res.body.error,/frais/);
 assert.equal(reads,0);
});
test('walk-forward runs real timestamped slices without writing to the live register',async()=>{
 const start=S.UT.H4*40;
 const fenetre=Array.from({length:800},(_,i)=>mk(start+i*S.UT.M5));
 const end=fenetre.at(-1).t+S.UT.M5;
 const series=Object.fromEntries(Object.entries(S.UT).map(([k,step])=>[k,Array.from({length:Math.floor((end-start)/step)+30},(_,i)=>mk(start+(i-30)*step))]));
 series.fenetre=fenetre;
 const r=await W.executer({series,doc,reglages:W.configurer(input),symbol:'R_75',fees,train:400,test:200,inspect:()=>({statut:'evalue'})});
 assert.equal(r.mode,'variante_recherche');
 assert.equal(r.folds.length,2);
 assert.equal(r.publicationAutorisee,false);
 assert.equal(r.qualificationRecherche.statut,'non_etablie');
 assert(!r.qualificationRecherche.motifs.some(x=>x.includes('registre')));
 assert.equal(r.outOfSample.n,0);
});
