'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const Candidate=require('../strategy-engine/walk-forward-candidate');
const Signals=require('../engine/signals');
const scope={symbol:'frxXAUUSD',provider:'deriv',tf:'5m'};
const active={id:'good',title:'Or test',type:'strategy',actif:true,marches:['symbol:xauusd'],
 moteur:{regles:['R2'],obligatoires:['R2'],seuilRegles:1,seuilForce:.4,timeframes:{context:['1h'],execution:['5m']}}};
const bad={id:'trend',title:'Brouillon de tendance',type:'strategy',actif:false,content:'Trader dans le sens de la tendance.'};
test('walk-forward eligibility distinguishes draft, incomplete, wrong market/UT and retired version',()=>{
 const inspect=(doc,s=scope,v)=>Candidate.inspecter(doc,s,Signals.profilDepuisStrategie,v);
 assert.equal(inspect(active).ok,true);
 assert.match(inspect(bad).motif,/désactivée.*moteur de règles(?: ou opérateurs)? explicite/);
 assert.equal(inspect({...bad,actif:true}).ok,false);
 assert.match(inspect(active,{...scope,provider:'yahoo'}).motif,/instrument ou fournisseur/);
 assert.match(inspect(active,{...scope,symbol:'frxXAGUSD'}).motif,/instrument ou fournisseur/);
 assert.match(inspect(active,{...scope,tf:'1h'}).motif,/déclenchement/);
 assert.equal(inspect(active,{...scope,tf:'1h'}).suggestedTriggerTf,'5m');
 assert.equal(inspect(active,{...scope,symbol:'frxXAGUSD',tf:'1h'}).suggestedTriggerTf,undefined);
 assert.match(inspect(active,scope,{etat:'retiree'}).motif,/version retirée/);
});
test('the actual candidate GET and POST use the same rejection before accessing history',async()=>{
 const auth=()=>{}, routes={}, app={get:(p,...args)=>routes[p]=args,post:(p,...args)=>routes[p]=args,put:(p,...args)=>routes[p]=args,patch:(p,...args)=>routes[p]=args,delete:(p,...args)=>routes[p]=args};
 const src=fs.readFileSync(require.resolve('../server'),'utf8');
 const code=src.slice(src.indexOf("const WFCandidate=require("),src.indexOf('// Prototype mathématique isolé'));
 const Registry={carteVersions:async()=>({}),derniere:async()=>null,verifierProfil:()=>({ok:false})};
 const Market={TF_MS:{'5m':300000,'1h':3600000},getCandles:()=>{historyReads++;throw Error('test interrompu après éligibilité');}};
 let docs=[bad,active],historyReads=0,coutsConfigures=false;
 const Frais={configuration:()=>({}),fraisPour:()=>({connu:coutsConfigures})};
 new Function('app','requireAuth','limiteBacktest','loadAllStrategies','Market','Registry','Signals','createSession','setSessionCookie','clearSessionsForUser','require',
  'let validationChronologiqueEnCours=false;\n'+code)(app,auth,()=>{},async()=>docs,Market,Registry,Signals,()=>'',()=>{},async()=>{},p=>p==='./core/frais'?Frais:require('../'+p.slice(2)));
 const base='/api/backtest/walk-forward';
 async function run(path,input){
  let status=200, body=null;
  const res={status(s){status=s;return this;},json(x){body=x;return this;}};
  assert.equal(routes[path][0],auth);
  await routes[path].at(-1)(input,res);
  return {status,...body};
 }
 const choices=await run(base+'/candidates',{query:scope});
 assert.equal(choices.status,200);
 assert.deepEqual(choices.candidats.map(({id,eligible})=>[id,eligible]),[['trend',false],['good',true]]);
 const mismatch=(await run(base+'/candidates',{query:{...scope,tf:'1h'}})).candidats.find(x=>x.id==='good');
 assert.equal(mismatch.suggestedTriggerTf,'5m');assert.match(mismatch.motif,/déclenchement déclarée : 5m/);
 const r=await run(base,{body:{...scope,strategyIds:['trend']}});
 assert.equal(r.status,422);
 assert.ok(r.error.includes(choices.candidats[0].motif));
 assert.equal(historyReads,0);
 docs=[{...active,actif:false}];
 assert.equal((await run(base,{body:{...scope,strategyIds:['good']}})).status,422);
 assert.equal(historyReads,0);
 docs=[active];
 assert.equal(choices.blocage.code,'WALK_FORWARD_COSTS_REQUIRED');
 const noFee=await run(base,{body:{...scope,strategyIds:['good'],source:'live'}});
 assert.equal(noFee.status,422);
 assert.equal(noFee.code,choices.blocage.code);
 assert.equal(noFee.error,choices.blocage.message);
 assert.equal((await run(base,{body:{...scope,strategyIds:['good'],source:'invalid'}})).code,'WALK_FORWARD_SOURCE_INVALID');
 assert.equal(historyReads,0);
 coutsConfigures=true;
 assert.equal((await run(base+'/candidates',{query:scope})).blocage,null);
 assert.match((await run(base,{body:{...scope,strategyIds:['good']}})).error,/interrompu après éligibilité/);
 assert.equal(historyReads,1);
});

test('a test can create and bind an immutable first research draft, never a published version',async()=>{
 const Registry=require('../strategy-engine/registry');
 const profil=Candidate.inspecter(active,scope,Signals.profilDepuisStrategie).profil;
 let record, writes=0;
 const registry={...Registry,enregistrer:async(fiche,{etat})=>{
   assert.equal(etat,'brouillon');writes++;
   record={version:fiche.version,etat,fiche,hash:Registry.empreinte(fiche)};
   return {ok:true};
 },derniere:async()=>record};
 const linked=await Candidate.rattacherVersion(active,profil,null,registry);
 assert.deepEqual(linked,{version:'1.0.0',etatVersion:'brouillon'});
 assert.equal(Registry.verifierProfil(record,active,profil).publication,false);
 assert.deepEqual(await Candidate.rattacherVersion(active,profil,record,registry),linked);
 const different={...active,moteur:{...active.moteur,seuilForce:.46}};
 const refused=await Candidate.rattacherVersion(different,Candidate.inspecter(different,scope,Signals.profilDepuisStrategie).profil,record,registry);
 assert.equal(refused.version,'snapshot-non-publie');
 assert.match(refused.raisonVersion,/contrat actuel/);
 assert.equal(writes,1);
});

test('the production middleware separates saved-library reads from expensive backtests',()=>{
 const src=fs.readFileSync(require.resolve('../server'),'utf8');
 const code=src.slice(src.indexOf('const limiteCalculBacktest'),src.indexOf("app.use('/api/analyze', limiteAnalyse)"));
 const limits=require('../security/limiteur');
 const run=new Function('creerLimiteur','limiteurMiddleware',code+'return limiteBacktest;')(limits.creer,limits.middleware);
 const invoke=(method,path)=>{
  let status=200;
  run({method,path,ip:'127.0.0.1'},{set(){},status(n){status=n;return this;},json(){}},()=>{});
  return status;
 };
 for(let i=0;i<10;i++)assert.equal(invoke('POST','/walk-forward'),200);
 assert.equal(invoke('POST','/walk-forward'),429);
 assert.equal(invoke('GET','/walk-forward/candidates'),200);
 assert.equal(invoke('GET','/walk-forward/supply-demand/candidates'),200);
 assert.equal(invoke('POST','/walk-forward/candidates'),429);
 assert.equal(invoke('GET','/'),429);
});

test('one catalogue can keep the saved Supply/Demand fiche visible outside M5',()=>{
 const wf=require('../engine/supply-demand-walk-forward');
 const doc={id:'sd',title:'Supply/Demand Deriv Indices H4-M5',content:'H4 H1 M15 M5 ATR RBR DBD'};
 const actifs=[{symbol:'R_75',provider:'deriv',actif:true},{symbol:'R_50',provider:'deriv',actif:false}];
 const args=[actifs,{parSymbole:{R_75:{spread:.8,glissement:.15}}}];
 const c=tf=>wf.candidats([doc],{symbol:'R_75',provider:'deriv',tf},...args)[0];
 assert.equal(c('15m').eligible,false);
 assert.equal(c('15m').instrument,'R_75');
 assert.equal(c('5m').eligible,true);
 assert.equal(c('5m').preparation.id,'sd-reference-v2');
});
