'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('Live wiring: server.js, routes/v2.js, db.js, request-context.js and index.html wire V2.0 modules', () => {
  const dbSrc = fs.readFileSync(path.join(__dirname, '..', 'core', 'db.js'), 'utf8');
  assert.ok(dbSrc.includes("require('../db/migrator').runMigrations(sql)"), 'db.js must run versioned migrations on PG init');

  const rcSrc = fs.readFileSync(path.join(__dirname, '..', 'http', 'request-context.js'), 'utf8');
  assert.ok(rcSrc.includes("require('./metrics')"), 'request-context.js must wire latency telemetry');
  assert.ok(rcSrc.includes('apiLatencyTracker.record(durationMs)'), 'request-context.js must record non-AI API latencies');

  const srvSrc = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.ok(srvSrc.includes("require('./ai/model-registry')"), 'server.js must wire AI model registry');
  assert.ok(srvSrc.includes("require('./strategy-engine/quarantine')"), 'server.js must wire strategy quarantine');
  assert.ok(srvSrc.includes("require('./queues/job-queue')"), 'server.js must wire persistent job queue');
  assert.ok(srvSrc.includes("require('./routes/v2')"), 'server.js must mount modular routes/v2.js');
  assert.ok(srvSrc.includes('app.use(createV2Router('), 'server.js must mount createV2Router');

  const v2Src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'v2.js'), 'utf8');
  for (const ep of [
    "'/api/preferences'",
    "'/api/system/metrics'",
    "'/api/macro/policy'",
    "'/api/trades/quant-metrics'",
    "'/api/signals/evaluate'",
    "'/api/smc/analyze'",
    "'/api/radar/rank'",
    "'/api/notifications/evaluate'"
  ]) {
    assert.ok(v2Src.includes(ep), `routes/v2.js must expose ${ep}`);
  }

  const journalSrc = fs.readFileSync(path.join(__dirname, '..', 'services', 'trade-journal.js'), 'utf8');
  assert.ok(journalSrc.includes("require('../risk/risk-guard')"), 'trade-journal.js must wire Risk Guard');
  assert.ok(journalSrc.includes('evaluateRiskGuard('), 'trade-journal.js must invoke evaluateRiskGuard in validateRisk');

  const htmlSrc = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'index.html'), 'utf8');
  assert.ok(htmlSrc.includes('/src/i18n/translations.js'), 'index.html must load i18n');
  assert.ok(htmlSrc.includes('/src/services/api-client.js'), 'index.html must load api-client');
  assert.ok(htmlSrc.includes('/src/features/command-palette.js'), 'index.html must load command-palette');

  const openapi = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'http', 'openapi.json'), 'utf8'));
  assert.ok(openapi.paths['/api/signals/evaluate'], 'openapi.json must document /api/signals/evaluate');
  assert.ok(openapi.paths['/api/smc/analyze'], 'openapi.json must document /api/smc/analyze');
  assert.ok(openapi.paths['/api/radar/rank'], 'openapi.json must document /api/radar/rank');
  assert.ok(openapi.paths['/api/notifications/evaluate'], 'openapi.json must document /api/notifications/evaluate');
});
