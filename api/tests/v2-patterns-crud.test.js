'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), '5trade-patterns-crud-'));
process.env.DATA_DIR = TMP_DATA;
delete process.env.DATABASE_URL;

const DB = require('../core/db');
const { requestContext, apiLatencyTracker } = require('../http/request-context');
const { NATIVE_PATTERNS } = require('../engine/pattern-policy');
const { createV2Router } = require('../routes/v2');
const { createModelRegistry } = require('../ai/model-registry');
const { createJobQueue } = require('../queues/job-queue');

test('Patterns Catalog CRUD: auth, list native, create custom, toggle native & custom, delete custom', async () => {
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
    db: { kvLire: DB.kvLire, kvEcrire: DB.kvEcrire, listTrades: async () => [] },
    news: { calendrier: () => [] },
    apiLatencyTracker,
    aiModelRegistry: createModelRegistry({ models: [] }),
    jobQueue: createJobQueue()
  }));

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const authHeaders = { 'x-test-auth': 'ok', 'content-type': 'application/json' };

  try {
    // 1. Auth enforcement
    const unauth = await fetch(`${base}/api/patterns/catalog`);
    assert.equal(unauth.status, 401);

    // 2. List the executable diagnostic catalog
    const listRes = await fetch(`${base}/api/patterns/catalog`, { headers: authHeaders });
    assert.equal(listRes.status, 200);
    const listData = await listRes.json();
    assert.equal(listData.success, true);
    assert.equal(listData.native.length, NATIVE_PATTERNS.length);
    assert.ok(listData.native.some(p=>p.id==='pin-bar' && p.supportsDetection));
    assert.equal(listData.custom.length, 0);
    assert.equal(listData.total, NATIVE_PATTERNS.length);
    assert.ok(listData.native.some((p) => p.id === 'double-top' && p.native === true && p.enabled === true));

    // 3. Reject invalid custom pattern (name too short)
    const badRes = await fetch(`${base}/api/patterns/custom`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ name: 'X' })
    });
    assert.equal(badRes.status, 400);

    // 4. Create custom pattern
    const createRes = await fetch(`${base}/api/patterns/custom`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'Sweep London XAUUSD',
        category: 'structure',
        direction: 'BUY',
        description: 'Balayage liquidité asiatique + BOS M15',
        rules: 'Sweep Asian Low + M15 Bullish BOS'
      })
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.success, true);
    assert.equal(created.pattern.native, false);
    assert.equal(created.pattern.enabled, true);
    assert.equal(created.pattern.category, 'structure');
    assert.equal(created.pattern.direction, 'BUY');
    assert.equal(created.pattern.supportsDetection,false);
    assert.equal(created.pattern.mode,'documentation');
    const customId = created.pattern.id;
    const invalidSpec = await fetch(`${base}/api/patterns/custom`,{
      method:'POST',headers:authHeaders,
      body:JSON.stringify({name:'Diagnostic invalide',declarative:{version:1,conditions:[{metric:'bodyPct',op:'gte',value:101}]}})
    });
    assert.equal(invalidSpec.status,400);
    const declared = await fetch(`${base}/api/patterns/custom`,{
      method:'POST',headers:authHeaders,
      body:JSON.stringify({name:'Diagnostic valide',rules:'Notes conservées',declarative:{version:1,conditions:[{metric:'bodyPct',op:'gte',value:10}]}})
    });
    assert.equal(declared.status,201);
    assert.equal((await declared.json()).pattern.supportsDetection,true);

    // 5. Toggle native pattern (double-top -> false -> true)
    const toggleNat1 = await fetch(`${base}/api/patterns/double-top/toggle`, {
      method: 'PATCH',
      headers: authHeaders
    });
    assert.equal(toggleNat1.status, 200);
    const tNat1 = await toggleNat1.json();
    assert.equal(tNat1.native, true);
    assert.equal(tNat1.enabled, false);

    const toggleNat2 = await fetch(`${base}/api/patterns/double-top/toggle`, {
      method: 'PATCH',
      headers: authHeaders
    });
    assert.equal(toggleNat2.status, 200);
    const tNat2 = await toggleNat2.json();
    assert.equal(tNat2.enabled, true);

    // 6. Toggle custom pattern -> false
    const toggleCust = await fetch(`${base}/api/patterns/${encodeURIComponent(customId)}/toggle`, {
      method: 'PATCH',
      headers: authHeaders
    });
    assert.equal(toggleCust.status, 200);
    const tCust = await toggleCust.json();
    assert.equal(tCust.native, false);
    assert.equal(tCust.enabled, false);

    // 7. Delete custom pattern
    const delRes = await fetch(`${base}/api/patterns/custom/${encodeURIComponent(customId)}`, {
      method: 'DELETE',
      headers: authHeaders
    });
    assert.equal(delRes.status, 200);
    const delData = await delRes.json();
    assert.equal(delData.success, true);
    assert.equal(delData.deleted, customId);

    // 8. Second delete returns 404
    const delAgain = await fetch(`${base}/api/patterns/custom/${encodeURIComponent(customId)}`, {
      method: 'DELETE',
      headers: authHeaders
    });
    assert.equal(delAgain.status, 404);
  } finally {
    server.close();
    fs.rmSync(TMP_DATA, { recursive: true, force: true });
  }
});
