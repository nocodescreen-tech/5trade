'use strict';
const Sessions=require('../data-engine/deriv-session-archive');
function registerResearchMarketSessions(app,{requireAuth,sessionRepository,candleArchive,clock=Date.now}){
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
   const result=Sessions.inspect(checked,await repo.read(checked),rows.filter(row=>row.t>=selected.start));
   return res.set('Cache-Control','no-store').json({success:true,joursNonSynchronises:failed,raisonsNonSynchronisees:failed.reasons||{},result});
  }catch(e){
   return res.status(e.status||503).json({success:false,error:e.status?e.message:'Archive officielle de séances non disponible.'});
  }finally{busy=false;}
 };
 app.get(endpoint,requireAuth,handler(false));
 app.post(endpoint,requireAuth,handler(true));
}
module.exports={registerResearchMarketSessions};
