'use strict';
const crypto=require('node:crypto');
const Outbox=require('./telegram-outbox');
const fingerprint=c=>c?.telegramToken&&c?.telegramChat?crypto.createHash('sha256').update(JSON.stringify([c.telegramToken,String(c.telegramChat)])).digest('hex'):null;
function create({sql,repo=sql?Outbox.repository(sql):null,config,send=Outbox.sendOnce,clock=Date.now,log=console.warn}={}){
 let ready=false,busy=false,timer=null,lastError=null,lastRun=null;
 async function init(){
  if(!repo){lastError='PostgreSQL requis pour les notifications planifiées';return false;}
  try{await repo.init();ready=true;lastError=null;return true;}catch{lastError='Initialisation outbox impossible';return false;}
 }
 async function enqueue(id,texte,expiresAt,opts={}){
  const recipient=fingerprint(config());
  if(!ready||!recipient||typeof id!=='string'||!id||typeof texte!=='string'||!texte.trim()||texte.length>4096||!Number.isFinite(expiresAt)||expiresAt<=clock())return false;
  return repo.enqueue(id,{recipient,texte,opts},expiresAt);
 }
 async function drain(){
  if(!ready||busy)return false;
  busy=true;
  try{
   for(let i=0;i<8;i++){
    const job=await repo.claim();if(!job)break;
    const c=config();
    let result;
    if(!job.payload?.recipient||job.payload.recipient!==fingerprint(c)||new Date(job.expires_at).getTime()<=clock())result={ok:false,kind:'rejected'};
    else result=await send(c.telegramToken,c.telegramChat,job.payload.texte,job.payload.opts);
    await repo.finish(job,result);
   }
   lastRun=new Date(clock()).toISOString();lastError=null;return true;
  }catch{lastError='Traitement de la file indisponible';log('[scheduled-telegram] '+lastError);return false;}
  finally{busy=false;}
 }
 function start(){if(!ready||timer)return false;void drain();timer=setInterval(()=>void drain(),10000);timer.unref?.();return true;}
 function stop(){if(timer)clearInterval(timer);timer=null;}
 async function status(){return {ready,busy,lastRun,lastError,...(ready?await repo.status():{summary:[],recent:[]})};}
 return {init,enqueue,drain,start,stop,status};
}
module.exports={create,fingerprint};
