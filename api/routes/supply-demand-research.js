'use strict';
const Research=require('../engine/supply-demand-research');
const Instruments=require('../core/instruments-actifs');
const Policy=require('../engine/signal-policy');

const scope=/^(R_(?:10|25|50|75|100|150|250)|1HZ(?:10|25|50|75|100|150|250)V|BOOM\d+|CRASH\d+|JD\d+)$/i;
module.exports=function monter(app,{requireAuth,Market,actifs=Instruments.obtenirActifs,clock=Date.now}={}){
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
};
