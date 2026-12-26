'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const postgres=require('postgres');
const Proofs=require('../data-engine/research-proofs');
const url=process.env.TEST_DATABASE_URL||'';
test('research proofs survive reconnect, isolate account and preserve both modes in PostgreSQL',{skip:!url},async()=>{
 const target=new URL(url);
 assert.ok(['localhost','127.0.0.1','[::1]'].includes(target.hostname)&&target.username==='5trade_ci'&&target.pathname==='/5trade_test','disposable PostgreSQL required');
 const owner='proof-ci-'+process.pid+'-'+Date.now(),ficheId='fiche-'+owner;
 const common={success:true,publicationAutorisee:false,evidence:{ficheId,publicationAutorisee:false},instrument:{symbol:'CI',provider:'fixture',timeframe:'5m'},data:{count:800,sha256:'a'.repeat(64)},candidates:[{id:ficheId,version:'1.0.0'}],folds:[]};
 const P=require('../data-engine/specialist-history-proof'),units=require('../engine/supply-demand-walk-forward').units;
 const {TF_MS}=require('../core/timeframes'),asOf=TF_MS['4h']*100;
 const series=Object.fromEntries(Object.entries(units).map(([k,tf])=>[k,Array.from({length:30},(_,i)=>({t:asOf-(30-i)*TF_MS[tf],o:100,h:102,l:98,c:101,closed:true,provider:'fixture'}))]));
 series.fenetre=series.M5.slice(-20);
 const history=P.build({series,units,symbol:'CI',provider:'fixture',source:'archive',requested:20,requestedByUnit:{M5:30,H4:30,H1:30,M15:30},asOf});
 const variant={...common,mode:'variante_recherche',data:history.data,dataMtf:history.dataMtf,evidence:{...common.evidence,ohlcvManifest:history.ohlcvManifest}};
 const exact={...common,mode:'fiche_exacte_recherche',dataMtf:[],independentValidationProven:false,selectionAppliedToLive:false,fees:{spread:1},replayCoverage:{pas:1}};
 const sql=postgres(url,{max:2,onnotice:()=>{}});
 let reopened;
 try{
  const store=Proofs.repository(sql);
  await store.init();await store.init();
  const a=await store.save(owner,variant);
  const b=await Promise.all([store.saveExact(owner,exact),store.saveExact(owner,exact)]);
  assert.equal(b[0].id,b[1].id);
  assert.notEqual(a.id,b[0].id);
  reopened=postgres(url,{max:1,onnotice:()=>{}});
  const read=Proofs.repository(reopened);
  const rows=await read.list(owner,ficheId);
  assert.equal(rows.length,2);
  const storedVariant=rows.find(x=>x.id===a.id).payload;
  assert.equal(storedVariant.mode,'variante_recherche');
  assert.deepEqual(storedVariant.data,history.data);assert.deepEqual(storedVariant.dataMtf,history.dataMtf);
  assert.deepEqual(storedVariant.evidence.ohlcvManifest,history.ohlcvManifest);
  const persisted=rows.find(x=>x.id===b[0].id).payload;
  assert.equal(persisted.mode,'fiche_exacte_recherche');
  assert.deepEqual(persisted.fees,exact.fees);
  assert.equal(persisted.publicationAutorisee,false);
  assert.equal((await read.list(owner+'-other',ficheId)).length,0);
  assert.equal((await read.list(owner,ficheId+'-other')).length,0);
  await assert.rejects(store.saveExact(owner,{...exact,publicationAutorisee:true}));
  assert.equal((await read.list(owner,ficheId)).length,2);
 }finally{
  if(reopened)await reopened.end({timeout:5});
  try{await sql`delete from research_proofs where owner=${owner}`;await sql`delete from exact_fiche_research_proofs where owner=${owner}`;}
  finally{await sql.end({timeout:5});}
 }
});
