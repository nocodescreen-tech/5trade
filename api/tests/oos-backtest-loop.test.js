'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { runOosBacktestLoop } = require('../engine/oos-backtest-loop');
const { TF_MS } = require('../sources/market');

function makeSeries(n = 1500) {
  const out = [];
  let p = 2500;
  for (let i = 0; i < n; i++) {
    const o = p;
    const wave = Math.sin(i / 6) * 8 + Math.cos(i / 13) * 4;
    const c = Math.max(100, p + wave * 0.25);
    out.push({
      t: 1790000000000 + i * TF_MS['15m'],
      o,
      h: Math.max(o, c) + 4,
      l: Math.min(o, c) - 4,
      c,
      v: 100,
      closed: true
    });
    p = c;
  }
  return out;
}

describe('Vela-style OOS Backtest Loop', () => {
  it('rejects insufficient history and unknown instrument fees', () => {
    const shortRes = runOosBacktestLoop({ symbol: 'frxXAUUSD', tf: '15m', candles: makeSeries(300) });
    assert.equal(shortRes.ok, false);
    assert.match(shortRes.reason, /Historique insuffisant/);

    const unknownRes = runOosBacktestLoop({ symbol: 'UNKNOWN_XYZ', tf: '15m', candles: makeSeries(1200) });
    assert.equal(unknownRes.ok, false);
    assert.match(unknownRes.reason, /Frais inconnus/);
  });

  it('sweeps all strategies x exit modes and ranks leaderboard strictly OOS', () => {
    const res = runOosBacktestLoop({ symbol: 'frxXAUUSD', tf: '15m', candles: makeSeries(1500) });
    assert.equal(res.ok, true);
    assert.equal(res.testedVariants, 12);
    assert.equal(res.leaderboard.length, 12);
    // QUALIFIED variants must always appear before NO-GO variants
    let seenNoGo = false;
    for (const row of res.leaderboard) {
      if (row.verdict === 'NO-GO') seenNoGo = true;
      if (seenNoGo) assert.equal(row.verdict, 'NO-GO');
    }
  });
});

it('single exit comparison and loop share exact evidence and metrics',()=>{
 const opts={symbol:'frxXAUUSD',provider:'deriv',tf:'15m',candles:makeSeries()};
 const loop=runOosBacktestLoop(opts);
 const single=require('../tools/qualify-strategies-oos.cjs').evaluateSeriesOOS(opts);
 assert.equal(loop.empreinte,single.empreinte);
 assert.deepEqual(single.results,loop.leaderboard.filter(r=>r.modeSortie==='unique'));
 assert.ok(loop.leaderboard.every(r=>r.publicationAutorisee===false));
 const mixed=makeSeries();mixed[500].provider='yahoo';
 assert.equal(runOosBacktestLoop({...opts,candles:mixed}).ok,false);
 const repeated=makeSeries();repeated[501].t=repeated[500].t;
 assert.equal(runOosBacktestLoop({...opts,candles:repeated}).ok,false);
});

it('extended history is explicitly bounded and does not truncate to legacy limit',()=>{
 const candles=makeSeries(9000);
 const shift=Date.now()-candles.at(-1).t-2*TF_MS['15m'];
 for(const c of candles)c.t+=shift;
 const opts={symbol:'frxXAUUSD',provider:'deriv',tf:'15m',candles,strategyIds:['sweep-10'],nombre:9000};
 const result=runOosBacktestLoop(opts);
 assert.equal(result.ok,true);assert.equal(result.totalCandles,9000);
 assert.equal(result.leaderboard[0].oosCandles,3600);
 assert.equal(result.publicationAutorisee,false);
 assert.throws(()=>runOosBacktestLoop({...opts,nombre:50001}),/Nombre de bougies/);
});
it('robustness uses deterministic historical results and explicitly higher costs',()=>{
 const opts={symbol:'frxXAUUSD',provider:'deriv',tf:'15m',candles:makeSeries(),strategyIds:['sweep-10']};
 const a=runOosBacktestLoop(opts),b=runOosBacktestLoop(opts);
 assert.equal(a.ok,true);assert.deepEqual(a,b);
 for(const row of a.leaderboard){
  assert.equal(row.robustness.publicationAutorisee,false);
  assert.deepEqual(row.robustness.stress.map(s=>s.factor),[1.25,1.5,2]);
  assert.ok(row.robustness.stress.every(s=>s.coutPrix>=row.coutPrix-0.000001));
  if(row.robustness.monteCarlo.ok)assert.equal(row.robustness.monteCarlo.trades,row.trades);
  if(row.robustness.bootstrap.ok)assert.equal(row.robustness.bootstrap.sample,row.trades);
 }
});

it('chronological diagnostics use disjoint OOS windows without claiming independent validation',()=>{
 const result=runOosBacktestLoop({symbol:'frxXAUUSD',tf:'15m',candles:makeSeries(),strategyIds:['sweep-10']});
 for(const row of result.leaderboard){
  const c=row.chronological;assert.equal(c.windows.length,3);
  assert.equal(c.independentValidationProven,false);assert.equal(c.publicationAutorisee,false);
  assert.equal(c.windows.reduce((n,w)=>n+w.candles,0),row.oosCandles);
  for(let i=1;i<c.windows.length;i++)assert.ok(c.windows[i-1].to<=c.windows[i].from);
  assert.ok(c.windows.every(w=>w.from>=row.oosDebut&&w.to<=row.oosFin));
 }
});

it('rolling selection freezes the winner before each disjoint validation period',()=>{
 const opts={symbol:'frxXAUUSD',tf:'15m',candles:makeSeries(),strategyIds:['sweep-10']};
 const a=runOosBacktestLoop(opts).rolling[0];
 assert.equal(a.folds.length,3);assert.equal(a.publicationAutorisee,false);
 for(const [i,f] of a.folds.entries()){
  assert.ok(f.trainTo<=f.testFrom);
  if(i)assert.ok(a.folds[i-1].testTo<=f.testFrom);
  if(f.selected){const w=f.scores.find(s=>s.modeSortie===f.selected);assert.ok(w.trades>=20&&w.netR>0&&w.profitFactor>=1.2);}
  else assert.equal(f.validation,null);
 }
 const changed=opts.candles.map((b,i)=>i<600?b:{...b,o:b.o*1.1,h:b.h*1.1,l:b.l*1.1,c:b.c*1.1});
 const b=runOosBacktestLoop({...opts,candles:changed}).rolling[0];
 assert.deepEqual(a.folds[0].scores,b.folds[0].scores);assert.equal(a.folds[0].selected,b.folds[0].selected);
});

it('incomplete requested history cannot qualify as an extended test and ranking is diagnostic only',()=>{
 const r=runOosBacktestLoop({symbol:'frxXAUUSD',tf:'15m',candles:makeSeries(),nombre:9000,strategyIds:['sweep-10']});
 assert.equal(r.quality.requestedComplete,false);assert.equal(r.quality.missingRequested,7500);
 assert.ok(r.leaderboard.every(x=>x.verdict==='NO-GO'&&x.reasons.includes('Historique étendu demandé mais incomplet')));
 assert.ok(r.robustnessRanking.every(x=>x.publicationAutorisee===false&&x.status==='NOT_ESTABLISHED'));
 for(const x of r.leaderboard){assert.deepEqual(x.robustness.sensitivity.variants.map(y=>y.stopAtr),[1.25,1.75]);assert.equal(x.robustness.sensitivity.selectionApplied,false);}
});
it('baseline cost reference precedes OOS and does not use validation prices',()=>{
 const candles=makeSeries(),opts={symbol:'frxXAUUSD',tf:'15m',candles,strategyIds:['sweep-10']};
 const a=runOosBacktestLoop(opts);const b=runOosBacktestLoop({...opts,candles:candles.map((x,i)=>i<900?x:{...x,o:x.o*1.2,h:x.h*1.2,l:x.l*1.2,c:x.c*1.2})});
 assert.equal(a.quality.costReferenceAt,a.oosDebut);assert.equal(a.leaderboard[0].coutPrix,b.leaderboard[0].coutPrix);
});

it('accepts market-closure reopen offset on non-24/7 frxXAUUSD while rejecting off-grid gaps on continuous R_75',()=>{
 const xau=makeSeries();
 for(let i=700;i<xau.length;i++)xau[i].t+=5*60000+48*3600000;
 const xauRes=runOosBacktestLoop({symbol:'frxXAUUSD',provider:'deriv',tf:'15m',candles:xau,strategyIds:['sweep-10']});
 assert.equal(xauRes.ok,true);
 const r75=makeSeries();
 for(let i=700;i<r75.length;i++)r75[i].t+=5*60000+3600000;
 const r75Res=runOosBacktestLoop({symbol:'R_75',provider:'deriv',tf:'15m',candles:r75,strategyIds:['sweep-10']});
 assert.equal(r75Res.ok,false);
 assert.match(r75Res.reason,/mal aligné/);
});
