'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'trade-forex-'));
process.env.DATA_DIR=path.join(root,'data');
process.env.KNOWLEDGE_BASE_DIR=path.join(root,'knowledge');
process.env.UPLOADS_DIR=path.join(root,'uploads');
process.env.ALERTS_FICHIER=path.join(root,'alertes.json');
test.after(()=>fs.rmSync(root,{recursive:true,force:true}));
const instruments=require('../core/instruments-actifs');
const catalogue=[
  {symbol:'frxEURUSD',provider:'deriv',kind:'forex'},
  {symbol:'frxEURJPY',provider:'deriv',kind:'forex'},
  {symbol:'EUR/USD',provider:'twelvedata',kind:'forex'},
  {symbol:'EURUSDT',provider:'binance',kind:'forex'},
  {symbol:'frxXAUUSD',provider:'deriv',kind:'metal'},
  {symbol:'R_75',provider:'deriv',kind:'synthétique'},
];
test('le catalogue Forex exclut les proxys, métaux et indices synthétiques',()=>{
  assert.deepEqual(instruments.pairesForex(catalogue).map(x=>x.symbol),['frxEURUSD','frxEURJPY','EUR/USD']);
});
test('défauts une fois, mutations durables et séparées par fournisseur',async()=>{
  let stored, writes=0, fail=false;
  async function tx(strings,...args){
    const query=strings.join('?');
    if(query.includes('advisory'))return [];
    if(query.includes('select data'))return stored?[{data:structuredClone(stored)}]:[];
    if(query.includes('insert into kv')){
      if(fail)throw Error('PostgreSQL indisponible');
      stored=structuredClone(args[1]);writes++;
      return [];
    }
    assert.fail(query);
  }
  tx.json=x=>x;
  const sql={begin:fn=>fn(tx)};
  await instruments.initialiserStockage(sql,{catalogue});
  assert.deepEqual(stored.map(x=>x.symbol),['frxXAUUSD','frxEURUSD','frxEURJPY','EUR/USD']);
  await Promise.all([
    instruments.persisterToggle({symbol:'frxEURUSD',provider:'deriv'},false),
    instruments.persisterToggle({symbol:'EUR/USD',provider:'twelvedata',tf:'15m'},true)
  ]);
  assert.equal(stored.find(x=>x.provider==='twelvedata').tf,'15m');
  assert.ok(!stored.some(x=>x.symbol==='frxEURUSD'));
  const count=writes;
  await instruments.initialiserStockage(sql,{catalogue}); // recharge comme après redémarrage
  assert.equal(writes,count);
  assert.ok(!instruments.obtenirActifs().some(x=>x.symbol==='frxEURUSD'));
  fail=true;
  await assert.rejects(instruments.persisterToggle({symbol:'R_75',provider:'deriv'},true),/indisponible/);
  assert.ok(!instruments.obtenirActifs().some(x=>x.symbol==='R_75'));
  fail=false;
  await instruments.activerForex(catalogue);
  assert.ok(instruments.obtenirActifs().some(x=>x.symbol==='frxEURUSD'));
  await instruments.persisterActifs([]);
  await instruments.initialiserStockage(sql,{catalogue});
  assert.deepEqual(instruments.obtenirActifs(),[]); // aucun défaut réinjecté après retrait volontaire
});
