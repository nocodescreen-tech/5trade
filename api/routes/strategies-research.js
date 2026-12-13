'use strict';

const Research=require('../engine/strategies-research');
const History=require('../data-engine/research-candles');
const Qualification=require('../strategy-engine/ema-qualification');
const Archive=require('../data-engine/provider-candles');
const Instruments=require('../core/instruments-actifs');
const SOURCES=['archive','direct'];
const UNITS=['5m','15m','1h','4h'];
const IDS=new Set(Research.strategies.map(x=>x.id));
const meta={strategies:Research.strategies,configuration:Research.CONFIG,unites:UNITS,modesSortie:Object.values(Research.MODE_SORTIE),mode:'recherche_seulement',ordres:false};

module.exports=function monter(app,{requireAuth,Market,actifs=Instruments.obtenirActifs,archive=()=>Archive.repository(),clock=Date.now}){
 require("./imported-research")(app,{requireAuth,Market,actifs,clock});
 app.get('/api/backtest/research-strategies',requireAuth,(_req,res)=>res.json({success:true,...meta}));
 app.get('/api/backtest/research-strategies/observation',requireAuth,async(req,res)=>{
  const {symbol,provider,tf}=req.query??{},step=UNITS.includes(tf)&&Market.TF_MS[tf];
  if(typeof symbol!=='string'||typeof provider!=='string'||!symbol||!provider||!step)
    return res.status(400).json({success:false,error:'Instrument, fournisseur et unité requis.'});
  if(!actifs().some(x=>x?.actif!==false&&x.symbol===symbol&&x.provider===provider))
    return res.status(422).json({success:false,error:'Sélectionne une paire instrument/fournisseur active, sans alias.'});
  let data;
  try {
   data=await Market.getCandles(symbol,tf,800,provider);
   if(data.provider!==provider||data.offline||data.source==='cache'||!Array.isArray(data.candles)||
    data.candles.length>800||data.candles.some(x=>x?.provider&&x.provider!==provider))
      throw Error('source incohérente');
  }catch{return res.status(503).json({success:false,error:'Le flux exact du fournisseur n’a pas pu être vérifié.'});}
  try{
   const now=clock(),{candles,horsGrille}=History.prepare(data.candles,{provider,step,now});
   return res.json({success:true,symbol,provider,tf,horsGrille,...Research.observer(candles,{step,now})});
  }catch(e){
   return res.status(422).json({success:false,error:e.message});
  }
 });
 let qualifying=false;
 app.get('/api/backtest/research-strategies/qualification-ema',requireAuth,async(req,res)=>{
  let cible;
  try {cible=Qualification.verifierCible(req.query,actifs());}
  catch(e){return res.status(e.status||422).json({success:false,error:e.message});}
  if(qualifying)return res.status(429).json({success:false,error:'Une qualification est déjà en cours.'});
  qualifying=true;
  try{
   let flux;
   try{flux=await Market.getCandles(cible.symbol,cible.tf,Qualification.MAX,cible.provider);}
   catch{throw Object.assign(Error('Fournisseur indisponible. Aucun historique substitué.'),{status:503});}
   return res.set('Cache-Control','no-store').json({success:true,rapport:Qualification.compilerRapport(cible,flux,clock())});
  }catch(e){return res.status(e.status||422).json({success:false,error:e.message});}
  finally{qualifying=false;}
 });
 let running=false;
 app.post('/api/backtest/research-strategies',requireAuth,async(req,res)=>{
  const {symbol,provider,tf,source,strategyIds,coutPrix,modeSortie=Research.MODE_SORTIE.UNIQUE}=req.body??{};
  const step=UNITS.includes(tf)&&Market.TF_MS[tf];
  if(typeof symbol!=='string'||typeof provider!=='string'||!symbol||!provider||!step||!SOURCES.includes(source)||
   !Array.isArray(strategyIds)||!strategyIds.length||strategyIds.length>IDS.size||
   new Set(strategyIds).size!==strategyIds.length||strategyIds.some(id=>!IDS.has(id))||
   !Number.isFinite(coutPrix)||coutPrix<0||coutPrix>1e6||!meta.modesSortie.includes(modeSortie))
    return res.status(400).json({success:false,error:'Stratégie, instrument, unité, source et coût aller-retour explicites requis.'});
  const match=actifs().find(x=>x?.actif!==false&&x.symbol===symbol&&x.provider===provider);
  if(!match)return res.status(422).json({success:false,error:'Sélectionne une paire instrument/fournisseur active, sans alias.'});
  if(running)return res.status(429).json({success:false,error:'Un autre backtest de recherche est déjà en cours.'});
  running=true;
  try{
   const limite=source==='archive'?2400:800;
   let raw;
   try {
    if(source==='archive')raw=await archive().read(symbol,tf,provider,{limite});
    else{
     const data=await Market.getCandles(symbol,tf,limite,provider);
     if(data.provider!==provider||data.offline||data.source==='cache')throw Error('source différente');
     raw=data.candles;
    }
   }catch{return res.status(503).json({success:false,error:'Historique demandé indisponible. Aucune autre source n’a été utilisée.'});}
   if(!Array.isArray(raw)||raw.length>limite||raw.some(x=>x?.provider&&x.provider!==provider))
    return res.status(422).json({success:false,error:'Provenance ou taille de l’historique incohérente.'});
   const {candles,horsGrille}=History.prepare(raw,{provider,step,now:clock()});
   const resultats=strategyIds.map(id=>Research.replay(candles,id,{step,coutPrix,modeSortie}));
   return res.json({success:true,symbol,provider,tf,source,coutPrix,modeSortie,...meta,
    historique:{count:candles.length,horsGrille,from:candles[0].t,to:candles.at(-1).t+step,sha256:Research.identity(candles)},resultats});
  }catch(e){
   return res.status(422).json({success:false,error:e.message.startsWith('Historique')||e.message.startsWith('Trop de bougies Deriv')?e.message:'Historique clôturé insuffisant ou irrégulier pour ce backtest.'});
  }finally{running=false;}
 });
};
