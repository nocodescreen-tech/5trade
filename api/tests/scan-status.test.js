'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),express=require('express');
const {createBackupScanRouter}=require('../routes/backup-scan');
const {lireEtatPlanificateur}=require('../../frontend/src/pages/strategy-research-panel');
test('GET scan keeps manual compatibility and requires authentication for scheduler receipt',async()=>{
 const app=express();
 app.use(createBackupScanRouter({
  scan:{dernierScan:(opt)=>opt?.automatique?{source:'planificateur',dernier:null}:{dernier:{tf:'5m'}}},
  requireAuth:(req,res,next)=>req.headers['x-local-fixture']==='1'?next():res.status(401).end()
 }));
 const server=app.listen(0,'127.0.0.1');
 try{
  await new Promise(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/api/scan';
  assert.equal((await fetch(url+'?source=automatique')).status,401);
  const opts={headers:{'x-local-fixture':'1'}};
  assert.deepEqual(await (await fetch(url,opts)).json(),{dernier:{tf:'5m'}});
  const auto=await fetch(url+'?source=automatique',opts);
  assert.equal(auto.headers.get('cache-control'),'no-store');
  assert.deepEqual(await auto.json(),{source:'planificateur',dernier:null});
 }finally{await new Promise(resolve=>server.close(resolve));}
});
test('UI does not present a manual, absent, stale or future receipt as fresh',()=>{
 const now=Date.UTC(2026,11,17,20), at=new Date(now-60_000).toISOString();
 const standard={source:'planificateur',actif:true,intervalleMin:15,dernier:{at},erreurs:[]};
 assert.equal(lireEtatPlanificateur({...standard,source:'manuel'},now),null);
 assert.equal(lireEtatPlanificateur(standard,now).ancien,false);
 assert.equal(lireEtatPlanificateur(standard,now+30*60_000).ancien,true);
 assert.equal(lireEtatPlanificateur({...standard,dernier:null},now).dernierAt,null);
 assert.equal(lireEtatPlanificateur(standard,now-120_000).dernierAt,null);
});
