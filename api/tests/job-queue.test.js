'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createJobQueue } = require('../queues/job-queue');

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

  assert.equal(await q.claimNext('alerts'), null);

  const done = await q.complete(claimed.id, { delivered: true });
  assert.equal(done.status, 'completed');
  assert.deepEqual(done.result, { delivered: true });
});

test('job queue retries with exponential backoff and marks terminal failure', async () => {
  let clock = 1_700_000_000_000;
  const q = createJobQueue({ now: () => new Date(clock) });

  const { job } = await q.enqueue({ queue: 'sync', jobType: 'candles', maxAttempts: 2 });
  const c1 = await q.claimNext('sync');
  const f1 = await q.fail(c1.id, 'timeout', { baseBackoffMs: 1000 });
  assert.equal(f1.status, 'pending');
  assert.equal(await q.claimNext('sync'), null);

  clock += 1000;
  const c2 = await q.claimNext('sync');
  assert.equal(c2.id, job.id);
  assert.equal(c2.attempts, 2);

  const f2 = await q.fail(c2.id, 'timeout again', { baseBackoffMs: 1000 });
  assert.equal(f2.status, 'failed');
  clock += 60_000;
  assert.equal(await q.claimNext('sync'), null);
});
