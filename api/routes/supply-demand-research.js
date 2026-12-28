'use strict';
const Research=require('../engine/supply-demand-research');
const Instruments=require('../core/instruments-actifs');
const Policy=require('../engine/signal-policy');
const W=require('../engine/supply-demand-walk-forward');
const V1=require('../engine/supply-demand-mtf-v1');
const SR=require('../engine/sr-retest-research');
const Worker=require('../engine/walk-forward-worker');
const Fees=require('../core/frais');
const DB=require('../core/db');
const Proofs=require('../data-engine/research-proofs');
const HistoryProof=require('../data-engine/specialist-history-proof');
const D90=require('../data-engine/specialist-archive-90d');
const Specialist=require('../strategy-engine/specialist-research-bridge');
const {eligiblePrefix}=require('../engine/fractal-trend-research');

// Fixed ex-ante plans for H4/H1/M15/M5 research. Do not tune windows to
// observed performance. Short archives are diagnostics, not 30-day training.
function windowPlan(n,extended){
 const train=extended?D90.TRAIN:n<=2400?Math.floor(n/2):Math.floor(n*.4);
 const test=extended?D90.TEST:n<=2400?Math.floor((n-train)/2):Math.floor(n*.15);
 return {version:extended?'specialist-30d-7d-v1':'specialist-mtf-depth-v2',train,test,
   maxFolds:Math.min(20,Math.floor((n-train)/test)),mode:extended?'extended_research':'limited_research',
   trainHours:train/12,testHours:test/12,trainH4Equivalent:train/48,testH4Equivalent:test/48};
}
const scope=/^(R_(?:10|25|50|75|100|150|250)|1HZ(?:10|25|50|75|100|150|250)V|BOOM\d+|CRASH\d+|JD\d+)$/i;
module.exports=function monter(app,{requireAuth,Market,actifs=Instruments.obtenirActifs,clock=Date.now,listStrategies=()=>require('../core/db').listStrategies(),
 feeConfig=Fees.configuration,getResearchQueue=()=>null,loadReceipts=()=>D90.receiptsRepository(DB.client()),loadArchive=()=>require('../data-engine/provider-candles').repository(),loadProofs=()=>DB.isPg()?Proofs.repository():null}={}){
 app.get('/api/market/supply-demand/research',requireAuth,async(req,res)=>{
  const q=req.query||{},symbol=typeof q.symbol==='string'?q.symbol.trim():'';
  if(q.provider!=='deriv'||!scope.test(symbol)||!Policy.activeMatch({symbol,provider:'deriv'},actifs()))
    return res.status(422).json({success:false,error:'Indice synthétique Deriv couvert par la fiche et actif requis.'});
  const num=x=>typeof x==='string'&&/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(x)?Number(x):NaN;
  let params;
  try{
    params=Research.configurer({pivot:num(q.pivot),baseAtrMax:num(q.baseAtrMax),rejetMecheRatio:num(q.rejetMecheRatio),
     atrStopUT:q.atrStopUT,modeEntree:q.modeEntree,seuilRetestAtr:num(q.seuilRetestAtr),delaiRetestM5:num(q.delaiRetestM5)});
  }catch(e){return res.status(400).json({success:false,error:e.message});}
  const asOf=clock();
  try{
    const data=await Promise.all([['H4','4h',90],['H1','1h',100],['M15','15m',210],['M5','5m',500]].map(async([k,tf,count])=>{
      const r=await Market.getCandles(symbol,tf,count,'deriv');
      if(r.offline||r.source==='cache'||r.provider!=='deriv'||!Array.isArray(r.candles))
        throw Error('Flux différent ou non disponible');
      return [k,r.candles];
    }));
    return res.set('Cache-Control','no-store').json({success:true,symbol,provider:'deriv',asOf,
      ...Research.inspecter({series:Object.fromEntries(data),asOf,params})});
  }catch{return res.status(503).json({success:false,error:'Impossible de vérifier les quatre séries de bougies Deriv. Aucun remplacement.'});}
 });
 const covered=({symbol,provider,tf},universe=W.scope)=>provider==='deriv'&&tf==='5m'&&typeof symbol==='string'&&
  universe.test(symbol)&&Policy.activeMatch({symbol,provider},actifs());
 // Registration doubles as a safe no-op for the existing diagnostic's test doubles.
 if(typeof app.post!=='function')return;
 app.get('/api/backtest/walk-forward/supply-demand/candidates',requireAuth,async(req,res)=>{
  try{
   const docs=await listStrategies(),byId=new Map(docs.map(d=>[d.id,d]));
   return res.json({success:true,candidats:W.candidats(docs,req.query||{},actifs(),feeConfig()).map(p=>Specialist.choix(byId.get(p.id),p))});
  }catch{return res.status(503).json({success:false,error:'Fiches Supply/Demand indisponibles.'});}
 });
 app.get('/api/backtest/research-proofs',requireAuth,async(req,res)=>{
  const owner=req.session?.username,ficheId=req.query?.ficheId;
  if(!owner)return res.status(401).json({success:false,error:'Session requise.'});
  if(typeof ficheId!=='string'||!ficheId||ficheId.length>120)return res.status(400).json({success:false,error:'Identifiant de fiche requis.'});
  try{
   const store=loadProofs();if(!store)throw Error('Stockage indisponible');
   await store.init();
   return res.json({success:true,proofs:await store.list(owner,ficheId)});
  }catch{return res.status(503).json({success:false,error:'Registre PostgreSQL indisponible.'});}
 });
 let running=false;
 const run=(sr=false)=>async(req,res)=>{
  const engine=sr?SR:W;
  const b=req.body||{};
  const {symbol,source,strategyId}=b;
  const v1Scope=!sr&&b.provider==='deriv'&&b.tf==='5m'&&V1.SCOPE.test(symbol);
  if((!covered(b,engine.scope)&&!v1Scope)||!['live','archive'].includes(source)||typeof strategyId!=='string'||!strategyId||strategyId.length>120)
   return res.status(422).json({success:false,error:'Fiche enregistrée, indice synthétique Deriv actif et M5 requis.'});
  if(running)return res.status(429).json({success:false,error:'Recherche Supply/Demand déjà en cours.'});
  running=true;
  try{
   if(sr&&(b.reglages!==undefined||b.regleRechercheId!==undefined))throw Error('La variante S/R de recherche est figée et versionnée.');
   const doc=(await listStrategies()).find(d=>d.id===strategyId&&engine.correspond(d));
   if(!doc)throw Error('La fiche enregistrée ne correspond plus au moteur de recherche sélectionné.');
   const v1=!sr&&V1.matches(doc);
   if(v1&&!v1Scope||!v1&&!covered(b,engine.scope))throw Error('Instrument hors du périmètre de cette fiche.');
   const liaison=Specialist.decrire(doc);
   if(b.ficheSha256!==undefined&&b.ficheSha256!==liaison.ficheSha256)
    return res.status(409).json({success:false,code:'RESEARCH_STRATEGY_CHANGED',error:'La fiche a changé depuis sa sélection. Rechargez les fiches avant de lancer le rejeu.'});
   const {reglages,origine,regle}=sr?{reglages:{params:SR.PREFS,sorties:SR.PREFS.sorties},origine:SR.PREFS.id}:W.preparer(b.reglages,doc,b.regleRechercheId);
   const fees=feeConfig();
   if(!Fees.fraisPour(symbol,1,fees).connu)throw Error('Renseigner les frais et le glissement de cet instrument avant le rejeu.');
   const extended=b.archiveJobId!==undefined,partial=b.continuousResearch===true;
   if(b.continuousResearch!==undefined&&(!partial||!extended))throw Error('Périmètre continu de recherche invalide.');
   if(extended&&(source!=='archive'||b.bougies!==D90.N||!D90.scope.test(symbol)||
     typeof b.archiveJobId!=='string'||!/^job_[a-f0-9]{32}$/.test(b.archiveJobId)||!req.session?.username))
      throw Error('Rejeu 90 jours : archive de recherche attestée et session requises.');
   const n=source==='archive'?(b.bougies??2400):800;
   if(!Number.isInteger(n)||n<800||(!extended&&n>10000))throw Error('Historique MTF : 800 à 10000 bougies archivées, ou archive 90 jours attestée.');
   const plan=windowPlan(n,extended),{train,test}=plan;
   let maxFolds=plan.maxFolds;
   const archive=source==='archive'?loadArchive():null;
   if(archive)await archive.init();
   let series,requestedByUnit,end,archiveProof=null;
   if(extended){
    const queue=getResearchQueue();if(!queue?.describe().persistent)throw Error('File PostgreSQL indisponible.');
    const job=await queue.get(b.archiveJobId);
    const frozen=await (partial?D90.readContinuousSuffix:D90.readFrozen)({job,owner:req.session.username,symbol,repo:archive,receipts:loadReceipts()});
    ({series,requestedByUnit,asOf:end}=frozen);
    if(partial)maxFolds=frozen.partial.maxFolds;
    archiveProof={id:job.id,version:D90.VERSION,end,manifestHash:frozen.manifestHash,scope:partial?'suffixe_continu_recherche':'archive_90j_figee',...(partial?{partial:frozen.partial}:{}),publicationAutorisee:false};
   }else{
   const asOf=clock();
   async function read(tf,limite,jusqua){
    if(archive)return archive.read(symbol,tf,'deriv',{limite,...(jusqua==null?{}:{jusqua})});
    const data=await Market.getCandles(symbol,tf,limite,'deriv');
    if(!data||data.offline||data.source==='cache'||data.provider!=='deriv')throw Error('Flux historique Deriv indisponible.');
    return data.candles;
   }
   requestedByUnit={M5:n+90};
   const m5=eligiblePrefix(await read('5m',requestedByUnit.M5),{step:Research.UT.M5,asOf});
   const fenetre=m5.slice(60).slice(-n);
   if(source==='archive'&&fenetre.length<n)throw Error('Archive M5 incomplète : '+fenetre.length+'/'+n+' bougies. Synchroniser les quatre unités.');
   if(fenetre.length<train+2*test)throw Error('Historique M5 insuffisant : 60 bougies de chauffe et '+(train+2*test)+' bougies d’essai requises.');
   end=fenetre.at(-1).t+Research.UT.M5;const start=fenetre[0].t;
   const higher=await Promise.all(['H4','H1','M15'].map(async k=>{
    const step=Research.UT[k],count=Math.ceil((end-start)/step)+100;
    requestedByUnit[k]=count;
    return [k,eligiblePrefix(await read(W.units[k],count,end-step),{step,asOf:end})];
   }));
   series={...Object.fromEntries(higher),M5:m5,fenetre};
   }
   const abort=new AbortController();
   const cancel=()=>{if(!res.writableEnded)abort.abort();};
   res.once?.('close',cancel);
   if(res.destroyed)cancel();
   let result;
   try{
    result=await Worker.runIsolated({kind:sr?'sr-retest':'supply-demand',series,symbol,
      doc:{id:doc.id,title:doc.title,content:doc.content},reglages,fees,train,test,maxFolds},{signal:abort.signal,...(extended?{budget:partial?Worker.CONTINUOUS_BUDGET:Worker.EXPERIMENTAL_BUDGET}: {})});
   }finally{res.removeListener?.('close',cancel);}
   if(res.destroyed)return;
   const history=HistoryProof.build({series,units:W.units,symbol,provider:'deriv',source,requested:n,requestedByUnit,asOf:end});
   const report={success:result.ok,...result,mode:'variante_recherche',publicationAutorisee:false,liaison,fees,instrument:{symbol,provider:'deriv',timeframe:'5m'},
    data:history.data,
    evidence:{schema:1,ficheId:doc.id,ficheHash:liaison.ficheSha256,feeHash:W.hash(fees),train,test,maxFolds,windowPlan:{...plan,maxFolds},ohlcvManifest:history.ohlcvManifest,...(archiveProof?{archiveProof}:{}),publicationAutorisee:false},
    preparation:{origine,reglages,...(regle?{regle}:{})},
    dataMtf:history.dataMtf,
    limite:v1?'Interprétation V1.0 de recherche, paramètres déclarés figés et hypothèses documentées. Le protocole étendu nécessite une archive attestée ; parité live non démontrée. Aucun ordre ni publication.':sr?'Variante S/R de recherche. Entrée à l’ouverture M5 suivante, stop prioritaire sur bougie ambiguë, sortie intégrale au TP2 (hypothèse, allocations non déclarées), frais déclarés. Aucun accès au compte de trading.':'Variante de recherche. Entrée à l’ouverture M5 suivante, stop prioritaire sur une bougie ambiguë, allocations de sortie selon les réglages et frais déclarés. Aucun accès au compte de trading.'};
   if(result.ok){
    report.persistence={persisted:false,reason:'Registre indisponible ou session non identifiée'};
    try{const store=loadProofs();if(store&&req.session?.username){await store.init();report.persistence=await store.save(req.session.username,report);}}catch{report.persistence={persisted:false,reason:'Écriture PostgreSQL non confirmée'};}
   }
   return res.status(result.ok?200:422).json(report);
  }catch(e){if(!res.destroyed)return res.status(422).json({success:false,error:String(e.message).slice(0,220)});}
  finally{running=false;}
 };
 app.post('/api/backtest/walk-forward/supply-demand',requireAuth,run());
 app.post('/api/backtest/walk-forward/sr-retest',requireAuth,run(true));

};
