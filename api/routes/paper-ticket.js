'use strict';
const Paper=require('../engine/paper-ticket');
const History=require('../data-engine/research-candles');
const Instruments=require('../core/instruments-actifs');
const units=['5m','15m','1h','4h'];
module.exports=function monter(app,{requireAuth,Market,actifs=Instruments.obtenirActifs,clock=Date.now}){
 const path='/api/backtest/paper-ticket';
 const scope=(input)=>{
  const {symbol,tf,provider}=input||{};
  const step=units.includes(tf)&&Market.TF_MS[tf];
  return step&&actifs().some(x=>x?.actif!==false&&x.symbol===symbol&&x.provider===provider)?{symbol,tf,provider,step}:null;
 };
 const charger=async({symbol,tf,provider,step})=>{
  const d=await Market.getCandles(symbol,tf,200,provider),now=clock();
  if(d.provider!==provider||d.offline||d.source==='cache'||!Array.isArray(d.candles)||d.candles.length>200)
   throw Error('Flux historique indisponible');
  if(d.candles.some(x=>x?.provider&&x.provider!==provider))throw Error('Source incohérente');
  return History.prepare(d.candles,{provider,step,now});
 };
 app.get(path,requireAuth,async(req,res)=>{
  const s=scope(req.query);
  if(!s)return res.status(422).json({success:false,error:'Choisis une paire active et une unité compatible.'});
  try{const {candles:bars,horsGrille}=await charger(s);
   return res.json({success:true,unites:units,horsGrille,clotures:bars.slice(-81,-1).map(x=>x.t+s.step).reverse()});
  }catch{return res.status(503).json({success:false,error:'Historique fournisseur non vérifié. Aucun repli.'});}
 });
 app.post(path,requireAuth,async(req,res)=>{
  const s=scope(req.body);
  if(!s)return res.status(422).json({success:false,error:'Choisis une paire active et une unité compatible.'});
  let data;try{data=await charger(s);}catch{return res.status(503).json({success:false,error:'Historique fournisseur non vérifié. Aucun repli.'});}
  try{return res.json({success:true,instrument:{symbol:s.symbol,provider:s.provider,tf:s.tf},horsGrille:data.horsGrille,...Paper.replay(data.candles,req.body,{step:s.step})});}
  catch(e){return res.status(422).json({success:false,error:e.message});}
 });
};
