'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'news-outcome-'));
process.env.NEWS_IMPACT_FICHIER=path.join(dir,'impact.json');
const N=require('../delivery/news-impact');
const article={sourceId:'source-a',titre:'Fed leaves interest rates unchanged',resume:'Fed leaves interest rates unchanged at this meeting.',date:1700000000000};
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
test('outage, unusable output and insufficient evidence are separate and cannot create a bias',async()=>{
  const d=12345;
  for (const [ia,etat,status] of [
    [async(_,o)=>{assert.equal(o.deadline,d);throw Error('fixture unavailable');},'ia_indisponible',503],
    [async()=> 'bad model output','format_invalide',502],
    [async()=> '{"impacts":[]}','preuve_insuffisante',422],
    [async()=> JSON.stringify({impacts:[{i:null,preuve:article.titre,faits:'Rates remain unchanged.',limites:'Other factors may matter.',canal:'taux',horizon:'intraday',expositions:[{actif:'USD',sens:'NEUTRE',raison:'The article does not demonstrate a shift.'}]}]}),'preuve_insuffisante',422]
  ]){
    const r=await N.analyserDetail([article],ia,{deadline:d});
    assert.equal(r.etat,etat);assert.equal(N.messageEchec(etat).status,status);assert.deepEqual(r.cache,{});
    const http=N.resultatHttp([article],r);
    assert.equal(http.status,status);
    assert.equal(http.body.success,false);
    assert.equal(http.body.nonVerifiees,1);
    assert.equal(fs.existsSync(process.env.NEWS_IMPACT_FICHIER),false);
  }
});
test('verified item is cached; the same article does not call the model twice',async()=>{
  const r=await N.analyserDetail([article],async()=>JSON.stringify({impacts:[{i:0,preuve:article.titre,
    faits:'Taux inchangés lors de cette réunion.',limites:'Le texte ne précise pas les attentes du marché.',
    canal:'taux',horizon:'intraday',expositions:[{actif:'USD',sens:'NEUTRE',raison:'Aucun changement de taux dans cette annonce.'}]}]}));
  assert.equal(r.etat,'verifie');
  const http=N.resultatHttp([article,{...article,titre:'Different story'}],r);
  assert.equal(http.status,200);
  assert.equal(http.body.success,true);
  assert.equal(http.body.analyses,1);
  assert.equal(http.body.nonVerifiees,1);
  assert.equal(r.cache[N.cle(article)].preuve,article.titre);
  assert.equal((await N.analyserDetail([article],()=>assert.fail('model called despite cache'))).etat,'cache');
});
