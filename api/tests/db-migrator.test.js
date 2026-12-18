'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const migrator = require('../db/migrator');

function makeFakePg() {
  const migrations = new Map();
  const executed = [];
  const tx = Object.assign(
    async (strings, ...values) => {
      const q = strings.join('?').trim().toLowerCase();
      if (q.startsWith('select pg_advisory_xact_lock')) return [];
      if (q.startsWith('select version, checksum from schema_migrations')) {
        return Array.from(migrations.entries()).map(([version, checksum]) => ({ version, checksum }));
      }
      if (q.startsWith('insert into schema_migrations')) {
        migrations.set(values[0], values[1]);
        return [];
      }
      return [];
    },
    {
      unsafe: (stmt) => Object.assign(Promise.resolve([]), {
        simple: async () => { executed.push(stmt); return []; }
      })
    }
  );
  return {
    executed,
    migrations,
    begin: async (fn) => fn(tx)
  };
}

test('listMigrationFiles loads 001-v2-core-tables without destructive SQL', () => {
  const files = migrator.listMigrationFiles();
  assert.ok(files.some(f => f.version === '001-v2-core-tables'));
  for (const f of files) {
    assert.deepEqual(migrator.detectDestructiveStatements(f.sql), []);
    assert.ok(f.statements.length > 0);
  }
});

test('runMigrations is idempotent and detects checksum drift', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), '5trade-mig-'));
  try {
    const f1 = path.join(tmp, '001-init.sql');
    fs.writeFileSync(f1, 'CREATE TABLE IF NOT EXISTS demo_t (id int PRIMARY KEY);', 'utf8');
    const pg = makeFakePg();

    const first = await migrator.runMigrations(pg, { dir: tmp });
    assert.deepEqual(first.applied, ['001-init']);
    assert.deepEqual(first.skipped, []);

    const second = await migrator.runMigrations(pg, { dir: tmp });
    assert.deepEqual(second.applied, []);
    assert.deepEqual(second.skipped, ['001-init']);

    fs.writeFileSync(f1, 'CREATE TABLE IF NOT EXISTS demo_t (id bigint PRIMARY KEY);', 'utf8');
    await assert.rejects(() => migrator.runMigrations(pg, { dir: tmp }), /Empreinte modifiée/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('runMigrations blocks destructive statements by default', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), '5trade-mig-dest-'));
  try {
    fs.writeFileSync(path.join(tmp, '001-bad.sql'), 'DROP TABLE trades;', 'utf8');
    const pg = makeFakePg();
    await assert.rejects(() => migrator.runMigrations(pg, { dir: tmp }), /Migration destructive bloquée/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('the migration body is sent unchanged through the PostgreSQL simple protocol', async () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'5trade-mig-block-'));
  const sql='DO $$ BEGIN PERFORM 1; PERFORM 2; END $$;\n';
  try {
    fs.writeFileSync(path.join(dir,'001-block.sql'),sql);
    const pg=makeFakePg();
    await migrator.runMigrations(pg,{dir});
    assert.deepEqual(pg.executed,[sql]);
    assert.equal(pg.migrations.get('001-block'),migrator.sha256(sql));
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
