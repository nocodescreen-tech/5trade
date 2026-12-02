'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('Live wiring: server.js, db.js and request-context.js invoke V2.0 modules in production paths', () => {
  const dbSrc = fs.readFileSync(path.join(__dirname, '..', 'core', 'db.js'), 'utf8');
  assert.ok(dbSrc.includes("require('../db/migrator').runMigrations(sql)"), 'db.js must run versioned migrations on PG init');

  const rcSrc = fs.readFileSync(path.join(__dirname, '..', 'http', 'request-context.js'), 'utf8');
  assert.ok(rcSrc.includes("require('./metrics')"), 'request-context.js must wire latency telemetry');
  assert.ok(rcSrc.includes('apiLatencyTracker.record(durationMs)'), 'request-context.js must record non-AI API latencies');

  const srvSrc = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.ok(srvSrc.includes("require('./ai/model-registry')"), 'server.js must wire AI model registry');
  assert.ok(srvSrc.includes("require('./strategy-engine/quarantine')"), 'server.js must wire strategy quarantine');
  assert.ok(srvSrc.includes("require('./controllers/preferences')"), 'server.js must wire preferences controller');
  assert.ok(srvSrc.includes("app.get('/api/system/metrics'"), 'server.js must expose /api/system/metrics');
  assert.ok(srvSrc.includes("app.get('/api/preferences'"), 'server.js must expose GET /api/preferences');
  assert.ok(srvSrc.includes("app.put('/api/preferences'"), 'server.js must expose PUT /api/preferences');
  assert.ok(srvSrc.includes("app.get('/api/macro/policy'"), 'server.js must expose GET /api/macro/policy');
  assert.ok(srvSrc.includes("app.get('/api/trades/quant-metrics'"), 'server.js must expose GET /api/trades/quant-metrics');
  assert.ok(srvSrc.includes("app.post('/api/signals/evaluate'"), 'server.js must expose POST /api/signals/evaluate');
  assert.ok(srvSrc.includes("app.post('/api/smc/analyze'"), 'server.js must expose POST /api/smc/analyze');
  assert.ok(srvSrc.includes("app.post('/api/radar/rank'"), 'server.js must expose POST /api/radar/rank');
  assert.ok(srvSrc.includes("app.post('/api/notifications/evaluate'"), 'server.js must expose POST /api/notifications/evaluate');
  assert.ok(srvSrc.includes("require('./queues/job-queue')"), 'server.js must wire persistent job queue');

  const journalSrc = fs.readFileSync(path.join(__dirname, '..', 'services', 'trade-journal.js'), 'utf8');
  assert.ok(journalSrc.includes("require('../risk/risk-guard')"), 'trade-journal.js must wire Risk Guard');
  assert.ok(journalSrc.includes('evaluateRiskGuard('), 'trade-journal.js must invoke evaluateRiskGuard in validateRisk');
});
