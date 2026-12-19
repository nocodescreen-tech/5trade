'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const O=require('../strategy-engine/operational-qualification');
const Registry=require('../strategy-engine/registry');
const Signals=require('../engine/signals');
const Quality=require('../data-engine/quality');
const {registerQualificationV4Routes}=require('../routes/qualification-v4');
const {EventEmitter}=require('node:events');
const scope={id:'fixture',symbol:'R_75',provider:'deriv',tf:'5m'};
const market={TF_MS:{'1m':60_000,'5m':300_000,'1h':3_600_000,'4h':14_400_000,'1d':86_400_000},
 providerById:require('../sources/market').providerById};
const now=Date.UTC(2026,11,17,12);
const doc={id:scope.id,title:'Fiche de test',content:'Contrat versionné de test',type:'strategy',actif:true,marches:['symbol:r_75:deriv'],
 moteur:{regles:['R2'],obligatoires:['R2'],seuilRegles:1,seuilForce:.4,timeframes:{context:['1h'],execution:['5m']}}};
const fees={parSymbole:{R_75:{spread:.8,commissionPct:0,glissement:.02}}},risk={capital:10000,risquePct:1};
const m={n:42,rTotal:15,profitFactor:1.7,maxDrawdownR:4};
const quote={ok:true,qualificationRecherche:{statut:'criteres_atteints'},outOfSample:m,
 bootstrap:{ok:true,returnPct:{p05:2}},folds:[1,2,3].map(n=>({selected:{id:scope.id},trainingIntegrity:true,validationIntegrity:true,validation:{n:14,rTotal:5},testFrom:n*100,testTo:n*100+10}))};

function fixture(options={}){
 const scope=options.scope||{id:'fixture',symbol:'R_75',provider:'deriv',tf:'5m'};
 const fees=options.fees||{parSymbole:{[scope.symbol]:{spread:.8,commissionPct:0,glissement:.02}}};
 let current={...doc,marches:[scope.provider==='binance'?'crypto':'symbol:'+scope.symbol.toLowerCase()+':'+scope.provider],...(options.docOverride||{})},record=null;
 const writes=[],evaluations=[],syncs=[];
 const registry={...Registry,derniere:async()=>record,enregistrer:async(fiche,{etat})=>{
  record={fiche,version:fiche.version,etat,hash:Registry.empreinte(fiche)};
  return {ok:true};
 }};
 const bars=Array.from({length:2400},(_,i)=>({t:now-(2400-i)*300_000,o:100+i/100,h:100.4+i/100,l:99.9+i/100,c:100.1+i/100,closed:true,provider:scope.provider})).filter((_b,i)=>!options.baseGap||i!==100).map((b,i)=>options.badOhlc&&i===100?{...b,h:b.o-.01}:b);
 let reads=0;
 registry.dernieres=async()=>{reads++;if(options.registryUnavailable)throw Error('Registre indisponible');return new Map([[scope.id,record]]);};
 const step=market.TF_MS['1h'];
 const higher=Array.from({length:250},(_x,i)=>({...bars[0],t:now-(250-i)*step})).filter((_b,i)=>!options.mtfGap||i!==100);
 const s=O.create({loadDocs:async()=>[current,...(options.extraDocs||[])],registry,profileFor:Signals.profilDepuisStrategie,market,
  activeMarkets:async()=>[scope],archiveFor:async()=>({read:async(s,tf,p)=>{
   assert.deepEqual([s,tf,p],[scope.symbol,scope.tf,scope.provider]);return bars;
  }}),syncArchive:options.sync?async request=>{syncs.push(request);}:undefined,quality:Quality,signals:Signals,prepare:async()=>({series:{'1h':{provider:scope.provider,candles:higher}},dataMtf:options.noMtf?[]:[{timeframe:'1h',count:higher.length}]}),
  run:async args=>{
    evaluations.push(args);const p=args.profiles[0];
    if(options.afterRun)current=options.afterRun(current);
    return {...quote,candidates:[{id:options.wrongId||p.id,version:p.version,sha256:O.digest(p)}],
      ...(options.stressFails&&evaluations.length===2?{outOfSample:{...m,rTotal:-3}}:{})};
  },feesFor:()=>fees,riskFor:()=>options.riskRef?.value??risk,repository:async()=>({save:async(id,proof)=>{writes.push({id,proof});return true;}}),clock:()=>now});
 return {s,writes,evaluations,bars,registry,fees,syncs,getDoc:()=>current,registryReads:()=>reads,edit:fn=>{current=fn(current);}};
}
test('exact imported strategy runs baseline and stressed profiles; verified proof enables scanner observation status only',async()=>{
 const {s,writes,evaluations}=fixture();
 const p=await s.evaluate(scope);
 assert.equal(p.qualified,true);assert.equal(p.publicationAuthorized,false);assert.equal(p.noRealOrders,true);
 assert.equal(evaluations.length,2);assert.equal(evaluations[1].fees.parSymbole.R_75.spread,1.5*fees.parSymbole.R_75.spread);
 assert.deepEqual(evaluations[0].profiles,evaluations[1].profiles);
 assert.equal(writes[0].id,O.digest(writes[0].proof));assert.equal(p.history.sha256,O.digest(evaluations[0].candles));
 assert.equal(p.history.plan.requestedBars,2400);
 const profile={id:scope.id,executable:true,monitoringEnabled:true,version:p.version,ficheHash:p.contractHash};
 const rows=[{proof_id:p.id,evidence:p}];
 assert.equal(O.evidenceScopes(rows,profile,fees,risk,now)[0].proofId,p.id);
 assert.deepEqual(O.evidenceScopes(rows,{...profile,monitoringEnabled:false},fees,risk,now),[]);
 assert.deepEqual(O.evidenceScopes(rows,{...profile,ficheHash:'verdict ancien'},fees,risk,now),[]);
 assert.deepEqual(O.evidenceScopes(rows,profile,fees,risk,now+25*3600_000),[]);
 assert.deepEqual(O.evidenceScopes([{proof_id:p.id,evidence:{...p,policy:'exact-wf-cost-stress-v2'}}],profile,fees,risk,now),[]);
});
test('depth is fixed by the original mandatory timeframe before any replay',async()=>{
 const style={defaultBars:2400,minBars:1000};
 assert.equal(O.historyPlan(style,'5m',['1h'],market.TF_MS).requestedBars,2400);
 assert.deepEqual(O.historyPlan(style,'5m',['4h','1h'],market.TF_MS),{requestedBars:5760,minimumContextBars:120,mtf:{'4h':1000,'1h':1000}});
 assert.equal(O.historyPlan(style,'1m',['4h'],market.TF_MS).requestedBars,28800);
 assert.throws(()=>O.historyPlan(style,'1m',['1d'],market.TF_MS),/hors limites/);
 const f=fixture({sync:true,docOverride:{moteur:{...doc.moteur,timeframes:{context:['4h'],execution:['5m']}}}});
 await assert.rejects(f.s.evaluate(scope),/2400\/5760/);
 assert.equal(f.syncs[0].nombre,5760);
 assert.equal(f.evaluations.length,0);assert.equal(f.writes.length,0);
});
test('synthetic qualification refuses gaps and incoherent OHLC before replay',async()=>{
 for(const options of [{baseGap:true},{mtfGap:true},{badOhlc:true}]){
  const f=fixture(options);await assert.rejects(f.s.evaluate(scope),/Archive/);
  assert.equal(f.evaluations.length,0);assert.equal(f.writes.length,0);
 }
});
test('missing MTF, contract mismatch or stress failure never appear qualified',async()=>{
 const missing=fixture({noMtf:true});await assert.rejects(missing.s.evaluate(scope),/MTF/);assert.equal(missing.evaluations.length,0);
 const mismatch=fixture({wrongId:'modele-integre'});await assert.rejects(mismatch.s.evaluate(scope),/version sélectionnée/);assert.equal(mismatch.writes.length,0);
 const changed=fixture({afterRun:d=>({...d,moteur:{...d.moteur,seuilForce:.6}})});
 await assert.rejects(changed.s.evaluate(scope),/contrat actuel/);assert.equal(changed.writes.length,0);
 const failed=fixture({stressFails:true});
 assert.equal((await failed.s.evaluate(scope)).qualified,false);
 assert.equal(failed.writes[0].proof.criteria.costStressPassed,false);
});
test('scheduler selects compatible execution units and respects manual disable',()=>{
 assert.deepEqual(O.targets([doc,{...doc,id:'paused',actif:false,activationManuelle:true}],
  [scope,{symbol:'R_100',provider:'deriv'}],market),[scope]);
});
test('preflight skips unverified imports without reserving replay time or writing a draft',async()=>{
 const f=fixture({extraDocs:[
  {...doc,id:'incomplete',structured:{conditionsNonImplementees:['confirmation non implémentée']}},
  {...doc,id:'needs-review',knowledgeReview:{statut:'a_verifier'}},
  {...doc,id:'not-a-strategy',type:'note'}
 ]});
 const first=await f.s.scheduleCandidates();
 assert.equal(f.registryReads(),1);
 assert.deepEqual(first.map(x=>x.scope),[scope]);
 assert.match(first[0].key,/^[a-f0-9]{64}$/);
 assert.equal(await f.registry.derniere(),null);
 assert.equal(f.evaluations.length,0);
 assert.equal(f.writes.length,0);
 await f.s.evaluate(scope);
 assert.deepEqual(await f.s.scheduleCandidates(),first);
 f.edit(d=>({...d,moteur:{...d.moteur,seuilForce:.65}}));
 assert.deepEqual(await f.s.scheduleCandidates(),[]);
 const missing=fixture({fees:{parSymbole:{}}});
 assert.deepEqual(await missing.s.scheduleCandidates(),[]);
 const down=fixture({registryUnavailable:true});
 await assert.rejects(down.s.scheduleCandidates(),/Registre indisponible/);
 assert.equal(down.evaluations.length,0);
});
test('scheduler identity distinguishes cost and risk revisions without changing replay eligibility',async()=>{
 const input={parSymbole:{R_75:{spread:.8,glissement:.02}}},riskRef={value:risk};
 const f=fixture({fees:input,riskRef});
 const first=(await f.s.scheduleCandidates())[0];
 input.parSymbole.R_75.spread=.9;
 const second=(await f.s.scheduleCandidates())[0];
 assert.deepEqual(first.scope,second.scope);
 assert.notEqual(first.key,second.key);
 riskRef.value={...risk,capital:11000};
 const third=(await f.s.scheduleCandidates())[0];
 assert.deepEqual(second.scope,third.scope);
 assert.notEqual(second.key,third.key);
 assert.equal(await f.registry.derniere(),null);
});
test('only catalogued native Binance spot joins the exact qualification queue',async()=>{
 const btc={...scope,symbol:'BTCUSDT',provider:'binance'};
 const f=fixture({scope:btc});
 assert.deepEqual(O.targets([f.getDoc()],[btc],market),[btc]);
 const p=await f.s.evaluate(btc);
 assert.deepEqual(p.marketContext,{venue:'binance-spot',mode:'continuous'});
 assert.equal(p.qualified,true);
 for(const symbol of ['EURUSDT','PAXGUSDT','BTC/USD']){
  const unsupported={...btc,symbol};
  const rejected=fixture({scope:unsupported});
  assert.deepEqual(O.targets([rejected.getDoc()],[unsupported],market),[]);
  await assert.rejects(rejected.s.evaluate(unsupported),/Contexte historique/);
  assert.equal(await rejected.registry.derniere(),null);
 }
 for(const unsupported of [{...btc,provider:'yahoo'},{...scope,symbol:'frxEURUSD'},{...scope,symbol:'R_75',provider:'binance'}]){
  const rejected=fixture({scope:unsupported});
  assert.deepEqual(O.targets([rejected.getDoc()],[unsupported],market),[]);
  await assert.rejects(rejected.s.evaluate(unsupported),/Contexte historique/);
 }
 for(const options of [{baseGap:true},{mtfGap:true}]){
  const invalid=fixture({scope:btc,...options});
  await assert.rejects(invalid.s.evaluate(btc),/Archive/);
  assert.equal(invalid.evaluations.length,0);
 }
});

test('fresh saved Binance proof flows through library and periodic scanner without manual activation or publication',async()=>{
 const Scan=require('../delivery/scan'), Surveillance=require('../strategy-engine/surveillance');
 const btc={...scope,symbol:'BTCUSDT',provider:'binance'};
 const f=fixture({scope:btc});
 const events=[];
 const configured=[btc];
 const readProfiles=async()=>O.withEvidence(await Surveillance.lire({
  docs:[f.getDoc()],registry:f.registry,profileFor:Signals.profilDepuisStrategie
 }),f.writes.map(({id,proof})=>({proof_id:id,evidence:proof})),f.fees,risk,configured,market,now);
 const trade={...market,listSymbols:()=>[btc],getCandles:async(sym,tf,n,source)=>{
  assert.deepEqual([sym,tf,source],[btc.symbol,btc.tf,btc.provider]);
  return {provider:source,source:'rest',candles:f.bars.slice(-n)};
 }};
 const run=()=>Scan.scanComplet({market:trade,clock:()=>now,mode:Scan.MODES_SCAN.SURVEILLANCE,
  symbolesAutorises:[btc],strategies:readProfiles,signals:{decider:(_bars,_meta,{profils:[profile]})=>{
   events.push(profile.qualifiedMonitoringScopes);
   return {decision:'ATTENTE',raison:'fixture : aucun signal exécutable'};
  }}});
 const before=await run();
 assert.equal(before.resultats[0]?.surveillanceQualification?.etat,'observation',before.erreurs.join('; '));
 const proof=await f.s.evaluate(btc);
 const after=await run();
 assert.equal(after.couverture['5m'].evaluations,1);
 assert.deepEqual(after.resultats[0].surveillanceQualification,{etat:'qualifiee',preuveId:proof.id});
 assert.equal(after.resultats[0].autorisationExecution,false);
 assert.equal(after.resultats[0].ordersEnabled,false);
 assert.equal(after.diagnosticsStrategies[0].publicationAutorisee,false);
 assert.equal(events.at(-1)[0].proofId,proof.id);
 configured.length=0;
 assert.deepEqual((await readProfiles())[0].qualifiedMonitoringScopes,[]);
 configured.push(btc);
 f.edit(d=>({...d,actif:false,activationManuelle:true}));
 assert.deepEqual(await readProfiles(),[]);
});

test('HTTP accepts a scope only; contract remains authenticated and read-only for monitoring settings',async()=>{
 const routes={},auth=()=>{},app={get:(p,...a)=>routes[p]=a,post:(p,...a)=>routes[p]=a};
 let calls=0;
 registerQualificationV4Routes(app,{requireAuth:auth,market,service:{evaluate:async s=>{calls++;assert.deepEqual(s,scope);return {qualified:false};}}});
 async function send(body){
  const res=Object.assign(new EventEmitter(),{code:200,status(x){this.code=x;return this;},json(x){this.body=x;}});
  assert.equal(routes['/api/v4/qualify'][0],auth);
  await routes['/api/v4/qualify'][1]({body},res);
  return res;
 }
 const req={strategyId:scope.id,symbol:scope.symbol,provider:scope.provider,tf:scope.tf};
 assert.equal((await send({...req,unexpected:'not part of the scope'})).code,400);
 assert.equal(calls,0);
 assert.equal((await send(req)).body.record.qualified,false);
 assert.equal(calls,1);
});

test('a live market catalogue entry is not evidence of historical session or macro replay',async()=>{
 const cases=[
  [{...scope,symbol:'frxEURUSD'},'forex',[]],
  [{...scope,symbol:'frxXAUUSD'},'metaux',[]],
  [{...scope,symbol:'OTC_NDX'},'inconnu',['CLASSE_INSTRUMENT_NON_VERIFIEE']],
  [{...scope,symbol:'EUR/USD',provider:'twelvedata'},'forex',['ARCHIVE_FOURNISSEUR_NON_CONNECTEE']]
 ];
 for(const [scope,classe,extra] of cases){
  const readiness=O.marketReadiness(scope,market);
  assert.equal(readiness.classe,classe);
  assert.ok(readiness.categorieCatalogue);
  assert.equal(readiness.admissibleAuRejeu,false);
  assert.equal(readiness.context,null);
  assert.deepEqual(readiness.blockers,[...extra,'SESSIONS_HISTORIQUES_NON_REJOUEES','MACRO_HISTORIQUE_NON_REJOUEE']);
  const f=fixture({scope});
  await assert.rejects(f.s.evaluate(scope),err=>err.status===422&&O.digest(err.readiness)===O.digest(readiness));
  assert.equal(f.evaluations.length,0);
  assert.equal(f.writes.length,0);
  assert.deepEqual(O.targets([f.getDoc()],[scope],market),[]);
 }
 assert.deepEqual(O.marketReadiness({...scope,symbol:'PAXGUSDT',provider:'binance'},market).blockers,['PROXY_NON_ADMISSIBLE']);
});

test('qualification routes expose exact Twelve Data blockers before registry, persistence or replay',async()=>{
 const target={...scope,symbol:'EUR/USD',provider:'twelvedata'};
 const f=fixture({scope:target});
 const paths={},auth=()=>{},app={get:(p,...a)=>paths[p]=a,post:(p,...a)=>paths[p]=a};
 registerQualificationV4Routes(app,{requireAuth:auth,market,service:f.s,repository:async()=>{
  assert.fail('the lifecycle route cannot load even a past proof on an inadmissible scope');
 }});
 const create=()=>Object.assign(new EventEmitter(),{code:200,status(x){this.code=x;return this;},json(x){this.body=x;return this;}});
 const req={provider:target.provider,symbol:target.symbol,tf:target.tf};
 const post=create(),view=create();
 const submit=paths['/api/v4/qualify'],lifecycle=paths['/api/v4/strategies/:key/lifecycle'];
 assert.equal(submit[0],auth);assert.equal(lifecycle[0],auth);
 await submit[1]({body:{...req,strategyId:target.id}},post);
 await lifecycle[1]({query:req,params:{key:target.id}},view);
 assert.equal(post.code,422);assert.equal(view.code,422);
 assert.deepEqual(post.body.readiness,view.body.readiness);
 assert.equal(post.body.readiness.admissibleAuRejeu,false);
 assert.equal(await f.registry.derniere(),null);
 assert.equal(f.evaluations.length,0);assert.equal(f.writes.length,0);
});

test('PostgreSQL persists proofs, prefers newest result and rotates durable claims',
 {skip:!process.env.TEST_DATABASE_URL}, async()=>{
 const sql=require('postgres')(process.env.TEST_DATABASE_URL,{max:1});
 const n=require('node:crypto').randomUUID();
 const a={...scope,id:n},b={...scope,id:n+'-2'},keyA=O.digest(a),keyB=O.digest(b);
 const revisedKey=O.digest([a,'validated-new-costs']);
 const repository=require('../data-engine/operational-qualifications').repository;
 try{
  const first=repository(sql);await first.init();
  assert.ok(await first.save(n+'-old',{scope:a,evaluatedAt:now,qualified:true,publicationAuthorized:false,noRealOrders:true}));
  assert.ok(await first.save(n+'-new',{scope:a,evaluatedAt:now+1,qualified:false,publicationAuthorized:false,noRealOrders:true}));
  const restored=repository(sql);assert.equal((await restored.latest(a)).qualified,false);
  assert.equal(await restored.latest(b),null);
  const queue=[{scope:a,key:keyA},{scope:b,key:keyB}];
  const one=await first.claim(queue,now);
  const two=await restored.claim(queue,now+1);
  assert.deepEqual(new Set([one.id,two.id]),new Set([a.id,b.id]));
  assert.equal(await restored.claim(queue,now+2),null);
  assert.deepEqual(await restored.claim([{scope:a,key:revisedKey}],now+3),a);
  assert.equal(await restored.claim([{scope:a,key:revisedKey}],now+4),null);
 }finally{
  await sql`delete from operational_qualifications_v4 where strategy_id=${a.id}`.catch(()=>{});
  await sql`delete from operational_qualification_attempts_v4 where scope_hash in (${keyA},${keyB},${revisedKey})`.catch(()=>{});
  await sql.end();
 }
});

test('live evidence rejects a stale market context and lifecycle never borrows a proof from another timeframe',async()=>{
 const f=fixture(),p=await f.s.evaluate(scope);
 assert.equal(O.matchesProofScope(p,scope,market),true);
 assert.equal(O.matchesProofScope(p,{...scope,tf:'1h'},market),false);
 assert.equal(O.matchesProofScope({...p,marketContext:{mode:'continuous',venue:'binance-spot'}},scope,market),false);
 const rows=[{proof_id:p.id,evidence:{...p,marketContext:null}}];
 const profile={id:scope.id,executable:true,monitoringEnabled:true,version:p.version,ficheHash:p.contractHash};
 assert.deepEqual(O.withEvidence([profile],rows,f.fees,risk,[scope],market,now)[0].qualifiedMonitoringScopes,[]);
 const routes={};
 require('../routes/qualification-v4').registerQualificationV4Routes({get(path,...h){routes[path]=h},post(){}},{
  requireAuth(){},market,repository:async()=>({latest:async()=>({...p,scope:{...scope,tf:'1h'}})}),
  service:{binding(){assert.fail('do not bind a mismatched proof');}},feesFor:()=>f.fees,riskFor:()=>risk
 });
 let status;
 await routes['/api/v4/strategies/:key/lifecycle'].at(-1)({query:scope,params:{key:scope.id}},
  {status(n){status=n;return this},json(d){assert.equal(d.success,false);}});
 assert.equal(status,409);
});
