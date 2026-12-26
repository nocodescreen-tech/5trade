'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {classifier}=require('../market-intelligence/instrument-classifier');
const evidence=require('../market-intelligence/deriv-product-identity');
const {marketReadiness}=require('../strategy-engine/operational-qualification');
const market={providerById:provider=>({id:provider,symbols:evidence.rows.map(x=>({symbol:x.symbol,kind:x.market==='indices'?'indice':'crypto'}))})};
test('public identity snapshot has exact deterministic scoped hash and conservative profile',()=>{
 assert.equal(createHash('sha256').update(JSON.stringify(evidence.rows)).digest('hex'),evidence.identitySha256);
 for(const row of evidence.rows){
  const c=classifier(row.symbol,{provider:'deriv'});
  assert.equal(c.classe,'inconnu');assert.equal(c.reconnu,false);
  assert.equal(c.identiteInstrument.symbol,row.symbol);
  assert.equal(c.identiteInstrument.family,row.market==='indices'?'indices_otc_deriv':'crypto_deriv');
  assert.equal(c.identiteInstrument.qualificationAutorisee,false);
  assert.equal(c.identiteInstrument.profilAnalytiqueValide,false);
  const readiness=marketReadiness({symbol:row.symbol,provider:'deriv'},market);
  assert.equal(readiness.admissibleAuRejeu,false);assert.equal(readiness.context,null);
  assert.deepEqual(readiness.identiteInstrument,c.identiteInstrument);
 }
});
test('no OTC/Deriv crypto alias or provider switch acquires a cash or spot profile',()=>{
 for(const symbol of ['OTC_DJI','OTC_FTSE','OTC_NDX','cryBTCUSD']){
  for(const meta of [{},{provider:'binance'},{provider:'yahoo',type:'index'},{provider:'deriv',type:'forex'},{provider:'deriv',market:'forex'},{provider:'deriv',submarket:'other'}]){
   const c=classifier(symbol,meta);assert.equal(c.classe,'inconnu');assert.equal(c.identiteInstrument,undefined);
  }
 }
 for(const symbol of ['OTC_US30','OTC_DJIX','otc_dji','cryBTCUSDX']){
  const c=classifier(symbol,{provider:'deriv',type:'index'});assert.equal(c.classe,'inconnu');assert.equal(c.identiteInstrument,undefined);
 }
});
test('existing non-OTC classes and proxy protections remain unchanged',()=>{
 for(const [s,p,c] of [['US30','twelvedata','indices'],['BTCUSDT','binance','crypto'],['frxEURUSD','deriv','forex'],['frxXAUUSD','deriv','metaux'],['R_75','deriv','synthetique']])assert.equal(classifier(s,{provider:p}).classe,c);
 assert.equal(classifier('PAXGUSDT',{provider:'binance'}).proxy,true);
});
