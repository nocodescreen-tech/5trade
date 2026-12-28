'use strict';
const {Worker,isMainThread,parentPort,workerData}=require('node:worker_threads');
const MTF=require('../strategy-engine/mtf-history');
const Replay=require('./rejeu-direct');
const WF=require('./walk-forward');

async function calculate(input){
 const {kind,candles,profiles,train,test,maxFolds,pas,symbol,tf,provider,fees,risk,series,baseReceipts}=input;
 if(kind==='universal')return require('./universal-walk-forward').executer(input);
 if(kind==='smc-mtf-research')return require('./smc-mtf-research').replay(input);
 if(kind==='supply-demand'||kind==='sr-retest'){
  const SR=require('./sr-retest-research');
  const W=require('./supply-demand-walk-forward');
  const V1=require('./supply-demand-mtf-v1');
  if(kind==='supply-demand'&&V1.matchesFamily(input.doc)){
   if(!V1.matches(input.doc)||!V1.SCOPE.test(input.symbol)||input.reglages?.params?.version!==V1.ID||JSON.stringify(input.reglages.sorties)!=='[30,70,0]')throw Error('Contrat source V1.0 invalide');
   return W.executer({...input,prepareInspect:V1.prepareReplayInspector,engineId:V1.ID,entryPlan:V1.entryPlan});
  }
  return W.executer({...input,...(kind==='sr-retest'?{prepareInspect:SR.prepareReplayInspector,engineId:SR.PREFS.id}:{})});
 }
 if(kind!==undefined)throw Error('Type de rejeu inconnu');
 const confluenceHistorique=MTF.createConfluence({tf,provider,symbol,series,baseReceipts,quality:require('../data-engine/quality'),signals:require('./signals')});
 return WF.walkForward({candles,candidates:profiles,train,test,maxFolds,
  run:(window,p)=>Replay.rejouer(window,{symbol,timeframe:tf,provider},{profils:[p],strategieStricte:true,frais:fees},
   {fenetre:60,pas,maxEtapes:Math.ceil(window.length/pas),compatibiliteStricte:true,initialCapital:risk.capital,riskPct:risk.risquePct,
    configurationRisque:risk,confluenceHistorique,optionsDecision:{exigerAlignement:true,verifierSession:true,verifierFrais:'strict'}})});
}

// Bounded 90-day research worker. The specialist route selects this budget only
// after verifying complete frozen provider/PG page receipts. 10k defaults remain unchanged.
const EXPERIMENTAL_BUDGET='specialist-90d-envelope-v1';
const CONTINUOUS_BUDGET='specialist-continuous-envelope-v1';
let activeWorkers=0,exclusiveExperimental=false;
function runIsolated(input,{timeoutMs=120000,signal,budget}={}){
 const continuous=budget===CONTINUOUS_BUDGET,experimental=budget===EXPERIMENTAL_BUDGET||continuous;
 if(budget!==undefined&&!experimental)return Promise.reject(Error('Budget de rejeu inconnu'));
 if(experimental){
  const n=input?.series?.fenetre?.length;
  if(continuous&&(!Number.isSafeInteger(n)||n<12672||n>=25920||n%48!==0||input.train!==8640||input.test!==2016||input.maxFolds!==Math.floor((n-8640)/2016)))
   return Promise.reject(Error('Périmètre continu expérimental invalide'));
  const limits=continuous?{fenetre:n,M5:n+90,H4:n/48+100,H1:n/12+100,M15:n/3+100}:{fenetre:25920,M5:26010,H4:640,H1:2260,M15:8740};
  if(!['supply-demand','sr-retest'].includes(input?.kind)||
   Object.entries(limits).some(([k,n])=>!Array.isArray(input?.series?.[k])||input.series[k].length!==n))
   return Promise.reject(Error('Périmètre expérimental 90j invalide'));
 }
 if(exclusiveExperimental||experimental&&activeWorkers>0)
  return Promise.reject(Error('Budget expérimental exclusif indisponible ; un rejeu est déjà en cours.'));
 if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>300000)return Promise.reject(Error('Délai de rejeu invalide'));
 if(signal?.aborted)return Promise.reject(Error('Rejeu annulé'));
 return new Promise((resolve,reject)=>{
  activeWorkers++;if(experimental)exclusiveExperimental=true;
  const release=()=>{activeWorkers--;if(experimental)exclusiveExperimental=false;};
  let worker;
  try{
   worker=new Worker(__filename,{workerData:input,resourceLimits:experimental?
    {maxOldGenerationSizeMb:80,maxYoungGenerationSizeMb:16}:{maxOldGenerationSizeMb:256}});
  }catch(e){release();reject(e);return;}

  let done=false;
  const finish=(err,value)=>{
   if(done)return;
   done=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);
   // Release the caller only once the compute worker is no longer running.
   worker.terminate().then(()=>{release();return err?reject(err):resolve(value);},e=>{release();reject(e);});
  };
  const abort=()=>finish(Error('Rejeu annulé'));
  const timer=setTimeout(()=>finish(Error('Durée maximale du rejeu dépassée ; aucun résultat partiel qualifié')),timeoutMs);
  worker.once('message',m=>m?.ok===true?finish(null,m.result):finish(Error(m?.error||'Rejeu indisponible')));
  worker.once('error',()=>finish(Error('Worker de rejeu indisponible')));
  worker.once('exit',code=>{if(!done)finish(Error('Worker de rejeu arrêté sans résultat ('+code+')'));});
  signal?.addEventListener('abort',abort,{once:true});
  if(signal?.aborted)abort();
 });
}
if(!isMainThread){
 calculate(workerData).then(result=>parentPort.postMessage({ok:true,result}),e=>parentPort.postMessage({ok:false,error:String(e.message).slice(0,180)}));
}
module.exports={calculate,runIsolated,EXPERIMENTAL_BUDGET,CONTINUOUS_BUDGET};
