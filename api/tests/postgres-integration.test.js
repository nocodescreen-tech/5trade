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
    // CI-only acceptance fixture: no network delivery or broker order.
    const attempts=await Promise.allSettled([
      publications.finish(key,{telegram:true,email:true}),
      publications.finish(key,{telegram:true,email:true})
    ]);
    assert.equal(attempts.filter(x=>x.status==='fulfilled'&&x.value==='sent').length,1);
    assert.equal(attempts.filter(x=>x.status==='rejected').length,1);
    await assert.rejects(publications.finish('unknown-'+suffix,{email:true}),/non enregistré/);
    const persisted=(await publications.recent()).find(x=>x.publication_key===key);
    assert.equal(String(persisted.evaluation_id),'42');
    assert.deepEqual(persisted.signal,envelope);
    assert.equal(persisted.state,'sent');
    assert.equal(persisted.channels.telegram,true);
    assert.equal(persisted.channels.email,true);
    // A fresh client must see the exact same durable receipt and refuse replay.
    const restarted=postgres(url,{max:1,onnotice:()=>{}});
    try{
      const recovered=require('../delivery/signal-publications').repository(restarted);
      assert.equal(await recovered.claim(key,43,envelope),false);
      const row=(await recovered.recent()).find(x=>x.publication_key===key);
      assert.equal(row.state,'sent');
      assert.deepEqual(row.channels,persisted.channels);
    }finally{await restarted.end({timeout:5});}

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

test('legacy journal survives import and an empty writable cache on restart', {skip:!url}, async()=>{
  assert.equal(disposableDatabase(url),true);
  const fs=require('node:fs'), path=require('node:path'), os=require('node:os');
  const {execFileSync}=require('node:child_process');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'5trade-pg-journal-'));
  const inspect=path.join(__dirname,'../engine/journal-signaux.js');
  const source=path.join(dir,'legacy.json'), cache=path.join(dir,'cache','signals.json');
  const key='journal-rollout-'+process.pid+'-'+Date.now();
  const row={cle:key,at:Date.now(),provider:'fixture',symbol:'CI',resultat:'stop',r:-1};
  const raw=JSON.stringify({version:1,signaux:[row]},null,3)+'\n';
  fs.writeFileSync(source,raw,{mode:0o400});
  const conn=postgres(url,{max:1,onnotice:()=>{}});
  const env={...process.env,DATA_DIR:path.join(dir,'data'),KNOWLEDGE_BASE_DIR:path.join(dir,'kb'),
    UPLOADS_DIR:path.join(dir,'uploads'),JOURNAL_SIGNAUX_CACHE:cache};
  delete env.JOURNAL_SIGNAUX_FICHIER;
  delete env.JOURNAL_SIGNAUX_SOURCE;
  const script=`const assert=require('node:assert/strict'), j=require(${JSON.stringify(inspect)});
    const db=require('postgres')(process.env.TEST_DATABASE_URL,{max:1,onnotice:()=>{}});
    (async()=>{try{assert.equal((await j.initialiserStockage(db)).synchronise,true);
    assert(j.charger().signaux.some(s=>s.cle===${JSON.stringify(key)}));}finally{await db.end();}})()
    .catch(e=>{console.error(e);process.exitCode=1;});`;
  function boot(extra={}){
    execFileSync(process.execPath,['-e',script],{cwd:path.join(__dirname,'..'),env:{...env,...extra},timeout:10000});
  }
  try{
    boot({JOURNAL_SIGNAUX_SOURCE:source});
    assert.equal(fs.readFileSync(source,'utf8'),raw);
    assert.equal(fs.readFileSync(cache+'.source-avant-postgresql','utf8'),raw);
    const persisted=await conn`select data from signal_journal_records where cle=${key}`;
    assert.deepEqual(persisted[0].data,row);
    fs.rmSync(path.dirname(cache),{recursive:true,force:true});
    boot();
    assert(JSON.parse(fs.readFileSync(cache,'utf8')).signaux.some(s=>s.cle===key));
  }finally{
    try{await conn`delete from signal_journal_records where cle=${key}`;}
    finally{await conn.end({timeout:5});fs.rmSync(dir,{recursive:true,force:true});}
  }
});

test('automatic qualification fills an internal PostgreSQL gap without rewriting a revised candle', {skip:!url},async()=>{
  assert.equal(disposableDatabase(url),true);
  const sql=postgres(url,{max:2,onnotice:()=>{}});
  const archive=require('../data-engine/provider-candles').repository(sql);
  const load=require('../strategy-engine/auto-qualifier').loadOrSyncCandles;
  const symbol='GAP_'+process.pid+'_'+Date.now(),tf='5m',provider='deriv';
  const step=300000,start=1800000000000,asOf=start+5*step;
  const bar=i=>({t:start+i*step,o:100,h:102,l:99,c:100,closed:true,provider});
  const downloaded=[bar(0),bar(1),{...bar(2),c:101},bar(3),bar(4)];
  const deps={db:{isPg:()=>true},archive:{repository:()=>archive},clock:()=>asOf,
    history:{telecharger:async()=>({provider}),charger:()=>downloaded}};
  try{
    await archive.init();
    await archive.write(symbol,tf,provider,[bar(0),bar(2),bar(3)],asOf);
    const out=await load({symbol,tf,provider,autoSync:true,nombre:1000},deps);
    assert.equal(out.synced,true);
    assert.deepEqual(out.candles.map(row=>[row.t,row.c]),[0,1,2,3,4].map(i=>[bar(i).t,100]));
    assert.equal(out.revisionsPreserved,1);
    assert.deepEqual((await archive.read(symbol,tf,provider)).map(row=>row.t),downloaded.map(row=>row.t));
  }finally{await sql.end({timeout:5});}
});

test('the real startup migrator applies and rechecks the full SaaS SQL block', {skip:!url},async()=>{
  assert.equal(disposableDatabase(url),true);
  const db=require('../core/db');
  const old=process.env.DATABASE_URL;
  process.env.DATABASE_URL=url;
  try {
    assert.equal(await db.init(),true);
    const sql=db.client();
    const columns=await sql`select table_name,column_name from information_schema.columns
      where table_schema=current_schema() and table_name in ('trades','strategies') and column_name='user_id' order by table_name`;
    assert.deepEqual(columns.map(row=>row.table_name),['strategies','trades']);
    const migrations=require('../db/migrator');
    const next=await migrations.runMigrations(sql);
    assert.deepEqual(next.applied,[]);
    assert.ok(next.skipped.includes('003-multi-tenant-saas'));
    const [entry]=await sql`select checksum from schema_migrations where version='003-multi-tenant-saas'`;
    assert.equal(entry.checksum,migrations.listMigrationFiles().find(m=>m.version==='003-multi-tenant-saas').checksum);
  }finally{
    await db.close();
    if(old===undefined)delete process.env.DATABASE_URL;else process.env.DATABASE_URL=old;
  }
});

test('conversation threads survive PostgreSQL reconnect and refuse stale or foreign writes', {skip:!url}, async()=>{
  assert.equal(disposableDatabase(url),true);
  const sql=postgres(url,{max:2,onnotice:()=>{}}), second=postgres(url,{max:1,onnotice:()=>{}});
  const suffix='ci-chat-'+require('node:crypto').randomUUID(), owner=suffix+'-owner', outsider=suffix+'-outsider';
  const repo=require('../chat-crud/conversations').create({sqlFor:()=>sql,requireDatabase:true});
  const otherConnection=require('../chat-crud/conversations').create({sqlFor:()=>second,requireDatabase:true});
  const contents=[{id:'fixture',role:'user',texte:'Rejeu confirmé sans exécution',editable:true}];
  let thread=null;
  try{
    thread=await repo.add(owner);
    await assert.rejects(otherConnection.get(outsider,thread.id),e=>e.status===404);
    const attempts=await Promise.allSettled([
      repo.replace(owner,thread.id,0,contents),
      otherConnection.replace(owner,thread.id,0,contents)
    ]);
    assert.equal(attempts.filter(a=>a.status==='fulfilled').length,1);
    assert.equal(attempts.find(a=>a.status==='rejected').reason.status,409);
    const saved=await otherConnection.get(owner,thread.id);
    assert.deepEqual(saved.messages,contents);
    assert.equal(saved.revision,1);
    await assert.rejects(otherConnection.remove(outsider,thread.id),e=>e.status===404);
    assert.equal((await otherConnection.list(owner)).length,1);
  }finally{
    if(thread)await repo.remove(owner,thread.id);
    await Promise.all([sql.end({timeout:5}),second.end({timeout:5})]);
  }
});

test('90-day archive checkpoint and job identity survive a fresh PostgreSQL client', {skip:!url}, async()=>{
 assert.equal(disposableDatabase(url),true);
 const sql=postgres(url,{max:2,onnotice:()=>{}}),fresh=postgres(url,{max:1,onnotice:()=>{}});
 try{
  await appliquer(url,{silencieux:true});
  const D=require('../data-engine/specialist-archive-90d');
  const {createJobQueue}=require('../queues/job-queue');
  const owner='ci-research-'+process.pid+'-'+Date.now(),p=D.makePlan('R_75');
  const queue=createJobQueue({sql,allowMemory:false}),payload={owner,symbol:p.symbol,end:p.end,version:D.VERSION};
  const {job}=await queue.enqueue({queue:'ci-research-history',jobType:D.VERSION,payload,idempotencyKey:D.key(owner,p)});
  const store=D.receiptsRepository(sql);await store.init();await store.save(job.id,0,'a'.repeat(64));
  const recovered=D.receiptsRepository(fresh);await recovered.init();
  assert.equal((await recovered.list(job.id)).get(0),'a'.repeat(64));
  await recovered.save(job.id,0,'a'.repeat(64));await assert.rejects(recovered.save(job.id,0,'b'.repeat(64)),/différente/);
  const again=createJobQueue({sql:fresh,allowMemory:false});
  const duplicate=await again.enqueue({queue:'ci-research-history',jobType:D.VERSION,payload,idempotencyKey:D.key(owner,p)});
  assert.equal(duplicate.job.id,job.id);assert.equal(duplicate.deduplicated,true);
  assert.deepEqual(D.verifyJob({...await again.get(job.id),queue:'research-history'},owner,'R_75'),p);
  assert.throws(()=>D.verifyJob({...job,queue:'research-history'},'autre','R_75'),/introuvable/);
  await sql`delete from research_archive_pages where job_id=${job.id}`;
  await sql`delete from background_jobs where id=${job.id}`;
 }finally{await fresh.end();await sql.end();}
});
