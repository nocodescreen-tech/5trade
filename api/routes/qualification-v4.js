'use strict';
const {inputScope,evidenceScopes,marketReadiness,matchesProofScope}=require('../strategy-engine/operational-qualification');

function registerQualificationV4Routes(app, { requireAuth, market, service, repository, feesFor, riskFor, limit } = {}) {
 if(typeof requireAuth!=='function')throw Error('Authentification requise pour la qualification V4');
 app.post('/api/v4/qualify', requireAuth, ...(typeof limit==='function'?[limit]:[]), async (req,res)=>{
  const abort=new AbortController(),cancel=()=>abort.abort();
  res.once?.('close',cancel);
  try{
   const scope=inputScope(req.body,market);
   const evidence=await service.evaluate(scope,abort.signal);
   if(!res.destroyed)return res.json({success:true,record:evidence});
  }catch(e){
   if(!res.destroyed)return res.status(e.status||503).json({success:false,error:e.status?e.message:'Qualification serveur indisponible',...(e.status===422&&e.readiness?{readiness:e.readiness}:{})});
  }finally{res.removeListener?.('close',cancel);}
 });
 app.get('/api/v4/strategies/:key/lifecycle', requireAuth, async (req,res)=>{
  try{
   const scope=inputScope({strategyId:req.params.key,symbol:req.query.symbol,provider:req.query.provider,tf:req.query.tf},market);
   const readiness=marketReadiness(scope,market);
   if(!readiness.admissibleAuRejeu)return res.status(422).json({success:false,error:'Contexte historique non validé pour ce marché et ce fournisseur',readiness});
   const db=await repository(),proof=await db.latest(scope);
   if(!proof)return res.status(404).json({success:false,error:'Aucune preuve serveur pour ce marché et cette unité'});
   if(!matchesProofScope(proof,scope,market))return res.status(409).json({success:false,error:'La preuve historique ne correspond plus au périmètre demandé ; une nouvelle qualification est nécessaire.'});
   const current=await service.binding(scope).catch(()=>null);
   const monitor=current&&evidenceScopes([{proof_id:proof.id,evidence:proof}],{id:scope.id,executable:true,monitoringEnabled:true,version:current.version,ficheHash:current.hash},feesFor(),riskFor()).length>0;
   return res.json({success:true,record:{...proof,operationalQualified:Boolean(monitor),monitoringState:monitor?'MONITORING_ACTIVE':proof.qualified?'SUSPENDED':'RESEARCH_ONLY',publicationAuthorized:false,noRealOrders:true}});
  }catch(e){return res.status(e.status||503).json({success:false,error:e.status?e.message:'Preuve serveur indisponible'});}
 });
 app.post('/api/v4/strategies/:key/toggle-monitoring', requireAuth, (_req,res)=>
  res.status(409).json({success:false,error:'Utilisez la commande de la bibliothèque : aucune activation hors du contrat et de la preuve serveur'}));
}
module.exports={registerQualificationV4Routes};
