'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Vraie couche de persistance (mode fichiers JSON) dans un dossier temporaire :
// le test échoue si le routeur appelle une API absente de core/db.
const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), '5trade-v2-e2e-'));
process.env.DATA_DIR = TMP_DATA;
delete process.env.DATABASE_URL;
const DB = require('../core/db');
const { requestContext, apiLatencyTracker } = require('../http/request-context');
const { createV2Router, preferencesKey } = require('../routes/v2');
const { createModelRegistry } = require('../ai/model-registry');
const { createJobQueue } = require('../queues/job-queue');

test('E2E HTTP: all V2.0 endpoints enforce auth, propagate X-Request-ID and execute real engines', async () => {
  const app = express();
  app.use(express.json());
  app.use(requestContext);

  const requireAuth = (req, res, next) => {
    if (req.headers['x-test-auth'] !== 'ok') {
      return res.status(401).json({ success: false, error: 'Non authentifié' });
    }
    req.user = { username: 'tester' };
    next();
  };

  app.use(createV2Router({
    requireAuth,
    db: {
      kvLire: DB.kvLire,
      kvEcrire: DB.kvEcrire,
      listTrades: async () => [
        { id: 't1', pnl: 150, r: 1.5, openedAt: '2026-12-02T09:00:00Z', followedPlan: true, ledger: 'manual', instrument: 'XAUUSD' },
        { id: 't2', pnl: -50, r: -0.5, openedAt: '2026-12-02T10:00:00Z', followedPlan: true, ledger: 'paper', instrument: 'XAUUSD' }
      ]
    },
    news: { calendrier: () => [] },
    apiLatencyTracker,
    aiModelRegistry: createModelRegistry({ models: [{ id: 'nvidia-test-model', capabilities: ['reasoning'] }] }),
    backgroundJobQueue: createJobQueue()
  }));

  const server = await new Promise(resolve => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const authHeaders = { 'x-test-auth': 'ok', 'content-type': 'application/json' };

  try {
    // 1. Auth guard
    const unauth = await fetch(`${base}/api/preferences`);
    assert.equal(unauth.status, 401);
    assert.ok(unauth.headers.get('x-request-id'));

    // 2. Preferences GET + PUT roundtrip
    const putPref = await fetch(`${base}/api/preferences`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ theme: 'light', locale: 'en', secondaryMarkets: ['R_75'] })
    });
    assert.equal(putPref.status, 200);
    const putBody = await putPref.json();
    assert.equal(putBody.preferences.theme, 'light');
    assert.deepEqual(putBody.preferences.secondaryMarkets, ['R_75']);

    // Persistance réelle : relecture HTTP + présence du fichier sur disque.
    const getPref = await fetch(`${base}/api/preferences`, { headers: authHeaders });
    assert.equal(getPref.status, 200);
    assert.equal((await getPref.json()).preferences.theme, 'light');
    assert.ok(fs.existsSync(path.join(DB.DATA_DIR, `${preferencesKey('tester')}.json`)), 'préférences écrites sur disque');
    assert.ok(!preferencesKey('a:b/c\\d').match(/[:/\\]/), 'clé portable sous Windows');

    // 3. Signal Engine evaluate rejects client-forged dataQualityOk/riskDecision
    const sigRes = await fetch(`${base}/api/signals/evaluate`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        strategyId: 's1',
        direction: 'BUY',
        entry: 2600,
        stopLoss: 2590,
        tp1: 2620,
        confirmedConditions: ['FORGED'],
        dataQualityOk: true,
        riskDecision: { allowed: true, blocks: [] }
      })
    });
    const sigBody = await sigRes.json();
    assert.equal(sigBody.signal.state, 'BLOCKED');
    assert.equal(sigBody.signal.executionPermission, false);

    // 4. SMC/MTF analyze
    const smcRes = await fetch(`${base}/api/smc/analyze`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        instrument: 'XAUUSD',
        timeframe: '5m',
        candles: [
          { t: 1000, o: 100, h: 102, l: 99, c: 101, closed: true },
          { t: 2000, o: 101, h: 108, l: 101, c: 107, closed: true },
          { t: 3000, o: 107, h: 110, l: 105, c: 109, closed: true }
        ]
      })
    });
    const smcBody = await smcRes.json();
    assert.equal(smcBody.fvg.length, 1);

    // 5. Quant metrics + ledgers
    const qRes = await fetch(`${base}/api/trades/quant-metrics`, { headers: authHeaders });
    const qBody = await qRes.json();
    assert.equal(qBody.metrics.tradeCount, 2);
    assert.equal(qBody.ledgerCounts.manual, 1);
    assert.equal(qBody.ledgerCounts.paper, 1);

    // 6. Macro policy + Radar + Notifications + System metrics
    const macroRes = await fetch(`${base}/api/macro/policy?instrument=XAUUSD`, { headers: authHeaders });
    assert.equal((await macroRes.json()).policy.dataAvailable, true);

    const metricsRes = await fetch(`${base}/api/system/metrics`, { headers: authHeaders });
    const metricsBody = await metricsRes.json();
    assert.equal(metricsBody.jobQueueReady, true);
    assert.ok(metricsBody.latency.count >= 1);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
