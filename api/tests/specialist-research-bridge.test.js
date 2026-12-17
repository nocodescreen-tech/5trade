'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const Bridge=require('../strategy-engine/specialist-research-bridge');
const Candidate=require('../strategy-engine/walk-forward-candidate');
const Signals=require('../engine/signals');
const SR=require('../engine/sr-retest-research');
const SD=require('../engine/supply-demand-walk-forward');

const scope={symbol:'R_75',provider:'deriv',tf:'5m'};
const generic={actif:true,type:'strategy',marches:['synthetique:deriv'],
 moteur:{regles:['R2'],obligatoires:['R2'],seuilRegles:1,seuilForce:.4,timeframes:{context:['1h'],execution:['5m']}}};
const sr={...generic,id:'sr',title:'S/R Retest Indices Synthétiques Deriv',content:'H4 H1 M15 M5 ATR rebond retest 0,25'};
const sd={...generic,id:'sd',title:'Supply/Demand Deriv Indices H4-M5',content:'H4 H1 M15 M5 ATR RBR DBD'};
const fees={parSymbole:{R_75:{spread:.8,glissement:.15}}};
const actif=[{...scope,actif:true}];

test('SR and SD are linked to the right research action, not to a generic native rule or register write',async()=>{
 for(const [doc,engine,family] of [[sr,SR,'sr-retest'],[sd,SD,'supply-demand']]){
  const details=Bridge.decrire(doc);
  assert.equal(details.famille,family);
  assert.equal(details.endpoint,'/backtest/walk-forward/'+family);
  assert.equal(details.rechercheDisponible,true);
  assert.equal(details.qualificationExacte,false);
  assert.equal(details.publicationAutorisee,false);
  assert.match(details.manquantsExact.join(' '),/allocation/i);
  assert.notEqual(details.ficheSha256,Bridge.empreinte({...doc,content:doc.content+' changé'}));
  const candidate=engine.candidats([doc],scope,actif,fees,require('../core/frais'))[0];
  assert.equal(candidate.eligible,true);
  assert.deepEqual(Bridge.choix(doc,candidate).liaison,details);
  const exact=Candidate.inspecter(doc,scope,Signals.profilDepuisStrategie);
  assert.equal(exact.ok,false);
  assert.match(exact.motif,/contrat exact non pris en charge/);
  assert.deepEqual(await Candidate.rattacherVersion(doc,exact.profil,null,{
   verifierProfil(){throw Error('never consult generic registry');}
  }),{version:'snapshot-non-publie',raisonVersion:'Variante spécialiste de recherche, sans version du contrat exact'});
 }
 const plain={...generic,id:'other',title:'Autre stratégie'};
 assert.equal(Bridge.decrire(plain),null);
 assert.equal(Candidate.inspecter(plain,scope,Signals.profilDepuisStrategie).ok,true);
});

test('a recognized title without source or inactive has diagnostics but no eligible research path',()=>{
 for(const doc of [{...sd,content:''},{...sr,actif:false}]){
  const choice=Bridge.choix(doc,undefined,{ok:true});
  assert.equal(choice.eligible,false);
  assert.equal(choice.liaison.endpoint,null);
  assert.match(choice.motif,/inactive ou texte source insuffisant/);
 }
});

test('authenticated specialist HTTP replay rejects a stale source fingerprint before reading data',async()=>{
 const auth=()=>{}, routes={};
 let doc=sd,reads=0;
 require('../routes/supply-demand-research')({
  get:(p,...args)=>routes[p]=args,post:(p,...args)=>routes[p]=args
 },{requireAuth:auth,Market:{async getCandles(){reads++;throw Error('lot inaccessible');}},actifs:()=>actif,listStrategies:async()=>[doc],feeConfig:()=>fees});
 const root='/api/backtest/walk-forward/supply-demand';
 const run=async(path,req)=>{
  let status=200,data;
  assert.equal(routes[path][0],auth);
  await routes[path].at(-1)(req,{status(n){status=n;return this;},json(x){data=x;return this;}});
  return {status,data};
 };
 const original=await run(root+'/candidates',{query:scope});
 assert.equal(original.status,200);
 const choice=original.data.candidats[0];
 assert.equal(choice.liaison.endpoint,'/backtest/walk-forward/supply-demand');
 doc={...doc,content:doc.content+' Nouvelle condition'};
 const input={...scope,strategyId:doc.id,source:'live',ficheSha256:choice.liaison.ficheSha256};
 const rejected=await run(root,{body:input});
 assert.equal(rejected.status,409);
 assert.equal(rejected.data.code,'RESEARCH_STRATEGY_CHANGED');
 assert.equal(reads,0);
 const rebuilt=await run(root+'/candidates',{query:scope});
 input.ficheSha256=rebuilt.data.candidats[0].liaison.ficheSha256;
 const started=await run(root,{body:input});
 assert.equal(started.status,422);
 assert.match(started.data.error,/lot inaccessible/);
 assert.equal(reads,1);
});
