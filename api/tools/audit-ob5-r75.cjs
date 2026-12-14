'use strict';
const {prepare}=require('../data-engine/research-candles');
const {observerFiche,UT}=require('../engine/ob-five-research');
const {createHash}=require('node:crypto');

const fixedWindows=[['2026-12-07','2026-12-10'],['2026-12-10','2026-12-13']];
const ts=s=>Date.parse(s+'T00:00:00Z');
function replay(series,start,end,inspect=observerFiche){
 const out={m5Cloturees:0,evaluees:0,nonEvaluees:0,confirmations:0,refusParEtape:{},motifs:{}};
 const cursors=Object.fromEntries(Object.keys(UT).map(k=>[k,{at:0,first:0}]));
 for(const b of series.M5){
  const at=b.t+UT.M5;
  if(b.t<start||at>end)continue;
  out.m5Cloturees++;
  const rows={};
  for(const [unit,dt] of Object.entries(UT)){
   const source=series[unit],i=cursors[unit];
   while(i.at<source.length&&source[i.at].t+dt<=at){
    if(i.at&&source[i.at].t-source[i.at-1].t!==dt)i.first=i.at;
    i.at++;
   }
   rows[unit]=source.slice(Math.max(i.first,i.at-300),i.at);
  }
  const r=inspect(rows,{at});
  const incomplete=r.etape==='donnees'||/absente|incomplet|continu requis/.test(r.raison||'');
  if(incomplete)out.nonEvaluees++;else out.evaluees++;
  if(r.statut==='configuration_recherche_confirmee')out.confirmations++;
  else {
   out.refusParEtape[r.etape]=(out.refusParEtape[r.etape]??0)+1;
   out.motifs[r.raison]=(out.motifs[r.raison]??0)+1;
  }
 }
 return out;
}
async function audit(){
 const ws=new WebSocket('wss://api.derivws.com/trading/v1/options/ws/public'), pending=new Map();
 let id=0;
 ws.addEventListener('message',e=>{const data=JSON.parse(e.data);pending.get(data.req_id??data.echo_req?.req_id)?.(data);});
 try{
  await new Promise((ok,fail)=>{const t=setTimeout(()=>fail(Error('Connexion Deriv lente')),18000);ws.addEventListener('open',()=>{clearTimeout(t);ok();},{once:true});ws.addEventListener('error',()=>{clearTimeout(t);fail(Error('Connexion Deriv impossible'));},{once:true});});
  const ask=(minutes,end,count)=>new Promise((ok,fail)=>{
   const req_id=++id,t=setTimeout(()=>{pending.delete(req_id);fail(Error('Délai Deriv'));},18000);
   pending.set(req_id,r=>{clearTimeout(t);pending.delete(req_id);r.error?fail(Error(r.error.message)):ok(r);});
   ws.send(JSON.stringify({req_id,ticks_history:'R_75',style:'candles',granularity:minutes*60,end:end/1000-1,count,adjust_start_time:1}));
  });
  async function source(minutes,end,count){
   const r=await ask(minutes,end,count),step=minutes*60000;
   if(r.echo_req?.ticks_history!=='R_75'||r.echo_req?.granularity!==minutes*60||!Array.isArray(r.candles))throw Error('Réponse Deriv inattendue');
   return prepare(r.candles.map(c=>{
    const t=Number(c.open_time??c.epoch)*1000;
    return {t,o:Number(c.open),h:Number(c.high),l:Number(c.low),c:Number(c.close),closed:t+step<=end};
   }),{provider:'deriv',step,now:end}).candles;
  }
  const reports=[];
  for(const [a,z] of fixedWindows){
   const start=ts(a),end=ts(z);
   const [M5,M15,H1,H4]=await Promise.all([source(5,end,1200),source(15,end,630),source(60,end,400),source(240,end,330)]);
   const rows={M5,M15,H1,H4};
   reports.push({a,z,hash:createHash('sha256').update(JSON.stringify(rows)).digest('hex'),...replay(rows,start,end)});
  }
  console.log(JSON.stringify({reports,publication:false,ordres:false,mode:'diagnostic OB aligné H4, sans sortie ni coût'}));
 }finally{ws.close();}
}
if(require.main===module)audit().catch(e=>{console.error(e.message);process.exit(1);});
module.exports={replay};
