'use strict';
/**
 * 5TRADE PRO V2.0 — File de tâches persistante avec idempotence, backoff et
 * baux protégés par jeton (fencing).
 *
 * - PostgreSQL (`background_jobs`) quand un client SQL est fourni. Doit être
 *   créée APRÈS DB.init() : avant, DB.client() vaut null et la file tomberait
 *   silencieusement en mémoire.
 * - Mémoire uniquement si `allowMemory: true` (tests, dev local sans base) ;
 *   `describe().persistent` le dit explicitement.
 *
 * Garanties :
 * - claimNext() attribue un `lease_token` unique. complete()/fail()/heartbeat()
 *   n'écrivent QUE si le jeton est toujours le jeton courant et le statut
 *   `running` : un worker obsolète (bail expiré puis repris) ne peut rien écraser.
 * - Un bail expiré est repris par un autre worker (reprise après redémarrage).
 * - Un bail expiré dont les tentatives sont épuisées passe en `failed`
 *   (reapExpired) au lieu de rester `running` pour toujours.
 */
const { randomUUID } = require('node:crypto');

function createJobQueue({ sql = null, now = () => new Date(), allowMemory = true } = {}) {
  if (!sql && !allowMemory) {
    throw new Error('File persistante : client PostgreSQL requis (appeler après DB.init())');
  }
  const mem = new Map();
  const persistent = !!sql;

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
      lease_token: null,
      locked_by: null,
      last_error: null,
      result: null,
      created_at: createdAt,
      updated_at: createdAt
    };
    mem.set(id, job);
    return { deduplicated: false, job: { ...job } };
  }

  /** Passe en `failed` les baux expirés sans tentative restante. */
  async function reapExpired(queue = 'default') {
    const t = now();
    if (sql) {
      const rows = await sql`
        update background_jobs
        set status = 'failed', locked_until = null, lease_token = null,
            last_error = coalesce(last_error, 'Bail expiré, tentatives épuisées'), updated_at = ${t}
        where queue = ${queue} and status = 'running'
          and locked_until is not null and locked_until <= ${t}
          and attempts >= max_attempts
        returning id
      `;
      return rows.length;
    }
    let n = 0;
    for (const j of mem.values()) {
      if (j.queue === queue && j.status === 'running' && j.locked_until && j.locked_until <= t && j.attempts >= j.max_attempts) {
        j.status = 'failed';
        j.locked_until = null;
        j.lease_token = null;
        j.last_error = j.last_error || 'Bail expiré, tentatives épuisées';
        j.updated_at = t;
        n++;
      }
    }
    return n;
  }

  async function claimNext(queue = 'default', { leaseMs = 30000, workerId = 'worker' } = {}) {
    const t = now();
    const lockedUntil = new Date(t.getTime() + Math.max(1000, leaseMs));
    const token = randomUUID();

    if (sql) {
      const rows = await sql`
        update background_jobs
        set status = 'running',
            attempts = attempts + 1,
            locked_until = ${lockedUntil},
            lease_token = ${token},
            locked_by = ${workerId},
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
    job.lease_token = token;
    job.locked_by = workerId;
    job.updated_at = t;
    return { ...job };
  }

  function ownsLease(job, token) {
    return !!job && job.status === 'running' && !!token && job.lease_token === token;
  }

  /** Prolonge le bail d'un job en cours. Retourne false si le bail a été perdu. */
  async function heartbeat(id, token, { leaseMs = 30000 } = {}) {
    const t = now();
    const lockedUntil = new Date(t.getTime() + Math.max(1000, leaseMs));
    if (sql) {
      const rows = await sql`
        update background_jobs set locked_until = ${lockedUntil}, updated_at = ${t}
        where id = ${id} and status = 'running' and lease_token = ${token}
        returning id
      `;
      return rows.length > 0;
    }
    const job = mem.get(id);
    if (!ownsLease(job, token)) return false;
    job.locked_until = lockedUntil;
    job.updated_at = t;
    return true;
  }

  async function complete(id, token, result = null) {
    const t = now();
    if (sql) {
      const rows = await sql`
        update background_jobs
        set status = 'completed', locked_until = null, lease_token = null, result = ${sql.json(result)}, updated_at = ${t}
        where id = ${id} and status = 'running' and lease_token = ${token}
        returning *
      `;
      return rows[0] || null;
    }
    const job = mem.get(id);
    if (!ownsLease(job, token)) return null;
    job.status = 'completed';
    job.locked_until = null;
    job.lease_token = null;
    job.result = result;
    job.updated_at = t;
    return { ...job };
  }

  async function fail(id, token, errorMessage, { baseBackoffMs = 5000 } = {}) {
    const t = now();
    const msg = String(errorMessage || 'Erreur inconnue').slice(0, 1000);
    if (sql) {
      const rows = await sql`
        update background_jobs
        set status = case when attempts >= max_attempts then 'failed' else 'pending' end,
            locked_until = null,
            lease_token = null,
            last_error = ${msg},
            run_after = case when attempts >= max_attempts then ${t}::timestamptz
                        else ${t}::timestamptz + make_interval(secs => (${baseBackoffMs}::float8 / 1000.0) * power(2, greatest(attempts - 1, 0))) end,
            updated_at = ${t}
        where id = ${id} and status = 'running' and lease_token = ${token}
        returning *
      `;
      return rows[0] || null;
    }
    const job = mem.get(id);
    if (!ownsLease(job, token)) return null;
    const terminal = job.attempts >= job.max_attempts;
    job.status = terminal ? 'failed' : 'pending';
    job.locked_until = null;
    job.lease_token = null;
    job.last_error = msg;
    job.run_after = terminal ? t : new Date(t.getTime() + baseBackoffMs * Math.pow(2, job.attempts - 1));
    job.updated_at = t;
    return { ...job };
  }

  async function get(id) {
    if (sql) {
      const rows = await sql`select * from background_jobs where id = ${id} limit 1`;
      return rows[0] || null;
    }
    const job = mem.get(id);
    return job ? { ...job } : null;
  }

  function describe() {
    return { persistent, backend: persistent ? 'postgresql' : 'memory' };
  }

  return { enqueue, claimNext, heartbeat, complete, fail, reapExpired, get, describe };
}

/**
 * Worker : réclame un job, exécute le handler de son type, prolonge le bail
 * pendant l'exécution, puis complete/fail avec le jeton. Si le bail est perdu
 * (handler trop long, process gelé), le résultat est abandonné sans écriture.
 */
function createJobWorker({ queue: jobQueue, queueName = 'default', handlers = {}, workerId = 'worker-' + randomUUID().slice(0, 8),
  leaseMs = 60000, pollMs = 5000, logger = console } = {}) {
  if (!jobQueue) throw new Error('createJobWorker : file requise');
  let timer = null;
  let running = false;
  let stopped = true;
  const stats = { processed: 0, completed: 0, failed: 0, staleDropped: 0, lastError: null, lastRunAt: null };

  async function runOnce() {
    if (running) return false;
    running = true;
    let job = null;
    let hb = null;
    try {
      await jobQueue.reapExpired(queueName);
      job = await jobQueue.claimNext(queueName, { leaseMs, workerId });
      if (!job) return false;
      stats.processed++;
      stats.lastRunAt = new Date().toISOString();
      const handler = handlers[job.job_type];
      const token = job.lease_token;
      let leaseLost = false;
      hb = setInterval(() => {
        jobQueue.heartbeat(job.id, token, { leaseMs }).then(ok => { if (!ok) leaseLost = true; }).catch(() => {});
      }, Math.max(500, Math.floor(leaseMs / 3)));
      if (typeof hb.unref === 'function') hb.unref();
      try {
        if (typeof handler !== 'function') throw new Error(`Aucun handler pour le type ${job.job_type}`);
        const result = await handler(job.payload, { job });
        const done = leaseLost ? null : await jobQueue.complete(job.id, token, result ?? null);
        if (!done) { stats.staleDropped++; logger.warn?.(`[jobs] ${job.id} : bail perdu, résultat abandonné`); }
        else stats.completed++;
      } catch (e) {
        stats.lastError = String(e?.message || e).slice(0, 300);
        const r = leaseLost ? null : await jobQueue.fail(job.id, token, stats.lastError);
        if (!r) stats.staleDropped++;
        else stats.failed++;
      }
      return true;
    } catch (e) {
      stats.lastError = String(e?.message || e).slice(0, 300);
      logger.warn?.(`[jobs] worker ${workerId} : ${stats.lastError}`);
      return false;
    } finally {
      if (hb) clearInterval(hb);
      running = false;
    }
  }

  function schedule() {
    if (stopped) return;
    timer = setTimeout(async () => {
      // Vide la file tant qu'il y a du travail, puis attend pollMs.
      while (!stopped && await runOnce()) { /* continuer */ }
      schedule();
    }, pollMs);
    if (typeof timer.unref === 'function') timer.unref();
  }

  return {
    start() { if (!stopped) return; stopped = false; schedule(); },
    stop() { stopped = true; if (timer) clearTimeout(timer); timer = null; },
    runOnce,
    status() { return { workerId, queue: queueName, active: !stopped, types: Object.keys(handlers), ...stats }; }
  };
}

module.exports = { createJobQueue, createJobWorker };
