'use strict';
const {createHash,randomUUID}=require('node:crypto');
const Paper=require('../engine/paper-ticket');
const History=require('../data-engine/research-candles');
const Instruments=require('../core/instruments-actifs');
const ttl=10*60*1000,maxWindows=64;
const owner=req=>req.session?.token?createHash('sha256').update(req.session.token).digest('hex'):null;
const units=['5m','15m','1h','4h'];
module.exports=function monter(app,{requireAuth,Market,actifs=Instruments.obtenirActifs,clock=Date.now}){
 // A paper ticket only replays the exact verified window shown to this session.
 const windows=new Map();
 const prune=now=>{for(const [id,w] of windows)if(w.expiresAt<=now)windows.delete(id);};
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
  res.set('Cache-Control','no-store');
  const s=scope(req.query), account=owner(req);
  if(!account)return res.status(403).json({success:false,error:'Session requise.'});
  if(!s)return res.status(422).json({success:false,error:'Choisis une paire active et une unité compatible.'});
  try{
   const data=await charger(s),now=clock(),clotures=data.candles.slice(-81,-1).map(x=>x.t+s.step).reverse();
   if(!clotures.length)return res.json({success:true,unites:units,horsGrille:data.horsGrille,clotures});
   prune(now);
   if(windows.size>=maxWindows)windows.delete(windows.keys().next().value);
   const windowId=randomUUID();
   windows.set(windowId,{scope:s,account,expiresAt:now+ttl,clotures:new Set(clotures),data});
   return res.json({success:true,unites:units,horsGrille:data.horsGrille,clotures,windowId});
  }catch{return res.status(503).json({success:false,error:'Historique fournisseur non vérifié. Aucun repli.'});}
 });
 app.post(path,requireAuth,(req,res)=>{
  res.set('Cache-Control','no-store');
  const s=scope(req.body), account=owner(req);
  if(!account)return res.status(403).json({success:false,error:'Session requise.'});
  if(!s)return res.status(422).json({success:false,error:'Choisis une paire active et une unité compatible.'});
  prune(clock());
  const id=req.body?.windowId;
  const w=typeof id==='string'&&id.length===36?windows.get(id):null;
  if(!w||w.account!==account||w.scope.symbol!==s.symbol||w.scope.tf!==s.tf||w.scope.provider!==s.provider)
   return res.status(409).json({success:false,code:'PAPER_WINDOW_UNAVAILABLE',error:'Fenêtre de simulation indisponible. Recharge les clôtures.'});
  if(!w.clotures.has(req.body.decisionAt))
   return res.status(422).json({success:false,error:'Choisis une clôture proposée dans cette fenêtre.'});
  const {data}=w;
  try{return res.json({success:true,instrument:{symbol:s.symbol,provider:s.provider,tf:s.tf},horsGrille:data.horsGrille,...Paper.replay(data.candles,req.body,{step:s.step})});}
  catch(e){return res.status(422).json({success:false,error:e.message});}
 });
};
