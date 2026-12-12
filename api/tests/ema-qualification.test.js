'use strict';
const assert=require('node:assert/strict'),test=require('node:test');
const Q=require('../strategy-engine/ema-qualification');
const tf='15m',step=Q.UT[tf],symbol='frxEURUSD',provider='deriv';
const cible=Q.verifierCible({symbol,provider,tf},[{symbol,provider,actif:true}]);
const start=Math.trunc(1700000000000/step)*step;
const candles=Array.from({length:550},(_,i)=>{
  const c=1.1+0.01*Math.sin(i/6);
  return {t:start+i*step,o:c,h:c+.001,l:c-.001,c,closed:true};
});
const time=candles.at(-1).t+step;
const specimen={provider,source:'rest',candles};
test('qualification EMA reports disjoint windows, counts both directions and cannot publish',()=>{
  const r=Q.compilerRapport(cible,specimen,time);
  assert.equal(r.discrepancies,0);
  assert.ok(r.entrainement.fin<r.horsEchantillon.debut);
  assert.ok(r.horsEchantillon.haussiers>0&&r.horsEchantillon.baissiers>0);
  assert.match(r.empreinte,/^[0-9a-f]{64}$/);
  assert.equal(r.coherenceTechnique,true);
  assert.equal(r.fluxFrais,true);
  assert.equal(r.publication,false);assert.equal(r.ordres,false);
});
test('closed session is not reported as a live fresh feed; rejects substitution and short windows',()=>{
  const r=Q.compilerRapport(cible,specimen,time+step);
  assert.equal(r.fluxFrais,false);assert.equal(r.publication,false);
  assert.throws(()=>Q.compilerRapport(cible,{...specimen,source:'cache'},time),/Provenance/);
  assert.throws(()=>Q.compilerRapport(cible,{...specimen,provider:'yahoo'},time),/Provenance/);
  assert.throws(()=>Q.compilerRapport(cible,{...specimen,candles:candles.slice(0,100)},time),/insuffisant/);
  assert.throws(()=>Q.verifierCible({symbol,provider:'yahoo',tf},[{symbol,provider}]),/exacts/);
});
test('missing intervals are counted as exclusions, never interpolated',()=>{
  const r=Q.compilerRapport(cible,{...specimen,candles:candles.filter((_,i)=>i!==449)},time);
  assert.equal(r.clotures,549);assert.equal(r.horsEchantillon.exclusApresTrou,1);
});
