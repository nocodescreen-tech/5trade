'use strict';
const Paper = require('../engine/paper-observations');

// This is prospective OHLC evidence, never a fill simulator or broker order.
function create({market,sql,repo=sql?Paper.repository(sql):null,clock=Date.now,log=console.warn}={}) {
  let ready=false,busy=false,timer=null;
  const status={ready:false,lastRun:null,lastError:null,inserted:0,resolved:0,unavailable:0};
  async function init(){
    if(!repo){status.lastError='PostgreSQL indisponible';return false;}
    try{await repo.init();ready=true;status.ready=true;status.lastError=null;return true;}
    catch(e){status.lastError='Initialisation observations impossible';log('[paper] '+status.lastError);return false;}
  }
  async function observe(row,profile,candles,costs,tfMs){
    if(!ready)return false;
    const obs=Paper.buildObservation(row,profile,candles,costs,tfMs,clock());
    if(!obs)return false;
    const inserted=await repo.insert(obs);
    if(inserted)status.inserted++;
    return inserted;
  }
  async function sweep(){
    if(!ready||busy)return false;
    busy=true;const now=clock();let failed=0;
    try{
      const groups=new Map();
      const pending=typeof repo.claimDue==='function'?await repo.claimDue(100):await repo.pending(100);
      for(const obs of pending){
        if(!obs.provider||!obs.symbol||!obs.timeframe||!Number.isFinite(obs.tfMs)||obs.tfMs<=0||!Number.isFinite(obs.expiresAt)||!Number.isFinite(obs.startAt)){
          if(obs.id&&await repo.resolve(obs.id,{status:'invalid_observation',at:now}))status.resolved++;
          failed++;continue;
        }
        const key=JSON.stringify([obs.provider,obs.symbol,obs.timeframe]);
        if(!groups.has(key))groups.set(key,[]);
        groups.get(key).push(obs);
      }
      // An outage is not a trade result. Allow late recovery, then label
      // the evidence unavailable rather than keeping it pending forever.
      const grace=obs=>Math.max(30*60000,Math.min(24*3600000,2*obs.tfMs));
      const unavailable=async group=>{
        failed+=group.length;
        for(const obs of group)if(now>=obs.expiresAt+grace(obs)){
          if(await repo.resolve(obs.id,{status:'data_unavailable',at:now}))status.resolved++;
        }
      };
      for(const group of groups.values()){
        const {provider,symbol,timeframe}=group[0];
        try{
          const r=await market.getCandles(symbol,timeframe,300,provider);
          if(r.offline||r.source==='cache'||r.provider!==provider||!Array.isArray(r.candles)||!r.candles.length){await unavailable(group);continue;}
          for(const obs of group){
            const outcome=Paper.evaluate(obs,r.candles,now);
            // Missing bars can arrive later; do not resolve early on a gap.
            if(!outcome||(['data_gap','invalid_data'].includes(outcome.status)&&now<obs.expiresAt+grace(obs)))continue;
            if(await repo.resolve(obs.id,outcome))status.resolved++;
          }
        }catch(e){await unavailable(group);}
      }
      status.lastRun=new Date(now).toISOString();
      status.lastError=failed?'Données ou stockage indisponibles pour '+failed+' observation(s)':null;
      status.unavailable=failed;
      return true;
    }catch(e){status.lastError='Lecture des observations impossible';log('[paper] '+status.lastError);return false;}
    finally{busy=false;}
  }
  function start(){if(!ready||timer)return false;void sweep();timer=setInterval(()=>void sweep(),120000);timer.unref?.();return true;}
  function stop(){if(timer)clearInterval(timer);timer=null;}
  return {init,observe,sweep,start,stop,status:()=>({...status,busy})};
}
module.exports={create};
