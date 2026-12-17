'use strict';
const {createHash}=require('node:crypto');
const ENDPOINT='wss://api.derivws.com/trading/v1/options/ws/public';
const DAY=86400000;
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const invalid=()=>new Error('Réponse de séances Deriv incomplète ou ambiguë.');
function dayStart(date){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date||''))throw invalid();
 const ms=Date.parse(date+'T00:00:00Z');
 if(!Number.isSafeInteger(ms)||new Date(ms).toISOString().slice(0,10)!==date)throw invalid();
 return ms;
}
function seconds(value){
 if(typeof value!=='string'||!/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(value))throw invalid();
 const [h,m,s]=value.split(':').map(Number);return h*3600+m*60+s;
}
function normalize(message, {date,symbol}){
 const start=dayStart(date);
 if(!/^[A-Za-z0-9_.-]{1,40}$/.test(symbol||'')||message?.msg_type!=='trading_times'||
    message.echo_req?.trading_times!==date||message.error)throw invalid();
 const matches=(message.trading_times?.markets??[]).flatMap(m=>(m.submarkets??[]).flatMap(sm=>
   (sm.symbols??[]).filter(x=>x.underlying_symbol===symbol).map(x=>({market:m.name,entry:x}))));
 if(matches.length!==1)throw invalid();
 const {market,entry}=matches[0],{open,close}=entry.times||{};
 if(typeof market!=='string'||!Array.isArray(open)||!Array.isArray(close)||open.length<1||open.length!==close.length)throw invalid();
 const closed=open.length===1&&open[0]==='--'&&close[0]==='--';
 const windows=closed?[]:open.map((begin,i)=>{
  const from=start+seconds(begin)*1000,to=start+(close[i]==='23:59:59'?86400:seconds(close[i]))*1000;
  if(to<=from)throw invalid();return {from,to};
 });
 if(windows.some((w,i)=>i&&w.from<windows[i-1].to))throw invalid();
 return {provider:'deriv',source:'trading_times',date,symbol,market,windows,
  providerRowSha256:digest(entry),responseDate:message.echo_req.trading_times};
}
function attestGap({symbol,from,to,days}){
 if(!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||to<=from||to-from>DAY*31||!Array.isArray(days))return {ok:false,reason:'intervalle_invalide'};
 const byDate=new Map();
 for(const day of days){
  if(day?.provider!=='deriv'||day?.source!=='trading_times'||day.symbol!==symbol||day.responseDate!==day.date||
     !/^[a-f0-9]{64}$/.test(day.providerRowSha256||'')||!Array.isArray(day.windows)||byDate.has(day.date))return {ok:false,reason:'preuve_incoherente'};
  let start;try{start=dayStart(day.date)}catch{return {ok:false,reason:'preuve_incoherente'}}
  if(day.windows.some((w,i)=>!Number.isSafeInteger(w?.from)||!Number.isSafeInteger(w?.to)||w.from<start||
    w.to>start+DAY||w.to<=w.from||(i&&w.from<day.windows[i-1].to)))return {ok:false,reason:'preuve_incoherente'};
  byDate.set(day.date,day);
 }
 const hashes=[];
 for(let ms=Math.floor(from/DAY)*DAY;ms<to;ms+=DAY){
  const date=new Date(ms).toISOString().slice(0,10),day=byDate.get(date);
  if(!day)return {ok:false,reason:'jour_manquant',date};
  if(day.windows.some(w=>from<w.to&&to>w.from))return {ok:false,reason:'marche_ouvert_dans_le_trou',date};
  hashes.push(digest(day));
 }
 return {ok:true,provider:'deriv',source:'trading_times',symbol,from,to,daysSha256:digest(hashes)};
}
function fetchDay({date,symbol}, {socketFactory=()=>new WebSocket(ENDPOINT),timeoutMs=12000}={}){
 dayStart(date);
 return new Promise((resolve,reject)=>{
  let socket,done=false;
  const finish=(error,result)=>{
    if(done)return;done=true;clearTimeout(timer);
    try{socket?.close()}catch{}
    if(error)reject(error);else resolve(result);
  };
  const timer=setTimeout(()=>finish(Error('Délai de lecture des séances Deriv dépassé.')),timeoutMs);
  try{
   socket=socketFactory();
   socket.onopen=()=>{try{socket.send(JSON.stringify({trading_times:date,req_id:1}))}catch(e){finish(e)}};
   socket.onerror=()=>finish(Error('Connexion aux séances Deriv indisponible.'));
   socket.onclose=()=>finish(Error('Flux de séances Deriv fermé sans réponse.'));
   socket.onmessage=event=>{try{
    const response=JSON.parse(event.data);
    if(response.req_id!==1)return;
    finish(null,normalize(response,{date,symbol}));
   }catch(e){finish(e)}};
  }catch(e){finish(e)}
 });
}
module.exports={normalize,attestGap,fetchDay};
