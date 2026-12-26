'use strict';
const {createHash}=require('node:crypto');
const ENDPOINT='wss://api.derivws.com/trading/v1/options/ws/public';
const SYMBOLS=new Set(['frxEURUSD','frxXAUUSD']),STEP=60000,COUNT=1000,TTL=600000,MAX_CACHE=32,MAX_PER_MINUTE=4;
const DOCS={ticks:'https://developers.deriv.com/docs/data/ticks-history/',calendar:'https://developers.deriv.com/docs/system/trading-times/'};
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const safeTime=t=>Number.isSafeInteger(t)&&t>0;
const digest=/^[a-f0-9]{64}$/;
const validCandle=b=>b?.provider==='deriv'&&b.closed===true&&safeTime(b.t)&&[b.o,b.h,b.l,b.c].every(v=>Number.isFinite(v)&&v>0)&&b.h>=Math.max(b.o,b.c,b.l)&&b.l<=Math.min(b.o,b.c,b.h);
const flat=b=>b.o===b.h&&b.o===b.l&&b.o===b.c;
function describe({symbol,provider,tf,step,candle,day}){
 if(!SYMBOLS.has(symbol)||provider!=='deriv'||!validCandle(candle)||!Number.isSafeInteger(step)||step<STEP||candle.t%step!==0||
   day?.etat!=='archive'||!digest.test(day.sha256||'')||!Array.isArray(day.windows)||day.windows.some(w=>!safeTime(w.from)||!safeTime(w.to)||w.to<=w.from)||day.windows.some(w=>candle.t<w.to&&candle.t+step>w.from))return null;
 const atClose=day.windows.some(w=>w.to===candle.t),priorClose=day.windows.filter(w=>w.to<candle.t).at(-1);
 const code=atClose?(flat(candle)?'SESSION_CLOSE_BOUNDARY_CANDIDATE':'SESSION_CLOSE_BOUNDARY_NON_FLAT'):'OUTSIDE_SESSION_CANDLE';
 const normalized={t:candle.t,o:candle.o,h:candle.h,l:candle.l,c:candle.c,v:candle.v??null,closed:true,provider};
 const scope={symbol,provider,tf,step,t:candle.t};
 return {code,scope,candle:normalized,candleSha256:hash({scope,candle:normalized}),day:day.date,calendarReceiptSha256:day.sha256,sessionCloseUtc:atClose?candle.t:priorClose?.to??null,
  tickReviewEligible:atClose&&flat(candle)&&tf==='1m'&&step===STEP,
  volumeAvailable:false,volumeNote:'Deriv ne fournit pas de volume négocié ici ; zéro éventuel = sentinelle.',
  conventionAttested:false,exemptsCoverage:false,qualification:false,publication:false,ordres:false};
}
function requestFor(candidate){
 const {scope,candle}=candidate||{};
 if(candidate?.code!=='SESSION_CLOSE_BOUNDARY_CANDIDATE'||candidate.tickReviewEligible!==true||!scope||scope.provider!=='deriv'||!SYMBOLS.has(scope.symbol)||scope.tf!=='1m'||scope.step!==STEP||
    !safeTime(scope.t)||scope.t%STEP!==0||!validCandle(candle)||!flat(candle)||candle.t!==scope.t||candidate.sessionCloseUtc!==scope.t||!digest.test(candidate.calendarReceiptSha256||'')||
    hash({scope,candle})!==candidate.candleSha256)
  throw Error('Périmètre de la bougie à borne non vérifié.');
 const start=scope.t/1000;
 return {ticks_history:scope.symbol,start,end:String(start+59),style:'ticks',count:COUNT,req_id:911};
}
function checkTicks(candidate,reply,observedAt=Date.now()){
 const query=requestFor(candidate),{scope,candle}=candidate;
 const base={status:'NON_PROUVE',scope,calendarReceiptSha256:candidate.calendarReceiptSha256,candleSha256:candidate.candleSha256,
  request:{startUtc:query.start*1000,endUtcInclusive:Number(query.end)*1000,countLimit:COUNT},observedAt,pointInTime:false,docs:DOCS,conventionAttested:false,exemptsCoverage:false,
  qualification:false,publication:false,ordres:false,volumeAvailable:false};
 if(!safeTime(observedAt)||observedAt<scope.t+STEP)return {...base,reason:'Observation horodatée avant la fin de la bougie.'};
 const echo=reply?.echo_req;
 if(reply?.error||reply?.msg_type!=='history'||reply?.req_id!==query.req_id||!echo||Object.entries(query).some(([k,v])=>echo[k]!==v)||
    Object.hasOwn(echo,'adjust_start_time')||Object.hasOwn(echo,'subscribe'))return {...base,reason:'Réponse Deriv non corrélée à la requête exacte ou erreur fournisseur.'};
 const times=reply.history?.times,prices=reply.history?.prices;
 if(!Array.isArray(times)||!Array.isArray(prices)||times.length!==prices.length||times.length>COUNT||
    times.some((t,i)=>!Number.isSafeInteger(t)||t<query.start||t>Number(query.end)||(i&&t<times[i-1]))||
    prices.some(p=>!Number.isFinite(p)||p<=0))return {...base,reason:'Cotations hors fenêtre, quota, chronologie ou format invalide.'};
 const scopeHash=hash({scope,calendarReceiptSha256:candidate.calendarReceiptSha256,candleSha256:candidate.candleSha256,query,times,prices});
 const count=times.length,after=times.filter(t=>t>query.start).length,matched=count===1&&times[0]===query.start&&prices[0]===candle.c;
 const proof={...base,returnedCount:count,returnedAtQuota:count===COUNT,returnedAfterBoundaryCount:after,firstTickUtc:count?times[0]*1000:null,lastTickUtc:count?times.at(-1)*1000:null,exactTickPrice:matched?prices[0]:null,
  tickEvidenceSha256:scopeHash,candleMatchesSingleBoundaryTick:matched};
 if(!matched)return {...proof,reason:count===COUNT?'Quota atteint : aucune conclusion sur les cotations supplémentaires.':'Aucune impression unique exactement égale à la bougie dans cette réponse.'};
 return {...proof,status:'BOUNDARY_CLOSE_PRINT_OBSERVED',reason:'Un tick exact au timestamp de fermeture et au prix OHLC de la bougie ; aucun tick ultérieur dans la réponse pour la fenêtre interrogée. Convention officielle de clôture non attestée, anomalie conservée.'};
}
function fetchTicks(query,{socketFactory=()=>new WebSocket(ENDPOINT),timeoutMs=6000}={}){
 return new Promise((resolve,reject)=>{
  let socket,done=false;const finish=(e,v)=>{if(done)return;done=true;clearTimeout(timer);try{socket?.close()}catch{};e?reject(e):resolve(v);};
  const timer=setTimeout(()=>finish(Error('Délai Deriv dépassé pour la preuve de borne.')),timeoutMs);
  try{socket=socketFactory();socket.onopen=()=>{try{socket.send(JSON.stringify(query))}catch(e){finish(e)}};
   socket.onerror=()=>finish(Error('Connexion publique Deriv indisponible.'));socket.onclose=()=>finish(Error('Flux public Deriv fermé.'));
   socket.onmessage=event=>{try{const d=JSON.parse(event.data);if(d.req_id===query.req_id)finish(null,d);}catch(e){finish(e);}};
  }catch(e){finish(e);}
 });
}
function createReviewer({reader=fetchTicks,clock=Date.now}={}){
 const cache=new Map();let busy=false,attempts=[];
 return async candidate=>{
  const query=requestFor(candidate),key=hash({scope:candidate.scope,candle:candidate.candleSha256,calendar:candidate.calendarReceiptSha256});
  const now=clock(),hit=cache.get(key);
  if(hit&&now<hit.expiresAt)return hit.proof;
  cache.delete(key);attempts=attempts.filter(t=>now-t<60000);
  if(busy||attempts.length>=MAX_PER_MINUTE)throw Object.assign(Error('Quota de consultations des impressions à borne atteint ; réessayez dans une minute.'),{status:429});
  attempts.push(now);busy=true;
  try{
   let reply;try{reply=await reader(query);}catch(e){return {...checkTicks(candidate,null,clock()),reason:String(e?.message||'Preuve publique indisponible.').slice(0,200)};}
   const proof=checkTicks(candidate,reply,clock());
   if(proof.status==='BOUNDARY_CLOSE_PRINT_OBSERVED'){
    while(cache.size>=MAX_CACHE)cache.delete(cache.keys().next().value);
    cache.set(key,{proof,expiresAt:clock()+TTL});
   }
   return proof;
  }finally{busy=false;}
 };
}
module.exports={describe,requestFor,checkTicks,fetchTicks,createReviewer,COUNT,TTL,MAX_PER_MINUTE,DOCS};
