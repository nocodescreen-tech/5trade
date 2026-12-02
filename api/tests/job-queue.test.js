'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createJobQueue, createJobWorker } = require('../queues/job-queue');

const silent = { warn() {}, log() {} };

test('job queue deduplicates by idempotencyKey and completes jobs', async () => {
  let clock = 1_700_000_000_000;
  const q = createJobQueue({ now: () => new Date(clock) });

  const first = await q.enqueue({ queue: 'alerts', jobType: 'telegram', idempotencyKey: 'sig-1', payload: { id: 1 } });
  const dup = await q.enqueue({ queue: 'alerts', jobType: 'telegram', idempotencyKey: 'sig-1', payload: { id: 1 } });

  assert.equal(first.deduplicated, false);
  assert.equal(dup.deduplicated, true);
  assert.equal(dup.job.id, first.job.id);

  const claimed = await q.claimNext('alerts');
  assert.equal(claimed.id, first.job.id);
  assert.equal(claimed.status, 'running');
  assert.equal(claimed.attempts, 1);
  assert.ok(claimed.lease_token);

  assert.equal(await q.claimNext('alerts'), null);

  const done = await q.complete(claimed.id, claimed.lease_token, { delivered: true });
  assert.equal(done.status, 'completed');
  assert.deepEqual(done.result, { delivered: true });
});

test('job queue retries with exponential backoff and marks terminal failure', async () => {
  let clock = 1_700_000_000_000;
  const q = createJobQueue({ now: () => new Date(clock) });

  const { job } = await q.enqueue({ queue: 'sync', jobType: 'candles', maxAttempts: 2 });
  const c1 = await q.claimNext('sync');
  const f1 = await q.fail(c1.id, c1.lease_token, 'timeout', { baseBackoffMs: 1000 });
  assert.equal(f1.status, 'pending');
  assert.equal(await q.claimNext('sync'), null);

  clock += 1000;
  const c2 = await q.claimNext('sync');
  assert.equal(c2.id, job.id);
  assert.equal(c2.attempts, 2);

  const f2 = await q.fail(c2.id, c2.lease_token, 'timeout again', { baseBackoffMs: 1000 });
  assert.equal(f2.status, 'failed');
  clock += 60_000;
  assert.equal(await q.claimNext('sync'), null);
});

test('expired lease is reclaimed after a crash and the stale worker cannot write', async () => {
  let clock = 1_700_000_000_000;
  const q = createJobQueue({ now: () => new Date(clock) });
  const { job } = await q.enqueue({ queue: 'q', jobType: 't', maxAttempts: 3 });

  const stale = await q.claimNext('q', { leaseMs: 5000, workerId: 'A' });
  clock += 6000; // worker A « meurt » : bail expiré
  const fresh = await q.claimNext('q', { leaseMs: 5000, workerId: 'B' });
  assert.equal(fresh.id, job.id, 'reprise après redémarrage');
  assert.notEqual(fresh.lease_token, stale.lease_token);

  // A se réveille : toutes ses écritures sont refusées.
  assert.equal(await q.complete(stale.id, stale.lease_token, { from: 'A' }), null);
  assert.equal(await q.fail(stale.id, stale.lease_token, 'A'), null);
  assert.equal(await q.heartbeat(stale.id, stale.lease_token), false);

  const done = await q.complete(fresh.id, fresh.lease_token, { from: 'B' });
  assert.deepEqual(done.result, { from: 'B' });
});

test('expired lease with exhausted attempts is reaped to failed instead of staying running', async () => {
  let clock = 1_700_000_000_000;
  const q = createJobQueue({ now: () => new Date(clock) });
  const { job } = await q.enqueue({ queue: 'q', jobType: 't', maxAttempts: 1 });
  await q.claimNext('q', { leaseMs: 1000 });
  clock += 2000;
  assert.equal(await q.claimNext('q'), null);
  assert.equal(await q.reapExpired('q'), 1);
  assert.equal((await q.get(job.id)).status, 'failed');
});

test('memory fallback can be forbidden so production never silently loses persistence', () => {
  assert.throws(() => createJobQueue({ sql: null, allowMemory: false }), /PostgreSQL requis/);
  assert.equal(createJobQueue().describe().persistent, false);
});

test('worker executes registered handlers, retries failures and reports stats', async () => {
  const q = createJobQueue();
  const seen = [];
  let failOnce = true;
  const worker = createJobWorker({
    queue: q, queueName: 'w', logger: silent, leaseMs: 5000,
    handlers: {
      ok: async payload => { seen.push(payload.n); return { n: payload.n * 2 }; },
      flaky: async () => { if (failOnce) { failOnce = false; throw new Error('boom'); } return 'ok'; }
    }
  });
  const a = await q.enqueue({ queue: 'w', jobType: 'ok', payload: { n: 21 } });
  const b = await q.enqueue({ queue: 'w', jobType: 'flaky', maxAttempts: 3 });
  const c = await q.enqueue({ queue: 'w', jobType: 'unknown', maxAttempts: 1 });

  assert.equal(await worker.runOnce(), true);
  assert.equal(await worker.runOnce(), true);
  assert.equal(await worker.runOnce(), true);

  assert.deepEqual((await q.get(a.job.id)).result, { n: 42 });
  assert.equal((await q.get(b.job.id)).status, 'pending');
  assert.match((await q.get(b.job.id)).last_error, /boom/);
  assert.equal((await q.get(c.job.id)).status, 'failed');
  const s = worker.status();
  assert.equal(s.completed, 1);
  assert.equal(s.failed, 2);
  assert.deepEqual(seen, [21]);
});
