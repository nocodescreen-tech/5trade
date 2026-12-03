'use strict';
/**
 * 5TRADE PRO V2.0 — Test de démarrage réel de api/server.js (P0).
 *
 * Lance réellement `node api/server.js` dans un sous-processus isolé,
 * vérifie que le serveur démarre sans crash (tous imports/routers/workers résolus),
 * répond 200 sur /health et s'arrête proprement.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

test('Real server boot: api/server.js starts cleanly, serves /health and shuts down', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), '5trade-boot-'));
  const port = 39000 + Math.floor(Math.random() * 2000);
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: {
      ...process.env,
      NODE_ENV: 'development',
      PORT: String(port),
      DATABASE_URL: '',
      DATA_DIR: tmpDir,
      TELEGRAM_BOT_TOKEN: '',
      NVIDIA_API_KEY: ''
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let stderr = '', stdout = '';
  child.stderr.on('data', d => { stderr += d.toString(); });
  child.stdout.on('data', d => { stdout += d.toString(); });

  try {
    let ok = false;
    const deadline = Date.now() + 25000;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) {
        throw new Error(`server.js exited prematurely with code ${child.exitCode}: ${stderr.slice(0, 400)} | stdout=${stdout.slice(0, 400)}`);
      }
      try {
        const res = await fetch(`http://127.0.0.1:${port}/health`);
        if (res.status === 200) {
          const body = await res.json();
          assert.equal(body.ok, true);
          ok = true;
          break;
        }
      } catch {
        // Server still booting
      }
      await new Promise(r => setTimeout(r, 250));
    }
    assert.equal(ok, true, `server.js did not become healthy in time. stderr=${stderr.slice(0, 400)} | stdout=${stdout.slice(0, 600)}`);
  } finally {
    child.kill('SIGTERM');
    await new Promise(resolve => {
      const t = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 3000);
      child.once('exit', () => { clearTimeout(t); resolve(); });
    });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
