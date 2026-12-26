'use strict';
const {normalize}=require('./deriv-historical-sessions');
const ENDPOINT='wss://api.derivws.com/trading/v1/options/ws/public';
// One explicitly public connection, sequential requests to avoid reconnect storms.
// Matching req_id and normalized provider echo are required; no retry/fallback.
function fetchDays({dates,symbol},{socketFactory=()=>new WebSocket(ENDPOINT),timeoutMs=22000}={}){
 if(!Array.isArray(dates)||dates.length<1||dates.length>28||new Set(dates).size!==dates.length||dates.some(x=>!/^\d{4}-\d{2}-\d{2}$/.test(x)))throw Error('Calendrier W1 Deriv hors limite.');
 return new Promise((resolve,reject)=>{
  let socket,index=0,finished=false;const days=[];
  const finish=(err)=>{if(finished)return;finished=true;clearTimeout(timer);try{socket?.close()}catch{};err?reject(err):resolve(days);};
  const timer=setTimeout(()=>finish(Error('Délai global des calendriers W1 Deriv dépassé. Réduisez la profondeur.')),timeoutMs);
  const send=()=>{try{socket.send(JSON.stringify({trading_times:dates[index],req_id:index+1}));}catch(e){finish(e)};};
  try{
   socket=socketFactory();socket.onopen=send;
   socket.onerror=()=>finish(Error('Connexion aux calendriers W1 Deriv indisponible.'));
   socket.onclose=()=>finish(Error('Flux calendriers W1 fermé prématurément.'));
   socket.onmessage=ev=>{try{
    const response=JSON.parse(ev.data);
    if(response.req_id!==index+1)return;
    const day=normalize(response,{date:dates[index],symbol});
    days.push(day);index++;if(index===dates.length)finish(null);else send();
   }catch(e){finish(e);}};
  }catch(e){finish(e);}
 });
}
module.exports={fetchDays};
