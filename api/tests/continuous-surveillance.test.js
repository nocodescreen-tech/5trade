'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');

const { ContinuousSurveillanceEngine, computeVolumeProfile, computeTpoProfile } = require('../engine/continuous-surveillance');
const { registerSurveillanceRoutes } = require('../routes/surveillance');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), '5trade-surv-'));
const storePath = path.join(tmpDir, 'continuous-surveillance.json');

after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function makeCandles(count = 20, withVolume = true) {
  const baseT = 1_700_000_000_000;
  return Array.from({ length: count }, (_, i) => ({
    t: baseT + i * 900_000,
    o: 100 + i * 0.3,
    h: 101 + i * 0.3,
    l: 99 + i * 0.3,
    c: 100.5 + i * 0.3,
    ...(withVolume ? { v: 100 + i * 10 } : {}),
    closed: true
  }));
}

describe('5Trade Continuous Market Surveillance Engine', () => {
  it('monitors instruments server-side, processes ticks, deduplicates candle closes, and persists across restart', () => {
    const engine1 = new ContinuousSurveillanceEngine({ storePath });
    const count = engine1.registerInstruments([{ symbol: 'R_75', provider: 'deriv', actif: true }], ['15m', '1h']);
    assert.equal(count, 1);

    const tick = engine1.onTick({ symbol: 'R_75', provider: 'deriv', price: 2500.5 });
    assert.equal(tick.tickCount, 1);
    assert.equal(tick.volume, null); // Never invents volume

    const candles = makeCandles(20, false);
    const close1 = engine1.onCandleClose({ symbol: 'R_75', provider: 'deriv', tf: '15m', candle: candles[candles.length - 1], closedCandles: candles });
    assert.equal(close1.processed, true);
    assert.equal(close1.closureInfo.volumeProfile.available, false); // No invented volume!
    assert.equal(close1.closureInfo.tpoProfile.available, true);

    // Duplicate close must be deduplicated
    const dup = engine1.onCandleClose({ symbol: 'R_75', provider: 'deriv', tf: '15m', candle: candles[candles.length - 1], closedCandles: candles });
    assert.equal(dup.processed, false);
    assert.equal(dup.deduplicated, true);

    // Restart recovery
    const engine2 = new ContinuousSurveillanceEngine({ storePath });
    const snap = engine2.getSnapshot();
    assert.equal(snap.running, true);
    assert.equal(snap.monitoredInstruments.length, 1);
    assert.equal(snap.closures.length, 1);
  });

  it('computes Volume Profile (POC, VAH, VAL, HVN, LVN) only when real volume exists', () => {
    const noVol = computeVolumeProfile(makeCandles(15, false));
    assert.equal(noVol.available, false);

    const withVol = computeVolumeProfile(makeCandles(15, true));
    assert.equal(withVol.available, true);
    assert.ok(Number.isFinite(withVol.poc));
    assert.ok(withVol.vah >= withVol.poc);
    assert.ok(withVol.val <= withVol.poc);

    const tpo = computeTpoProfile(makeCandles(15, false));
    assert.equal(tpo.available, true);
    assert.ok(Number.isFinite(tpo.poc));
  });

  it('recovers missing candles after disconnect and exposes /api/surveillance/* routes', async () => {
    const svc = new ContinuousSurveillanceEngine({ storePath });
    svc.markConnectionState('DISCONNECTED', 'WebSocket timeout');
    assert.equal(svc.getSnapshot().connectionState, 'DISCONNECTED');

    const candles = makeCandles(5, true);
    const rec = await svc.recoverMissingCandles({
      symbol: 'EURUSD',
      provider: 'deriv',
      tf: '15m',
      fetchCandles: async () => candles
    });
    assert.equal(rec.recovered, 5);
    svc.markConnectionState('CONNECTED');
    assert.equal(svc.getSnapshot().connectionState, 'CONNECTED');

    const routes = { get: {}, post: {} };
    registerSurveillanceRoutes({
      get(p, ...h) { routes.get[p] = h[h.length - 1]; },
      post(p, ...h) { routes.post[p] = h[h.length - 1]; }
    }, { engine: svc });

    let statusResp = null;
    await routes.get['/api/surveillance/status']({}, { status() { return this; }, json(d) { statusResp = d; return this; } });
    assert.equal(statusResp.success, true);
    assert.equal(statusResp.surveillance.connectionState, 'CONNECTED');
  });
});
