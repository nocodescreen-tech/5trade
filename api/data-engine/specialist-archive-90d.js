'use strict';
// Frozen, research-only archive for supported continuously quoted Volatility indices.
// Every 1000-position page is provider-verified and checkpointed in PostgreSQL.
const {createHash}=require('node:crypto');
const {TF_MS}=require('../core/timeframes');
const OHLCV=require('./ohlcv-proof');
const COUNTS=Object.freeze({'5m':26010,'15m':8740,'1h':2260,'4h':640});
const N=25920,TRAIN=8640,TEST=2016,VERSION='specialist-90d-v1';
const scope=/^(?:R_(?:10|25|50|75|100|150))$/;
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
function plan(symbol,end){
 if(typeof symbol!=='string'||!scope.test(symbol)||!Number.isSafeInteger(end)||end%TF_MS['4h']!==0||end<=Math.max(...Object.entries(COUNTS).map(([tf,n])=>n*TF_MS[tf])))throw Error('Périmètre 90 jours non pris en charge.');
 const pages=[];
 for(const [tf,n] of Object.entries(COUNTS)){
  const step=TF_MS[tf],start=end-n*step;
  for(let from=start;from<end;from+=1000*step){
   const to=Math.min(end,from+1000*step);
   pages.push({index:pages.length,tf,from,to,count:(to-from)/step});
  }
 }
 return {version:VERSION,symbol,provider:'deriv',tf:'5m',end,start:end-N*TF_MS['5m'],pages};
}
function makePlan(symbol,now=Date.now()){return plan(symbol,Math.floor(now/TF_MS['4h'])*TF_MS['4h']);}
function key(owner,p){return 'research90d:'+digest([owner,p.version,p.symbol,p.end]);}
function checkPage(rows,p,page){
 const step=TF_MS[page.tf];
 if(!Array.isArray(rows)||rows.length!==page.count||rows.some((b,i)=>b?.t!==page.from+i*step||b.provider!=='deriv'))
  throw Error('Segment incomplet ou hors grille : '+page.tf+' ('+(rows?.length??0)+'/'+page.count+').');
 const proof=OHLCV.fingerprint(rows,{symbol:p.symbol,provider:p.provider,tf:page.tf,asOf:p.end});
 if(proof.status!=='available'||proof.window.from!==page.from||proof.window.to!==page.to)throw Error('OHLCV non conforme : '+page.tf);
 return proof.sha256;
}
function receiptsRepository(sql){
 if(!sql)throw Error('PostgreSQL requis pour la recherche 90 jours.');
 return {
  async init(){await sql`create table if not exists research_archive_pages(job_id text not null,page_no integer not null,sha256 text not null,primary key(job_id,page_no))`;},
  async list(id){const rows=await sql`select page_no,sha256 from research_archive_pages where job_id=${id} order by page_no`;return new Map(rows.map(r=>[r.page_no,r.sha256]));},
  async save(id,index,hash){await sql`insert into research_archive_pages(job_id,page_no,sha256) values(${id},${index},${hash}) on conflict do nothing`;
   const r=await sql`select sha256 from research_archive_pages where job_id=${id} and page_no=${index}`;
   if(r[0]?.sha256!==hash)throw Error('Empreinte du segment déjà attesté différente.');}
 };
}
async function archivePage(repo,p,page){
 const rows=await repo.read(p.symbol,page.tf,p.provider,{limite:page.count+1,jusqua:page.to-TF_MS[page.tf]});
 return rows.filter(b=>b.t>=page.from&&b.t<page.to);
}
function verifyJob(job,owner,symbol){
 if(job?.queue!=='research-history'||job.job_type!==VERSION||job.payload?.owner!==owner||job.payload?.symbol!==symbol)
  throw Error('Recherche 90 jours introuvable dans ce périmètre.');
 const p=plan(symbol,job.payload.end);
 if(job.payload.version!==VERSION)throw Error('Version de synchronisation incompatible.');
 return p;
}
// Only repair actual omissions with a second exact provider-native request.
// Never aggregate, synthesize, interpolate, or substitute a different source.
async function fetchCompletePage(history,p,page){
 const step=TF_MS[page.tf],query={symbol:p.symbol,provider:p.provider,tf:page.tf};
 const get=async(from,to)=>{
  try{return await history.telechargerSegment({...query,from,to});}
  catch{throw Error('Fournisseur : téléchargement exact temporairement indisponible ('+page.tf+').');}
 };
 const byTime=new Map();
 const ingest=(rows,from,to)=>{
  if(!Array.isArray(rows)||rows.some((b,i)=>b?.provider!=='deriv'||!Number.isSafeInteger(b.t)||b.t%step!==0||
    b.t<from||b.t+step>to||byTime.has(b.t)||(i&&rows[i-1].t>=b.t)))throw Error('OHLCV non conforme : '+page.tf);
  if(rows.length&&OHLCV.fingerprint(rows,{...query,asOf:p.end}).status!=='available')throw Error('OHLCV non conforme : '+page.tf);
  for(const b of rows)byTime.set(b.t,b);
 };
 ingest(await get(page.from,page.to),page.from,page.to);
 const missing=()=>{const slots=[];for(let t=page.from;t<page.to;t+=step)if(!byTime.has(t))slots.push(t);return slots;};
 const firstMissing=missing();
 // At most eight genuinely missing slots per page, grouped into exact ranges.
 // A larger missing range is not silently accepted as a session closure.
 if(firstMissing.length&&firstMissing.length<=8){
  const runs=[];
  for(const t of firstMissing){const last=runs.at(-1);if(last?.to===t)last.to=t+step;else runs.push({from:t,to:t+step});}
  for(const run of runs)ingest(await get(run.from,run.to),run.from,run.to);
 }
 const gaps=missing();
 if(gaps.length)throw Object.assign(Error('Segment incomplet '+page.tf+' : '+gaps.length+' bougie(s) absente(s), UTC '+gaps.slice(0,3).map(t=>new Date(t).toISOString()).join(', ')+'.'),{code:'ARCHIVE_GAP'});
 const rows=[...byTime.values()].sort((a,b)=>a.t-b.t);checkPage(rows,p,page);return rows;
}
async function run({job,repo,receipts,history}){
 const p=verifyJob(job,job.payload.owner,job.payload.symbol);
 await repo.init();await receipts.init();
 const completed=await receipts.list(job.id),gaps=[];
 for(const page of p.pages){
  const saved=completed.get(page.index);
  if(saved){
   if(checkPage(await archivePage(repo,p,page),p,page)!==saved)throw Error('Archive vérifiée modifiée : '+page.tf);
   continue;
  }
  let rows;
  try{rows=await fetchCompletePage(history,p,page);}
  catch(e){
   // Continue verifying other segments, but no completed job/proof while
   // even one omission remains. Cap unresolved pages per attempt.
   if(e.code!=='ARCHIVE_GAP')throw e;
   gaps.push(e.message);if(gaps.length>=8)break;continue;
  }
  const hash=checkPage(rows,p,page);
  const written=await repo.write(p.symbol,page.tf,p.provider,rows,p.end,{preserveRevisions:true});
  if(!written?.ok||checkPage(await archivePage(repo,p,page),p,page)!==hash)throw Error('Parité PostgreSQL refusée : '+page.tf);
  await receipts.save(job.id,page.index,hash);
 }
 if(gaps.length)throw Error(gaps[0]+' '+gaps.length+' segment(s) incomplet(s). Aucun rejeu 90 jours autorisé.');
 return {ok:true,version:VERSION,end:p.end,start:p.start,obtenues:N,jours:90,pgSynced:true,segments:p.pages.length,publicationAutorisee:false};
}
async function readFrozen({job,owner,symbol,repo,receipts}){
 const p=verifyJob(job,owner,symbol);
 if(job.status!=='completed'||job.result?.ok!==true)throw Error('Synchronisation 90 jours non terminée.');
 await repo.init();await receipts.init();
 const proof=await receipts.list(job.id);
 if(proof.size!==p.pages.length)throw Error('Segments attestés incomplets.');
 const series={M5:[],M15:[],H1:[],H4:[]};
 const names={'5m':'M5','15m':'M15','1h':'H1','4h':'H4'};
 for(const page of p.pages){
  const rows=await archivePage(repo,p,page);
  if(checkPage(rows,p,page)!==proof.get(page.index))throw Error('Archive attestée modifiée : '+page.tf);
  // Avoid array spread limits; each page is at most 1000 rows.
  series[names[page.tf]].push(...rows);
 }
 series.fenetre=series.M5.slice(-N);
 return {series,asOf:p.end,requestedByUnit:{M5:COUNTS['5m'],M15:COUNTS['15m'],H1:COUNTS['1h'],H4:COUNTS['4h']},manifestHash:digest([...proof.entries()])};
}
// An incomplete job may support a separate exploratory replay on the latest
// fully attested common suffix. Never splice across a missing page.
function suffixPlan(p,proof){
 const warm={'5m':90,'15m':100,'1h':100,'4h':100};
 const starts={};const used=[];
 for(const tf of Object.keys(COUNTS)){
  const pages=p.pages.filter(x=>x.tf===tf);let from=p.end;
  for(const page of pages.slice().reverse()){
   if(page.to!==from||!proof.has(page.index))break;
   from=page.from;used.push(page);
  }
  starts[tf]=from;
 }
 const h4=TF_MS['4h'],step=TF_MS['5m'];
 const start=Math.ceil(Math.max(p.start,...Object.entries(starts).map(([tf,from])=>from+warm[tf]*TF_MS[tf]))/h4)*h4;
 const n=(p.end-start)/step;
 if(n<TRAIN+2*TEST||n>=N)return null;
 const pages=used.filter(page=>page.to>start-warm[page.tf]*TF_MS[page.tf]).sort((a,b)=>a.index-b.index);
 return {start,end:p.end,n,days:n*step/86400000,maxFolds:Math.floor((n-TRAIN)/TEST),pages,warm};
}
function partialScope(job,p,proof){
 if(job.status!=='failed'||!String(job.last_error||'').startsWith('Segment incomplet '))return null;
 return suffixPlan(p,proof);
}
async function readContinuousSuffix({job,owner,symbol,repo,receipts}){
 const p=verifyJob(job,owner,symbol);
 await repo.init();await receipts.init();
 const proof=await receipts.list(job.id),suffix=partialScope(job,p,proof);
 if(!suffix)throw Error('Aucune période continue attestée suffisante pour 30 j / 7 j (deux validations).');
 const series={M5:[],M15:[],H1:[],H4:[]},names={'5m':'M5','15m':'M15','1h':'H1','4h':'H4'};
 for(const page of suffix.pages){
  const rows=await archivePage(repo,p,page);
  if(checkPage(rows,p,page)!==proof.get(page.index))throw Error('Archive attestée modifiée : '+page.tf);
  series[names[page.tf]].push(...rows.filter(b=>b.t>=suffix.start-suffix.warm[page.tf]*TF_MS[page.tf]));
 }
 for(const [tf,k] of Object.entries(names)){
  const expected=(suffix.end-suffix.start)/TF_MS[tf]+suffix.warm[tf];
  if(series[k].length!==expected||series[k].some((b,i)=>b.t!==suffix.start-suffix.warm[tf]*TF_MS[tf]+i*TF_MS[tf]))
   throw Error('Suffixe MTF incomplet : '+tf);
 }
 series.fenetre=series.M5.slice(-suffix.n);
 return {series,asOf:p.end,requestedByUnit:{M5:COUNTS['5m'],M15:COUNTS['15m'],H1:COUNTS['1h'],H4:COUNTS['4h']},
  manifestHash:digest(suffix.pages.map(page=>[page.index,proof.get(page.index)])),
  partial:{requestedStart:p.start,start:suffix.start,end:p.end,count:suffix.n,days:suffix.days,maxFolds:suffix.maxFolds,
   excludedBefore:{from:p.start,to:suffix.start},unattestedPages:p.pages.filter(page=>!proof.has(page.index)).map(({index,tf,from,to})=>({index,tf,from,to}))}};
}
module.exports={COUNTS,N,TRAIN,TEST,VERSION,scope,plan,makePlan,key,checkPage,receiptsRepository,verifyJob,fetchCompletePage,run,readFrozen,partialScope,readContinuousSuffix};
