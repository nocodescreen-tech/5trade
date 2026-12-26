'use strict';
const Sessions=require('../data-engine/deriv-session-archive');
const Macro=require('../data-engine/macro-schedule-observations');
const Monthly=require('../sources/bls-monthly-schedule');
function registerResearchMarketSessions(app,{requireAuth,sessionRepository,candleArchive,macroRepository=null,monthlyRepository=null,monthlyObserver,observer,clock=Date.now}){
 if(typeof requireAuth!=='function')throw Error('Authentification requise pour le diagnostic de séances.');
 const endpoint='/api/backtest/imported-research/market-sessions';
 let busy=false;
 const handler=refresh=>async(req,res)=>{
  if(busy)return res.status(429).json({success:false,error:'Diagnostic de séances déjà en cours.'});
  busy=true;
  try{
   const selected=Sessions.scope(refresh?req.body:req.query,clock());
   const repo=await sessionRepository();
   const failed=refresh?await Sessions.sync(selected,repo,{clock}):[];
   const candles=await candleArchive();
   const rows=await candles.read(selected.symbol,selected.tf,selected.provider,
    {limite:(selected.end-selected.start)/selected.step,jusqua:selected.end-selected.step});
   const checked={...selected,asOf:clock()};
   let macroObservations=null;
   if(typeof macroRepository==='function'&&checked.end-checked.start<=Macro.MAX_AUDIT_DAYS*86400000){
    try{macroObservations=await (await macroRepository()).readRange(checked);}catch{ /* unknown, never an empty calendar verdict */ }
   }
   const result=Sessions.inspect(checked,await repo.read(checked),rows.filter(row=>row.t>=selected.start),{macroObservations});
   return res.set('Cache-Control','no-store').json({success:true,joursNonSynchronises:failed,raisonsNonSynchronisees:failed.reasons||{},result});
  }catch(e){
   return res.status(e.status||503).json({success:false,error:e.status?e.message:'Archive officielle de séances non disponible.'});
  }finally{busy=false;}
 };
 app.get(endpoint,requireAuth,handler(false));
 app.post(endpoint,requireAuth,handler(true));
 if(typeof macroRepository==='function'){
  let observing=false;
  // Separate explicit collection action; ordinary replay/GET never calls the
  // external macro source and never writes observations.
  app.post(endpoint+'/macro-observation',requireAuth,async(req,res)=>{
   if(req.body?.source!=='bls'||Object.keys(req.body).some(k=>k!=='source'))return res.status(422).json({success:false,error:'Source macro non autorisée.'});
   if(observing)return res.status(429).json({success:false,error:'Observation macro déjà en cours.'});
   observing=true;
   try{
    const observation=await Macro.capture(await macroRepository(),{clock,...(observer?{observer}:{})});
    return res.set('Cache-Control','no-store').json({success:true,...observation,calendarComplete:false,coverage:Macro.SOURCE_COVERAGE,qualification:false,publication:false,ordres:false});
   }catch{return res.status(503).json({success:false,error:'Observation macro officielle non confirmée.',calendarComplete:false,qualification:false,publication:false,ordres:false});}
   finally{observing=false;}
  });
 }
 if(typeof monthlyRepository==='function'){
  let monthlyBusy=false;
  app.post(endpoint+'/macro-monthly-observation',requireAuth,async(req,res)=>{
   const month=req.body?.month;
   if(!Monthly.allowedMonth(month,clock())||Object.keys(req.body).some(k=>k!=='month'))return res.status(422).json({success:false,error:'Mois BLS courant ou suivant uniquement (Eastern Time).'});
   if(monthlyBusy)return res.status(429).json({success:false,error:'Observation mensuelle déjà en cours.'});
   monthlyBusy=true;
   try{
    const adapter=Monthly.adapter(month),repo=await monthlyRepository(adapter);
    const before=await repo.latest(clock());
    const observation=await Macro.capture(repo,{clock,adapter,observer:monthlyObserver?opts=>monthlyObserver(adapter,opts):adapter.observe});
    let ics=null;try{if(macroRepository)ics=await (await macroRepository()).latest(clock());}catch{}
    const comparison=Monthly.compare(observation.snapshot,ics,clock());
    const revisionEvents=observation.reused||before?.conflict?[]:Macro.changes(before,observation.snapshot);
    return res.set('Cache-Control','no-store').json({success:true,...observation,comparison,revisionEvents,calendarComplete:false,qualification:false,publication:false,ordres:false});
   }catch(e){
    const messages={BLS_MONTHLY_TIMEOUT:'Délai réseau BLS dépassé (8 s, aucune observation).',
     BLS_MONTHLY_NETWORK:'Accès réseau BLS indisponible (aucune observation).',
     BLS_MONTHLY_RESPONSE:'Réponse officielle BLS non conforme (aucune observation).',
     BLS_MONTHLY_FORMAT:'Format de liste mensuelle BLS non vérifié (aucune observation).'};
    const code=Object.hasOwn(messages,e?.code)?e.code:'BLS_MONTHLY_PROOF_UNCONFIRMED';
    return res.status(503).json({success:false,code,error:messages[code]||'Archivage, relecture ou chronologie de l’observation mensuelle non confirmé.',calendarComplete:false,qualification:false,publication:false,ordres:false});
   }
   finally{monthlyBusy=false;}
  });
 }
}
module.exports={registerResearchMarketSessions};
