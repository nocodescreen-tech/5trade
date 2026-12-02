'use strict';
const {randomUUID}=require('node:crypto');
function requestContext(req,res,next){
 const id=randomUUID(),start=process.hrtime.bigint(),isApi=req.path.startsWith('/api/');
 req.requestId=id;res.setHeader('X-Request-ID',id);
 let emitted=false;
 const finish=aborted=>{
  if(emitted)return;emitted=true;if(!isApi&&!aborted)return;
  const route=typeof req.route?.path==='string'?req.route.path:'unmatched';
  console.log(JSON.stringify({event:'http_request',requestId:id,method:req.method,route,status:res.statusCode,aborted,durationMs:Math.round(Number(process.hrtime.bigint()-start)/1e6)}));
 };
 res.once('finish',()=>finish(false));res.once('close',()=>finish(!res.writableFinished));next();
}
module.exports={requestContext};
