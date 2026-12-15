'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const { evaluateFundamentalContext, alignmentFor } = require('../market-intelligence/fundamental-context');
const DecisionEngine = require('../engine/DecisionEngine');
const { requestContext, apiLatencyTracker } = require('../http/request-context');
const { createV2Router } = require('../routes/v2');
const { createModelRegistry } = require('../ai/model-registry');
const { createJobQueue } = require('../queues/job-queue');

test('evaluateFundamentalContext combines NewsImpact, FRED gold macro, and macroPolicy accurately', () => {
  const ctx = evaluateFundamentalContext({
    symbol: 'frxXAUUSD',
    direction: 'BUY',
    parArticle: {
      a1: {
        expositions: [
          { actif: 'XAU', sens: 'ACHAT', raison: 'Demande refuge sur tensions géopolitiques' },
          { actif: 'USD', sens: 'VENTE', raison: 'Anticipation baisse des taux Fed' }
        ]
      }
    },
    macroPolicy: {
      blocked: false,
      reason: null,
      upcomingEvents: [{ title: 'CPI USD', impact: 'high', kinshasaTime: '15/12/2026 14:30 (Kinshasa)', minutesUntil: 90 }]
    },
    goldMacro: {
      available: true,
      series: [
        { id: 'DFII10', label: 'US 10Y Real', latest: 1.85, change5: -0.08, date: '2026-12-14', available: true },
        { id: 'DTWEXBGS', label: 'Broad USD', latest: 123.4, change5: -0.6, date: '2026-12-14', available: true }
      ]
    }
  });

  assert.equal(ctx.pair, 'XAUUSD');
  assert.equal(ctx.bias, 'BULLISH');
  assert.equal(ctx.alignment, 'ALIGNED');
  assert.equal(ctx.newsCount, 1);
  assert.equal(ctx.fredAvailable, true);
  assert.equal(ctx.fredBias, 'BULLISH');
  assert.equal(ctx.indicativeOnly, true);
  assert.equal(ctx.ordersEnabled, false);
  assert.ok(ctx.reasons.length >= 2);

  // Opposite news vs FRED yields MIXED
  const mixed = evaluateFundamentalContext({
    symbol: 'frxXAUUSD',
    direction: 'SELL',
    parArticle: { a1: { expositions: [{ actif: 'XAU', sens: 'ACHAT', raison: 'Hausse or' }] } },
    goldMacro: {
      available: true,
      series: [{ id: 'DFII10', label: 'US 10Y Real', latest: 2.1, change5: 0.12, date: '2026-12-14', available: true }]
    }
  });
  assert.equal(mixed.bias, 'MIXED');
  assert.equal(mixed.alignment, 'NEUTRAL');
  assert.equal(alignmentFor('BULLISH', 'SELL'), 'COUNTER');
});

test('DecisionEngine.decider attaches fundamentalContext without bypassing fail-closed rules', () => {
  const bars = Array.from({ length: 80 }, (_, i) => ({
    t: Date.UTC(2026, 11, 14, 0, 0) + i * 900_000,
    o: 2640 + i * 0.1,
    h: 2641 + i * 0.1,
    l: 2639 + i * 0.1,
    c: 2640.5 + i * 0.1,
    closed: true
  }));
  const fc = evaluateFundamentalContext({
    symbol: 'frxXAUUSD',
    parArticle: { a1: { expositions: [{ actif: 'XAU', sens: 'ACHAT', raison: 'Soutien refuge' }] } }
  });
  const verdict = DecisionEngine.decider(bars, { symbol: 'frxXAUUSD', timeframe: '15m' }, { fundamentalContext: fc });
  assert.ok(verdict.fundamentalContext);
  assert.equal(verdict.fundamentalContext.bias, 'BULLISH');
  assert.equal(verdict.fundamentalContext.indicativeOnly, true);
});

test('GET /api/fundamental/context enforces auth and returns structured context', async () => {
  const app = express();
  app.use(express.json());
  app.use(requestContext);
  const requireAuth = (req, res, next) => {
    if (req.headers['x-test-auth'] !== 'ok') return res.status(401).json({ success: false });
    req.user = { username: 'tester' };
    next();
  };
  app.use(createV2Router({
    requireAuth,
    db: { kvLire: async (_k, d) => d, kvEcrire: async () => {}, listTrades: async () => [] },
    news: { chargerCalendrier: async () => ({ evenements: [] }) },
    apiLatencyTracker,
    aiModelRegistry: createModelRegistry({ models: [] }),
    jobQueue: createJobQueue()
  }));

  const server = await new Promise(resolve => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const unauth = await fetch(`${base}/api/fundamental/context?symbol=frxXAUUSD`);
    assert.equal(unauth.status, 401);

    const auth = await fetch(`${base}/api/fundamental/context?symbol=frxXAUUSD&direction=BUY`, {
      headers: { 'x-test-auth': 'ok' }
    });
    assert.equal(auth.status, 200);
    const data = await auth.json();
    assert.equal(data.success, true);
    assert.equal(data.context.pair, 'XAUUSD');
    assert.equal(data.context.indicativeOnly, true);
  } finally {
    server.close();
  }
});
