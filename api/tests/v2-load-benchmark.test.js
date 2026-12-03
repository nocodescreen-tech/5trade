'use strict';
/**
 * 5TRADE PRO V2.0 — Test de charge réel HTTP (Lot 23 — Performance).
 *
 * Exécute 100 requêtes HTTP concurrentes sur un serveur Express réel monté avec
 * requestContext + createV2Router et vérifie :
 * - 0 erreur HTTP (100 % 200 OK)
 * - Latence P95 <= 300 ms (objectif SLO Lot 23)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { requestContext, apiLatencyTracker } = require('../http/request-context');
const { createV2Router } = require('../routes/v2');
const { createModelRegistry } = require('../ai/model-registry');
const { createJobQueue } = require('../queues/job-queue');

test('Load benchmark: 100 concurrent non-AI API requests achieve 0 errors and P95 <= 300ms', async () => {
  const kv = new Map();
  const app = express();
  app.use(express.json());
  app.use(requestContext);

  const requireAuth = (req, _res, next) => {
    req.session = { user: 'loadtester' };
    next();
  };

  app.use(createV2Router({
    requireAuth,
    db: { kvLire: async (k, fb) => kv.get(k) ?? fb, kvEcrire: async (k, v) => kv.set(k, v), listTrades: async () => [] },
    news: { calendrier: () => [] },
    apiLatencyTracker,
    aiModelRegistry: createModelRegistry({ models: [{ id: 'test-model', capabilities: ['fast'] }] }),
    backgroundJobQueue: createJobQueue()
  }));

  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    const endpoints = [
      '/api/preferences',
      '/api/system/metrics',
      '/api/macro/policy?instrument=XAUUSD',
      '/api/trades/quant-metrics'
    ];
    const reqs = Array.from({ length: 100 }, (_, i) =>
      fetch(base + endpoints[i % endpoints.length]).then(async r => ({ status: r.status, ok: r.ok }))
    );
    const results = await Promise.all(reqs);
    const failures = results.filter(r => !r.ok || r.status !== 200);
    assert.equal(failures.length, 0, `Expected 0 failures, got ${failures.length}`);

    const snap = apiLatencyTracker.snapshot();
    assert.ok(snap.count >= 100);
    assert.equal(snap.withinSlo300ms, true, `P95 ${snap.p95Ms}ms exceeded 300ms SLO`);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
