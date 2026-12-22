'use strict';
const {randomUUID}=require('node:crypto');
const {createLatencyTracker}=require('./metrics');
const apiLatencyTracker=createLatencyTracker({maxSamples:1000});
const heavyLatencyTracker=createLatencyTracker({maxSamples:500});
const AI_ROUTE_RE=/^\/api\/(analyze|chat|ia-selftest|knowledge|pilote|scrape-strategies|strategies\/decrire)/;
const HEAVY_ROUTE_RE=/^\/api\/(backtest|strategies\/(qualify-all|complete-all|[^/]+\/complete-contract)|market\/archive\/sync|scan|stream|deriv|alerts\/(test-chain|verifier|telegram))/;
function requestContext(req,res,next){
 const id=randomUUID(),start=process.hrtime.bigint(),isApi=req.path.startsWith('/api/');
 req.requestId=id;res.setHeader('X-Request-ID',id);
 let emitted=false;
 const finish=aborted=>{
  if(emitted)return;emitted=true;if(!isApi&&!aborted)return;
  const route=typeof req.route?.path==='string'?req.route.path:'unmatched';
  const durationMs=Math.round(Number(process.hrtime.bigint()-start)/1e6);
  const isAi=AI_ROUTE_RE.test(req.path);
  const isHeavy=HEAVY_ROUTE_RE.test(req.path);
  if(isApi&&!aborted){
   if(isHeavy||isAi)heavyLatencyTracker.record(durationMs);
   else apiLatencyTracker.record(durationMs);
  }
  const trafficClass=isAi?'ai':isHeavy?'heavy':'interactive';
  console.log(JSON.stringify({event:'http_request',requestId:id,method:req.method,route,status:res.statusCode,aborted,durationMs,trafficClass}));
 };
 res.once('finish',()=>finish(false));res.once('close',()=>finish(!res.writableFinished));next();
}
module.exports={requestContext,apiLatencyTracker,heavyLatencyTracker};
