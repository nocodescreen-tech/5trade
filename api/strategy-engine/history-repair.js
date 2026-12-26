'use strict';
const Sessions=require('./research-session-gaps');
// Repair only real, identified holes. Provider responses are exact native bars;
// never interpolate, substitute providers, overwrite revisions or mark success
// before reading back PostgreSQL and rechecking the remaining discontinuities.
async function repair({repo,history,market,quality,symbol,provider,tf,limit,asOf,calendar=new Map(),sessionArchive=null,maxSegments=32}){
 const step=market.TF_MS[tf];
 if(!Number.isSafeInteger(step)||step<=0||!Number.isSafeInteger(limit)||limit<1||limit>50000||!Number.isSafeInteger(asOf))throw Error('Plan de réparation historique invalide');
 const read=()=>repo.read(symbol,tf,provider,{limite:limit,jusqua:asOf-step});
 const inspect=async rows=>{
  const q=quality.analyserClotures(rows,{timeframe:tf,maintenant:asOf,historique:true});
  const proof=await Sessions.inspect({market,symbol,provider,rows,step,quality:q,calendar,sessionArchive});
  return {q,proof,ok:Sessions.permit(rows,step,q,proof.receipts,{strict:true,symbol})};
 };
 let rows=await read();
 const initial=await inspect(rows),segmentsRepares=[];
 if(initial.q.problemes.some(p=>p.gravite==='critique'&&p.type!=='trous'))return {rows,...initial,segmentsRepares};
 if(initial.proof.trousReels.length>maxSegments)throw Error('Trop de segments à réparer en une requête : '+tf);
 const total=initial.proof.trousReels.reduce((n,g)=>n+(g.to-g.from)/step,0);
 if(total>50000)throw Error('Profondeur de réparation hors limite : '+tf);
 for(const gap of initial.proof.trousReels){
  const received=await history.telechargerSegment({symbol,tf,provider,from:gap.from,to:gap.to});
  if(!Array.isArray(received)||received.some(b=>!b||b.provider!==provider||b.t<gap.from||b.t>=gap.to||b.closed!==true||(b.t-gap.from)%step))throw Error('Segment fournisseur hors périmètre : '+tf);
  if(!received.length)continue;
  const wr=await repo.write(symbol,tf,provider,received,asOf);
  if(!wr?.ok)throw Error('Écriture du segment non confirmée : '+tf);
  const after=await repo.read(symbol,tf,provider,{limite:(gap.to-gap.from)/step,jusqua:gap.to-step});
  const byTime=new Map(after.filter(b=>b.t>=gap.from).map(b=>[b.t,b]));
  if(received.some(b=>!byTime.has(b.t)||['o','h','l','c'].some(k=>byTime.get(b.t)[k]!==b[k])))throw Error('Relecture du segment incomplète : '+tf);
  segmentsRepares.push({from:gap.from,to:gap.to,count:byTime.size});
 }
 rows=await read();
 const final=await inspect(rows);
 return {rows,...final,segmentsRepares};
}
module.exports={repair};
