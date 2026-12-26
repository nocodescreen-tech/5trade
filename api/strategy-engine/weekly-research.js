'use strict';
const crypto=require('node:crypto');
const {BINANCE_WEEKLY,isNativeGrid,floorNativeOpen}=require('../core/timeframes');
const STEP=BINANCE_WEEKLY.step,LIMIT=1000,MAX_GAPS=16,MAX_REPAIR_WEEKS=250;
const error=(message,code=422)=>Object.assign(Error(message),{code});
function scope({symbol,provider,count=300},market){
 if(provider!=='binance')throw error('W1 : source native Binance uniquement ; agrégation Deriv non attestée.',400);
 if(typeof symbol!=='string'||!market.providerById('binance')?.symbols?.some(x=>x.symbol===symbol))throw error('Instrument Binance exact absent du catalogue.',400);
 if(!Number.isSafeInteger(count)||count<20||count>LIMIT)throw error('Profondeur W1 invalide (20–1000 semaines).',400);
}
function inspect(rows,{count,asOf,closedOnly=false,source}){
 const open=floorNativeOpen(asOf,'binance','1w');
 if(!Array.isArray(rows)||rows.length>count)throw error('Série W1 de taille invalide.');
 const gaps=[],closed=[];let previous=null;
 for(const b of rows){
  if(!b||b.provider!=='binance'||!isNativeGrid(b.t,'binance','1w')||b.t<=0||b.t>open||
   ![b.o,b.h,b.l,b.c,b.v].every(Number.isFinite)||b.l<=0||b.h<Math.max(b.o,b.l,b.c)||b.l>Math.min(b.o,b.c)||b.v<0||
   b.closed!==(b.t+STEP<=asOf)||(closedOnly&&!b.closed)||previous!==null&&b.t<=previous)
   throw error('Bougie W1 mal formée, dupliquée, ouverte, future, hors lundi UTC ou d’une autre source.');
  if(previous!==null&&b.t>previous+STEP)gaps.push({from:previous+STEP,to:b.t,missing:(b.t-previous-STEP)/STEP});
  if(b.closed)closed.push(b);previous=b.t;
 }
 if(closed.length){const from=closed.at(-1).t+STEP;if(from<open&&!gaps.some(g=>g.from===from&&g.to===open))gaps.push({from,to:open,missing:(open-from)/STEP});}
 const first=closed[0]?.t??null,last=closed.at(-1)?.t??null;
 const canonical=closed.map(({t,o,h,l,c,v})=>({t,o,h,l,c,v,provider:'binance',closed:true}));
 const sha256=crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
 const reasons=['W1 : observation des données uniquement ; contrat causal MTF/stratégie non validé pour le rejeu et la surveillance.'];
 if(closed.length<500)reasons.push('Moins de 500 clôtures : profondeur minimale du rejeu exact (entraînement + deux fenêtres) non atteinte.');
 if(closed.length<1000)reasons.push('Moins de 1 000 clôtures : seuil minimal de qualification opérationnelle non atteint.');
 if(gaps.length)reasons.push('Historique discontinu : semaines absentes de cette série.');
 return {timeframe:'1w',provider:'binance',source,alignment:'monday_00_utc',requested:count,requestedBasis:closedOnly?'closed':'total',count:closed.length,total:rows.length,openWeeks:rows.length-closed.length,first,last,lastClose:last===null?null:last+STEP,asOf,requestedComplete:(closedOnly?closed.length:rows.length)>=count,
  gaps,missingWeeks:gaps.reduce((sum,g)=>sum+g.missing,0),continuity:closed.length>0&&gaps.length===0,sha256,engineSupported:false,publicationAutorisee:false,qualification:{eligible:false,reasons}};
}
async function read({symbol,provider,count,source='live',closedOnly=false},{market,repo,clock=Date.now}){
 scope({symbol,provider,count},market);
 const asOf=clock(),open=floorNativeOpen(asOf,'binance','1w');
 if(!['live','archive'].includes(source))throw error('Source historique W1 invalide.',400);
 let rows;
 if(source==='archive'){
  if(!repo)throw error('PostgreSQL requis pour l’archive W1.',503);
  await repo.init();rows=await repo.read(symbol,'1w','binance',{limite:count,jusqua:open-STEP});
 }else{
  const r=await market.getNativeWeeklyCandles(symbol,count,provider,{closedOnly});
  if(r?.provider!==provider||r.offline||r.source==='cache'||r.source!==(closedOnly?'provider':'rest'))throw error('Flux W1 Binance non attesté.',503);
  rows=r.candles;
 }
 const history=inspect(rows,{count,asOf,closedOnly:source==='archive'||closedOnly,source:source==='archive'?'postgresql':'binance-native'});
 return {success:true,symbol,provider,timeframe:'1w',source:history.source,history,candles:rows,publicationAutorisee:false,engineSupported:false};
}
const dataKeys=['t','o','h','l','c','v','closed','provider'];
async function sync({symbol,provider,count},{market,repo,history:loader,clock=Date.now}){
 scope({symbol,provider,count},market);if(!repo)throw error('PostgreSQL requis pour l’archive W1.',503);
 await repo.init();const asOf=clock(),open=floorNativeOpen(asOf,'binance','1w');
 const feed=await market.getNativeWeeklyCandles(symbol,count,provider,{closedOnly:true});
 if(feed?.provider!==provider||feed.offline||feed.source!=='provider')throw error('Historique W1 Binance non attesté.',503);
 const downloaded=feed.candles;inspect(downloaded,{count,asOf,closedOnly:true,source:'binance-native'});
 if(!downloaded.length)throw error('Aucune clôture W1 disponible.',503);
 let inserted=0;const write=async rows=>{const r=await repo.write(symbol,'1w',provider,rows,asOf);if(!r?.ok)throw error('Écriture PostgreSQL W1 non confirmée.',503);inserted+=r.ecrites||0;};
 await write(downloaded);
 const reread=()=>repo.read(symbol,'1w',provider,{limite:count,jusqua:open-STEP});
 let rows=await reread(),quality=inspect(rows,{count,asOf,closedOnly:true,source:'postgresql'});
 const repairAttempts=[];let slots=0;
 for(const gap of quality.gaps.slice(0,MAX_GAPS)){
  if(slots+gap.missing>MAX_REPAIR_WEEKS)break;slots+=gap.missing;
  const segment=await loader.telechargerSegment({symbol,tf:'1w',provider,from:gap.from,to:gap.to});
  inspect(segment,{count:gap.missing,asOf,closedOnly:true,source:'binance-native'});
  if(segment.some(b=>b.t<gap.from||b.t>=gap.to))throw error('Segment W1 hors périmètre.');
  if(segment.length)await write(segment);
  repairAttempts.push({gap,segment});
 }
 rows=await reread();quality=inspect(rows,{count,asOf,closedOnly:true,source:'postgresql'});
 // Repairs may insert missing slots and displace older rows outside the bounded
 // latest count. Compare every downloaded row still within the returned span.
 const byTime=new Map(rows.map(b=>[b.t,b])),first=rows[0]?.t;
 if(!rows.length||downloaded.at(-1).t<first||downloaded.some(b=>b.t>=first&&(!byTime.has(b.t)||dataKeys.some(k=>b[k]!==byTime.get(b.t)[k]))))
  throw error('Relecture PostgreSQL W1 différente de la source.',503);
 const repairEvidence=repairAttempts.map(({gap,segment})=>{
  const verified=segment.filter(b=>byTime.has(b.t)&&dataKeys.every(k=>b[k]===byTime.get(b.t)[k])).length;
  if(segment.some(b=>b.t>=first&&(!byTime.has(b.t)||dataKeys.some(k=>b[k]!==byTime.get(b.t)[k]))))
   throw error('Relecture PostgreSQL W1 du segment différente de la source.',503);
  const complete=segment.length===gap.missing&&verified===gap.missing;
  return {from:gap.from,to:gap.to,expected:gap.missing,count:segment.length,verified,complete,status:complete?'repare_verifie':verified?'partiel_verifie':segment.length?'hors_fenetre_relue':'non_repare'};
 });
 const segmentsRepares=repairEvidence.filter(g=>g.complete);
 return {success:true,symbol,provider,timeframe:'1w',source:'postgresql',pgSynced:true,inserted,history:{...quality,segmentsRepares,repairEvidence},candles:rows,publicationAutorisee:false,engineSupported:false};
}
module.exports={scope,inspect,read,sync};
