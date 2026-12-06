'use strict';
const Ob=require('../engine/ob-five-stars');
const Research=require('../engine/ob-five-research');
const Archive=require('../data-engine/provider-candles');
const Policy=require('../engine/signal-policy');
const Instruments=require('../core/instruments-actifs');

module.exports=function monter(app,{requireAuth,Market,actifs=Instruments.obtenirActifs,clock=Date.now,archive=()=>Archive.repository()}){
 app.get('/api/market/ob-five-stars',requireAuth,async(req,res)=>{
   const clean=x=>typeof x==='string'?x.trim():'';
   const symbol=clean(req.query.symbol),provider=clean(req.query.provider),tf=clean(req.query.tf);
   const step=Object.hasOwn(Market.TF_MS,tf)?Market.TF_MS[tf]:null;
   if(!symbol||!provider||!step)return res.status(400).json({success:false,error:'Instrument, fournisseur et unité obligatoires.'});
   if(!Policy.activeMatch({symbol,provider},actifs()))return res.status(422).json({success:false,error:'Cet instrument et ce fournisseur ne font pas partie de la sélection active.'});
   try{
     const r=await Market.getCandles(symbol,tf,300,provider);
     if(r.offline||r.source==='cache'||r.provider!==provider)return res.status(503).json({success:false,error:'Source indisponible ou différente : aucun remplacement.'});
     return res.json({success:true,symbol,provider,tf,...Ob.analyser(r.candles,{step,at:clock()})});
   }catch{return res.status(503).json({success:false,error:'Le flux de bougies n’a pas pu être vérifié.'});}
 });
 // Replay never places orders. Prefer immutable archives; allow an explicit
 // read of the recent same-provider window when archives are unavailable.
 let replayActive=false;
 app.get('/api/market/ob-five-stars/replay',requireAuth,async(req,res)=>{
   const clean=x=>typeof x==='string'?x.trim():'';
   const symbol=clean(req.query.symbol),provider=clean(req.query.provider);
   const decimal=x=>{const t=clean(x);return /^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(t)?Number(t):NaN;};
   const coutPrix=decimal(req.query.coutPrix),bufferStop=decimal(req.query.bufferStop);
   const dataSource=clean(req.query.source)||'archive';
   if(!['archive','direct'].includes(dataSource)||!symbol||!provider||!Number.isFinite(coutPrix)||coutPrix<0||!Number.isFinite(bufferStop)||bufferStop<=0)
     return res.status(400).json({success:false,error:'Fournisseur, coûts aller-retour et marge de stop explicites requis.'});
   if(!Policy.activeMatch({symbol,provider},actifs()))
     return res.status(422).json({success:false,error:'Instrument ou fournisseur hors de la sélection active.'});
   if(replayActive)return res.status(429).json({success:false,error:'Un rejeu OB 5★ est déjà en cours.'});
   replayActive=true;
   try{
    const repo=dataSource==='archive'?archive():null;
    const data=await Promise.all([['H4','4h',180],['H1','1h',400],['M15','15m',1100],['M5','5m',3000]]
      .map(async([key,tf,limite])=>{
       if(repo)return [key,await repo.read(symbol,tf,provider,{limite})];
       const r=await Market.getCandles(symbol,tf,limite,provider);
       if(r.offline||r.source==='cache'||r.provider!==provider)throw Error('source divergente');
       return [key,r.candles.filter(x=>x?.closed===true&&x.t+Research.UT[key]<=clock())];
      }));
    const series=Object.fromEntries(data),coverage=Object.fromEntries(data.map(([k,b])=>[k,{count:b.length,from:b[0]?.t??null,to:b.at(-1)?.t??null}]));
    if(series.H4.length<10||series.H1.length<19||series.M15.length<8||series.M5.length<100)
      return res.json({success:true,symbol,provider,coverage,source:dataSource,resultats:[],raison:'Bougies H4/H1/M15/M5 insuffisantes pour cette source. Aucun résultat inventé.'});
    return res.json({success:true,symbol,provider,coverage,source:dataSource,...await Research.comparerAsync(series,{coutPrix,bufferStop})});
   }catch{return res.status(503).json({success:false,error:dataSource==='archive'?'Archives indisponibles. Tu peux choisir le flux historique récent.':'Une unité du flux historique n’a pas pu être vérifiée.'});}
   finally{replayActive=false;}
 });
};
