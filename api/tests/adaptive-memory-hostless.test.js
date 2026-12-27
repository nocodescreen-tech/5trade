'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

test('default adaptive compiler writes to configured state volume, not read-only application, and reloads after restart', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adaptive-hostless-'));
  try {
    const cwd = path.resolve(__dirname, '..');
    const env = { ...process.env, NODE_ENV: 'production',
      DATA_DIR: path.join(root, 'data'), KNOWLEDGE_BASE_DIR: path.join(root, 'kb'), UPLOADS_DIR: path.join(root, 'uploads') };
    const run = (script) => {
      const child = spawnSync(process.execPath, ['-e', script], { cwd, env, encoding: 'utf8' });
      assert.equal(child.status, 0, child.stderr || child.stdout);
      return JSON.parse(child.stdout);
    };
    const first = run(`
      const fs = require('node:fs');
      const path = require('node:path');
      const { AdaptiveCompiler } = require('./engine/adaptive-compiler');
      const compiler = new AdaptiveCompiler();
      // Simulate an immutable application image while allowing state volume writes.
      const write = fs.writeFileSync;
      fs.writeFileSync = (target, ...args) => {
        if (typeof target === 'string' && !path.resolve(target).startsWith(path.resolve(process.env.DATA_DIR) + path.sep))
          throw Object.assign(new Error('read-only image'), {code:'EROFS'});
        return write(target, ...args);
      };
      const report = compiler.compile({id:'test-hostless-research', title:'IFVG + BOS',
        content:'Contexte H1, IFVG et BOS sur M5.'}, { provider:'deriv' });
      console.log(JSON.stringify({store:compiler.memory.storePath, compiled:report.compiled,
        executable:report.executable, verified:report.exactContract.verified,
        hash:compiler.memory.get('strategy','test-hostless-research').hash}));
    `);
    assert.equal(first.store, path.join(env.DATA_DIR, 'adaptive-memory-v3.json'));
    assert.equal(first.compiled, true);
    assert.equal(first.executable, false);
    assert.equal(first.verified, false);
    assert.ok(fs.existsSync(first.store));
    const second = run(`
      const { AdaptiveCompiler } = require('./engine/adaptive-compiler');
      const compiler = new AdaptiveCompiler();
      console.log(JSON.stringify({store:compiler.memory.storePath,
        hash:compiler.memory.get('strategy','test-hostless-research')?.hash}));
    `);
    assert.equal(second.store, first.store);
    assert.equal(second.hash, first.hash);
    assert.ok(first.hash);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
