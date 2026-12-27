'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const D=require('../data-engine/specialist-archive-90d');
const {TF_MS}=require('../core/timeframes');
const now=Date.UTC(2026,11,27,13,19);
const p=D.makePlan('R_75',now);
function fixture(){
 const tables=new Map(),saved=new Map(),calls=[];
 const repo={init:async()=>{},write:async(symbol,tf,provider,rows)=>{let x=tables.get(tf);if(!x)tables.set(tf,x=new Map());for(const r of rows)if(!x.has(r.t))x.set(r.t,r);return {ok:true};},
  read:async(symbol,tf,provider,{limite,jusqua})=>[...(tables.get(tf)||new Map()).values()].filter(r=>r.t<=jusqua).sort((a,b)=>a.t-b.t).slice(-limite)};
 const receipts={init:async()=>{},list:async()=>new Map(saved),save:async(id,index,hash)=>saved.set(index,hash)};
 const history={telechargerSegment:async({symbol,tf,provider,from,to})=>{
  calls.push({tf,from,to});let rows=[];for(let t=from;t<to;t+=TF_MS[tf])rows.push({t,o:100,h:101,l:99,c:100,v:0,provider,closed:true});return rows;
 }};
 const job={id:'job_'+ 'a'.repeat(32),queue:'research-history',job_type:D.VERSION,status:'running',payload:{owner:'rene',version:D.VERSION,symbol:p.symbol,end:p.end}};
 return {repo,receipts,history,job,tables,saved,calls};
}
test('90-day replay plan frozen on H4 boundary; all native pages exact and include warm-up',()=>{
 assert.equal(p.end,Date.UTC(2026,11,27,12));assert.equal(p.end-p.start,90*86400000);
 assert.equal(p.pages.length,40);
 for(const [tf,n] of Object.entries(D.COUNTS)){
  const pages=p.pages.filter(x=>x.tf===tf);
  assert.equal(pages.reduce((a,b)=>a+b.count,0),n);assert.equal(pages.at(-1).to,p.end);
  assert(pages.every((x,i)=>x.count<=1000&&x.from%TF_MS[tf]===0&&(!i||x.from===pages[i-1].to)));
 }
 assert.equal(D.TRAIN*TF_MS['5m'],30*86400000);assert.equal(D.TEST*TF_MS['5m'],7*86400000);
 assert.equal(Math.floor((D.N-D.TRAIN)/D.TEST),8);
 assert.notEqual(D.key('rene',p),D.key('autre',p));
 assert.throws(()=>D.makePlan('frxEURUSD',now),/Périmètre/);
});
test('interruption checkpoints verified pages, resumes without downloading them again, freezes exact replay and rejects other owners',async()=>{
 const f=fixture(),orig=f.history.telechargerSegment;
 let n=0;f.history.telechargerSegment=async arg=>{if(++n===3)throw Error('temporary');return orig(arg);};
 await assert.rejects(D.run(f),/temporairement/);
 assert.equal(f.saved.size,2);
 f.history.telechargerSegment=orig;
 const result=await D.run(f);
 assert.equal(f.calls.length,40);assert.equal(f.saved.size,40);assert.equal(result.obtenues,25920);
 assert.equal(result.publicationAutorisee,false);
 await assert.rejects(D.readFrozen({...f,owner:'rene',symbol:'R_75'}),/non terminée/);
 f.job.status='completed';f.job.result=result;
 await assert.rejects(D.readFrozen({...f,owner:'other',symbol:'R_75'}),/introuvable/);
 await assert.rejects(D.readFrozen({...f,owner:'rene',symbol:'R_50'}),/introuvable/);
 const frozen=await D.readFrozen({...f,owner:'rene',symbol:'R_75'});
 assert.deepEqual(Object.fromEntries(Object.entries(frozen.series).map(([k,v])=>[k,v.length])),{M5:26010,M15:8740,H1:2260,H4:640,fenetre:25920});
 assert.equal(frozen.series.fenetre[0].t,p.start);assert.equal(frozen.series.fenetre.at(-1).t+TF_MS['5m'],p.end);
 assert.match(frozen.manifestHash,/^[a-f0-9]{64}$/);
 const first=f.tables.get('5m').values().next().value;first.c=100.5;
 await assert.rejects(D.readFrozen({...f,owner:'rene',symbol:'R_75'}),/modifiée/);
});
test('no checkpoint for incomplete provider page or conflicting existing archive',async()=>{
 const f=fixture(),orig=f.history.telechargerSegment;
 f.history.telechargerSegment=async args=>(await orig(args)).slice(1);
 await assert.rejects(D.run(f),/incomplet/);assert.equal(f.saved.size,0);assert.equal(f.tables.size,0);
 f.history.telechargerSegment=orig;
 const rows=await orig({symbol:p.symbol,provider:'deriv',...p.pages[0]});
 rows[0].c=100.5;await f.repo.write(p.symbol,'5m','deriv',rows);
 await assert.rejects(D.run(f),/Parité PostgreSQL/);
 assert.equal(f.saved.size,0);
});
test('90-day specialist request cannot bypass the verified job and uses 30/7 schedule with exact PG arrays',async t=>{
 const f=fixture();f.job.result=await D.run(f);f.job.status='completed';
 const worker=require('../engine/walk-forward-worker');
 let called=null;t.mock.method(worker,'runIsolated',async(input,opts)=>{called={input,opts};return {ok:true,folds:[],candidates:[],publicationAutorisee:false};});
 const routes=new Map(),doc={id:'fixture',title:'Supply/Demand Deriv Indices H4-M5',content:'H4 · H1 · M15 · M5 · ATR · RBR DBR DBD RBD'};
 require('../routes/supply-demand-research')({get:(p,m,h)=>routes.set(p,h),post:(p,m,h)=>routes.set(p,h)},{requireAuth(){},Market:{},listStrategies:async()=>[doc],actifs:()=>[{symbol:'R_75',provider:'deriv'}],feeConfig:()=>({parSymbole:{R_75:{spread:.2,commissionPct:0,glissement:.05}}}),loadArchive:()=>f.repo,loadReceipts:()=>f.receipts,getResearchQueue:()=>({describe:()=>({persistent:true}),get:async()=>f.job}),loadProofs:()=>null});
 const res={status(s){this.s=s;return this;},json(d){this.body=d;return this;}};
 const h=routes.get('/api/backtest/walk-forward/supply-demand'),body={symbol:'R_75',provider:'deriv',tf:'5m',source:'archive',strategyId:doc.id,bougies:25920};
 await h({body,session:{username:'rene'}},res);assert.equal(res.s,422);assert.equal(called,null);
 await h({body:{...body,archiveJobId:f.job.id},session:{username:'rene'}},res);
 assert.equal(res.s,200,res.body.error);assert.equal(called.input.train,8640);assert.equal(called.input.test,2016);assert.equal(called.input.maxFolds,8);
 assert.equal(called.opts.budget,worker.EXPERIMENTAL_BUDGET);assert.equal(res.body.publicationAutorisee,false);
 assert.equal(res.body.evidence.archiveProof.id,f.job.id);assert.equal(res.body.data.count,25920);
});

test('90-day isolated real research worker keeps 8 full 30/7 windows, no fake qualification on a flat technical fixture', {timeout:120000}, async()=>{
 const f=fixture();f.job.result=await D.run(f);f.job.status='completed';
 const {series}=await D.readFrozen({...f,owner:'rene',symbol:'R_75'});
 const W=require('../engine/walk-forward-worker'),SD=require('../engine/supply-demand-walk-forward');
 const doc={id:'technical-fixture',title:'Supply/Demand Deriv Indices H4-M5',content:'H4 · H1 · M15 · M5 · ATR · RBR DBR DBD RBD'};
 const r=await W.runIsolated({kind:'supply-demand',series,symbol:'R_75',doc,reglages:SD.preparer().reglages,
  fees:{parSymbole:{R_75:{spread:.2,commissionPct:0,glissement:.05}}},train:D.TRAIN,test:D.TEST,maxFolds:8},{budget:W.EXPERIMENTAL_BUDGET});
 assert.equal(r.ok,true);assert.equal(r.folds.length,8);assert.equal(r.trainingCriteria.minTrades,20);
 assert(r.folds.every(fold=>fold.training[0].integrity===true&&fold.training[0].coverage.unprocessed===0));
 assert.equal(r.outOfSample.n,0);assert.equal(r.publicationAutorisee,false);
});

test('authenticated job endpoints expose only own scope and deduplicate queue preparation',async t=>{
 const DB=require('../core/db'),f=fixture(),routes=new Map(),owner='rene';
 t.mock.method(DB,'isPg',()=>true);let restarted=0;
 t.mock.method(DB,'client',()=>async(parts,...values)=>{if(parts.join('').includes('update background_jobs')){assert.deepEqual(values,[f.job.id,D.VERSION,owner]);f.job.status='pending';restarted++;}return [];});
 let enqueues=0;
 const queue={describe:()=>({persistent:true}),get:async(id)=>id===f.job.id?f.job:null,enqueue:async opts=>{
  enqueues++;assert.equal(opts.queue,'research-history');assert.equal(opts.payload.owner,owner);assert.equal(opts.idempotencyKey,D.key(owner,p));return {job:f.job};}};
 const doc={id:'fixture',title:'Supply/Demand Deriv Indices H4-M5',content:'H4 · H1 · M15 · M5 · ATR · RBR DBR DBD RBD'};
 require('../routes/research-archive-90d')({post:(p,m,h)=>routes.set(p,h),get:(p,m,h)=>routes.set(p,h)},{requireAuth(){},getQueue:()=>queue,listStrategies:async()=>[doc],clock:()=>now,active:()=>[{symbol:'R_75',provider:'deriv'}],receiptStore:()=>f.receipts});
 const post=routes.get('/api/market/archive/research-90d'),get=routes.get('/api/market/archive/research-90d/:id');
 const res={status(s){this.s=s;return this;},json(d){this.body=d;return this;}};
 const body={symbol:'R_75',provider:'deriv',tf:'5m',strategyId:doc.id};
 await post({body},res);assert.equal(res.s,401);assert.equal(enqueues,0);
 await post({body:{...body,symbol:'frxEURUSD'},session:{username:owner}},res);assert.equal(res.s,422);assert.equal(enqueues,0);
 await post({body,session:{username:owner}},res);assert.equal(res.s,202);assert.equal(enqueues,1);assert.equal(res.body.segmentsTotal,40);assert.equal(res.body.publicationAutorisee,false);
 await get({params:{id:f.job.id},session:{username:'other'}},res);assert.equal(res.s,404);
 await get({params:{id:f.job.id},session:{username:owner}},res);assert.equal(res.body.id,f.job.id);assert.equal(res.body.segmentsDone,0);assert.equal(res.body.status,'running');
 f.job.status='failed';await post({body,session:{username:owner}},res);assert.equal(res.s,202);assert.equal(restarted,1);assert.equal(res.body.status,'pending');assert.equal(res.body.id,f.job.id);
});

test('missing native candle is retried only at its exact UTC slot and no synthetic candle is created',async()=>{
 const f=fixture(),orig=f.history.telechargerSegment,page=p.pages[10],missing=page.from+64*TF_MS[page.tf];
 f.history.telechargerSegment=async args=>{
  const rows=await orig(args);
  return args.from===page.from&&args.to===page.to?rows.filter(r=>r.t!==missing):rows;
 };
 const repaired=await D.fetchCompletePage(f.history,p,page);
 assert.equal(repaired.length,page.count);assert.equal(repaired[64].t,missing);
 assert.equal(f.calls.length,2);assert.deepEqual(f.calls[1],{tf:page.tf,from:missing,to:missing+TF_MS[page.tf]});
});
test('one genuinely absent provider candle does not interrupt unrelated archive pages or authorize a replay',async()=>{
 const f=fixture(),orig=f.history.telechargerSegment,page=p.pages[10],missing=page.from+64*TF_MS[page.tf];
 f.history.telechargerSegment=async args=>(await orig(args)).filter(r=>r.t!==missing);
 await assert.rejects(D.run(f),err=>err.message.includes(new Date(missing).toISOString())&&err.message.includes('Aucun rejeu'));
 assert.equal(f.saved.size,39);assert.equal(f.saved.has(10),false);
 const prior=f.calls.length;
 await assert.rejects(D.run(f),/Aucun rejeu/);
 assert.equal(f.calls.length-prior,2);assert.equal(f.saved.size,39);
 f.history.telechargerSegment=orig;f.job.result=await D.run(f);f.job.status='completed';
 assert.equal(f.saved.size,40);assert.equal((await D.readFrozen({...f,owner:'rene',symbol:'R_75'})).series.fenetre.length,D.N);
});

test('failed archive permits only an explicitly scoped contiguous suffix with verified warmup, not the full 90 days',async()=>{
 const f=fixture(),orig=f.history.telechargerSegment,page=p.pages[10],missing=page.from+64*TF_MS[page.tf];
 f.history.telechargerSegment=async args=>(await orig(args)).filter(r=>r.t!==missing);
 await assert.rejects(D.run(f),/Aucun rejeu/);
 f.job.status='failed';f.job.last_error='Segment incomplet 5m : 1 bougie(s) absente(s).';
 const partial=D.partialScope(f.job,p,f.saved);
 assert(partial.n>=D.TRAIN+2*D.TEST&&partial.n<D.N);assert(partial.start>page.to);
 assert.equal(partial.maxFolds,Math.floor((partial.n-D.TRAIN)/D.TEST));
 await assert.rejects(D.readFrozen({...f,owner:'rene',symbol:'R_75'}),/non terminée/);
 await assert.rejects(D.readContinuousSuffix({...f,owner:'other',symbol:'R_75'}),/introuvable/);
 const frozen=await D.readContinuousSuffix({...f,owner:'rene',symbol:'R_75'});
 assert.equal(frozen.series.fenetre.length,partial.n);
 assert.equal(frozen.series.M5.length,partial.n+90);
 assert.equal(frozen.series.H4.length,partial.n/48+100);
 assert.equal(frozen.partial.unattestedPages.length,1);
 assert.equal(frozen.partial.unattestedPages[0].index,10);
 assert.equal(frozen.series.M5.some(x=>x.t===missing),false);
 assert.equal(frozen.series.fenetre.at(-1).t+TF_MS['5m'],p.end);
 f.job.last_error='Contrôle technique ou stockage indisponible.';
 assert.equal(D.partialScope(f.job,p,f.saved),null);
 f.job.last_error='Segment incomplet 5m';
 const first=f.tables.get('5m').get(frozen.series.M5[0].t);first.c=100.5;
 await assert.rejects(D.readContinuousSuffix({...f,owner:'rene',symbol:'R_75'}),/modifiée/);
});
test('missing later HTF page or failed storage cannot be replaced with earlier data',()=>{
 const proof=new Map(p.pages.map(x=>[x.index,'receipt']));
 const job={status:'failed',last_error:'Segment incomplet 4h'};
 proof.delete(p.pages.at(-1).index);
 assert.equal(D.partialScope(job,p,proof),null);
});

test('partial replay is separately requested, runs real isolated engine with original thresholds and remains research only',{timeout:120000},async t=>{
 const f=fixture(),orig=f.history.telechargerSegment,missing=p.pages[10].from+64*TF_MS['5m'];
 f.history.telechargerSegment=async args=>(await orig(args)).filter(r=>r.t!==missing);
 await assert.rejects(D.run(f),/Aucun rejeu/);
 f.job.status='failed';f.job.last_error='Segment incomplet 5m';
 const routes=new Map(),doc={id:'fixture',title:'Supply/Demand Deriv Indices H4-M5',content:'H4 · H1 · M15 · M5 · ATR · RBR DBR DBD RBD'};
 require('../routes/supply-demand-research')({get:(p,m,h)=>routes.set(p,h),post:(p,m,h)=>routes.set(p,h)},{requireAuth(){},Market:{},listStrategies:async()=>[doc],actifs:()=>[{symbol:'R_75',provider:'deriv'}],feeConfig:()=>({parSymbole:{R_75:{spread:.2,commissionPct:0,glissement:.05}}}),loadArchive:()=>f.repo,loadReceipts:()=>f.receipts,getResearchQueue:()=>({describe:()=>({persistent:true}),get:async()=>f.job}),loadProofs:()=>null});
 const res={status(s){this.s=s;return this;},json(d){this.body=d;return this;}};
 const h=routes.get('/api/backtest/walk-forward/supply-demand'),body={symbol:'R_75',provider:'deriv',tf:'5m',source:'archive',strategyId:doc.id,bougies:25920,archiveJobId:f.job.id};
 await h({body,session:{username:'rene'}},res);assert.equal(res.s,422);
 await h({body:{...body,continuousResearch:true},session:{username:'rene'}},res);
 assert.equal(res.s,200,res.body.error);
 assert.equal(res.body.evidence.archiveProof.scope,'suffixe_continu_recherche');
 assert.equal(res.body.evidence.train,D.TRAIN);assert.equal(res.body.evidence.test,D.TEST);
 assert.equal(res.body.folds.length,res.body.evidence.archiveProof.partial.maxFolds);
 assert.equal(res.body.trainingCriteria.minTrades,20);
 assert(res.body.folds.every(fold=>fold.training[0].integrity===true&&fold.training[0].coverage.unprocessed===0));
 assert.equal(res.body.data.requested,25920);assert.equal(res.body.data.requestedComplete,false);
 assert.equal(res.body.data.continuity,true);assert.equal(res.body.outOfSample.n,0);
 assert.equal(res.body.publicationAutorisee,false);
});
