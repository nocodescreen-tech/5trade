'use strict';
// Fixed-duration units supported natively by the live Deriv/Binance catalogues.
// Calendar units stay out of the shared engine map until all replay and live
// qualification paths use provider-aware anchors and closed bounds.
const TF_MS = Object.freeze({
  '1m':60000, '5m':300000, '15m':900000, '30m':1800000,
  '1h':3600000, '2h':7200000, '4h':14400000, '8h':28800000, '1d':86400000
});
const TIMEFRAMES = Object.freeze(Object.keys(TF_MS));
// Binance native Spot W1 UTC starts on Monday, not Unix epoch Thursday.
// The provider's returned kline close time is the additional source evidence.
const BINANCE_WEEKLY=Object.freeze({
  provider:'binance',tf:'1w',step:7*86400000,anchor:Date.UTC(1970,0,5),
  label:'W1',alignment:'monday_00_utc',engineSupported:false
});
function intervalSpec(provider,tf){
  if(tf==='1w')return provider==='binance'?BINANCE_WEEKLY:null;
  if(!Object.hasOwn(TF_MS,tf))return null;
  return {provider,tf,step:TF_MS[tf],anchor:0,engineSupported:true};
}
function isNativeGrid(t,provider,tf){
  const spec=intervalSpec(provider,tf);
  return !!spec&&Number.isSafeInteger(t)&&t>=0&&(t-spec.anchor)%spec.step===0;
}
function floorNativeOpen(t,provider,tf){
  const spec=intervalSpec(provider,tf);
  if(!spec||!Number.isSafeInteger(t)||t<0)throw Error('Période native ou instant UTC indisponible : '+provider+' '+tf);
  return Math.floor((t-spec.anchor)/spec.step)*spec.step+spec.anchor;
}
function nativeWeeklyCapability(provider){
  if(provider!=='binance')return {tf:'1w',nativeData:false,engineSupported:false,
    reason:provider==='deriv'?'Deriv ne propose pas W1 natif ; agrégation D1 attestée requise.':'W1 non intégré pour ce fournisseur.'};
  return {tf:'1w',nativeData:true,closedHistory:true,nativeRestRead:true,archive:true,
    alignment:BINANCE_WEEKLY.alignment,engineSupported:false,
    reason:'Lecture et archive natives via le panneau W1 dédié ; rejeu, qualification, surveillance et graphique générique non validés.'};
}
module.exports={TF_MS,TIMEFRAMES,BINANCE_WEEKLY,intervalSpec,isNativeGrid,floorNativeOpen,nativeWeeklyCapability};
