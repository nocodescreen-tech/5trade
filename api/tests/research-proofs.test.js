'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const P=require('../data-engine/research-proofs');
const report={success:true,mode:'variante_recherche',publicationAutorisee:false,evidence:{ficheId:'fixture',publicationAutorisee:false},instrument:{symbol:'R_75'},data:{count:800},candidates:[{id:'fixture',version:'v1'}],folds:[],dataMtf:[{},{},{},{}]};
test('research proofs are deterministic and never authorize publication',()=>{
 const a=P.prepare('owner',report);
 assert.equal(a.id,P.prepare('owner',structuredClone(report)).id);
 assert.notEqual(a.id,P.prepare('owner',{...report,data:{count:801}}).id);
 assert.equal(a.payload.publicationAutorisee,false);
 assert.throws(()=>P.prepare('owner',{...report,publicationAutorisee:true}));
 assert.throws(()=>P.prepare('',report));
});
test('repository scopes all reads and writes to authenticated owner',async()=>{
 const calls=[];
 const sql=async(strings,...args)=>{calls.push({query:strings.join('?'),args});return [];};
 sql.json=x=>x;
 const store=P.repository(sql);
 await store.init();await store.save('alice',report);await store.list('bob','fixture');
 const insert=calls.find(x=>x.query.includes('insert into'));
 const select=calls.find(x=>x.query.includes('select id'));
 assert.equal(insert.args[0],'alice');assert.equal(select.args[0],'bob');
 assert.equal(select.args[1],'fixture');
 assert.match(insert.query,/on conflict\(owner,id\) do nothing/);
 assert.match(select.query,/limit 20/);
});
test('proof listing takes identity from session, not request query',async()=>{
 const routes=new Map(),calls=[];
 require('../routes/supply-demand-research')({get:(p,m,f)=>routes.set(p,f),post:(p,m,f)=>routes.set(p,f)},{
  requireAuth(){},loadProofs:()=>({init:async()=>{},list:async(...a)=>{calls.push(a);return [];}})
 });
 const res={status(s){this.s=s;return this;},json(d){this.body=d;return this;}};
 const list=routes.get('/api/backtest/research-proofs');
 await list({query:{ficheId:'fixture',owner:'bob'}},res);
 assert.equal(res.s,401);assert.equal(calls.length,0);
 await list({session:{username:'alice'},query:{ficheId:'fixture',owner:'bob'}},res);
 assert.deepEqual(calls,[['alice','fixture']]);assert.equal(res.body.success,true);
});

test('exact fiche evidence has a separate immutable mode and cannot authorize publication',()=>{
 const exact={...report,mode:'fiche_exacte_recherche',data:{count:800,sha256:'a'.repeat(64)},dataMtf:[],selectionAppliedToLive:false,independentValidationProven:false};
 const p=P.prepareExact('owner',exact);
 assert.equal(p.payload.mode,'fiche_exacte_recherche');
 assert.equal(p.id,P.prepareExact('owner',structuredClone(exact)).id);
 assert.throws(()=>P.prepareExact('owner',{...exact,publicationAutorisee:true}));
 assert.throws(()=>P.prepareExact('owner',{...exact,selectionAppliedToLive:true}));
 assert.throws(()=>P.prepareExact('owner',{...exact,candidates:[{id:'other'}]}));
 assert.throws(()=>P.prepare('owner',exact));
});

test('research evidence preserves supplied coverage, repair and robustness metadata without granting publication',()=>{
 const enriched={...report,data:{count:800,requested:800,sha256:'a'.repeat(64),etatSynchronisation:'verifie',
  fermeturesConfirmees:[{from:1,to:2,provider:'deriv',source:'trading_times'}],trousReels:[],segmentsRepares:[{from:2,to:3,count:1}]},
  trainingCriteria:{minTrades:20},coverage:{test:200,folds:2},replayCoverage:{requested:800},
  fees:{parSymbole:{R_75:{spread:.8,commissionPct:0,glissement:.1}}},
  bootstrap:{ok:false,reason:'Échantillon insuffisant'},limite:'Recherche uniquement'};
 const variant=P.prepare('owner',enriched);
 for(const key of ['data','trainingCriteria','coverage','replayCoverage','fees','bootstrap','limite'])assert.deepEqual(variant.payload[key],enriched[key]);
 assert.equal(variant.payload.publicationAutorisee,false);
 const exact={...enriched,mode:'fiche_exacte_recherche',selectionAppliedToLive:false,independentValidationProven:false};
 const proof=P.prepareExact('owner',exact);
 for(const key of ['data','trainingCriteria','coverage','replayCoverage','fees','bootstrap','limite'])assert.deepEqual(proof.payload[key],exact[key]);
 assert.equal(proof.payload.publicationAutorisee,false);
 assert.notEqual(variant.id,proof.id);
});
