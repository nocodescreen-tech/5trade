'use strict';
const {prepare}=require('../data-engine/research-candles');
const {inspect}=require('../engine/fractal-trend-research');
const {createHash}=require('node:crypto');
const S=require('./fractal-r75-scenario.cjs');
const lengths={5:300,15:240};
const fixedWindows=[['2026-12-07','2026-12-10'],['2026-12-10','2026-12-13']];
const ts=s=>Date.parse(s+'T00:00:00Z');
function replay(low,high,start,end){
 const details={m5Observees:0,moteurEvalue:0,donneesIncompletes:0,cassures:0,
  emaStrictes:0,emaEtStructureSuperieure:0,retoursSurZone:0,cloturesScenario:0,positifsAvantFrais:0,brutR:0,sorties:{},raisons:{}};
 let highIndex=0, lowFrom=0, highFrom=0, blockedThrough=-1;
 for(let i=0;i<low.length;i++){
  const b=low[i],at=b.t+300000;
  if(i&&b.t-low[i-1].t!==300000)lowFrom=i;
  while(highIndex<high.length&&high[highIndex].t+900000<=at){
   if(highIndex&&high[highIndex].t-high[highIndex-1].t!==900000)highFrom=highIndex;
   highIndex++;
  }
  if(b.t<start||at>end)continue;
  details.m5Observees++;
  if(i-lowFrom+1<200||highIndex-highFrom<12){details.donneesIncompletes++;continue;}
  const prefix=low.slice(Math.max(lowFrom,i-lengths[5]+1),i+1);
  const r=inspect({bars:prefix,
   higherBars:high.slice(Math.max(highFrom,highIndex-lengths[15]),highIndex),step:300000,higherStep:900000,asOf:at});
  details.moteurEvalue++;
  if(!r.candidat){details.raisons[r.raison]=(details.raisons[r.raison]??0)+1;continue;}
  details.cassures++;
  // Filter hypothesis only, not a rule claimed to have come verbatim from the fiche.
  const {close,ema50,ema200,confirmation}=r.metrics;
  const up=r.candidat.sens==='haussiere';
  if(up?close>ema50&&ema50>ema200:close<ema50&&ema50<ema200){
   details.emaStrictes++;
   if(confirmation!==r.candidat.sens)continue;
   details.emaEtStructureSuperieure++;
   const plan=S.setup(r.candidat,prefix,r.metrics.atr14);
   if(!plan)continue;
   details.retoursSurZone++;
   if(i<=blockedThrough)continue;
   const result=S.sortie(plan,low,i,end);
   blockedThrough=result.next;
   details.sorties[result.status]=(details.sorties[result.status]??0)+1;
   if(Number.isFinite(result.brutR)){
    details.cloturesScenario++;
    if(result.brutR>0)details.positifsAvantFrais++;
    details.brutR+=result.brutR;
   }
  }
 }
 details.brutR=+details.brutR.toFixed(4);
 return details;
}
async function audit(){
 const ws=new WebSocket('wss://api.derivws.com/trading/v1/options/ws/public'), pending=new Map();
 let id=0;
 ws.addEventListener('message',e=>{const data=JSON.parse(e.data);pending.get(data.req_id??data.echo_req?.req_id)?.(data);});
 try{
  await new Promise((ok,fail)=>{const t=setTimeout(()=>fail(Error('Connexion Deriv lente')),9000);ws.addEventListener('open',()=>{clearTimeout(t);ok();},{once:true});ws.addEventListener('error',()=>{clearTimeout(t);fail(Error('Connexion Deriv impossible'));},{once:true});});
  const ask=(minutes,end,count)=>new Promise((ok,fail)=>{
   const req_id=++id,t=setTimeout(()=>{pending.delete(req_id);fail(Error('Délai Deriv'));},10000);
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
   const [lo,hi]=await Promise.all([source(5,end,1200),source(15,end,560)]);
   reports.push({a,z,hash:createHash('sha256').update(JSON.stringify([lo,hi])).digest('hex'),...replay(lo,hi,start,end)});
  }
  console.log(JSON.stringify({reports,publication:false,ordres:false,mode:'diagnostic après coup, avant frais',hypothese:S.variant}));
 }finally{ws.close();}
}
if(require.main===module)audit().catch(e=>{console.error(e.message);process.exit(1);});
module.exports={replay};
