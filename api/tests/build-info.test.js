'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');

const { getBuildInfo } = require('../core/build-info');
const { requestContext, apiLatencyTracker } = require('../http/request-context');
const { createV2Router } = require('../routes/v2');
const { createModelRegistry } = require('../ai/model-registry');
const { createJobQueue } = require('../queues/job-queue');

test('getBuildInfo resolves env > build-meta.json > .git worktree > unknown', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), '5trade-build-info-'));
  try {
    // 1. Unknown when nothing is present
    const unknown = getBuildInfo({ env: {}, rootDir: tmp });
    assert.deepEqual(unknown, { commitSha: null, shortSha: null, source: 'unknown', builtAt: null });

    // 2. Worktree-style .git file pointing to a fake gitdir
    const gitdir = path.join(tmp, 'real-git');
    fs.mkdirSync(path.join(gitdir, 'refs/heads'), { recursive: true });
    fs.writeFileSync(path.join(gitdir, 'HEAD'), 'ref: refs/heads/main\n');
    const gitSha = 'bd95fcb03cad24ee4d444fdeb2e43d85d05ad96c';
    fs.writeFileSync(path.join(gitdir, 'refs/heads/main'), `${gitSha}\n`);
    fs.writeFileSync(path.join(tmp, '.git'), `gitdir: ${gitdir}\n`);

    const fromGit = getBuildInfo({ env: {}, rootDir: tmp });
    assert.equal(fromGit.commitSha, gitSha);
    assert.equal(fromGit.shortSha, 'bd95fcb');
    assert.equal(fromGit.source, 'git');

    // 3. build-meta.json overrides .git when no env var is set
    const metaSha = '9c2c6bd3f0550ac6fbaa9d536ef6b0ca89c150d4';
    fs.writeFileSync(path.join(tmp, 'build-meta.json'), JSON.stringify({
      commitSha: metaSha,
      builtAt: '2026-12-15T00:00:00.000Z'
    }));
    const fromMeta = getBuildInfo({ env: {}, rootDir: tmp });
    assert.equal(fromMeta.commitSha, metaSha);
    assert.equal(fromMeta.shortSha, '9c2c6bd');
    assert.equal(fromMeta.source, 'build-meta');
    assert.equal(fromMeta.builtAt, '2026-12-15T00:00:00.000Z');

    // 4. Environment variable overrides build-meta.json
    const envSha = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
    const fromEnv = getBuildInfo({ env: { HOSTLESS_GIT_COMMIT: envSha }, rootDir: tmp });
    assert.equal(fromEnv.commitSha, envSha);
    assert.equal(fromEnv.shortSha, 'a1b2c3d');
    assert.equal(fromEnv.source, 'env');

    // 5. Invalid non-hex env value is ignored cleanly
    const fallbackMeta = getBuildInfo({ env: { GIT_SHA: 'not-a-sha!!' }, rootDir: tmp });
    assert.equal(fallbackMeta.source, 'build-meta');
    assert.equal(fallbackMeta.commitSha, metaSha);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('GET /api/system/metrics exposes build info only when authenticated', async () => {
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
    news: { chargerCalendrier: async () => [] },
    apiLatencyTracker,
    aiModelRegistry: createModelRegistry({ models: [] }),
    jobQueue: createJobQueue()
  }));

  const server = await new Promise(resolve => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const unauth = await fetch(`${base}/api/system/metrics`);
    assert.equal(unauth.status, 401);

    const auth = await fetch(`${base}/api/system/metrics`, { headers: { 'x-test-auth': 'ok' } });
    assert.equal(auth.status, 200);
    const data = await auth.json();
    assert.equal(data.success, true);
    assert.ok(data.build && typeof data.build.source === 'string');
    assert.match(String(data.build.commitSha || ''), /^[0-9a-f]{40}$/);
  } finally {
    server.close();
  }
});
