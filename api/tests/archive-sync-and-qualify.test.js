'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { evaluateSeriesOOS, STRICT_CRITERIA } = require('../tools/qualify-strategies-oos.cjs');
const { registerArchiveSyncRoutes } = require('../routes/archive-sync');
const { TF_MS } = require('../sources/market');

function makeTrendingCandles(count, stepMs = TF_MS['15m']) {
  const start = 1790000000000;
  const out = [];
  let price = 2500;
  for (let i = 0; i < count; i++) {
    // Oscillating wave with mild drift so strategies generate > 20 trades
    const wave = Math.sin(i / 6) * 8 + Math.cos(i / 13) * 4;
    const o = price;
    const c = Math.max(100, price + wave * 0.25);
    const h = Math.max(o, c) + 4;
    const l = Math.min(o, c) - 4;
    out.push({ t: start + i * stepMs, o, h, l, c, v: 100, closed: true });
    price = c;
  }
  return out;
}

function makeMockApp() {
  const routes = {};
  return {
    routes,
    post(path, ...handlers) {
      routes[path] = handlers[handlers.length - 1];
    }
  };
}

function makeMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; }
  };
}

describe('OOS Strategy Qualifier & Archive Sync', () => {
  it('rejects series shorter than STRICT_CRITERIA.minTotalCandles', () => {
    const res = evaluateSeriesOOS({
      provider: 'deriv',
      symbol: 'frxXAUUSD',
      tf: '15m',
      candles: makeTrendingCandles(500)
    });
    assert.equal(res.ok, false);
    assert.match(res.reason, /Historique insuffisant/);
  });

  it('rejects unknown instrument fees without inventing costs', () => {
    const res = evaluateSeriesOOS({
      provider: 'deriv',
      symbol: 'UNKNOWN_PAIR_XYZ',
      tf: '15m',
      candles: makeTrendingCandles(1200)
    });
    assert.equal(res.ok, false);
    assert.match(res.reason, /Frais inconnus/);
  });

  it('evaluates OOS strategies strictly against fixed thresholds', () => {
    const res = evaluateSeriesOOS({
      provider: 'deriv',
      symbol: 'frxXAUUSD',
      tf: '15m',
      candles: makeTrendingCandles(1500),
      strategyIds: ['bollinger-20', 'ema-9-21']
    });
    assert.equal(res.ok, true);
    assert.equal(res.criteria.minTrades, STRICT_CRITERIA.minTrades);
    assert.equal(res.results.length, 2);
    for (const r of res.results) {
      assert.ok(['QUALIFIED', 'NO-GO'].includes(r.verdict));
      assert.equal(r.oosCandles, 600);
      assert.ok(r.coutPrix > 0);
      if (r.verdict === 'QUALIFIED') {
        assert.ok(r.trades >= STRICT_CRITERIA.minTrades);
        assert.ok(r.netR > STRICT_CRITERIA.minNetR);
        assert.ok(r.profitFactor >= STRICT_CRITERIA.minProfitFactor);
        assert.ok(r.drawdownR <= STRICT_CRITERIA.maxDrawdownR);
      } else {
        assert.ok(r.reasons.length >= 1);
      }
    }
  });

  it('validates /api/market/archive/sync and /api/strategies/qualify-all inputs', async () => {
    const app = makeMockApp();
    registerArchiveSyncRoutes(app);
    assert.equal(typeof app.routes['/api/market/archive/sync'], 'function');
    assert.equal(typeof app.routes['/api/strategies/qualify-all'], 'function');

    const resBadSym = makeMockRes();
    await app.routes['/api/market/archive/sync']({ body: { symbol: '', tf: '15m' } }, resBadSym);
    assert.equal(resBadSym.statusCode, 400);

    const resBadTf = makeMockRes();
    await app.routes['/api/market/archive/sync']({ body: { symbol: 'frxXAUUSD', tf: '99m' } }, resBadTf);
    assert.equal(resBadTf.statusCode, 400);

    const resBadCount = makeMockRes();
    await app.routes['/api/market/archive/sync']({ body: { symbol: 'frxXAUUSD', tf: '15m', nombre: 50 } }, resBadCount);
    assert.equal(resBadCount.statusCode, 400);

    const resQualBadTf = makeMockRes();
    await app.routes['/api/strategies/qualify-all']({ body: { symbol: 'frxXAUUSD', tf: 'bad' } }, resQualBadTf);
    assert.equal(resQualBadTf.statusCode, 400);
  });
});

it('rejects unsupported MTF provider before fetching history', async()=>{
 const app=makeMockApp();registerArchiveSyncRoutes(app);
 const res=makeMockRes();await app.routes['/api/market/archive/sync']({body:{symbol:'R_75',tf:'5m',provider:'yahoo',multiTimeframe:true}},res);
 assert.equal(res.statusCode,422);
});

it('rejects invalid exact strategy archive parameters before provider access', async()=>{
 const app=makeMockApp();registerArchiveSyncRoutes(app);
 for(const body of [{strategyId:'',nombre:2400},{strategyId:'saved',nombre:799},{strategyId:'saved',nombre:10001}]){
   const res=makeMockRes();
   await app.routes['/api/market/archive/sync']({body:{symbol:'frxXAUUSD',tf:'5m',provider:'deriv',...body}},res);
   assert.equal(res.statusCode,400);
 }
});
