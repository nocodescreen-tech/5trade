'use strict';
const {createHash,randomUUID}=require('node:crypto');
const Paper=require('../engine/paper-ticket');
const History=require('../data-engine/research-candles');
const Instruments=require('../core/instruments-actifs');
const ttl=10*60*1000,maxWindows=64;
const owner=req=>req.session?.token?createHash('sha256').update(req.session.token).digest('hex'):null;
const sources=['direct','archive'];
const units=['5m','15m','1h','4h'];
module.exports=function monter(app,{requireAuth,Market,actifs=Instruments.obtenirActifs,clock=Date.now,archive=()=>require('../data-engine/provider-candles').repository()}){
 // A paper ticket only replays the exact verified window shown to this session.
 const windows=new Map();
 const prune=now=>{for(const [id,w] of windows)if(w.expiresAt<=now)windows.delete(id);};
 const path='/api/backtest/paper-ticket';
 const scope=(input)=>{
  const {symbol,tf,provider,source='direct'}=input||{};
  const step=units.includes(tf)&&Market.TF_MS[tf];
  return step&&sources.includes(source)&&actifs().some(x=>x?.actif!==false&&x.symbol===symbol&&x.provider===provider)?{symbol,tf,provider,step,source}:null;
 };
 const charger=async({symbol,tf,provider,step,source})=>{
  const limite=200;
  let raw;
  if(source==='archive'){
   raw=await archive().read(symbol,tf,provider,{limite});
  }else{
   const d=await Market.getCandles(symbol,tf,limite,provider);
   if(d.provider!==provider||d.offline||d.source==='cache')throw Error('Source indisponible');
   raw=d.candles;
  }
  if(!Array.isArray(raw)||raw.length>limite||raw.some(x=>source==='archive'?x?.provider!==provider:(x?.provider&&x.provider!==provider)))
   return {error:'La provenance de cet historique ne correspond pas au ticket.'};
  try{return History.prepare(raw,{provider,step,now:clock()});}
  catch{return {error:'Historique irrégulier : les clôtures ne peuvent pas être vérifiées.'};}
 };
 app.get(path,requireAuth,async(req,res)=>{
  res.set('Cache-Control','no-store');
  const s=scope(req.query), account=owner(req);
  if(!account)return res.status(403).json({success:false,error:'Session requise.'});
  if(!s)return res.status(422).json({success:false,error:'Choisis une paire active et une unité compatible.'});
  try{
   const data=await charger(s),now=clock();
   if(data.error)return res.status(422).json({success:false,code:'PAPER_HISTORY_INVALID',error:data.error});
   const {candles,horsGrille}=data;
   const recent=candles.slice(-81);
   const clotures=recent.slice(0,-1).filter((x,i)=>x.t+s.step===recent[i+1].t).map(x=>x.t+s.step).reverse();
   if(!clotures.length)return res.status(422).json({success:false,code:'PAPER_HISTORY_EMPTY',error:s.source==='archive'?'Pas de clôtures contiguës dans les archives de cette paire et unité.':'Pas de clôtures contiguës dans l’historique récent.'});
   const historique={source:s.source,du:candles[0].t,au:candles.at(-1).t+s.step,bougies:candles.length};
   prune(now);
   if(windows.size>=maxWindows)windows.delete(windows.keys().next().value);
   const windowId=randomUUID();
   windows.set(windowId,{scope:s,account,expiresAt:now+ttl,clotures:new Set(clotures),data,historique});
   return res.json({success:true,unites:units,horsGrille,clotures,windowId,historique});
  }catch{return res.status(503).json({success:false,code:'PAPER_SOURCE_UNAVAILABLE',error:s.source==='archive'?'Archives vérifiées indisponibles pour le moment.':'Historique récent indisponible. Réessaie ou sélectionne les archives vérifiées. Aucun changement de source automatique.'});}
 });
 app.post(path,requireAuth,(req,res)=>{
  res.set('Cache-Control','no-store');
  const s=scope(req.body), account=owner(req);
  if(!account)return res.status(403).json({success:false,error:'Session requise.'});
  if(!s)return res.status(422).json({success:false,error:'Choisis une paire active et une unité compatible.'});
  prune(clock());
  const id=req.body?.windowId;
  const w=typeof id==='string'&&id.length===36?windows.get(id):null;
  if(!w||w.account!==account||w.scope.symbol!==s.symbol||w.scope.tf!==s.tf||w.scope.provider!==s.provider||w.scope.source!==s.source)
   return res.status(409).json({success:false,code:'PAPER_WINDOW_UNAVAILABLE',error:'Fenêtre de simulation indisponible. Recharge les clôtures.'});
  if(!w.clotures.has(req.body.decisionAt))
   return res.status(422).json({success:false,error:'Choisis une clôture proposée dans cette fenêtre.'});
  const {data}=w;
  try{return res.json({success:true,instrument:{symbol:s.symbol,provider:s.provider,tf:s.tf},horsGrille:data.horsGrille,historique:w.historique,...Paper.replay(data.candles,req.body,{step:s.step})});}
  catch(e){return res.status(422).json({success:false,error:e.message});}
 });
};
