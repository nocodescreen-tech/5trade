'use strict';
const {Worker,isMainThread,parentPort,workerData}=require('node:worker_threads');
const MTF=require('../strategy-engine/mtf-history');
const Replay=require('./rejeu-direct');
const WF=require('./walk-forward');

async function calculate(input){
 const {kind,candles,profiles,train,test,maxFolds,pas,symbol,tf,provider,fees,risk,series,baseReceipts}=input;
 if(kind==='smc-mtf-research')return require('./smc-mtf-research').replay(input);
 if(kind==='supply-demand'||kind==='sr-retest'){
  const SR=require('./sr-retest-research');
  const W=require('./supply-demand-walk-forward');
  return W.executer({...input,...(kind==='sr-retest'?{inspect:SR.inspecter,engineId:SR.PREFS.id}:{})});
 }
 if(kind!==undefined)throw Error('Type de rejeu inconnu');
 const confluenceHistorique=MTF.createConfluence({tf,provider,symbol,series,baseReceipts,quality:require('../data-engine/quality'),signals:require('./signals')});
 return WF.walkForward({candles,candidates:profiles,train,test,maxFolds,
  run:(window,p)=>Replay.rejouer(window,{symbol,timeframe:tf,provider},{profils:[p],strategieStricte:true,frais:fees},
   {fenetre:60,pas,maxEtapes:Math.ceil(window.length/pas),compatibiliteStricte:true,initialCapital:risk.capital,riskPct:risk.risquePct,
    configurationRisque:risk,confluenceHistorique,optionsDecision:{exigerAlignement:true,verifierSession:true,verifierFrais:'strict'}})});
}

function runIsolated(input,{timeoutMs=120000,signal}={}){
 if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>300000)return Promise.reject(Error('Délai de rejeu invalide'));
 if(signal?.aborted)return Promise.reject(Error('Rejeu annulé'));
 return new Promise((resolve,reject)=>{
  const worker=new Worker(__filename,{workerData:input,resourceLimits:{maxOldGenerationSizeMb:256}});
  let done=false;
  const finish=(err,value)=>{
   if(done)return;
   done=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);
   // Release the caller only once the compute worker is no longer running.
   worker.terminate().then(()=>err?reject(err):resolve(value),reject);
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
module.exports={calculate,runIsolated};
