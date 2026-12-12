'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const H=require('../delivery/surveillance-health');
const fri=Date.parse('2026-12-11T20:00:00Z'),sat=Date.parse('2026-12-12T00:00:00Z');
const ports={marchesActifs:17,marchesSelectionnes:2,ciblesPlanifiees:2};
function run(responses,now){
  const cycle=H.suivre(ports);
  for(const {symbol,providerStub} of responses){
    const target=cycle.cible();
    target.tentee();
    try {
      const value=providerStub();
      if(value==='stale'){
        if(H.fermetureHebdomadaireAttendue(symbol,now))target.fermee();
      }else if(value==='no_setup')target.evaluee(now);
    }catch{target.incident();}
  }
  return H.statut({fin:now,...cycle.resultat()},0,60_000);
}
const refused=()=>{throw Error('fixture: provider unavailable');};
const testPair=providerStub=>({symbol:'frxEURUSD',providerStub});
test('provider failure never presents the loop heartbeat as an actual evaluation',()=>{
  for (const now of [fri,sat]) {
    const result=run([testPair(refused)],now);
    assert.equal(result.state,'degraded');
    assert.equal(result.lastRun,now);
    assert.equal(result.lastSuccessfulEvaluation,null);
    assert.equal(result.coverage.ciblesNonEvaluees,1);
  }
});
test('fresh candles without a setup give an observed cycle, not an alert',()=>{
  const result=run([testPair(()=> 'no_setup')],fri);
  assert.equal(result.state,'observed');
  assert.equal(result.lastSuccessfulEvaluation,fri);
  assert.equal(result.coverage.tentatives,1);
  assert.equal(result.coverage.evaluations,1);
  assert.equal(result.coverage.marchesActifs,17);
  assert.equal(result.coverage.marchesSelectionnes,2);
});
test('old Forex candles on a scheduled weekend are distinct from stale feeds during trading',()=>{
  assert.equal(run([testPair(()=> 'stale')],sat).state,'market_closed');
  assert.equal(run([testPair(()=> 'stale')],fri).state,'degraded');
  assert.equal(run([{symbol:'BTCUSD',providerStub:()=> 'stale'}],sat).state,'degraded');
});
test('mixed failure and success exposes degraded coverage and last actual evaluation',()=>{
  const result=run([testPair(()=> 'no_setup'),testPair(refused)],fri);
  assert.equal(result.state,'degraded');
  assert.equal(result.coverage.ciblesEvaluees,1);
  assert.equal(result.coverage.ciblesNonEvaluees,1);
  assert.equal(result.lastSuccessfulEvaluation,fri);
});
