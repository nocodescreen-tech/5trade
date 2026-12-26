'use strict';
const crypto=require('node:crypto');
const DAY=86400000,WEEK=7*DAY,ANCHOR=Date.UTC(1970,0,5),MAX_WEEKS=4,CACHE_TTL=6*3600000,CACHE_MAX=256,CONCURRENCY=4;
const VOLATILITY=new Set(['R_10','R_25','R_50','R_75','R_100','1HZ100V']);
const POLICY='https://deriv.com/derived-indices/volatility-indices';
const hash=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
const fail=(message,code=422)=>Object.assign(Error(message),{code});
const floor=t=>Math.floor((t-ANCHOR)/WEEK)*WEEK+ANCHOR;
const eligible=(symbol,market)=>VOLATILITY.has(symbol)&&market.providerById('deriv')?.id==='deriv'&&market.providerById('deriv')?.symbols?.some(x=>x.symbol===symbol&&x.kind==='synthétique');
function scope({symbol,count},market){
 if(!eligible(symbol,market))throw fail('W1 Deriv : uniquement les Volatility explicitement couvertes ; aucun W1 natif.',400);
 if(!Number.isSafeInteger(count)||count<1||count>MAX_WEEKS)throw fail('W1 dérivé Deriv : contrôle des calendriers limité à 1–4 semaines clôturées.',400);
}
const dataKeys=['t','o','h','l','c','v','provider','closed'];
function validDay(d,t,symbol){
 const date=new Date(t).toISOString().slice(0,10);
 return d&&d.provider==='deriv'&&d.source==='trading_times'&&d.symbol===symbol&&d.market==='Derived'&&d.date===date&&d.responseDate===date&&Array.isArray(d.windows)&&d.windows.length===1&&d.windows[0].from===t&&d.windows[0].to===t+DAY&&/^[a-f0-9]{64}$/.test(d.providerRowSha256||'');
}
function derive(rows,{from,to,asOf,symbol,calendar}){
 if(!Array.isArray(rows)||rows.length>(to-from)/DAY)throw fail('Profondeur D1 Deriv incohérente.');
 if(from!==floor(from)||to!==floor(to)||to>asOf||to<=from||to-from>MAX_WEEKS*WEEK)throw fail('Bornes W1 hors calendrier UTC.');
 const byTime=new Map();
 for(const b of rows){
  if(!b||b.provider!=='deriv'||b.closed!==true||!Number.isSafeInteger(b.t)||b.t%DAY!==0||b.t<from||b.t>=to||b.t+DAY>asOf||
     ![b.o,b.h,b.l,b.c].every(Number.isFinite)||b.l<=0||b.h<Math.max(b.o,b.l,b.c)||b.l>Math.min(b.o,b.c)||b.v!==0&&b.v!==null||byTime.has(b.t))
   throw fail('D1 Deriv ouverte, dupliquée, hors UTC, OHLC incohérent ou autre fournisseur.');
  byTime.set(b.t,b);
 }
 const expected=(to-from)/DAY,missing=[];
 for(let t=from;t<to;t+=DAY)if(!byTime.has(t))missing.push(new Date(t).toISOString().slice(0,10));
 if(missing.length)throw fail('D1 Deriv réellement absentes ; aucune W1 dérivée : '+missing.slice(0,7).join(', ')+(missing.length>7?'… ('+missing.length+' jours)':''));
 const candles=[],weeks=[];
 for(let start=from;start<to;start+=WEEK){
  const daily=[],days=[];
  for(let t=start;t<start+WEEK;t+=DAY){
   const d=calendar.get(t),date=new Date(t).toISOString().slice(0,10);
   if(!validDay(d,t,symbol))throw fail('Calendrier Deriv 24h non attesté : '+date+'. W1 non calculée.');
   daily.push(byTime.get(t));days.push({date,providerRowSha256:d.providerRowSha256,window:d.windows[0]});
  }
  const candle={t:start,o:daily[0].o,h:Math.max(...daily.map(x=>x.h)),l:Math.min(...daily.map(x=>x.l)),c:daily[6].c,v:null,provider:'deriv',closed:true};
  candles.push(candle);
  weeks.push({from:start,to:start+WEEK,dailyCount:7,d1Sha256:hash(daily.map(b=>Object.fromEntries(dataKeys.map(k=>[k,b[k]])))),dailyDates:daily.map(b=>b.t),calendarSha256:hash(days),days});
 }
 return {candles,weeks,dailyCount:expected,sha256:hash(candles)};
}
function createService({market,history,clock=Date.now,calendarReader}){
 const cache=new Map();let busy=false;
 async function calendarFor(symbol,from,to){
  const out=new Map(),request=[];const now=clock();
  for(let t=from;t<to;t+=DAY){
   const date=new Date(t).toISOString().slice(0,10),key=symbol+'|'+date,hit=cache.get(key);
   if(hit&&hit.expires>now)out.set(t,hit.day);else{cache.delete(key);request.push({t,date,key});}
  }
  const p=market.providerById('deriv');
  if(!calendarReader&&typeof p?.historicalSession!=='function')throw fail('Calendrier historique Deriv indisponible.',503);
  if(calendarReader&&request.length){
   let days;try{days=await calendarReader({dates:request.map(x=>x.date),symbol});}catch(e){throw fail(String(e.message||e),503);}
   if(!Array.isArray(days)||days.length!==request.length)throw fail('Calendriers W1 Deriv incomplets.',503);
   for(let i=0;i<request.length;i++){const {t,date,key}=request[i],day=days[i];if(!validDay(day,t,symbol))throw fail('Calendrier Deriv 24h non attesté : '+date+'.',422);while(cache.size>=CACHE_MAX)cache.delete(cache.keys().next().value);cache.set(key,{day,expires:clock()+CACHE_TTL});out.set(t,day);}
   return out;
  }
  for(let i=0;i<request.length;i+=CONCURRENCY){
   const results=await Promise.allSettled(request.slice(i,i+CONCURRENCY).map(async ({t,date,key})=>{
    const day=await p.historicalSession(date,symbol);
    if(!validDay(day,t,symbol))throw fail('Calendrier Deriv 24h non attesté : '+date+'.',422);
    while(cache.size>=CACHE_MAX)cache.delete(cache.keys().next().value);
    cache.set(key,{day,expires:clock()+CACHE_TTL});out.set(t,day);
   }));
   const invalid=results.find(x=>x.status==='rejected');
   if(invalid)throw fail(String(invalid.reason?.message||'Calendrier historique indisponible'),invalid.reason?.code===422?422:503);
  }
  return out;
 }
 async function request(input,{repo,sync=false}={}){
  scope(input,market);
  if(busy)throw fail('Une lecture W1 Deriv est déjà en cours ; réessayez après son achèvement.',429);
  busy=true;
  try{
   const {symbol,count,source='live'}=input,asOf=clock(),to=floor(asOf),from=to-count*WEEK;
   if(!['live','archive'].includes(source))throw fail('Source W1 dérivée invalide.',400);
   const archive=sync||source==='archive';
   if(archive&&!repo)throw fail('PostgreSQL requis pour les D1 Deriv vérifiées.',503);
   if(archive)await repo.init();
   const read=async()=> (await repo.read(symbol,'1d','deriv',{limite:count*7,jusqua:to-DAY})).filter(b=>b.t>=from);
   const rows=source==='archive'&&!sync?await read():await history.telechargerSegment({symbol,provider:'deriv',tf:'1d',from,to});
   if(!Array.isArray(rows)||rows.length!==count*7)throw fail('Profondeur D1 Deriv incomplète : '+(rows?.length??0)+'/'+(count*7)+' clôtures. Synchronisez les D1 exactes ; aucune W1 dérivée.');
   const calendar=await calendarFor(symbol,from,to),proof=derive(rows,{from,to,asOf,symbol,calendar});
   let inserted=0;
   if(sync){
    const written=await repo.write(symbol,'1d','deriv',rows,asOf);
    if(!written?.ok)throw fail('Écriture D1 PostgreSQL non confirmée.',503);
    inserted=written.ecrites||0;
    const reread=await read(),verified=derive(reread,{from,to,asOf,symbol,calendar});
    if(verified.sha256!==proof.sha256||verified.weeks.some((w,i)=>w.d1Sha256!==proof.weeks[i].d1Sha256))throw fail('Relecture des sept D1 PostgreSQL différente de Deriv.',503);
   }
   const sourceName=archive?'postgresql-deriv-d1-aggregate':'deriv-d1-aggregate';
   const h={timeframe:'1w',provider:'deriv',source:sourceName,alignment:'monday_00_utc',requested:count,requestedBasis:'closed',count:proof.candles.length,total:proof.candles.length,openWeeks:0,openWeekAvailable:false,first:from,last:to-WEEK,lastClose:to,asOf,requestedComplete:true,gaps:[],missingWeeks:0,continuity:true,sha256:proof.sha256,
    derived:true,nativeTimeframe:'1d',volumeAvailable:false,dailyCount:proof.dailyCount,weeks:proof.weeks,calendarPolicy:POLICY,engineSupported:false,publicationAutorisee:false,
    qualification:{eligible:false,reasons:['W1 dérivé des D1 Deriv clôturées, non natif ; limité à quatre semaines attestées.','Aucun contrat de rejeu causal ni profondeur de qualification W1 établis.']}};
   return {success:true,symbol,provider:'deriv',timeframe:'1w',source:sourceName,history:h,candles:proof.candles,pgSynced:sync,inserted,publicationAutorisee:false,engineSupported:false};
  }finally{busy=false;}
 }
 return {request};
}
module.exports={scope,eligible,derive,createService,MAX_WEEKS,POLICY};
