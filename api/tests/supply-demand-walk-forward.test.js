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

test('automatic preparation is frozen, reproducible and never silently repairs custom input',()=>{
 const base=W.preparer();
 assert.deepEqual(base.reglages.sorties,[0,100,0]);
 assert.equal(base.origine,'sd-reference-v2');
 assert.deepEqual(W.preparer(),base);
 assert.throws(()=>W.preparer({}),/Définir/);
 assert.throws(()=>W.preparer(null));
 assert.equal(W.preparer(input).origine,'reglages_explicites');
 base.reglages.sorties[1]=0;
 assert.equal(W.preparer().reglages.sorties[1],100);
});
test('automatic request needs no user parameters, uses configured fees and reads four Deriv series',async()=>{
 const routes=new Map(), reads=[];
 const app={get:(p,m,f)=>routes.set(p,f),post:(p,m,f)=>routes.set(p,f)};
 const asOf=S.UT.H4*1000;
 require('../routes/supply-demand-research')(app,{requireAuth(){},listStrategies:async()=>[doc],clock:()=>asOf,
  feeConfig:()=>fees,actifs:()=>[{symbol:'R_50',provider:'deriv'},{symbol:'R_75',provider:'deriv'}],
  Market:{getCandles:async(symbol,tf,n,provider)=>{
   reads.push([symbol,tf,provider]);const step=S.UT[Object.keys(W.units).find(k=>W.units[k]===tf)];
   return {provider,candles:Array.from({length:n},(_,i)=>mk(asOf-(n-i)*step))};
  }}});
 const res={status(s){this.s=s;return this;},json(d){this.body=d;return this;}};
 const root='/api/backtest/walk-forward/supply-demand';
 await routes.get(root+'/candidates')({query:{symbol:'frxXAUUSD',provider:'deriv',tf:'5m'}},res);
 assert.equal(res.body.candidats[0].instrument,'R_75');
 assert.equal(res.body.candidats[0].preparation.id,W.AUTOMATIQUE.id);
 await routes.get(root)({body:{symbol:'R_75',provider:'deriv',tf:'5m',strategyId:doc.id,source:'live'}},res);
 assert.equal(res.s,200,res.body.error);
 assert.deepEqual(reads.map(x=>x[1]).sort(),['15m','1h','4h','5m']);
 assert(reads.every(x=>x[0]==='R_75'&&x[2]==='deriv'));
 assert.equal(res.body.preparation.origine,'sd-reference-v2');
 assert.equal(res.body.data.count,800);
 assert.equal(res.body.folds.length,2);
 assert.equal(res.body.publicationAutorisee,false);
 assert.equal(res.body.qualificationRecherche.statut,'non_etablie');
});

test('extended MTF requests reject invalid sizes and incomplete archives before any higher-frame reads',async()=>{
 const routes=new Map(),reads=[];
 const asOf=S.UT.H4*1000;
 require('../routes/supply-demand-research')({get:(p,m,f)=>routes.set(p,f),post:(p,m,f)=>routes.set(p,f)},{
  requireAuth(){},listStrategies:async()=>[doc],clock:()=>asOf,feeConfig:()=>fees,
  actifs:()=>[{symbol:'R_75',provider:'deriv'}],
  loadArchive:()=>({init:async()=>{},read:async(symbol,tf,provider,opts)=>{
   reads.push({tf,provider,opts});
   return Array.from({length:2490},(_,i)=>mk(asOf-(2490-i)*S.UT.M5));
  }})
 });
 const res={status(s){this.s=s;return this;},json(d){this.body=d;return this;}};
 const run=routes.get('/api/backtest/walk-forward/supply-demand');
 const base={symbol:'R_75',provider:'deriv',tf:'5m',strategyId:doc.id,source:'archive'};
 await run({body:{...base,bougies:10001}},res);
 assert.equal(res.s,422);assert.equal(reads.length,0);
 await run({body:{...base,bougies:5000}},res);
 assert.equal(res.s,422);assert.match(res.body.error,/Archive M5 incomplète/);
 assert.equal(reads.length,1);assert.equal(reads[0].tf,'5m');
 assert.equal(reads[0].opts.limite,5090);
});
test('MTF results expose actual versioned evidence for the requested history and configured fees',async()=>{
 const routes=new Map(),asOf=S.UT.H4*1000;
 require('../routes/supply-demand-research')({get:(p,m,f)=>routes.set(p,f),post:(p,m,f)=>routes.set(p,f)},{
  requireAuth(){},listStrategies:async()=>[doc],clock:()=>asOf,feeConfig:()=>fees,
  actifs:()=>[{symbol:'R_75',provider:'deriv'}],
  Market:{getCandles:async(symbol,tf,n,provider)=>{
   const step=S.UT[Object.keys(W.units).find(k=>W.units[k]===tf)];
   return {provider,candles:Array.from({length:n},(_,i)=>mk(asOf-(n-i)*step))};
  }}
 });
 const res={status(s){this.s=s;return this;},json(d){this.body=d;return this;}};
 await routes.get('/api/backtest/walk-forward/supply-demand')({body:{symbol:'R_75',provider:'deriv',tf:'5m',strategyId:doc.id,source:'live'}},res);
 assert.equal(res.s,200,res.body.error);
 assert.equal(res.body.data.requested,800);
 assert.equal(res.body.evidence.ficheHash,W.hash([doc.id,doc.title,doc.content]));
 assert.equal(res.body.evidence.feeHash,W.hash(fees));
 assert.equal(res.body.evidence.publicationAutorisee,false);
 assert.equal(res.body.dataMtf.length,4);
 for(const d of res.body.dataMtf){assert.match(d.sha256,/^[a-f0-9]{64}$/);assert.ok(d.to>d.from);}
 assert.equal(res.body.data.ohlcvProof.window.count,800);
 assert.equal(res.body.data.ohlcvProof.scope.symbol,'R_75');
 const m5=res.body.dataMtf.find(d=>d.timeframe==='5m');
 assert.equal(m5.requested,890);assert.equal(m5.ohlcvProof.window.count,890);
 assert.notEqual(m5.ohlcvProof.sha256,res.body.data.ohlcvProof.sha256);
 assert.equal(res.body.evidence.ohlcvManifest.status,'available');
 assert.equal(res.body.outOfSample.n,0);
 assert.equal(res.body.qualificationRecherche.statut,'non_etablie');
});

test('a confirmed sourced TP3 complement reaches the actual walk-forward, never the live registry',async()=>{
 const h={champ:'objectifs',valeur:'Sortie intégrale au TP3 (3R).',
  source:{url:'https://example.org/regle',citation:'Sortie intégrale au TP3 (3R).'}};
 let stored={...doc,researchPlan:{completion:{hypotheses:[h]}}};
 const id=stored.id, routes=new Map(), reads=[];
 const app={get:(p,m,f)=>routes.set(p,f),post:(p,m,f)=>routes.set(p,f)};
 const asOf=S.UT.H4*1000;
 require('../routes/supply-demand-research')(app,{requireAuth(){},listStrategies:async()=>[stored],clock:()=>asOf,
  feeConfig:()=>fees,actifs:()=>[{symbol:'R_75',provider:'deriv'}],Market:{getCandles:async(symbol,tf,n,provider)=>{
   reads.push(tf);const step=S.UT[Object.keys(W.units).find(k=>W.units[k]===tf)];
   return {provider,candles:Array.from({length:n},(_,i)=>mk(asOf-(n-i)*step))};
  }}});
 const res={status(s){this.s=s;return this;},json(d){this.body=d;return this;}};
 const path='/api/backtest/walk-forward/supply-demand',target={symbol:'R_75',provider:'deriv',tf:'5m'};
 await routes.get(path+'/candidates')({query:target},res);
 const rule=res.body.candidats[0].rechercheExecutable;
 assert.equal(rule.target,3);
 const request={...target,source:'live',strategyId:id,regleRechercheId:rule.id};
 const before=JSON.stringify(stored);
 await routes.get(path)({body:{...request,regleRechercheId:'mauvais'}},res);
 assert.equal(res.s,422);assert.equal(reads.length,0);
 await routes.get(path)({body:{...request,reglages:input}},res);
 assert.equal(res.s,422);assert.equal(reads.length,0);
 await routes.get(path)({body:request},res);
 assert.equal(res.s,200,res.body.error);
 assert.deepEqual(res.body.preparation.reglages.sorties,[0,0,100]);
 assert.equal(res.body.preparation.regle.source.url,h.source.url);
 assert.equal(res.body.folds.length,2);
 assert.equal(res.body.publicationAutorisee,false);
 assert.equal(JSON.stringify(stored),before);
 stored={...stored,researchPlan:{completion:{hypotheses:[h,{...h,valeur:'Sortie intégrale au TP2',
  source:{...h.source,citation:'Sortie intégrale au TP2'}}]}}};
 await routes.get(path+'/candidates')({query:target},res);
 assert.equal(res.body.candidats[0].rechercheDiagnostic,'objectifs_contradictoires');
 assert.equal(res.body.candidats[0].rechercheExecutable,null);
 await routes.get(path)({body:request},res);
 assert.equal(res.s,422);assert.match(res.body.error,/se contredisent/);assert.equal(reads.length,4);
 stored={...JSON.parse(before),content:stored.content+' édité'};
 await routes.get(path)({body:request},res);
 assert.equal(res.s,422);
 assert.equal(reads.length,4);
 const prepared=W.preparer(undefined,JSON.parse(before),rule.id);
 const p={side:1,p:{stop:98,tp1:102,tp2:104,tp3:106},entree:100,risk:2,gross:0,reste:100,pris:new Set()};
 assert.equal(W.avancer(p,mk(1,104.5),prepared.reglages.sorties),null);
 assert.equal(W.avancer(p,mk(2,106.5),prepared.reglages.sorties),'tp3');
 assert.equal(p.gross,3);
});

test('does not compile approximate text, unmatched source evidence or unsafe URLs',()=>{
 const {exposer}=require('../strategy-engine/sourced-replay-rule');
 const h={champ:'objectifs',valeur:'Sortie intégrale au TP3',source:{url:'https://example.org',citation:'Sortie intégrale à 3R.'}};
 const fich=(x)=>({...doc,researchPlan:{completion:{hypotheses:[x]}}});
 assert.equal(exposer(fich(h)).target,3);
 assert.equal(exposer(fich({...h,valeur:'TP3, sauf en tendance faible'})),null);
 assert.equal(exposer(fich({...h,source:{...h.source,citation:'Sortie intégrale au TP2'}})),null);
 assert.equal(exposer(fich({...h,source:{...h.source,url:'javascript:alert(1)'}})),null);
});

test('diagnoses absent, unsupported and conflicting sourced exits without choosing an arbitrary target',()=>{
 const {diagnostiquer}=require('../strategy-engine/sourced-replay-rule');
 const h=(target,url)=>({champ:'objectifs',valeur:'Sortie intégrale au TP'+target,source:{url,citation:'Sortie intégrale au TP'+target}});
 const fiche=(...hypotheses)=>({...doc,researchPlan:{completion:{hypotheses}}});
 const two=h(2,'https://example.org/tp2'),three=h(3,'https://example.org/tp3'),same=h(2,'https://example.org/autre-tp2');
 assert.equal(diagnostiquer(fiche()).etat,'aucun_objectif_source');
 assert.equal(diagnostiquer(fiche(h(1,'https://example.org/tp1'))).etat,'objectif_non_compatible');
 const valid=diagnostiquer(fiche(two)).regle;
 for(const pair of [[two,three],[three,two]]){
  assert.deepEqual(diagnostiquer(fiche(...pair)),{etat:'objectifs_contradictoires',regle:null});
  assert.throws(()=>W.preparer(undefined,fiche(...pair),valid.id),/se contredisent/);
  assert.equal(W.preparer(undefined,fiche(...pair)).origine,'sd-reference-v2');
 }
 assert.equal(diagnostiquer(fiche(two,same)).regle.id,diagnostiquer(fiche(same,two)).regle.id);
});

test('specialized 10k archive runs off the request event loop with fully frozen research inputs',{timeout:120000},async()=>{
 const {runIsolated}=require('../engine/walk-forward-worker');
 const end=600*S.UT.H4,series=Object.fromEntries(Object.entries(S.UT).map(([k,step])=>{
  const count=Math.ceil(10000*S.UT.M5/step)+110;
  return [k,Array.from({length:count},(_,i)=>{
   const t=end-(count-i)*step,p=100+i*.01+Math.sin(i/8);
   return {t,o:p,c:p,h:p+.1,l:p-.1,closed:true};
  })];
 }));
 series.fenetre=series.M5.slice(-10000);
 const input={kind:'supply-demand',series,symbol:'R_75',doc,reglages:W.preparer(undefined).reglages,fees,train:4000,test:1500,maxFolds:4};
 let beats=0;const timer=setInterval(()=>beats++,20);
 try{
  const result=await runIsolated(input);
  assert.equal(result.ok,true);
  assert.equal(result.folds.length,4);
  assert.equal(result.publicationAutorisee,false);
  assert.equal(result.selectionAppliedToLive,false);
  assert.ok(beats>=5,'request event loop remains responsive');
 }finally{clearInterval(timer);}
});

test('research diagnostic measures failed detector stages without creating trades',()=>{
 const step=S.UT.M5,window=Array.from({length:8},(_,i)=>mk(i*step));
 const r=W.rejouer(window,{},W.configurer(input),{symbol:'R_75',fees,inspect:({asOf})=>({statut:'evalue',raison:asOf===step?'Pas de biais H4 directionnel':'Pas de séquence zone fraîche → rejet M15 → confirmation M5'})});
 assert.equal(r.trades.length,0);
 assert.equal(r.diagnostic.evaluated,6);
 assert.equal(r.diagnostic.candidates,0);
 assert.equal(r.diagnostic.entries,0);
 assert.equal(r.diagnostic.byReason['Pas de biais H4 directionnel'],1);
 assert.equal(r.diagnostic.byReason['Pas de séquence zone fraîche → rejet M15 → confirmation M5'],5);
});

test('adverse next open below 2R remains refused and reason is counted',()=>{
 const step=S.UT.M5,window=[mk(0),{...mk(step,103,101),o:102,c:102},mk(2*step),mk(3*step)];
 const r=W.rejouer(window,{},W.configurer(input),{symbol:'R_75',fees,inspect:({asOf})=>({statut:'evalue',raison:'Aucune zone H1 à deux réactions confirmées',candidat:asOf===step?{entreeAt:asOf,direction:'BUY',zone:{detectee:0},niveaux:{stop:90,tp1:110,tp2:120,tp3:130}}:null})});
 assert.equal(r.trades.length,0);
 assert.equal(r.diagnostic.rejectedAtOpen,1);
 assert.equal(r.diagnostic.openRejections.below2R,1);
 assert.equal(r.diagnostic.byReason['Aucune zone H1 à deux réactions confirmées'],1);
});
test('2400 archive uses two larger chronological windows with unchanged selection thresholds',async()=>{
 const routes=new Map(),asOf=S.UT.H4*1000;
 require('../routes/supply-demand-research')({get:(p,m,f)=>routes.set(p,f),post:(p,m,f)=>routes.set(p,f)},{
  requireAuth(){},listStrategies:async()=>[doc],clock:()=>asOf,feeConfig:()=>fees,
  actifs:()=>[{symbol:'R_75',provider:'deriv'}],
  loadArchive:()=>({init:async()=>{},read:async(symbol,tf,provider,{limite})=>{
   const step=S.UT[Object.keys(W.units).find(k=>W.units[k]===tf)];
   return Array.from({length:limite},(_,i)=>mk(asOf-(limite-i)*step));
  }})
 });
 const res={status(s){this.s=s;return this;},json(d){this.body=d;return this;}};
 await routes.get('/api/backtest/walk-forward/supply-demand')({body:{symbol:'R_75',provider:'deriv',tf:'5m',strategyId:doc.id,source:'archive',bougies:2400}},res);
 assert.equal(res.s,200,res.body.error);
 assert.equal(res.body.folds.length,2);
 assert.equal(res.body.coverage.train,1200);
 assert.equal(res.body.coverage.test,600);
 assert.equal(res.body.trainingCriteria.minTrades,20);
 assert.equal(res.body.evidence.windowPlan.version,'specialist-mtf-depth-v2');
 assert.equal(res.body.evidence.windowPlan.trainH4Equivalent,25);
 assert.equal(res.body.evidence.windowPlan.mode,'limited_research');
 assert.equal(res.body.folds[0].testTo+S.UT.M5,res.body.folds[1].testFrom);
 assert.equal(res.body.coverage.unusedTail,0);
 assert.equal(res.body.coverage.validationWindowsExecuted,0);
 assert.equal(res.body.publicationAutorisee,false);
});

test('replay attributes the observed furthest Supply/Demand stage without manufacturing entries',()=>{
 const step=S.UT.M5,window=Array.from({length:8},(_,i)=>mk(i*step));
 const stages=['h1_zone','m15_history','m15_touch','m15_rejection','m5_confirmation','m5_trigger'];
 const r=W.rejouer(window,{},W.configurer(input),{symbol:'R_75',fees,inspect:({asOf})=>({statut:'evalue',raison:'Pas de séquence zone fraîche → rejet M15 → confirmation M5',stage:stages[asOf/step-1]})});
 assert.equal(r.trades.length,0);
 assert.equal(r.diagnostic.evaluated,6);
 assert.equal(r.diagnostic.byReason['H1 : aucune zone valide alignée sur le biais'],1);
 assert.equal(r.diagnostic.byReason['M15 : premier retour sans rejet conforme'],1);
 assert.equal(r.diagnostic.byReason['M5 : aucune cassure de structure confirmée'],1);
 assert.equal(Object.values(r.diagnostic.byReason).reduce((a,b)=>a+b,0),6);
});

test('unavailable TP3 blocks a configured allocation without inventing a fill, but TP2 remains usable',()=>{
 const step=S.UT.M5,window=[mk(0),mk(step,101,95),mk(2*step),mk(3*step)];
 const levels={stop:102,tp1:98,tp2:96,tp3:null};
 const inspect=({asOf})=>({statut:'evalue',candidat:asOf===step?
  {direction:'SELL',zone:{detectee:0},entreeAt:asOf,niveaux:levels}:null});
 const run=sorties=>W.rejouer(window,{},W.configurer({...input,sorties}),{symbol:'R_75',fees,inspect});
 const blocked=run([0,50,50]);assert.equal(blocked.trades.length,0);
 assert.equal(blocked.diagnostic.openRejections.unavailableTarget,1);
 assert.equal(run([0,100,0]).trades[0].resultat,'tp2');
 const p={side:-1,p:levels,entree:100,risk:2,gross:0,reste:100,pris:new Set()};
 assert.equal(W.avancer(p,window[1],[0,0,100]),null);
 assert.equal(p.gross,0);
});

test('v3 optional TP3 boundary reaches the actual replay only with an available allocation',()=>{
 const levels=S.niveaux({d:'SELL',prix:100,zone:{lo:130,hi:139},atrStop:4});
 assert.equal(levels.tp3,null);
 const step=S.UT.M5,window=[mk(0),mk(step,100.5,19),mk(2*step),mk(3*step)];
 const inspect=({asOf})=>({statut:'evalue',candidat:asOf===step?
  {direction:'SELL',zone:{detectee:0},entreeAt:asOf,niveaux:levels}:null});
 const run=sorties=>W.rejouer(window,{},W.configurer({...input,sorties}),{symbol:'R_75',fees,inspect});
 const exact=run([0,100,0]);
 assert.equal(exact.diagnostic.entries,1);
 assert.equal(exact.trades.length,1);
 assert.equal(exact.trades[0].resultat,'tp2');
 assert.ok(exact.trades[0].rNet<2&&exact.trades[0].rNet>1.9);
 for(const sorties of [[0,50,50],[0,0,100],[30,50,20]]){
  const blocked=run(sorties);
  assert.equal(blocked.diagnostic.entries,0);
  assert.equal(blocked.trades.length,0);
  assert.equal(blocked.diagnostic.openRejections.unavailableTarget,1);
 }
 const cfg=W.configurer(input);
 assert.notEqual(W.version(doc,cfg).version,W.version(doc,cfg,'supply-demand-h4-h1-m15-m5-replay-v2').version);
 assert.deepEqual(W.version(doc,cfg),W.version(doc,cfg,'supply-demand-h4-h1-m15-m5-replay-v3'));
});
test('the requested short archive cannot silently shrink to only part of the new plan',async()=>{
 const routes=new Map(),asOf=S.UT.H4*1000,reads=[];
 require('../routes/supply-demand-research')({get:(p,m,f)=>routes.set(p,f),post:(p,m,f)=>routes.set(p,f)},{
  requireAuth(){},listStrategies:async()=>[doc],clock:()=>asOf,feeConfig:()=>fees,
  actifs:()=>[{symbol:'R_75',provider:'deriv'}],
  loadArchive:()=>({init:async()=>{},read:async(_symbol,tf)=>{
   reads.push(tf);return Array.from({length:2000},(_,i)=>mk(asOf-(2000-i)*S.UT.M5));
  }})
 });
 const res={status(s){this.s=s;return this;},json(d){this.body=d;return this;}};
 await routes.get('/api/backtest/walk-forward/supply-demand')({body:{symbol:'R_75',provider:'deriv',tf:'5m',strategyId:doc.id,source:'archive',bougies:2400}},res);
 assert.equal(res.s,422);assert.match(res.body.error,/Archive M5 incomplète/);assert.deepEqual(reads,['5m']);
});
