'use strict';
const {normalize,attestGap}=require('../sources/deriv-historical-sessions');
const DAY=86400000,MAX_DAYS=60;
const critical=q=>q.problemes.filter(p=>p.gravite==='critique');
const itemFor=(market,symbol,provider)=>{try{const p=market.providerById?.(provider);return p?.id===provider?p.symbols?.find(x=>x.symbol===symbol):null;}catch{return null;}};
const eligible=(market,symbol,provider)=>provider==='deriv'&&['forex','métal','indice'].includes(itemFor(market,symbol,provider)?.kind);
const continuous=(market,symbol,provider)=>provider==='binance'&&!!itemFor(market,symbol,provider)||provider==='deriv'&&itemFor(market,symbol,provider)?.kind==='synthétique';

function gaps(rows,step){
  const out=[];
  for(let i=1;i<rows.length;i++){
    const from=rows[i-1].t+step,to=rows[i].t;
    if(to!==from){
      // Never round away an off-grid discontinuity or overlap.
      if(!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||to<=from||((to-from)%step))return null;
      out.push({from,to});
    }
  }
  return out;
}
function otherFault(q){return critical(q).some(p=>p.type!=='trous');}
function permit(rows,step,q,receipts,{strict=false,symbol}={}){
  if(!strict&&q.ok)return true;
  if(otherFault(q)||!Array.isArray(receipts))return false;
  const spans=gaps(rows,step);
  if(!spans)return false;
  if(!spans.length)return q.ok;
  const count=spans.reduce((sum,g)=>sum+(g.to-g.from)/step,0);
  return count===q.mesures.manquantes&&spans.every(g=>receipts.some(r=>r?.ok===true&&r.provider==='deriv'&&r.source==='trading_times'&&
    (!symbol||r.symbol===symbol)&&r.from===g.from&&r.to===g.to&&/^[a-f0-9]{64}$/.test(r.daysSha256)));
}
// One call-scoped calendar cache prevents repeated provider traffic across units.
// No inferred weekend, rollover, exchange holiday or cross-provider fallback.
async function inspect({market,symbol,provider,rows,step,quality,calendar=new Map()}){
  const result={receipts:[],trousReels:[],trousNonVerifies:[],reason:null};
  if(otherFault(quality)){result.reason='autre cause ou marché sans calendrier vérifié';return result;}
  const spans=gaps(rows,step);
  if(!spans){result.reason='intervalles hors grille ou non vérifiables';return result;}
  if(!spans.length)return result;
  if(continuous(market,symbol,provider)){
    result.trousReels=spans.map(g=>({...g,reason:'discontinuité sur flux continu'}));
    result.reason='bougies manquantes sur flux continu';return result;
  }
  if(!eligible(market,symbol,provider)){
    result.trousNonVerifies=spans.map(g=>({...g,reason:'calendrier exact non disponible pour ce fournisseur et ce marché'}));
    result.reason='marché sans calendrier vérifié';return result;
  }
  const deriv=market.providerById('deriv');
  if(deriv.id!=='deriv'||typeof deriv.historicalSession!=='function'&&typeof deriv._askOnce!=='function'){
    result.trousNonVerifies=spans.map(g=>({...g,reason:'calendrier Deriv indisponible'}));
    result.reason='calendrier Deriv indisponible';return result;
  }
  const dates=new Set();
  for(const gap of spans){
    for(let day=Math.floor(gap.from/DAY)*DAY;day<gap.to;day+=DAY){
      dates.add(new Date(day).toISOString().slice(0,10));
      if(dates.size>MAX_DAYS){result.trousNonVerifies=spans.map(g=>({...g,reason:'calendrier trop étendu ; réduire la fenêtre'}));result.reason='calendrier trop étendu ; réduire la fenêtre';return result;}
    }
  }
  // Limit concurrent requests; individual failures leave gaps unverified.
  const keys=[...dates];
  for(let i=0;i<keys.length;i+=3){
    await Promise.all(keys.slice(i,i+3).map(async date=>{
      const key=provider+':'+symbol+':'+date;
      if(!calendar.has(key))calendar.set(key,Promise.resolve().then(()=>typeof deriv.historicalSession==='function'?deriv.historicalSession(date,symbol):deriv._askOnce({trading_times:date,req_id:915},'trading_times',3000).then(raw=>normalize(raw,{date,symbol}))).catch(()=>null));
      await calendar.get(key);
    }));
  }
  const days=(await Promise.all(keys.map(date=>calendar.get(provider+':'+symbol+':'+date)))).filter(Boolean);
  for(const span of spans){
    const receipt=attestGap({symbol,...span,days});
    if(receipt.ok)result.receipts.push(receipt);
    else if(receipt.reason==='marche_ouvert_dans_le_trou')result.trousReels.push({...span,reason:'bougies absentes pendant une séance ouverte'});
    else result.trousNonVerifies.push({...span,reason:'fermeture non attestée : '+receipt.reason});
  }
  if(result.trousReels.length)result.reason='bougies absentes pendant une séance ouverte';
  else if(result.trousNonVerifies.length)result.reason='séances Deriv exactes indisponibles ou ambiguës';
  return result;
}
async function verify(args){
  const result=await inspect(args);
  return {...result,receipts:permit(args.rows,args.step,args.quality,result.receipts,{strict:true,symbol:args.symbol})?result.receipts:[]};
}
module.exports={verify,inspect,permit,gaps};
