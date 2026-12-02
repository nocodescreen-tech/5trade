'use strict';
/**
 * 5TRADE PRO V2.0 — File de tâches persistante avec idempotence et backoff.
 *
 * Utilise la table PostgreSQL `background_jobs` quand un client SQL est fourni,
 * ou un stockage mémoire/KV injecté pour les tests et le mode dev local.
 */
const { randomUUID } = require('node:crypto');

function createJobQueue({ sql = null, now = () => new Date() } = {}) {
  const mem = new Map();

  async function enqueue({ queue = 'default', jobType, payload = {}, idempotencyKey = null, maxAttempts = 3, delayMs = 0 }) {
    if (!jobType || typeof jobType !== 'string') {
      throw new Error('jobType requis');
    }
    const id = 'job_' + randomUUID().replace(/-/g, '');
    const createdAt = now();
    const runAfter = new Date(createdAt.getTime() + Math.max(0, Number(delayMs) || 0));
    const attemptsCap = Math.max(1, Math.min(20, Math.round(Number(maxAttempts) || 3)));

    if (sql) {
      if (idempotencyKey) {
        const rows = await sql`
          insert into background_jobs (id, queue, job_type, idempotency_key, payload, status, attempts, max_attempts, run_after, created_at, updated_at)
          values (${id}, ${queue}, ${jobType}, ${idempotencyKey}, ${sql.json(payload)}, 'pending', 0, ${attemptsCap}, ${runAfter}, ${createdAt}, ${createdAt})
          on conflict (idempotency_key) do nothing
          returning *
        `;
        if (rows.length > 0) return { deduplicated: false, job: rows[0] };
        const existing = await sql`select * from background_jobs where idempotency_key = ${idempotencyKey} limit 1`;
        return { deduplicated: true, job: existing[0] };
      }
      const rows = await sql`
        insert into background_jobs (id, queue, job_type, payload, status, attempts, max_attempts, run_after, created_at, updated_at)
        values (${id}, ${queue}, ${jobType}, ${sql.json(payload)}, 'pending', 0, ${attemptsCap}, ${runAfter}, ${createdAt}, ${createdAt})
        returning *
      `;
      return { deduplicated: false, job: rows[0] };
    }

    if (idempotencyKey) {
      for (const existing of mem.values()) {
        if (existing.idempotency_key === idempotencyKey) {
          return { deduplicated: true, job: { ...existing } };
        }
      }
    }
    const job = {
      id,
      queue,
      job_type: jobType,
      idempotency_key: idempotencyKey,
      payload,
      status: 'pending',
      attempts: 0,
      max_attempts: attemptsCap,
      run_after: runAfter,
      locked_until: null,
      last_error: null,
      result: null,
      created_at: createdAt,
      updated_at: createdAt
    };
    mem.set(id, job);
    return { deduplicated: false, job: { ...job } };
  }

  async function claimNext(queue = 'default', { leaseMs = 30000 } = {}) {
    const t = now();
    const lockedUntil = new Date(t.getTime() + Math.max(1000, leaseMs));

    if (sql) {
      const rows = await sql`
        update background_jobs
        set status = 'running',
            attempts = attempts + 1,
            locked_until = ${lockedUntil},
            updated_at = ${t}
        where id = (
          select id from background_jobs
          where queue = ${queue}
            and (
              (status = 'pending' and run_after <= ${t})
              or (status = 'running' and locked_until is not null and locked_until <= ${t})
            )
            and attempts < max_attempts
          order by run_after asc, created_at asc
          for update skip locked
          limit 1
        )
        returning *
      `;
      return rows[0] || null;
    }

    const candidates = Array.from(mem.values())
      .filter(j =>
        j.queue === queue &&
        j.attempts < j.max_attempts &&
        ((j.status === 'pending' && j.run_after <= t) ||
         (j.status === 'running' && j.locked_until && j.locked_until <= t))
      )
      .sort((a, b) => a.run_after - b.run_after || a.created_at - b.created_at);

    if (!candidates.length) return null;
    const job = candidates[0];
    job.status = 'running';
    job.attempts += 1;
    job.locked_until = lockedUntil;
    job.updated_at = t;
    return { ...job };
  }

  async function complete(id, result = null) {
    const t = now();
    if (sql) {
      const rows = await sql`
        update background_jobs
        set status = 'completed', locked_until = null, result = ${sql.json(result)}, updated_at = ${t}
        where id = ${id}
        returning *
      `;
      return rows[0] || null;
    }
    const job = mem.get(id);
    if (!job) return null;
    job.status = 'completed';
    job.locked_until = null;
    job.result = result;
    job.updated_at = t;
    return { ...job };
  }

  async function fail(id, errorMessage, { baseBackoffMs = 5000 } = {}) {
    const t = now();
    const msg = String(errorMessage || 'Erreur inconnue').slice(0, 1000);
    if (sql) {
      const existing = await sql`select attempts, max_attempts from background_jobs where id = ${id} limit 1`;
      if (!existing.length) return null;
      const terminal = existing[0].attempts >= existing[0].max_attempts;
      const nextStatus = terminal ? 'failed' : 'pending';
      const nextRun = terminal ? t : new Date(t.getTime() + baseBackoffMs * Math.pow(2, existing[0].attempts - 1));
      const rows = await sql`
        update background_jobs
        set status = ${nextStatus}, locked_until = null, last_error = ${msg}, run_after = ${nextRun}, updated_at = ${t}
        where id = ${id}
        returning *
      `;
      return rows[0] || null;
    }
    const job = mem.get(id);
    if (!job) return null;
    const terminal = job.attempts >= job.max_attempts;
    job.status = terminal ? 'failed' : 'pending';
    job.locked_until = null;
    job.last_error = msg;
    job.run_after = terminal ? t : new Date(t.getTime() + baseBackoffMs * Math.pow(2, job.attempts - 1));
    job.updated_at = t;
    return { ...job };
  }

  return { enqueue, claimNext, complete, fail };
}

module.exports = { createJobQueue };
