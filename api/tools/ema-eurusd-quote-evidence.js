'use strict';
const SYMBOL='frxEURUSD';
const URL='wss://api.derivws.com/trading/v1/options/ws/public';
const MIN=20, MAX=50, WINDOW_MS=60_000, TICK_MAX_AGE_MS=8_000;
const point=(x)=>Number.isFinite(x)&&x>0;

function analyser(messages,{startedAt,endedAt}={}){
  if(!Number.isSafeInteger(startedAt)||!Number.isSafeInteger(endedAt)||
      endedAt<startedAt||endedAt-startedAt>WINDOW_MS+1000)
    throw new Error('Fenêtre réelle de cotation non vérifiée.');
  const spreads=[],epochs=new Set();
  for(const {tick,receivedAt} of messages){
    if(tick?.symbol!==SYMBOL||!Number.isSafeInteger(tick.epoch)||
        !Number.isSafeInteger(receivedAt)||receivedAt<startedAt||receivedAt>endedAt||
        !point(tick.bid)||!point(tick.ask)||tick.ask<=tick.bid)continue;
    const time=tick.epoch*1000;
    if(time<startedAt-1000||time>receivedAt||receivedAt-time>TICK_MAX_AGE_MS||epochs.has(time))continue;
    epochs.add(time); spreads.push(tick.ask-tick.bid);
    if(spreads.length>=MAX)break;
  }
  const base={provider:'deriv',source:'Options WebSocket public · bid/ask sous-jacent',
    symbol:SYMBOL,startedAt,endedAt,cotations:spreads.length,cfdVerifie:false,
    fraisVerifies:false,publication:false,ordres:false};
  if(spreads.length<MIN)return {...base,etat:'cotations_insuffisantes',spread:null};
  spreads.sort((a,b)=>a-b);
  const i=Math.floor(spreads.length/2);
  return {...base,etat:'spread_indicatif',spread:{unite:'prix',median:spreads.length%2?spreads[i]:(spreads[i-1]+spreads[i])/2,p90:spreads[Math.ceil(.9*spreads.length)-1]}};
}

function mesurer(){
  return new Promise(resolve=>{
    const messages=[], startedAt=Date.now(), ws=new WebSocket(URL);
    let finished=false, abonnement=null;
    const finir=(error=null)=>{
      if(finished)return;
      finished=true; clearTimeout(timer); ws.close();
      const endedAt=Date.now();
      const result=analyser(messages,{startedAt,endedAt:Math.min(endedAt,startedAt+WINDOW_MS)});
      resolve(error ? {...result,etat:error,spread:null} : result);
    };
    const timer=setTimeout(()=>finir(),WINDOW_MS);
    ws.addEventListener('open',()=>ws.send(JSON.stringify({ticks:SYMBOL,subscribe:1,req_id:1})));
    ws.addEventListener('message',event=>{
      let m;
      try{m=JSON.parse(event.data);}catch{return;}
      if(m.req_id!=null&&m.req_id!==1)return;
      if(m.error){finir('fournisseur_indisponible');return;}
      if(m.msg_type!=='tick')return;
      if(abonnement&&m.subscription?.id!==abonnement)return;
      if(m.subscription?.id)abonnement=m.subscription.id;
      const receivedAt=Date.now();
      if(receivedAt>startedAt+WINDOW_MS){finir();return;}
      messages.push({tick:m.tick,receivedAt});
      if(messages.length>=MAX*4||analyser(messages,{startedAt,endedAt:receivedAt}).cotations>=MAX)finir();
    });
    ws.addEventListener('error',()=>finir('fournisseur_indisponible'));
    ws.addEventListener('close',()=>finir('connexion_fermee'));
  });
}
if(require.main===module)mesurer().then(result=>{
  console.log(JSON.stringify(result,null,2)); process.exitCode=result.etat==='spread_indicatif'?0:2;
}).catch(error=>{console.error(error.message);process.exitCode=2;});
module.exports={analyser};
