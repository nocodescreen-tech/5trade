'use strict';
// Provenance-preserving archive. Legacy candles are never relabeled or copied
// automatically: their provider and completeness may not be established.
const DB=require('../core/db');
const {intervalSpec,isNativeGrid}=require('../core/timeframes');
const validKey=(s,tf,p)=>typeof s==='string'&&/^[A-Za-z0-9_.=^/-]{1,80}$/.test(s)&&!!intervalSpec(p,tf)&&typeof p==='string'&&/^[a-z0-9_-]{1,40}$/.test(p);
function prepare(candles,tf,provider,now=Date.now()){
 const spec=intervalSpec(provider,tf);
 if(!Array.isArray(candles)||!spec||!Number.isFinite(now))throw Error('Historique invalide');
 const rows=new Map();
 for(const b of candles){
  if(!b||b.closed!==true||!Number.isSafeInteger(b.t)||b.t<0||b.t+spec.step>now||![b.o,b.h,b.l,b.c].every(Number.isFinite)||b.l<=0||b.h<Math.max(b.o,b.c,b.l)||b.l>Math.min(b.o,b.c)||(b.provider&&b.provider!==provider)||(tf==='1w'&&(!isNativeGrid(b.t,provider,tf)||b.provider!==provider))||(b.v!=null&&(!Number.isFinite(b.v)||b.v<0)))throw Error('Bougie non clôturée, incohérente ou de source différente');
  const row={t:b.t,o:b.o,h:b.h,l:b.l,c:b.c,v:b.v??null};
  if(rows.has(b.t)&&JSON.stringify(rows.get(b.t))!==JSON.stringify(row))throw Error('Doublon contradictoire');
  rows.set(b.t,row);
 }
 return [...rows.values()].sort((a,b)=>a.t-b.t);
}
function repository(sql=DB.client()){
 if(!sql)throw Error('PostgreSQL requis pour les archives vérifiées');
 async function init(){
  await sql`create table if not exists provider_candles(
   provider text not null,symbol text not null,timeframe text not null,t bigint not null,
   o numeric not null,h numeric not null,l numeric not null,c numeric not null,v numeric,
   ingested_at timestamptz not null default now(),
   primary key(provider,symbol,timeframe,t),
   check(t>=0 and l>0 and h>=l and o between l and h and c between l and h and (v is null or v>=0)))`;
 }
 async function write(symbol,timeframe,provider,candles,now=Date.now(),{preserveRevisions=false}={}){
  if(!validKey(symbol,timeframe,provider))throw Error('Identité de série invalide');
  const rows=prepare(candles,timeframe,provider,now);
  let inserted=0,revisionsPreserved=0;
  // Each chunk commits only after existing values have been checked. A revised
  // candle must be reviewed rather than silently overwriting research evidence.
  for(let j=0;j<rows.length;j+=500){
   const lot=rows.slice(j,j+500).map(r=>({...r,symbol,timeframe,provider}));
   const accepted=await sql.begin(async tx=>{
    const out=await tx`insert into provider_candles ${tx(lot,'provider','symbol','timeframe','t','o','h','l','c','v')} on conflict do nothing returning t`;
    const current=await tx`select t,o,h,l,c,v from provider_candles where provider=${provider} and symbol=${symbol} and timeframe=${timeframe} and t in ${tx(lot.map(r=>r.t))}`;
    const byTime=new Map(current.map(r=>[Number(r.t),r]));
    let revisions=0;
    for(const row of lot){
     const prev=byTime.get(row.t);
     if(!prev)throw Error('Relecture PostgreSQL incomplète : '+row.t);
     if(['o','h','l','c','v'].some(k=>row[k]===null?prev[k]!==null:prev[k]===null||Number(prev[k])!==row[k])){
      if(!preserveRevisions)throw Error('Révision historique contradictoire : '+row.t);
      revisions++;
     }
    }
    return {inserted:out.length,revisions};
   });
   inserted+=accepted.inserted;
   revisionsPreserved+=accepted.revisions;
  }
  return {ok:true,ecrites:inserted,recues:rows.length,provider,symbol,timeframe,...(preserveRevisions?{revisionsPreserved}:{})};
 }
 async function read(symbol,timeframe,provider,{limite=5000,jusqua}={}){
  if(!validKey(symbol,timeframe,provider)||!Number.isInteger(limite)||limite<1||limite>50000||(jusqua!==undefined&&!Number.isSafeInteger(jusqua)))throw Error('Lecture d’archive invalide');
  const rows=await sql`select t,o,h,l,c,v from provider_candles where provider=${provider} and symbol=${symbol} and timeframe=${timeframe}
   ${jusqua===undefined?sql``:sql`and t<=${jusqua}`} order by t desc limit ${limite}`;
  const series=rows.reverse().map(r=>({t:Number(r.t),o:Number(r.o),h:Number(r.h),l:Number(r.l),c:Number(r.c),v:r.v===null?null:Number(r.v),provider,closed:true}));
  // Never present an off-calendar legacy weekly row as a verified archive.
  if(timeframe==='1w')prepare(series,timeframe,provider);
  return series;
 }
 async function coverage(){
  const rows=await sql`select provider,symbol,timeframe,count(*)::int as n,min(t) as first,max(t) as last from provider_candles group by provider,symbol,timeframe order by provider,symbol,timeframe`;
  return rows.map(r=>({provider:r.provider,symbol:r.symbol,timeframe:r.timeframe,bougies:r.n,premier:Number(r.first),dernier:Number(r.last)}));
 }
 return {init,write,read,coverage};
}
module.exports={repository,prepare,validKey};
