'use strict';
const DB=require('../core/db');
const D=require('../data-engine/specialist-archive-90d');
const Instruments=require('../core/instruments-actifs');
const Policy=require('../engine/signal-policy');
const V1=require('../engine/supply-demand-mtf-v1');
function register(app,{requireAuth,getQueue,listStrategies,clock=Date.now,active=Instruments.obtenirActifs,receiptStore=()=>D.receiptsRepository(DB.client())}){
 const creating=new Set();
 async function status(owner,id,queue){
  const job=await queue.get(id);
  if(job?.payload?.owner!==owner||job.queue!=='research-history'||job.job_type!==D.VERSION)return null;
  const p=D.verifyJob(job,owner,job.payload.symbol),store=receiptStore();await store.init();
  const done=await store.list(id),suffix=D.partialScope(job,p,done);
  return {success:true,id,version:D.VERSION,status:job.status,symbol:p.symbol,provider:p.provider,tf:p.tf,
    start:p.start,end:p.end,segmentsDone:done.size,segmentsTotal:p.pages.length,attempts:job.attempts,
    ...(suffix?{continuousResearch:{start:suffix.start,end:suffix.end,count:suffix.n,days:suffix.days,maxFolds:suffix.maxFolds,publicationAutorisee:false}}:{}),
    ...(job.status==='failed'?{error:'Synchronisation incomplète après les tentatives automatiques. '+(/^(?:Fournisseur :|Segment incomplet|OHLCV non conforme|Parité PostgreSQL|Archive vérifiée modifiée|Empreinte du segment)/.test(String(job.last_error||''))?String(job.last_error).slice(0,180):'Contrôle technique ou stockage indisponible.')}:{}),
    ...(job.status==='completed'?{result:job.result}:{}),publicationAutorisee:false};
 }
 app.post('/api/market/archive/research-90d',requireAuth,async(req,res)=>{
  const owner=req.session?.username,b=req.body||{},queue=getQueue();
  if(!owner)return res.status(401).json({success:false,error:'Session requise.'});
  if(!DB.isPg()||!queue?.describe().persistent)return res.status(503).json({success:false,error:'File PostgreSQL indisponible.'});
  if(b.provider!=='deriv'||b.tf!=='5m'||typeof b.symbol!=='string'||!D.scope.test(b.symbol)||
   typeof b.strategyId!=='string'||!b.strategyId||b.strategyId.length>120)return res.status(422).json({success:false,error:'90 jours : fiche S/R ou Supply/Demand, indice Volatility Deriv actif et M5 requis.'});
  if(creating.has(owner))return res.status(429).json({success:false,error:'Préparation déjà en cours.'});
  creating.add(owner);
  try{
   const doc=(await listStrategies()).find(x=>x.id===b.strategyId);
   if(!doc||(!require('../engine/supply-demand-walk-forward').correspond(doc)&&!require('../engine/sr-retest-research').correspond(doc)))
     return res.status(422).json({success:false,error:'Fiche spécialiste non reconnue.'});
   if(V1.matchesFamily(doc)?!V1.matches(doc)||!V1.SCOPE.test(b.symbol):!Policy.activeMatch({symbol:b.symbol,provider:'deriv'},active()))
    return res.status(422).json({success:false,error:'Instrument hors du périmètre de la fiche de recherche.'});
   const p=D.makePlan(b.symbol,clock());
   const existing=await DB.client()`select id,payload from background_jobs where queue='research-history' and status in ('pending','running') and payload->>'owner'=${owner} order by created_at desc limit 1`;
   if(existing.length){if(existing[0].payload.symbol!==b.symbol)return res.status(429).json({success:false,error:'Une autre archive 90 jours est en cours.'});return res.status(202).json(await status(owner,existing[0].id,queue));}
   const {job}=await queue.enqueue({queue:'research-history',jobType:D.VERSION,idempotencyKey:D.key(owner,p),payload:{owner,version:D.VERSION,symbol:p.symbol,end:p.end},maxAttempts:3});
   if(job.status==='failed'){
    // Explicitly pressing Synchroniser again restarts only this owned failed
    // job, preserving its verified checkpoints. No live order or publication.
    await DB.client()`update background_jobs set status='pending',attempts=0,run_after=now(),locked_until=null,lease_token=null,locked_by=null,last_error=null,updated_at=now()
      where id=${job.id} and queue='research-history' and job_type=${D.VERSION} and status='failed' and payload->>'owner'=${owner}`;
   }
   return res.status(202).json(await status(owner,job.id,queue));
  }catch{return res.status(503).json({success:false,error:'Création de l’archive 90 jours non confirmée.'});}
  finally{creating.delete(owner);}
 });
 app.get('/api/market/archive/research-90d/:id',requireAuth,async(req,res)=>{
  const owner=req.session?.username,queue=getQueue();
  if(!owner)return res.status(401).json({success:false,error:'Session requise.'});
  if(!queue?.describe().persistent)return res.status(503).json({success:false,error:'File PostgreSQL indisponible.'});
  if(!/^job_[a-f0-9]{32}$/.test(req.params.id||''))return res.status(400).json({success:false,error:'Identifiant de recherche invalide.'});
  try{const result=await status(owner,req.params.id,queue);return result?res.json(result):res.status(404).json({success:false,error:'Archive introuvable.'});}
  catch{return res.status(503).json({success:false,error:'Statut de synchronisation indisponible.'});}
 });
}
module.exports=register;
