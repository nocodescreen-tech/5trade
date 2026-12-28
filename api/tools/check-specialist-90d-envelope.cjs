'use strict';
// Reproducible *synthetic* resource proof, no network/DB/broker. This must
// pass under the Hostless cgroup ceiling before considering a future feature.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs');
const {performance}=require('node:perf_hooks');
const {runIsolated,EXPERIMENTAL_BUDGET}=require('../engine/walk-forward-worker');
const W=require('../engine/supply-demand-walk-forward'),SR=require('../engine/sr-retest-research'),S=require('../engine/supply-demand-research');
const selectedKind=process.argv[2],sourceV1=selectedKind==='supply-demand-v1',kind=sourceV1?'supply-demand':selectedKind,mode=process.argv[3];
assert.ok(['supply-demand','sr-retest'].includes(kind));
assert.ok(['--require-cgroup','--local','--require-cgroup-10k','--local-10k'].includes(mode));
const tenK=mode.endsWith('-10k'),requireCgroup=mode.startsWith('--require-cgroup');
const MB=1024*1024,n=tenK?10000:25920,step=S.UT.M5,end=1800000000000;
const alignedEnd=Math.floor(end/S.UT.H4)*S.UT.H4,allCount=Math.ceil((n+5000)/48)*48;
// All HTF bars aggregate the same deterministic M5 prices. No claim of real
// provider history or profitability. Full source inputs and folds are frozen.
const all=Array.from({length:allCount},(_,i)=>{
 const t=alignedEnd-(allCount-i)*step,p=200+Math.sin(i/53)*4+Math.sin(i/19)*1.8+Math.sin(i/420)*7+Math.sin(i/2700)*10;
 const o=p+.08*Math.sin(i/7),c=p+.11*Math.cos(i/5);
 return {t,o,c,h:Math.max(o,c)+.15+.03*Math.sin(i/13),l:Math.min(o,c)-.15-.03*Math.cos(i/17),closed:true,provider:'deriv',v:0};
});
const series={M5:all.slice(-(n+90))};series.fenetre=series.M5.slice(-n);
for(const k of ['H4','H1','M15']){
 const factor=S.UT[k]/step,rows=[];
 for(let i=0;i<all.length;i+=factor){const b=all.slice(i,i+factor);rows.push({t:b[0].t,o:b[0].o,h:Math.max(...b.map(x=>x.h)),l:Math.min(...b.map(x=>x.l)),c:b.at(-1).c,closed:true,provider:'deriv',v:0});}
 series[k]=rows.slice(-(Math.ceil(n/factor)+100));
}
const train=sourceV1&&!tenK?8640:Math.floor(n*.4),test=sourceV1&&!tenK?2016:Math.floor(n*.15),maxFolds=Math.min(20,Math.floor((n-train)/test));
assert.deepEqual([train,test,maxFolds],tenK?[4000,1500,4]:sourceV1?[8640,2016,8]:[10368,3888,4]);
const doc=sourceV1?{id:'bench',title:'Supply & Demand MTF V1.0',content:fs.readFileSync(require('node:path').join(__dirname,'../tests/fixtures/supply-demand-mtf-v1.md'),'utf8')}:{id:'bench',title:'Synthetic benchmark only',content:'Synthetic fixture, no strategy claim'},fees={parSymbole:{R_75:{spread:.2,commissionPct:0,glissement:.05}}};
const reglages=kind==='sr-retest'?{params:SR.PREFS,sorties:SR.PREFS.sorties}:W.preparer(undefined,sourceV1?doc:undefined).reglages;
// Full JSON output snapshots measured on the unchanged worker at base
// 66d9ba6c, before resource-only changes, not an expected performance claim.
const expected=sourceV1&&!tenK?'7e59c5eafb745c8cf80a6f678dbd46bcfc09e2ad3a04201397a4e850f404313c':(tenK?{'supply-demand':'dd36ee19ac689aa184bdb0df13ba40bbf59c328ddf94cfb5e92d498f0e529a26',
 'sr-retest':'f202e50365329e8561dc7b2e8d19047f1338a3a0a22881836bd8ef2c2824f696'}:
 {'supply-demand':'ad8cdb74defbc88d53cc7156b932665ed24a76c4bc8bce2098b76b62710e2a33',
 'sr-retest':'fcc03f6d2888180e257a0cef67a829768c342a9463bc4a5143b8ec5545f7cea8'})[kind];
const read=p=>{try{return fs.readFileSync(p,'utf8').trim();}catch{return null;}};
const cgroupPath='/sys/fs/cgroup/';
const numeric=v=>v===null||!Number.isFinite(Number(v))?null:Number(v);
const memoryLimit=()=>numeric(read(cgroupPath+'memory.max')||read(cgroupPath+'memory/memory.limit_in_bytes'));
const memoryPeak=()=>numeric(read(cgroupPath+'memory.peak')||read(cgroupPath+'memory/memory.max_usage_in_bytes'));
function cpuLimit(){
 const v2=read(cgroupPath+'cpu.max');
 if(v2){const [q,p]=v2.split(/\s+/).map(Number);return q/p;}
 const q=numeric(read(cgroupPath+'cpu/cpu.cfs_quota_us')),p=numeric(read(cgroupPath+'cpu/cpu.cfs_period_us'));
 return q===null||p===null||p===0?null:q/p;
}
if(requireCgroup){
 assert.equal(memoryLimit(),384*MB,'CI must enforce exact 384 MiB memory ceiling');
 assert.equal(cpuLimit(),.25,'CI must enforce exact 0.25 CPU quota');
}
const reserve=Buffer.alloc(tenK?0:100*MB,1); // explicit >=100 MiB committed overhead for 90d
let peakRss=process.memoryUsage().rss,maxLag=0,beats=0,last=performance.now();
const initialRss=peakRss,timer=setInterval(()=>{const now=performance.now();maxLag=Math.max(maxLag,now-last-25);last=now;beats++;if(reserve.length)reserve[beats%reserve.length]^=1;peakRss=Math.max(peakRss,process.memoryUsage().rss);},25);
const start=performance.now(),cpu=process.cpuUsage(),input={kind,series,symbol:'R_75',doc,reglages,fees,train,test,maxFolds};
(async()=>{
 try{
  const pending=runIsolated(input,tenK?{}:{budget:EXPERIMENTAL_BUDGET});
  // No concurrent worker can be added during this opt-in experimental task.
  // Ordinary research and the scanner do not select the budget.
  if(!tenK){
   await assert.rejects(runIsolated(input,{budget:EXPERIMENTAL_BUDGET}),/exclusif/);
   await assert.rejects(runIsolated(input),/exclusif/);
  }
  const result=await pending,usage=process.cpuUsage(cpu);
  // The new S/R stage map is strictly additive. Keep the exact original
  // full-result fingerprint over every pre-existing field, and independently
  // require the new stage counts to account for all legacy rejected closures.
  const legacy=structuredClone(result);
  if(kind==='supply-demand'&&!sourceV1){
   // v3 changes only a previously rejected nonpositive TP3 boundary. This
   // frozen benchmark has no such candidate. Restore *only* the versioned
   // identities after checking the new identities, so the original full
   // v2 digest still guards every decision, reason, metric and fold.
   const previous=W.version(doc,reglages,'supply-demand-h4-h1-m15-m5-replay-v2');
   const current=W.version(doc,reglages,'supply-demand-h4-h1-m15-m5-replay-v3');
   const fingerprint=p=>crypto.createHash('sha256').update(JSON.stringify(p)).digest('hex');
   assert.notEqual(current.version,previous.version);
   assert.equal(legacy.candidates.length,1);
   assert.equal(legacy.candidates[0].version,current.version);
   assert.equal(legacy.candidates[0].sha256,fingerprint(current));
   legacy.candidates[0].version=previous.version;
   legacy.candidates[0].sha256=fingerprint(previous);
   for(const f of legacy.folds){
    for(const t of f.training){assert.equal(t.version,current.version);t.version=previous.version;}
    if(f.selected){assert.equal(f.selected.version,current.version);f.selected.version=previous.version;}
   }
  }
  if(kind==='sr-retest'){
   const diagnostics=legacy.folds.flatMap(f=>[...f.training.map(t=>t.diagnostic),f.diagnostic].filter(Boolean));
   for(const d of diagnostics){
    const stages=d.byStage||{};
    assert.ok(Object.keys(stages).length>0,'S/R stage evidence missing');
    assert.ok(Object.entries(stages).every(([k,v])=>k.startsWith('S/R')&&Number.isSafeInteger(v)&&v>0));
    assert.equal(Object.values(stages).reduce((a,b)=>a+b,0),Object.values(d.byReason||{}).reduce((a,b)=>a+b,0),'stage counts must cover every rejected close');
    delete d.byStage;
   }
  }
  const digest=crypto.createHash('sha256').update(JSON.stringify(legacy)).digest('hex');
  const fullDigest=crypto.createHash('sha256').update(JSON.stringify(result)).digest('hex');
  const wallMs=Math.round(performance.now()-start),cpuMs=Math.round((usage.user+usage.system)/1000);
  const rssMax=process.resourceUsage().maxRSS*1024,cgroupMax=memoryPeak();
  console.log(JSON.stringify({fixture:'synthetic-not-market',kind:selectedKind,n,train,test,maxFolds,scope:Object.fromEntries(Object.entries(series).map(([k,v])=>[k,v.length])),
   digest,expected,fullDigest,wallMs,cpuMs,initialRssBytes:initialRss,peakSampledRssBytes:peakRss,peakProcessRssBytes:rssMax,peakCgroupBytes:cgroupMax,
   cgroupLimitBytes:memoryLimit(),cpuQuota:cpuLimit(),heartbeat:beats,maxLagMs:Math.round(maxLag),overheadBytes:reserve.length,
   trainingIntegrity:result.folds.map(f=>f.training[0].integrity),oos:result.outOfSample.n,publication:result.publicationAutorisee}));
  if(!sourceV1||!tenK)assert.equal(digest,expected,'full original-field parity with unchanged baseline');
  if(kind==='supply-demand'&&!sourceV1)assert.equal(fullDigest,tenK?'eb37f443139e1229a7d49e6f094905bf40e7b4de7af7099399255b25a15b88d5':'bc82143dcfed974dd6357be07b1b2e04df32de5e1a3c9f302878de80a034c9d5','full v3 result including versioned identity');
  if(kind==='sr-retest')assert.equal(fullDigest,tenK?'ea9362554ebcafa1bc0c4e6d96927293897cb880694afd7a74e8409116f47cd4':'444d6a2b342fd41c2e47d393f20409118adac8c2c8b63627e64a2e166a80a442','full augmented result parity');
  assert.equal(result.ok,true);assert.equal(result.folds.length,sourceV1&&!tenK?8:4);
  assert.ok(result.folds.every(f=>f.training[0].integrity===true));
  assert.equal(result.publicationAutorisee,false);assert.equal(result.selectionAppliedToLive,false);
  assert.ok(beats>0&&maxLag<=500,'responsive event loop');
  assert.ok(wallMs<=90000,'at least 25% headroom on unchanged 120s timeout');
  assert.ok(Math.max(rssMax,peakRss)<=288*MB,'25% process RSS headroom at 384 MiB');
  if(requireCgroup)assert.ok(Number.isFinite(cgroupMax)&&cgroupMax>0&&cgroupMax<=288*MB,'25% actual cgroup memory headroom required');
 }finally{clearInterval(timer);}
})().catch(e=>{console.error(e);process.exitCode=1;});
