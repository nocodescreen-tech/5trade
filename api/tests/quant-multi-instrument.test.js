'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../../frontend/src/pages/quant-lab-page.js'),'utf8');
const ctx={URLSearchParams};
vm.runInNewContext(source.replace('  function QuantLabPage({ api }) {','  global.testBatch={batchCatalogue,runInstrumentBatch};\n  function QuantLabPage({ api }) {'),ctx);
const {runInstrumentBatch,batchCatalogue}=ctx.testBatch;
const instruments=[{symbol:'R_75',provider:'deriv'},{symbol:'BTCUSDT',provider:'binance'},{symbol:'R_50',provider:'deriv'},{symbol:'R_25',provider:'deriv'}];
const json=(d,ok=true)=>({ok,status:ok?200:422,json:async()=>d});
test('catalogue preserves provider identity and removes duplicates/unsupported feeds',()=>{
 const rows=batchCatalogue([...instruments,{...instruments[0]},{symbol:'BTCUSDT',provider:'deriv'},{symbol:'OTHER',provider:'twelvedata'}]);
 assert.equal(rows.length,5);
 assert.equal(rows.filter(x=>x.symbol==='BTCUSDT').length,2);
});
test('multi-instrument run checks eligibility/fees, syncs and replays sequentially, keeps per-market failures',async()=>{
 const calls=[],updates=[];let pending=0,max=0;
 const api=async(p,opts)=>{
  pending++;max=Math.max(max,pending);
  try{
   const b=opts?.body?JSON.parse(opts.body):Object.fromEntries(new URLSearchParams(p.split('?')[1]));
   calls.push({p,b});
   await new Promise(r=>setImmediate(r));
   if(p.includes('/candidates')){
    if(b.symbol==='BTCUSDT')return json({candidats:[{id:'s',eligible:false,motif:'Marché incompatible'}]});
    if(b.symbol==='R_50')return json({candidats:[{id:'s',eligible:true}],blocage:{message:'Frais requis'}});
    return json({candidats:[{id:'s',eligible:true,supplyDemand:b.symbol==='R_75'}]});
   }
   if(p.includes('/archive/sync'))return json({success:true});
   if(b.symbol==='R_25')return json({success:false,error:'Archive indisponible'},false);
   return json({success:true,instrument:{symbol:b.symbol,provider:b.provider,timeframe:b.tf},outOfSample:{n:20},publicationAutorisee:false});
  }finally{pending--;}
 };
 const rows=await runInstrumentBatch(api,{instruments,strategyId:'s',tf:'5m',source:'archive',count:2400,sync:true},r=>updates.push(r));
 assert.equal(max,1);
 assert.deepEqual(Array.from(rows,x=>x.status),['done','blocked','blocked','error']);
 assert.equal(rows[1].reason,'Marché incompatible');assert.equal(rows[2].reason,'Frais requis');
 assert.equal(rows[3].reason,'Archive indisponible');
 assert.equal(calls.filter(x=>x.p.includes('/archive/sync')).length,2);
 assert.ok(calls.some(x=>x.p==='/backtest/walk-forward/supply-demand'&&x.b.strategyId==='s'));
 assert.ok(calls.some(x=>x.p==='/backtest/walk-forward'&&x.b.symbol==='R_25'));
 assert.equal(rows[0].report.publicationAutorisee,false);
 assert.equal(updates.length,8);
});
test('wrong result identity is never accepted and duplicate selection rejected',async()=>{
 const api=async p=>p.includes('/candidates')?json({candidats:[{id:'s',eligible:true}]}):json({instrument:{symbol:'other',provider:'deriv',timeframe:'5m'}});
 const rows=await runInstrumentBatch(api,{instruments:[instruments[0]],strategyId:'s',tf:'5m',source:'live',count:2400,sync:false});
 assert.equal(rows[0].status,'error');
 assert.match(rows[0].reason,/Identité/);
 await assert.rejects(runInstrumentBatch(api,{instruments:[instruments[0],instruments[0]],strategyId:'s'}),/Sélection invalide/);
});
test('specialist research pins the selected source and rejects mismatched mode, publication or fingerprint',async()=>{
 const fingerprint='a'.repeat(64),endpoint='/backtest/walk-forward/sr-retest';
 let mismatch={},callCount=0;
 const api=async(p,opts)=>{
  if(p.includes('/candidates'))return json({candidats:[{id:'s',eligible:true,srRetest:true,liaison:{endpoint,ficheSha256:fingerprint}}]});
  callCount++;
  assert.equal(p,endpoint);
  const b=JSON.parse(opts.body);
  assert.equal(b.ficheSha256,fingerprint);
  return json({instrument:{symbol:b.symbol,provider:b.provider,timeframe:b.tf},mode:'variante_recherche',
    publicationAutorisee:false,evidence:{ficheHash:fingerprint},...mismatch});
 };
 const run=()=>runInstrumentBatch(api,{instruments:[instruments[0]],strategyId:'s',tf:'5m',source:'live',count:2400,sync:false});
 assert.equal((await run())[0].status,'done');
 for(const invalid of [{mode:'fiche_exacte_recherche'},{publicationAutorisee:true},{evidence:{ficheHash:'old'}}]){
  mismatch=invalid;
  const result=(await run())[0];
  assert.equal(result.status,'error');
  assert.match(result.reason,/Preuve incohérente/);
 }
 assert.equal(callCount,4);
});
