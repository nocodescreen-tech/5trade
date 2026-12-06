'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const postgres = require('postgres');
const { appliquer } = require('../db/migrer-phase2');
const Paper = require('../engine/paper-observations');
const Telegram = require('../delivery/telegram-outbox');

const url = process.env.TEST_DATABASE_URL || '';

function disposableDatabase(target) {
  if (!target) return false;
  try {
    const parsed = new URL(target);
    const database = parsed.pathname.replace(/^\//, '').toLowerCase();
    return ['localhost','127.0.0.1','[::1]'].includes(parsed.hostname) && database === '5trade_test' && parsed.username === '5trade_ci';
  } catch {
    return false;
  }
}

test('PostgreSQL integration target is explicitly disposable', { skip: !url }, () => {
  assert.equal(disposableDatabase(url), true,
    'TEST_DATABASE_URL doit viser 5trade_ci@localhost/5trade_test');
});

test('phase 2 migration is idempotent and persistent queues keep evidence', { skip: !url }, async () => {
  assert.equal(disposableDatabase(url), true,
    'refus de connecter les tests à une base non jetable');

  const sql = postgres(url, { max: 2, onnotice: () => {} });
  try {
    const first = await appliquer(url, { silencieux: true });
    const second = await appliquer(url, { silencieux: true });
    assert.equal(first.tables.length, 9);
    assert.deepEqual(second.tables, first.tables);

    const suffix = `${process.pid}-${Date.now()}`;
    const archive=require('../data-engine/provider-candles').repository(sql);
    await archive.init();await archive.init();
    const symbol='CI_'+suffix,bar={t:60000,o:100,h:101,l:99,c:100,closed:true};
    assert.equal((await archive.write(symbol,'1m','provider-a',[bar])).ecrites,1);
    assert.equal((await archive.write(symbol,'1m','provider-a',[bar])).ecrites,0);
    await archive.write(symbol,'1m','provider-b',[{...bar,c:101}]);
    assert.equal((await archive.read(symbol,'1m','provider-a'))[0].c,100);
    assert.equal((await archive.read(symbol,'1m','provider-b'))[0].c,101);
    await assert.rejects(archive.write(symbol,'1m','provider-a',[{...bar,c:101}]),/Révision/);
    const paper = Paper.repository(sql);
    await paper.init();
    
    const observation = { id: `paper-${suffix}`, observedAt: Date.now(), strategyId: 'ci', strategyVersion: '1.0.0' };
    assert.equal(await paper.insert(observation), true);
    assert.equal(await paper.insert(observation), false);
    assert.equal((await paper.pending()).some(row => row.id === observation.id), true);
    assert.equal((await paper.claimDue()).some(row=>row.id===observation.id),true);
    assert.equal((await paper.claimDue()).some(row=>row.id===observation.id),false);
    assert.equal(await paper.resolve(observation.id, { status: 'expired_untriggered' }), true);
    assert.equal(await paper.resolve(observation.id, { status: 'stop_touched' }), false);

    const publications=require('../delivery/signal-publications').repository(sql);
    await publications.init();await publications.init();
    const key='publication-'+suffix;
    const envelope={symbol:'TEST_'+suffix,provider:'fixture',timeframe:'5m'};
    const claims=await Promise.all([publications.claim(key,42,envelope),publications.claim(key,42,envelope)]);
    assert.equal(claims.filter(Boolean).length,1);
    assert.equal(await publications.finish(key,{telegram:true}),'sent');
    assert((await publications.recent()).some(x=>x.signal.symbol===envelope.symbol&&x.state==='sent'&&x.channels.telegram===true));

    const outbox = Telegram.repository(sql);
    await outbox.init();
    
    const jobId = `telegram-${suffix}`;
    assert.equal(await outbox.enqueue(jobId, { text: 'CI only' }, Date.now() + 60000), true);
    assert.equal(await outbox.enqueue(jobId, { text: 'duplicate' }, Date.now() + 60000), false);
    const claimed = await outbox.claim();
    assert.equal(claimed.id, jobId);
    await outbox.finish(claimed, { ok: true, messageId: 42 });
    const status = await outbox.status();
    assert.equal(status.recent.some(row => row.id === jobId && row.state === 'sent'), true);
  } finally {
    await sql.end({ timeout: 5 });
  }
});

module.exports = { disposableDatabase };

test('legacy backup restore validates input and preserves transactional integrity', { skip: !url }, async () => {
  assert.equal(disposableDatabase(url), true);
  const DB = require('../core/db');
  const sql = postgres(url, { max: 2, onnotice: () => {} });
  const id = 'ci-restore-' + process.pid + '-' + Date.now();
  const at = '2025-01-01T00:00:00.000Z';
  const payload = { version: 1, mode: 'postgresql', kv: [{ key: id, data: { value: 1 } }], strategies: [{ id, data: { id }, created_at: at }], trades: [] };
  try {
    assert.equal(await DB.restaurer(payload, url), 2);
    assert.equal(await DB.restaurer(payload, url), 2);
    const rows = await sql`select data, created_at from strategies where id = ${id}`;
    assert.equal(rows.length, 1);
    assert.equal(new Date(rows[0].created_at).toISOString(), at);
    await assert.rejects(DB.restaurer({ ...payload, kv: [payload.kv[0], payload.kv[0]] }, url), /Sauvegarde invalide/);
    await assert.rejects(DB.restaurer({ ...payload, strategies: [{ ...payload.strategies[0], created_at: 'invalid' }] }, url), /Date invalide/);
    // PostgreSQL rejects a NUL in a text identifier. The earlier KV update
    // must roll back as part of the same transaction.
    await assert.rejects(DB.restaurer({ ...payload, kv: [{ key: id, data: { value: 2 } }], strategies: [{ id: id + String.fromCharCode(0), data: {} }] }, url));
    const [row] = await sql`select data from kv where key = ${id}`;
    assert.equal(row.data.value, 1);
  } finally {
    try {
      await sql`delete from kv where key = ${id}`;
      await sql`delete from strategies where id = ${id}`;
    } finally { await sql.end({ timeout: 5 }); }
  }
});
