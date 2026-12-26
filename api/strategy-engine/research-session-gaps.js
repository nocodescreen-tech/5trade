'use strict';
const {normalize,attestGap}=require('../sources/deriv-historical-sessions');
const DAY=86400000,MAX_DAYS=21;
const critical=q=>q.problemes.filter(p=>p.gravite==='critique');
const eligible=(market,symbol,provider)=>provider==='deriv'&&
  !!market.providerById?.('deriv')?.symbols?.some(x=>x.symbol===symbol&&['forex','métal'].includes(x.kind));

function gaps(rows,step){
  const out=[];
  for(let i=1;i<rows.length;i++){
    const from=rows[i-1].t+step,to=rows[i].t;
    if(to-from>=step/2){
      // Do not round away an off-grid interruption.
      if(!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||from%step||to%step||((to-from)%step))return null;
      out.push({from,to});
    }
  }
  return out;
}
function sessionOnly(q){
  const problems=critical(q);
  return problems.length===1&&problems[0].type==='trous';
}
function permit(rows,step,q,receipts){
  if(q.ok)return true;
  if(!sessionOnly(q)||!Array.isArray(receipts))return false;
  const spans=gaps(rows,step);
  if(!spans||!spans.length)return false;
  const count=spans.reduce((sum,g)=>sum+(g.to-g.from)/step,0);
  return count===q.mesures.manquantes&&spans.every(g=>receipts.some(r=>r?.ok===true&&r.provider==='deriv'&&r.source==='trading_times'&&
    r.from===g.from&&r.to===g.to&&/^[a-f0-9]{64}$/.test(r.daysSha256)));
}
async function verify({market,symbol,provider,rows,step,quality}){
  if(!sessionOnly(quality)||!eligible(market,symbol,provider))return {receipts:[],reason:'autre cause ou marché sans calendrier vérifié'};
  const spans=gaps(rows,step);
  if(!spans||!spans.length)return {receipts:[],reason:'intervalles hors grille ou non vérifiables'};
  const dates=new Set();
  for(const gap of spans){
    for(let day=Math.floor(gap.from/DAY)*DAY;day<gap.to;day+=DAY){
      dates.add(new Date(day).toISOString().slice(0,10));
      if(dates.size>MAX_DAYS)return {receipts:[],reason:'calendrier trop étendu ; réduire la fenêtre'};
    }
  }
  const deriv=market.providerById('deriv');
  if(deriv.id!=='deriv'||typeof deriv._askOnce!=='function')return {receipts:[],reason:'calendrier Deriv indisponible'};
  const days=[];
  try{
    // Bounded and sequential: no unbounded fanout towards the provider.
    for(const date of dates){
      days.push(normalize(await deriv._askOnce({trading_times:date,req_id:915},'trading_times',3000),{date,symbol}));
    }
  }catch{return {receipts:[],reason:'séances Deriv exactes indisponibles ou ambiguës'};}
  const receipts=spans.map(g=>attestGap({symbol,...g,days}));
  const failed=receipts.find(r=>!r.ok);
  if(failed)return {receipts:[],reason:failed.reason==='marche_ouvert_dans_le_trou'?'bougies absentes pendant une séance ouverte':'fermeture non attestée'};
  return permit(rows,step,quality,receipts)?{receipts}:{receipts:[],reason:'couverture du calendrier insuffisante'};
}
module.exports={verify,permit};
