'use strict';
(function(root){
 const steps={'1m':60000,'5m':300000,'15m':900000,'30m':1800000,'1h':3600000,'2h':7200000,'4h':14400000,'8h':28800000,'1d':86400000};
 const valid=v=>Number.isFinite(v)&&v>0;
 const same=(a,b)=>a&&b&&a.symbol===b.symbol&&a.provider===b.provider&&a.timeframe===b.timeframe;
 function inspect({scope,candles=[],drawings,quote,snapshot,offline=false,now=Date.now()}={}){
  const step=steps[scope?.timeframe],closed=candles.filter(x=>x?.closed===true).at(-1);
  const base={scope,stage:'unavailable',headline:'Données non vérifiées',message:'Attendre un flux récent et identifié.',observations:[],roles:[],publication:'Non établie',nextClose:null,closedAt:null};
  if(!step||offline||!closed||!Number.isFinite(closed.t)||!valid(closed.c)||closed.t+step>now||now-(closed.t+step)>step+15000)return base;
  const closeAt=closed.t+step;
  const tickOk=same(quote,scope)&&valid(quote.price)&&Number.isFinite(quote.receivedAt)&&now>=quote.receivedAt&&now-quote.receivedAt<=15000&&Number.isFinite(quote.at)&&quote.at<=now+1000&&now-quote.at<=15000;
  const price=tickOk?quote.price:closed.c;
  const current=candles.at(-1);
  const nextClose=current?.closed===false&&current.t===closeAt&&current.t+step>now?current.t+step:null;
  const alignedDraw=drawings?.tf===scope.timeframe&&drawings.closedAt===closeAt;
  const zones=alignedDraw?[...(drawings.zones||[]),...(drawings.levels||[]).map(l=>({...l,kind:l.kind==='low'?'support':'resistance',low:l.price,high:l.price}))]:[];
  const span=valid(closed.h-closed.l)?closed.h-closed.l:0;
  const observations=zones.filter(z=>valid(z.low)&&valid(z.high)&&z.high>=z.low).map(z=>{
   const distance=price<z.low?z.low-price:price>z.high?price-z.high:0;
   const touched=tickOk?distance===0:closed.l<=z.high&&closed.h>=z.low;
   return {id:JSON.stringify([z.kind,z.from,z.low,z.high]),label:z.label,low:z.low,high:z.high,distance,relation:touched?(tickOk?'Prix dans la zone / au niveau':'Contact sur la dernière clôture'):distance<=span?'Proche (amplitude de la dernière bougie)':'À distance',touched};
  }).sort((a,b)=>a.distance-b.distance).slice(0,4);
  const near=observations.find(x=>x.touched||x.distance<=span);
  const d=snapshot?.decision;
  // DecisionEngine.at is the opening timestamp of its source candle.
  const decisionFresh=same(snapshot,scope)&&d?.at===closed.t&&Number.isFinite(snapshot.receivedAt)&&now-snapshot.receivedAt<=30000&&now>=snapshot.receivedAt;
  const carte=decisionFresh&&d.carte?.symbol===scope.symbol&&d.carte?.timeframe===scope.timeframe?d.carte:null;
  const structural=carte?{
   trend:carte.tendance||null,
   event:carte.evenement&&valid(carte.evenement.niveau)?{type:carte.evenement.type,level:carte.evenement.niveau,direction:carte.evenement.sens}:null,
   position:carte.position?.zone||null,
   sweeps:Array.isArray(carte.balayages)?carte.balayages.length:null,
   zones:(Array.isArray(carte.zones)?carte.zones:[]).filter(z=>valid(z.low)&&valid(z.high)&&z.high>=z.low).slice(0,6).map(z=>({label:z.type,low:z.low,high:z.high,insideAtClose:z.dansLaZone===true,source:z.origine}))
  }:null;
  const roles=decisionFresh?Object.entries(snapshot.confluencesStrategie||{}).map(([id,v])=>({id,aligned:v.aligne===true,motif:v.motif||v.conflit||null,detail:(v.detail||[]).map(x=>({tf:x.tf,role:x.role,support:x.support===true,neutral:x.contexteNeutre===true,reason:x.raison||x.erreur||null,closeAt:x.candleCloseAt}))})): [];
  const state={...base,stage:near?'watch':'search',headline:near?near.label+' · '+near.relation:'Recherche de configurations',message:near?'Repère local observé. Attendre les conditions de la fiche : un contact ne confirme pas une entrée.':'Aucune zone locale proche détectée. Le moteur continue ses évaluations.',price,priceSource:tickOk?'Tick reçu':'Dernière clôture',closedAt:closeAt,nextClose,observations,roles,decisionFresh,structural};
  if(!decisionFresh)return {...state,engine:'Décision récente non disponible'};
  const engine=d.decision||'Non documentée';
  const risk=d.risque;
  const retained=Array.isArray(d.signauxRetenus)?d.signauxRetenus:[];
  const confirmed=['ACHAT','VENTE'].includes(engine)&&retained.some(x=>x.executable===true)&&risk?.ok===true;
  return {...state,stage:confirmed?'engine_confirmed':engine==='ATTENTE'?'waiting':state.stage,headline:confirmed?'Configuration confirmée par le moteur':engine==='ATTENTE'?'Confirmation ou contrôle attendu':state.headline,message:confirmed?'Le moteur a confirmé une configuration sur la clôture de référence. Vérifier séparément le statut de publication.':d.raison||state.message,engine,checks:Object.entries(d.trace||{}).filter(([k,v])=>['detection','validation','confirmation','execution'].includes(k)&&v).map(([k,v])=>({stage:k,ok:v.ok===true,text:v.resume||null})),risk:(risk?.scope==='portefeuille_simule'?'Portefeuille simulé · ':'')+(risk?.ok===true?'Contrôle accepté':risk?.ok===false?'Contrôle refusé ou non effectué':'Non vérifié')};
 }
 function transition(events,view,now){
  const key=JSON.stringify([view.scope,view.stage,view.headline,view.engine,view.message,view.roles.map(x=>[x.id,x.aligned,x.motif])]);
  if(events[0]?.key===key)return events;
  return [{key,at:now,headline:view.headline,message:view.message},...events].slice(0,20);
 }
 const api={inspect,transition};
 if(typeof module==='object'&&module.exports)module.exports=api;else root.FiveTradeLiveIntelligence=api;
})(typeof window!=='undefined'?window:globalThis);
