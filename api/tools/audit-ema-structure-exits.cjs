const {prepare}=require('../data-engine/research-candles');
const {observer,MIN}=require('../engine/ema-structure-research');
const {createHash}=require('node:crypto');
const step=900000, day=86400000;
const ts=s=>Date.parse(s+'T00:00:00Z');
function replay(rows,start,end){
 let segment=0,active=null,next=null,scanned=0,ready=0,cases=0,censored=0; const exits=[];
 for(let i=0;i<rows.length;i++){
  const b=rows[i],at=b.t+step; if(at>end)break;
  if(i&&b.t-rows[i-1].t!==step){segment=i;if(active||next?.type==='open')censored++;active=next=null;}
  if(next){
   if(next.type==='open')active={side:next.side,price:b.o};
   else {exits.push({reasons:next.reasons,gross:(b.o-active.price)*(active.side==='BUY'?1:-1)});active=null;}
   next=null;
  }
  if(b.t<start)continue;
  scanned++;
  const prefix=rows.slice(Math.max(segment,i-299),i+1);
  if(prefix.length<MIN)continue;
  ready++;
  const r=observer(prefix,{step,swingsWindow:2,at,positionDirection:active?.side??null});
  if(active&&r.invalidation) next={type:'close',reasons:r.invalidation.motifs};
  else if(!active&&r.entree){cases++;next={type:'open',side:r.entree.direction};}
 }
 if(active||next?.type==='open')censored++;
 const round=x=>Math.round(x*1e6)/1e6;
 return {scanned,ready,cases,closed:exits.length,censored,positive:exits.filter(e=>e.gross>0).length,
 reasons:exits.reduce((r,e)=>{for(const k of e.reasons)r[k]=(r[k]||0)+1;return r;},{}),
 grossPriceDelta:round(exits.reduce((s,e)=>s+e.gross,0)),net:null};
}
(async()=>{
 const ws=new WebSocket('wss://api.derivws.com/trading/v1/options/ws/public'),pending=new Map();let id=0;
 ws.addEventListener('message',e=>{const d=JSON.parse(e.data);pending.get(d.req_id??d.echo_req?.req_id)?.(d);});
 try{
 await new Promise((ok,fail)=>{const t=setTimeout(()=>fail(Error('Connexion lente')),9000);ws.addEventListener('open',()=>{clearTimeout(t);ok()},{once:true});ws.addEventListener('error',()=>{clearTimeout(t);fail(Error('Connexion refusée'))},{once:true});});
 const ask=req=>new Promise((ok,fail)=>{const req_id=++id;const t=setTimeout(()=>{pending.delete(req_id);fail(Error('Délai Deriv'));},9000);pending.set(req_id,d=>{clearTimeout(t);pending.delete(req_id);if(d.error)fail(Error(d.error.message));else ok(d)});ws.send(JSON.stringify({...req,req_id}));});
 const reports=[];
 for(const [a,z] of [['2026-12-07','2026-12-12'],['2026-11-30','2026-12-05']]){
  const start=ts(a),end=ts(z),raw=new Map();
  for(let t=start;t<end;t+=day){
   const res=await ask({ticks_history:'frxEURUSD',adjust_start_time:1,count:120,end:(t+day)/1000-1,style:'candles',granularity:900});
   if(res.echo_req?.ticks_history!=='frxEURUSD'||res.echo_req?.granularity!==900||!Array.isArray(res.candles))throw Error('Source inattendue');
   for(const c of res.candles){const t=Number(c.open_time??c.epoch)*1000;if(t<start-7*day||t+step>end)continue;
    const b={t,o:Number(c.open),c:Number(c.close),h:Number(c.high),l:Number(c.low),closed:true};
    if(raw.has(t)&&JSON.stringify(raw.get(t))!==JSON.stringify(b))throw Error('Historique incohérent');
    raw.set(t,b);
   }
  }
  const {candles,horsGrille}=prepare([...raw.values()].sort((a,b)=>a.t-b.t),{provider:'deriv',step,now:end});
  reports.push({start:a,endExclusive:z,horsGrille,hash:createHash('sha256').update(JSON.stringify(candles)).digest('hex'),...replay(candles,start,end)});
 }
 console.log(JSON.stringify({reports,publication:false,ordres:false,fill:'open de la bougie suivante sur OHLC public, sans coût',testStop:false}));
 }finally{ws.close();}
})().catch(e=>{console.error(e.message);process.exit(1)});
