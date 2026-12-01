const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const api = path.resolve(__dirname, '..');

function run(env, script) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '5trade-policy-'));
  try {
    const result = spawnSync(process.execPath, ['-e', script], {
      cwd: api,
      env: { ...process.env, DATABASE_URL: '', NODE_ENV: 'production',
        DATA_DIR: path.join(dir, 'data'),
        KNOWLEDGE_BASE_DIR: path.join(dir, 'knowledge'),
        UPLOADS_DIR: path.join(dir, 'uploads'), ...env },
      encoding: 'utf8', timeout: 10000
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr + result.stdout);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('production requires DATABASE_URL', () => {
  run({}, "const a=require('node:assert/strict');const db=require('./core/db');a.rejects(db.init(), /DATABASE_URL obligatoire/).catch(e=>{console.error(e);process.exitCode=1})");
});

test('development permits explicit local JSON mode', () => {
  run({ NODE_ENV: 'development' }, "const a=require('node:assert/strict');const db=require('./core/db');db.init().then(v=>{a.equal(v,false);a.equal(db.isPg(),false)}).catch(e=>{console.error(e);process.exitCode=1})");
});

test('production refuses fallback and closes failed SQL client', () => {
  run({ DATABASE_URL: 'postgres://test:placeholder@localhost/test' }, `
    const a=require('node:assert/strict');
    const Module=require('node:module');
    const original=Module._load;
    let closed=false;
    const fake=()=>Promise.reject(new Error('synthetic outage'));
    fake.end=async()=>{closed=true};
    Module._load=function(id,...args){return id==='postgres'?()=>fake:original.call(this,id,...args)};
    const db=require('./core/db');
    (async()=>{await a.rejects(db.init(), /PostgreSQL indisponible/);a.equal(db.isPg(),false);a.equal(db.client(),null);a.equal(closed,true)})().catch(e=>{console.error(e);process.exitCode=1});
  `);
});

test('production refuses an explicitly configured invalid data directory', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '5trade-invalid-dir-'));
  try {
    const file = path.join(dir, 'not-a-directory');
    fs.writeFileSync(file, 'fixture');
    run({ DATA_DIR: file }, "const a=require('node:assert/strict');a.throws(()=>require('./core/dossiers'), /Aucun dossier inscriptible pour DATA_DIR/)");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('concurrent local JSON writes remain individually atomic', () => {
  run({ NODE_ENV: 'development' }, `
    const a=require('node:assert/strict');
    const fs=require('node:fs/promises');
    const db=require('./core/db');
    (async()=> {
      await db.init();
      await Promise.all(Array.from({length:20},(_,i)=>db.kvEcrire('atomic-test',{i})));
      const value=await db.kvLire('atomic-test',null);
      a.ok(Number.isInteger(value.i)&&value.i>=0&&value.i<20);
      a.equal((await fs.readdir(db.DATA_DIR)).filter(x=>x.startsWith('atomic-test.json.')&&x.endsWith('.tmp')).length,0);
    })().catch(e=>{console.error(e);process.exitCode=1});
  `);
});
