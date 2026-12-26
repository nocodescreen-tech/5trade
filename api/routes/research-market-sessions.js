'use strict';
const Sessions=require('../data-engine/deriv-session-archive');
const Macro=require('../data-engine/macro-schedule-observations');
function registerResearchMarketSessions(app,{requireAuth,sessionRepository,candleArchive,macroRepository=null,observer,clock=Date.now}){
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
}
module.exports={registerResearchMarketSessions};
