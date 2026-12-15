'use strict';
const Research=require('../engine/supply-demand-research');
const Instruments=require('../core/instruments-actifs');
const Policy=require('../engine/signal-policy');
const W=require('../engine/supply-demand-walk-forward');
const Fees=require('../core/frais');
const {eligiblePrefix}=require('../engine/fractal-trend-research');

const scope=/^(R_(?:10|25|50|75|100|150|250)|1HZ(?:10|25|50|75|100|150|250)V|BOOM\d+|CRASH\d+|JD\d+)$/i;
module.exports=function monter(app,{requireAuth,Market,actifs=Instruments.obtenirActifs,clock=Date.now,listStrategies=()=>require('../core/db').listStrategies(),
 feeConfig=Fees.configuration,loadArchive=()=>require('../data-engine/provider-candles').repository()}={}){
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
 const covered=({symbol,provider,tf})=>provider==='deriv'&&tf==='5m'&&typeof symbol==='string'&&
  W.scope.test(symbol)&&Policy.activeMatch({symbol,provider},actifs());
 // Registration doubles as a safe no-op for the existing diagnostic's test doubles.
 if(typeof app.post!=='function')return;
 app.get('/api/backtest/walk-forward/supply-demand/candidates',requireAuth,async(req,res)=>{
  try{
   const config=feeConfig();
   const possibles=actifs().filter(x=>x.actif!==false&&x.provider==='deriv'&&W.scope.test(x.symbol));
   possibles.sort((a,b)=>Number(Fees.fraisPour(b.symbol,1,config).connu)-Number(Fees.fraisPour(a.symbol,1,config).connu)
     ||Number(b.symbol==='R_75')-Number(a.symbol==='R_75'));
   const instrument=possibles[0]?.symbol||null, admissible=covered(req.query||{});
   const candidats=(await listStrategies()).filter(W.correspond).map(d=>({
    id:d.id,titre:d.title,eligible:admissible,supplyDemand:true,instrument,
    preparation:{id:W.AUTOMATIQUE.id,resume:W.AUTOMATIQUE.resume},
    motif:admissible?null:'Choisir un indice synthétique Deriv actif et le déclenchement M5.'
   }));
   return res.json({success:true,candidats});
  }catch{return res.status(503).json({success:false,error:'Fiches Supply/Demand indisponibles.'});}
 });
 let running=false;
 app.post('/api/backtest/walk-forward/supply-demand',requireAuth,async(req,res)=>{
  const b=req.body||{};
  const {symbol,source,strategyId}=b;
  if(!covered(b)||!['live','archive'].includes(source)||typeof strategyId!=='string'||!strategyId||strategyId.length>120)
   return res.status(422).json({success:false,error:'Fiche enregistrée, indice synthétique Deriv actif et M5 requis.'});
  if(running)return res.status(429).json({success:false,error:'Recherche Supply/Demand déjà en cours.'});
  running=true;
  try{
   const {reglages,origine}=W.preparer(b.reglages);
   const doc=(await listStrategies()).find(d=>d.id===strategyId&&W.correspond(d));
   if(!doc)throw Error('La fiche enregistrée ne correspond plus au moteur Supply/Demand H4–M5.');
   const fees=feeConfig();
   if(!Fees.fraisPour(symbol,1,fees).connu)throw Error('Renseigner les frais et le glissement de cet instrument avant le rejeu.');
   const n=source==='archive'?2400:800,train=400,test=200;
   const archive=source==='archive'?loadArchive():null;
   if(archive)await archive.init();
   const asOf=clock();
   async function read(tf,limite,jusqua){
    if(archive)return archive.read(symbol,tf,'deriv',{limite,...(jusqua==null?{}:{jusqua})});
    const data=await Market.getCandles(symbol,tf,limite,'deriv');
    if(!data||data.offline||data.source==='cache'||data.provider!=='deriv')throw Error('Flux historique Deriv indisponible.');
    return data.candles;
   }
   const m5=eligiblePrefix(await read('5m',n+90),{step:Research.UT.M5,asOf});
   const fenetre=m5.slice(60).slice(-n);
   if(fenetre.length<train+2*test)throw Error('Historique M5 insuffisant : 60 bougies de chauffe et 800 bougies d’essai requises.');
   const end=fenetre.at(-1).t+Research.UT.M5,start=fenetre[0].t;
   const higher=await Promise.all(['H4','H1','M15'].map(async k=>{
    const step=Research.UT[k],count=Math.ceil((end-start)/step)+100;
    return [k,eligiblePrefix(await read(W.units[k],count,end-step),{step,asOf:end})];
   }));
   const series={...Object.fromEntries(higher),M5:m5,fenetre};
   const result=await W.executer({series,symbol,doc,reglages,fees,train,test});
   return res.status(result.ok?200:422).json({success:result.ok,...result,instrument:{symbol,provider:'deriv',timeframe:'5m'},
    data:{count:fenetre.length,source,sha256:W.hash(fenetre)},
    preparation:{origine,reglages},
    dataMtf:Object.entries(W.units).map(([k,timeframe])=>({timeframe,count:series[k].length,sha256:W.hash(series[k])})),
    limite:'Variante de recherche. Entrée à l’ouverture M5 suivante, stop prioritaire sur une bougie ambiguë, sorties partielles et frais déclarés. Aucun accès au compte de trading.'});
  }catch(e){return res.status(422).json({success:false,error:String(e.message).slice(0,220)});}
  finally{running=false;}
 });

};
