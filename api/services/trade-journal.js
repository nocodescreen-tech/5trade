'use strict';
const Trades=require('../delivery/trades');
const {peutOuvrirPosition}=require('../risk/portfolioRisk');
const {calculerDrawdown,ajusterRisque,courbeEquity}=require('../risk/drawdownProtection');
const {evaluateRiskGuard}=require('../risk/risk-guard');
const {randomUUID}=require('node:crypto');
function fail(status,message){throw Object.assign(new Error(message),{status,public:true});}
function create({db,configuration,listStrategies}){
 async function stats(){
  const [trades,strategies]=await Promise.all([db.listTrades(),listStrategies()]);
  return {trades,stats:Trades.computeStats(trades,Object.fromEntries(strategies.map(s=>[s.id,s.title])))};
 }
 function validateRisk(trade,all){
  const c=configuration(),capital=c.capital;
  const closed=all.filter(t=>t.status==='closed').sort((a,b)=>new Date(b.closedAt)-new Date(a.closedAt));
  const {drawdownPct}=calculerDrawdown(courbeEquity(closed.filter(t=>Number.isFinite(t.pnl)),capital));
  const adjustment=ajusterRisque({trades:closed,drawdownPct,risqueNormalPct:c.maxRisqueTradePct});
  if(adjustment.bloque)fail(422,adjustment.raison);
  const openPositions=all.filter(t=>t.status==='open'&&t.id!==trade.id);
  const guard=evaluateRiskGuard({
    killSwitch:Boolean(c.killSwitch),
    dataFresh:true,
    contract:{tickSize:1,tickValue:1,contractSize:1},
    openPositionsCount:openPositions.length,
    maxOpenPositions:Number.isFinite(c.maxPositionsOuvertes)?c.maxPositionsOuvertes:20
  });
  if(!guard.allowed)fail(422,guard.blocks.join(' ; '));
  const pct=trade.risk*trade.size/capital*100;
  if(!Number.isFinite(pct)||pct<=0||!Number.isFinite(adjustment.risquePct)||pct>Math.min(c.maxRisqueTradePct,adjustment.risquePct))fail(422,'Risque inconnu ou supérieur au plafond applicable');
  const verification=peutOuvrirPosition({positionsExistantes:openPositions,capital,nouvelleRisquePct:pct,limitePct:c.maxRisqueTotalPct});
  if(!verification.ok)fail(422,verification.raison);
  return verification;
 }
 function normalize(input){try{return Trades.normalize(input);}catch(e){fail(400,e.message);}}
 async function open(input){
  return db.withTradeTransaction(async tx=>{
   const trade={id:'trd_'+randomUUID().replace(/-/g,''),...normalize(input)};
   const all=await tx.listTrades(),risquePortefeuille=validateRisk(trade,all);
   await tx.saveTradeRecord(trade);
   return {trade,risquePortefeuille};
  });
 }
 async function update(id,input){
  return db.withTradeTransaction(async tx=>{
   const all=await tx.listTrades(),current=all.find(t=>t.id===id);
   if(!current)fail(404,'Trade introuvable');
   if(!input||typeof input!=='object'||Array.isArray(input))fail(400,'Requête invalide');
   const action=String(input.action||'close').toLowerCase();let trade;
   if(action==='close'){
    if(!(Trades.num(input.exit)>0))fail(400,'Prix de sortie invalide');
    try{trade=Trades.close(current,input);}catch(e){fail(400,e.message);}
   }else if(action==='update'||action==='edit'){
    const patch={};for(const k of ['notes','size','strategyIds','sl','tp'])if(Object.hasOwn(input,k))patch[k]=input[k];
    const normalized=normalize({...current,...patch});
    trade={...current,notes:normalized.notes,strategyIds:normalized.strategyIds};
    if(['size','sl','tp'].some(k=>Object.hasOwn(patch,k))){
     if(current.status!=='open')fail(422,'Niveaux historiques non modifiables');
     for(const k of ['size','sl','tp','risk','reward','plannedRR'])trade[k]=normalized[k];
     validateRisk(trade,all);
    }
   }else fail(400,'Action inconnue');
   await tx.saveTradeRecord(trade);return trade;
  });
 }
 async function remove(id){return db.withTradeTransaction(async tx=>{await tx.removeTradeRecord(id);});}
 return {stats,open,update,remove};
}
module.exports={create};
