'use strict';

const History=require('../data-engine/research-candles');
const Ema=require('../engine/ema-structure-research');
const Ob=require('../engine/ob-five-research');
const Fractal=require('../engine/fractal-trend-research');
const {classifier}=require('../market-intelligence/instrument-classifier');
const EMA_UNITS=['5m','15m','1h','4h'];
const FRACTAL_UNITS=['1m','5m','15m'];
const MAX=300;
const routes=['ema-structure','ob5','fractal'].map(id=>[id,'/api/backtest/imported-research/'+id]);
const scopeText=x=>typeof x==='string'&&x.length<=100&&x.trim()===x?x:'';
class ResearchError extends Error{
 constructor(message,status){super(message);this.status=status;}
}
module.exports=function mount(app,{requireAuth,Market,actifs,clock=Date.now}){
 // These routes only read market data. Nothing is registered or published.
 let busy=false;
 for(const [id,path] of routes)app.get(path,requireAuth,async(req,res)=>{
  const {tf,higherTf,width,side}=req.query||{};
  const symbol=scopeText(req.query?.symbol),provider=scopeText(req.query?.provider);
  const error=(status,error)=>res.status(status).json({success:false,error});
  if(!symbol||!provider)return error(400,'Instrument et fournisseur explicites requis.');
  if(!actifs().some(x=>x&&x.actif!==false&&x.symbol===symbol&&x.provider===provider))
   return error(422,'Instrument et fournisseur hors de la sélection active.');
  if(id==='ema-structure'&&(!EMA_UNITS.includes(tf)||typeof width!=='string'||!(/^[1-5]$/).test(width)||
      (side!==undefined&&!['BUY','SELL'].includes(side))))
   return error(400,'Choisis une unité et une largeur de pivot de 1 à 5 bougies.');
  if(id==='fractal'&&(!FRACTAL_UNITS.includes(tf)||!['15m','1h'].includes(higherTf)||Market.TF_MS[higherTf]<=Market.TF_MS[tf]))
   return error(400,'Choisis une confirmation M15 ou H1, supérieure à l’unité d’exécution.');
  if(id==='fractal'){
   const scope=classifier(symbol,{provider}).classe;
   if((!['forex','indices','synthetique'].includes(scope)&&symbol.replace(/^frx/i,'').toUpperCase()!=='XAUUSD')||
      (scope==='synthetique'&&provider!=='deriv'))
    return error(422,'Marché hors du périmètre Fractal : Forex, or, indices et synthétiques Deriv.');
  }
  if(busy)return error(429,'Une lecture des fiches est déjà en cours.');
  busy=true;
  try{
   const units=id==='ob5'?['4h','1h','15m','5m']:id==='fractal'?[tf,higherTf]:[tf];
   const raw=await Promise.all(units.map(async u=>{
    const r=await Market.getCandles(symbol,u,MAX,provider);
    if(r?.offline||r?.proxy||r?.source==='cache'||r?.provider!==provider||!Array.isArray(r?.candles)||
       r.candles.length>MAX||r.candles.some(x=>x?.provider&&x.provider!==provider))
     throw new ResearchError('Le flux exact du fournisseur n’a pas pu être vérifié.',503);
    return [u,r.candles];
   }));
   const now=clock();
   const prepared=Object.fromEntries(raw.map(([u,b])=>{
    const step=Market.TF_MS[u];
    if(!Number.isSafeInteger(step)||step<=0)throw new ResearchError('Unité de temps indisponible.',422);
    try{return [u,History.prepare(b,{provider,step,now})];}
    catch(e){throw new ResearchError(e.message,422);}
   }));
   const unit=id==='ob5'?'5m':tf, step=Market.TF_MS[unit], last=prepared[unit].candles.at(-1);
   const at=last?last.t+step:null;
   if(at===null||now-at>=step)throw new ResearchError('Dernière clôture absente ou périmée. Aucun motif calculé.',422);
   const historique=[];
   const data=Object.fromEntries(units.map(u=>{
    const dt=Market.TF_MS[u], all=prepared[u].candles;
    // The Fractal confirmation may only use information available at the
    // execution close. Cut off later bars BEFORE finding the last break.
    const eligible=id==='fractal'&&u===higherTf?all.filter(x=>x.t+dt<=at):all;
    let start=0;
    if(id!=='ob5'&&eligible.length){
     // A continuous warm-up remains an explicit requirement. Do not bridge
     // any gap, relabel it as market closure, or invent candles.
     start=eligible.length-1;
     while(start>0&&eligible[start].t-eligible[start-1].t===dt)start--;
    }
    const retained=eligible.slice(start);
    const minimum=u===unit?(id==='ema-structure'?Ema.MIN:id==='fractal'?Fractal.EMA_LONGUE:null):null;
    const missing=start?Math.max(1,Math.floor((eligible[start].t-eligible[start-1].t)/dt)-1):0;
    historique.push({unite:u,cloturesDisponibles:eligible.length,cloturesRetenues:retained.length,
      minimum,ecartAvantFenetre:missing,derniereCloture:retained.length?retained.at(-1).t+dt:null});
    return [u,retained];
   }));
   const candles=data[unit];
   let rapport;
   if(id==='ema-structure')rapport=Ema.observer(candles,{step,swingsWindow:Number(width),at:now,positionDirection:side??null});
   if(id==='ob5')rapport=Ob.observerFiche({H4:data['4h'],H1:data['1h'],M15:data['15m'],M5:candles},{at});
   if(id==='fractal'){
    try{rapport=Fractal.inspect({bars:candles,higherBars:data[higherTf],step,higherStep:Market.TF_MS[higherTf],asOf:now});}
    catch(e){throw new ResearchError(e.message,422);}
   }
   return res.set('Cache-Control','no-store').json({success:true,id,symbol,provider,tf:unit,
      higherTf:id==='fractal'?higherTf:null,width:id==='ema-structure'?Number(width):null,side:id==='ema-structure'?side??null:null,
      clotureAt:at,publication:false,ordres:false,ficheValidee:false,historique,rapport});
  }catch(e){return error(e instanceof ResearchError?e.status:503,e instanceof ResearchError?e.message:'Le fournisseur n’a pas retourné de données vérifiables.');}
  finally{busy=false;}
 });
};
