'use strict';
const {createHash}=require('node:crypto');
const {inspecter,rattacherVersion}=require('./walk-forward-candidate');
const {monitoringEnabled}=require('./library-state');
const {activeMarket}=require('./monitoring-profile');
const {requiredUnits}=require('./mtf-history');
const {STYLE_CONFIGS}=require('./qualification-lifecycle-v4');
const {classifier}=require('../market-intelligence/instrument-classifier');
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const error=(message,status=422)=>Object.assign(Error(message),{status});
// The depth is part of the proof policy; earlier shallower proofs must be requalified.
const POLICY='exact-wf-cost-stress-v3';
const MAX_HISTORY_BARS=50_000;
const MIN_CONTEXT_BARS=120;
const COST_MULTIPLIER=1.5;
const VALID_ID=/^[a-z0-9][a-z0-9_.:-]{0,119}$/i;
const VALID_MARKET=/^[a-z0-9^][a-z0-9^=_.\/-]{0,63}$/i;

function inputScope(value, market){
 const b=value||{};
 if(b.tf==='1w')throw error('W1 : données Binance natives seulement ; qualification opérationnelle et surveillance non validées.',422);
 if(Object.keys(b).some(k=>!['strategyId','symbol','provider','tf'].includes(k))||
  typeof b.strategyId!=='string'||!VALID_ID.test(b.strategyId)||typeof b.symbol!=='string'||!VALID_MARKET.test(b.symbol)||
  !['deriv','yahoo','binance','twelvedata'].includes(b.provider)||!Object.hasOwn(market.TF_MS,b.tf))throw error('Une fiche, un instrument, un fournisseur et une unité déclarée sont requis',400);
 return {id:b.strategyId,symbol:b.symbol,provider:b.provider,tf:b.tf};
}

// Admission is shared by manual qualification and the scheduler. Only native
// continuous feeds are supported until we can replay closed sessions/news
// without interpreting gaps as candles or guessing historic context.
function marketReadiness({symbol,provider},marketOrOpts,maybeMarket){
 const isMarketObj = Boolean(marketOrOpts && typeof marketOrOpts.providerById==='function');
 const m = isMarketObj ? marketOrOpts : (maybeMarket || marketOrOpts);
 const sessionAllowed = (!isMarketObj && typeof marketOrOpts?.allowSessionMarkets==='boolean')
  ? marketOrOpts.allowSessionMarkets
  : (process.env.QUALIFY_SESSION_MARKETS==='1');
 const classification=classifier(symbol,{provider});
 let item;
 try {
  const source=m?.providerById?.(provider);
  if(source?.id===provider)item=source.symbols?.find(row=>row.symbol===symbol);
 } catch { /* Yahoo history is a separate adapter, not a Radar provider. */ }
 const blockers=[];
 let context=null;
 if(provider==='deriv'&&classification.classe==='synthetique')
  context={mode:'continuous',venue:'deriv-synthetic'};
 else if(provider==='binance'&&classification.classe==='crypto'&&!classification.proxy&&item?.kind==='crypto')
  context={mode:'continuous',venue:'binance-spot'};
 else if(sessionAllowed && !classification.proxy && classification.reconnu && ['deriv','yahoo','twelvedata'].includes(provider) && ['forex','metaux','indices','crypto'].includes(classification.classe))
  context={mode:'session-aware',venue:`${provider}-${classification.classe}`};
 else if(classification.proxy)
  blockers.push('PROXY_NON_ADMISSIBLE');
 else {
  if(provider==='twelvedata')blockers.push('ARCHIVE_FOURNISSEUR_NON_CONNECTEE');
  if(provider==='yahoo')blockers.push('FOURNISSEUR_NON_SURVEILLABLE');
  if(!item)blockers.push('INSTRUMENT_NON_CONFIRME_AU_CATALOGUE');
  if(!classification.reconnu)blockers.push('CLASSE_INSTRUMENT_NON_VERIFIEE');
  if(!classification.continu&&(classification.reconnu||item)){
   blockers.push('SESSIONS_HISTORIQUES_NON_REJOUEES','MACRO_HISTORIQUE_NON_REJOUEE');
  }
  if(!blockers.length)blockers.push('CONTEXTE_HISTORIQUE_NON_SUPPORTE');
 }
 return {symbol,provider,classe:classification.classe,categorieCatalogue:item?.kind??null,
  admissibleAuRejeu:Boolean(context),context,blockers,
  ...(classification.identiteInstrument?{identiteInstrument:classification.identiteInstrument}:{})};
}

function marketContext(scope,market){return marketReadiness(scope,market).context;}

function strictSeries(bars,step,provider){
 return Array.isArray(bars)&&bars.length>0&&Number.isFinite(step)&&step>0&&bars.every((b,i)=>
  b?.closed===true&&b.provider===provider&&Number.isSafeInteger(b.t)&&b.t%step===0&&(!i||b.t-bars[i-1].t===step)&&
  [b.o,b.h,b.l,b.c].every(v=>typeof v==='number'&&Number.isFinite(v)&&v>0)&&
  b.l<=Math.min(b.o,b.c)&&b.h>=Math.max(b.o,b.c));
}

// Fix the sample size before reading prices or observing any replay result.
// A fast trigger must cover enough time for its slower mandatory context.
// 120 context periods give 18 periods per 15% validation window, before warm-up.
function historyPlan(style,tf,units,tfMs){
 const step=tfMs[tf], durations=units.map(unit=>tfMs[unit]);
 if(!Number.isSafeInteger(step)||step<=0||durations.some(d=>!Number.isSafeInteger(d)||d<=0))
  throw error('Unités historiques non supportées');
 const slowest=Math.max(step,...durations);
 const requestedBars=Math.max(1000,style.defaultBars,style.minBars,Math.ceil(MIN_CONTEXT_BARS*slowest/step));
 if(!Number.isSafeInteger(requestedBars)||requestedBars>MAX_HISTORY_BARS)
  throw error('Profondeur historique requise hors limites : '+requestedBars+' bougies '+tf);
 const mtf=Object.fromEntries(units.map((unit,i)=>[unit,Math.max(1000,Math.ceil(requestedBars*step/durations[i])+300)]));
 if(Object.values(mtf).some(n=>n>MAX_HISTORY_BARS))throw error('Couverture historique MTF requise hors limites');
 return {requestedBars,minimumContextBars:MIN_CONTEXT_BARS,mtf};
}

function stressFees(fees,symbol){
 const rule=fees.parSymbole?.[symbol];
 if(!rule||!['spread','commissionPct','glissement'].some(k=>Number(rule[k])>0))throw error('Coûts positifs vérifiés requis pour le stress de qualification');
 return {...fees,parSymbole:{...fees.parSymbole,[symbol]:Object.fromEntries(['spread','commissionPct','glissement'].map(k=>[k,(Number(rule[k])||0)*COST_MULTIPLIER]))}};
}

function robustVerdict(base,stress,style){
 const reached=(r)=>{
  const m=r?.outOfSample;
  return r?.ok===true&&r.qualificationRecherche?.statut==='criteres_atteints'&&Number.isFinite(m?.n)&&m.n>=style.minTrades&&
   Number.isFinite(m.profitFactor)&&m.profitFactor>=style.minPf&&Number.isFinite(m.rTotal)&&m.rTotal>0&&
   Number.isFinite(m.maxDrawdownR)&&m.maxDrawdownR>=0&&m.maxDrawdownR<=style.maxDdR;
 };
 const live=(base?.folds||[]).filter(f=>f.selected&&f.trainingIntegrity===true&&f.validationIntegrity===true&&Number.isFinite(f.validation?.rTotal)&&f.validation.n>0&&!f.reason);
 const positive=live.filter(f=>f.validation.rTotal>0).length;
 const bootstrapPassed=base?.bootstrap?.ok===true&&Number.isFinite(base.bootstrap.returnPct?.p05)&&base.bootstrap.returnPct.p05>0;
 const stabilityPassed=positive>=2&&positive/live.length>=2/3&&live.length===base.folds.filter(f=>f.selected).length;
 const oosPassed=reached(base),costStressPassed=reached(stress);
 const reasons=[!oosPassed&&'Critères nets hors échantillon non atteints',!bootstrapPassed&&'Bootstrap par blocs : borne basse non positive ou échantillon insuffisant',!stabilityPassed&&'Stabilité insuffisante entre fenêtres',!costStressPassed&&'Critères nets non atteints sous stress de coûts'].filter(Boolean);
 return {qualified:!reasons.length,criteria:{oosPassed,bootstrapPassed,stabilityPassed,costStressPassed,positiveWindows:positive,executedWindows:live.length,stressMultiplier:COST_MULTIPLIER},reasons};
}

function create({loadDocs,registry,profileFor,market,activeMarkets,archiveFor,syncArchive,quality,signals,prepare,run,feesFor,riskFor,repository,clock=Date.now}){
 let busy=false;
 const binding=async (scope,{register=false}={})=>{
  const doc=(await loadDocs()).find(d=>d.id===scope.id);
  if(!doc||!monitoringEnabled(doc)||!activeMarket(scope,await activeMarkets()))throw error('Fiche ou marché inactif');
  const existing=await registry.derniere(scope.id);
  const p=inspecter(doc,scope,profileFor,existing);
  if(!p.ok)throw error(p.motif);
  let record=existing;
  if(!record&&register){
   await rattacherVersion(doc,p.profil,record,registry);
   record=await registry.derniere(scope.id);
  }
  const v=registry.verifierProfil(record,doc,p.profil);
  if(!v.ok)throw error(v.raison);
  return {doc,profile:{...p.profil,id:scope.id,version:v.version,etatVersion:record.etat},version:v.version,hash:v.hash};
 };
 async function evaluate(scope,signal){
  if(busy)throw error('Une qualification exacte est déjà en cours',429);
  if(signal?.aborted)throw error('Qualification annulée',409);
  busy=true;
  try{
   const readiness=marketReadiness(scope,market),context=readiness.context;
   if(!context)throw Object.assign(error('Contexte historique non validé pour ce marché et ce fournisseur'),{readiness});
   const reference=await binding(scope,{register:true});
   const selectedStyle=String(reference.doc.moteur?.style||'intraday').toLowerCase();
   const style=Object.hasOwn(STYLE_CONFIGS,selectedStyle)?STYLE_CONFIGS[selectedStyle]:STYLE_CONFIGS.intraday;
   const archive=await archiveFor();
   const step=market.TF_MS[scope.tf],profiles=[reference.profile];
   const fees=feesFor(),risk=riskFor(),stressed=stressFees(fees,scope.symbol);
   const units=requiredUnits(profiles,scope.tf);
   const plan=historyPlan(style,scope.tf,units,market.TF_MS);
   const read=at=>archive.read(scope.symbol,scope.tf,scope.provider,{limite:plan.requestedBars,jusqua:at-step});
   const reliable=(bars,at)=>bars.length===plan.requestedBars&&
    strictSeries(bars,step,scope.provider)&&quality.analyserClotures(bars,{timeframe:scope.tf,maintenant:at,ageDepuisCloture:true}).ok;
   let now=clock(),candles=await read(now);
   if(!reliable(candles,now)&&syncArchive){
    await syncArchive({...scope,nombre:plan.requestedBars});
    now=clock();candles=await read(now);
   }
   if(!reliable(candles,now))throw error('Archive clôturée insuffisante, incomplète ou obsolète : '+candles.length+'/'+plan.requestedBars+' bougies requises');
   const mtfInput={candles,profiles,...scope,archive,market,quality,signals};
   const prepareExact=async()=>{
    const ready=await prepare(mtfInput);
    if(units.some(tf=>!ready.dataMtf.some(row=>row.timeframe===tf&&row.count>0&&!row.unavailable)||!ready.series[tf]))
     throw error('Couverture MTF obligatoire indisponible');
    if(Object.entries(ready.series).some(([tf,feed])=>feed.provider!==scope.provider||!strictSeries(feed.candles,market.TF_MS[tf],scope.provider)))
     throw error('Archive MTF discontinue, incohérente ou de source différente');
    return ready;
   };
   const ready=await prepareExact().catch(async e=>{
    if(!syncArchive||!units.length||signal?.aborted)throw e;
    for(const tf of units){
     await syncArchive({...scope,tf,nombre:plan.mtf[tf]});
    }
    return prepareExact();
   });
   const {series,dataMtf}=ready;
   const train=Math.floor(candles.length*.4),test=Math.floor(candles.length*.15);
   const args={candles,profiles,train,test,maxFolds:Math.floor((candles.length-train)/test),pas:1,...scope,risk,series};
   const base=await run({...args,fees},{signal});
   const stress=await run({...args,fees:stressed},{signal});
   const idMatches=r=>r?.candidates?.length===1&&r.candidates[0].id===scope.id&&r.candidates[0].version===reference.version&&r.candidates[0].sha256===digest(reference.profile);
   if(!idMatches(base)||!idMatches(stress))throw error('Le rejeu ne correspond pas exactement à la version sélectionnée');
   const current=await binding(scope);
   if(signal?.aborted||current.hash!==reference.hash||digest(feesFor())!==digest(fees)||digest(riskFor())!==digest(risk))throw error('Contrat, coûts ou risque modifiés pendant la qualification',409);
   const verdict=robustVerdict(base,stress,style);
   const proof={policy:POLICY,scope,marketContext:context,version:reference.version,contractHash:reference.hash,profileHash:digest(reference.profile),feesHash:digest(fees),riskHash:digest(risk),evaluatedAt:clock(),history:{plan,size:candles.length,first:candles[0].t,last:candles.at(-1).t,sha256:digest(candles),dataMtf},base:base.outOfSample,stress:stress.outOfSample,bootstrap:base.bootstrap,baseWindows:base.folds.map(summary),stressWindows:stress.folds.map(summary),...verdict,publicationAuthorized:false,noRealOrders:true};
   const id=digest(proof);
   const db=await repository();
   const saved=await db.save(id,proof);
   if(!saved)throw error('Écriture PostgreSQL non confirmée',503);
   return {...proof,id};
  }finally{busy=false;}
 }
 // The timer must not spend one full slot on a document that the HTTP
 // evaluator would immediately refuse. Read the latest versions in one
 // batch; this preflight neither registers a fiche nor starts a replay.
 const scheduleCandidates=async()=>{
  const docs=await loadDocs();
  const scopes=targets(docs,await activeMarkets(),market);
  if(!scopes.length)return [];
  const ids=[...new Set(scopes.map(x=>x.id))];
  const versions=await registry.dernieres(ids);
  const byId=new Map();
  for(const doc of docs)if(!byId.has(doc.id))byId.set(doc.id,doc);
  const feeConfig=feesFor(),riskConfig=riskFor();
  const feesHash=digest(feeConfig),riskHash=digest(riskConfig);
  const result=[];
  for(const scope of scopes){
   const doc=byId.get(scope.id),record=versions.get(scope.id)||null;
   const p=inspecter(doc,scope,profileFor,record);
   if(!p.ok)continue;
   const candidate=record??prospectiveRecord(doc);
   const exact=registry.verifierProfil(candidate,doc,p.profil);
   if(!exact?.ok)continue;
   try{
    stressFees(feeConfig,scope.symbol);
    const name=String(doc.moteur?.style||'intraday').toLowerCase();
    const style=Object.hasOwn(STYLE_CONFIGS,name)?STYLE_CONFIGS[name]:STYLE_CONFIGS.intraday;
    historyPlan(style,scope.tf,requiredUnits([p.profil],scope.tf),market.TF_MS);
   }catch(e){if(e?.status!==422)throw e;continue;}
   // A newly edited contract or a meaningful cost/risk revision can be
   // considered on the next normal tick, not held behind its old cooldown.
   // Keep the same configuration identity as evidenceScopes.
   const key=digest([POLICY,scope,exact.version,exact.hash,feesHash,riskHash]);
   result.push({scope,key});
  }
  return result;
 };
 function prospectiveRecord(doc){
  const contract=require('./strategy-contract').valider(registry.ficheDepuisDocument(doc,{empreinteRuntime:true}));
  return contract.ok?{fiche:contract.fiche,version:contract.fiche.version,etat:'brouillon',hash:registry.empreinte(contract.fiche)}:null;
 }
 return {evaluate,binding,scheduleCandidates};
}
const summary=f=>({trainTo:f.trainTo,testFrom:f.testFrom,testTo:f.testTo,selected:f.selected,trainingIntegrity:f.trainingIntegrity,validationIntegrity:f.validationIntegrity,validation:f.validation,reason:f.reason});
module.exports={create,inputScope,robustVerdict,stressFees,historyPlan,POLICY,digest};

const MAX_PROOF_AGE=24*3600_000;
function evidenceScopes(rows,profile,fees,risk,now=Date.now()){
 if(!profile?.executable||profile.monitoringEnabled!==true||!profile.version||!profile.ficheHash)return [];
 return rows.filter(row=>{
  const p=row.evidence;
  return p?.policy===POLICY&&p.qualified===true&&p.publicationAuthorized===false&&p.noRealOrders===true&&
   p.scope?.id===profile.id&&p.version===profile.version&&p.contractHash===profile.ficheHash&&
   p.feesHash===digest(fees)&&p.riskHash===digest(risk)&&
   Number.isFinite(p.evaluatedAt)&&p.evaluatedAt<=now&&now-p.evaluatedAt<MAX_PROOF_AGE;
 }).map(({proof_id,evidence:p})=>({...p.scope,proofId:proof_id,evaluatedAt:p.evaluatedAt}));
}

// A proof only applies to the historical context that was actually replayed.
function matchesProofScope(proof,scope,market){
 const observed=proof?.scope, context=marketContext(scope,market);
 return Boolean(context&&observed?.id===scope.id&&observed?.symbol===scope.symbol&&
  observed?.provider===scope.provider&&observed?.tf===scope.tf&&
  proof.marketContext?.mode===context.mode&&proof.marketContext?.venue===context.venue);
}
function withEvidence(profiles,rows,fees,risk,markets,market,now=Date.now()){
 const admissible=rows.filter(({evidence:p})=>p?.scope&&matchesProofScope(p,p.scope,market));
 return profiles.map(p=>({...p,qualifiedMonitoringScopes:evidenceScopes(admissible,p,fees,risk,now)
  .filter(scope=>activeMarket(scope,markets)&&marketContext(scope,market))}));
}

function targets(docs,markets,market){
 const tfMs=market.TF_MS;
 const {rolesDe,tfCanonique}=require('./orchestrateur-tf');
 const {filtrerParClasse}=require('./strategy-contract');
 const unique=new Map();
 for(const doc of docs){
  if(!monitoringEnabled(doc)||doc.actif===false||!Array.isArray(doc.moteur?.regles)||!doc.moteur.regles.length)continue;
  const timeframes=doc.moteur?.timeframes??doc.timeframes??doc.structured?.rules?.timeframes;
  const units=rolesDe({timeframes}).execution.map(tfCanonique).filter(tf=>tf&&Object.hasOwn(tfMs,tf));
  for(const m of markets){
   if(m?.actif===false||!marketContext(m,market)||!filtrerParClasse([doc],m.symbol,{provider:m.provider}).compatibles.length)continue;
   for(const tf of units){const scope={id:doc.id,symbol:m.symbol,provider:m.provider,tf};unique.set(digest(scope),scope);}
  }
 }
 return [...unique.values()];
}
module.exports.evidenceScopes=evidenceScopes;
module.exports.targets=targets;
module.exports.marketContext=marketContext;
module.exports.marketReadiness=marketReadiness;
module.exports.withEvidence=withEvidence;
module.exports.matchesProofScope=matchesProofScope;
