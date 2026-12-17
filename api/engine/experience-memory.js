'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const OUTCOMES = Object.freeze({
  OBSERVED: 'OBSERVED',
  CONFIRMED: 'CONFIRMED',
  INVALIDATED: 'INVALIDATED',
  CORRECT: 'CORRECT',
  INCORRECT: 'INCORRECT'
});

function createExperienceMemory({ sql = null, filePath = null } = {}) {
  const storageFile = filePath || path.join(require('../core/dossiers').DATA_DIR, 'setup-experiences.json');
  let initialized = false;
  let memoryCache = null;

  async function init() {
    if (initialized) return;
    if (sql) {
      await sql`create table if not exists setup_experiences (
        id text primary key,
        dedup_key text unique,
        user_id text not null default 'default',
        setup_id text,
        symbol text not null,
        provider text not null,
        tf text not null,
        strategy_id text,
        regime text,
        volatility_atr numeric,
        outcome text not null,
        structural_confirmed boolean not null default false,
        financial_outcome text not null default 'NONE',
        lesson text,
        meta jsonb not null default '{}'::jsonb,
        created_at timestamptz not null default now()
      )`;
      await sql`alter table setup_experiences add column if not exists dedup_key text unique`;
      await sql`alter table setup_experiences add column if not exists user_id text not null default 'default'`;
      await sql`alter table setup_experiences add column if not exists structural_confirmed boolean not null default false`;
      await sql`alter table setup_experiences add column if not exists financial_outcome text not null default 'NONE'`;
    }
    initialized = true;
  }

  function loadFile() {
    if (memoryCache) return memoryCache;
    try {
      if (fs.existsSync(storageFile)) {
        const parsed = JSON.parse(fs.readFileSync(storageFile, 'utf8'));
        memoryCache = Array.isArray(parsed) ? parsed : [];
        return memoryCache;
      }
    } catch {}
    memoryCache = [];
    return memoryCache;
  }

  function saveFile(rows) {
    memoryCache = rows;
    try {
      fs.mkdirSync(path.dirname(storageFile), { recursive: true });
      fs.writeFileSync(storageFile, JSON.stringify(rows, null, 2));
    } catch {}
  }

  function mapRow(r) {
    return {
      id: r.id,
      userId: r.user_id ?? r.userId ?? 'default',
      setupId: r.setup_id ?? r.setupId ?? null,
      symbol: r.symbol,
      provider: r.provider,
      tf: r.tf,
      strategyId: r.strategy_id ?? r.strategyId ?? null,
      regime: r.regime || 'UNKNOWN',
      volatilityAtr: r.volatility_atr == null && r.volatilityAtr == null ? null : Number(r.volatility_atr ?? r.volatilityAtr),
      outcome: r.outcome,
      structuralConfirmed: Boolean(r.structural_confirmed ?? r.structuralConfirmed),
      financialOutcome: r.financial_outcome ?? r.financialOutcome ?? 'NONE',
      lesson: r.lesson || '',
      meta: r.meta || {},
      createdAt: r.created_at || r.createdAt
    };
  }

  async function recordExperience(input = {}) {
    await init();
    const userId = String(input.userId || 'default').trim() || 'default';
    const symbol = String(input.symbol || '').trim();
    const provider = String(input.provider || 'deriv').trim().toLowerCase();
    const tf = String(input.tf || '15m').trim();
    const outcome = String(input.outcome || OUTCOMES.OBSERVED).trim().toUpperCase();
    if (!symbol || !provider || !tf || !Object.values(OUTCOMES).includes(outcome)) {
      throw Error('Symbole, fournisseur, timeframe et outcome valides requis');
    }
    const structuralConfirmed = input.structuralConfirmed !== undefined
      ? Boolean(input.structuralConfirmed)
      : outcome === OUTCOMES.CONFIRMED;
    const rawFin = String(input.financialOutcome || 'NONE').trim().toUpperCase();
    const financialOutcome = ['WIN', 'LOSS', 'BREAKEVEN', 'NONE'].includes(rawFin) ? rawFin : 'NONE';
    const lesson = input.lesson ? String(input.lesson).slice(0, 500) : '';
    const tickPart = input.meta && input.meta.tickAt != null ? String(input.meta.tickAt) : '';
    const dedupKey = input.dedupKey
      ? String(input.dedupKey)
      : crypto.createHash('sha1').update(`${userId}|${input.setupId || ''}|${symbol}|${provider}|${tf}|${outcome}|${tickPart}|${lesson}`).digest('hex');
    const id = 'exp_' + dedupKey.slice(0, 12);
    const entry = {
      id,
      dedupKey,
      userId,
      setupId: input.setupId ? String(input.setupId) : null,
      symbol,
      provider,
      tf,
      strategyId: input.strategyId ? String(input.strategyId) : null,
      regime: input.regime ? String(input.regime).toUpperCase() : 'UNKNOWN',
      volatilityAtr: Number.isFinite(Number(input.volatilityAtr)) ? Number(input.volatilityAtr) : null,
      outcome,
      structuralConfirmed,
      financialOutcome,
      lesson,
      meta: { ...(input.meta && typeof input.meta === 'object' ? input.meta : {}), requiresOosValidation: true },
      createdAt: new Date().toISOString()
    };

    if (sql) {
      const rows = await sql`
        insert into setup_experiences (
          id, dedup_key, user_id, setup_id, symbol, provider, tf, strategy_id, regime, volatility_atr, outcome, structural_confirmed, financial_outcome, lesson, meta, created_at
        ) values (
          ${entry.id}, ${entry.dedupKey}, ${entry.userId}, ${entry.setupId}, ${entry.symbol}, ${entry.provider}, ${entry.tf}, ${entry.strategyId},
          ${entry.regime}, ${entry.volatilityAtr}, ${entry.outcome}, ${entry.structuralConfirmed}, ${entry.financialOutcome}, ${entry.lesson}, ${sql.json(entry.meta)}, now()
        )
        on conflict (dedup_key) do nothing
        returning *`;
      if (rows.length) return mapRow(rows[0]);
      const existing = await sql`select * from setup_experiences where dedup_key = ${entry.dedupKey} limit 1`;
      return existing.length ? mapRow(existing[0]) : entry;
    }

    const rows = loadFile();
    const dup = rows.find((r) => (r.dedupKey || r.dedup_key) === dedupKey || r.id === id);
    if (dup) return mapRow(dup);
    rows.unshift(entry);
    saveFile(rows.slice(0, 5000));
    return entry;
  }

  async function listExperiences({ userId = '', symbol = '', strategyId = '', limit = 50, offset = 0 } = {}) {
    await init();
    const safeLimit = Math.max(1, Math.min(500, Number(limit) || 50));
    const safeOffset = Math.max(0, Number(offset) || 0);
    if (sql) {
      const dbRows = await sql`
        select * from setup_experiences
        where (${userId} = '' or user_id = ${userId})
          and (${symbol} = '' or symbol = ${symbol})
          and (${strategyId} = '' or strategy_id = ${strategyId})
        order by created_at desc
        limit ${safeLimit} offset ${safeOffset}`;
      return dbRows.map(mapRow);
    }
    let rows = loadFile().map(mapRow);
    if (userId) rows = rows.filter((r) => r.userId === userId);
    if (symbol) rows = rows.filter((r) => r.symbol === symbol);
    if (strategyId) rows = rows.filter((r) => r.strategyId === strategyId);
    return rows.slice(safeOffset, safeOffset + safeLimit);
  }

  async function summarizeExperiences({ userId = '', symbol = '', strategyId = '' } = {}) {
    await init();
    const byOutcome = {};
    const byRegime = {};
    if (sql) {
      const outcomeRows = await sql`
        select outcome, count(*)::int as cnt from setup_experiences
        where (${userId} = '' or user_id = ${userId})
          and (${symbol} = '' or symbol = ${symbol})
          and (${strategyId} = '' or strategy_id = ${strategyId})
        group by outcome`;
      const regimeRows = await sql`
        select coalesce(regime, 'UNKNOWN') as regime, count(*)::int as cnt from setup_experiences
        where (${userId} = '' or user_id = ${userId})
          and (${symbol} = '' or symbol = ${symbol})
          and (${strategyId} = '' or strategy_id = ${strategyId})
        group by coalesce(regime, 'UNKNOWN')`;
      let total = 0;
      for (const r of outcomeRows) {
        byOutcome[r.outcome] = Number(r.cnt);
        total += Number(r.cnt);
      }
      for (const r of regimeRows) {
        byRegime[r.regime] = Number(r.cnt);
      }
      return { total, byOutcome, byRegime, requiresOosValidation: true };
    }
    let rows = loadFile().map(mapRow);
    if (userId) rows = rows.filter((r) => r.userId === userId);
    if (symbol) rows = rows.filter((r) => r.symbol === symbol);
    if (strategyId) rows = rows.filter((r) => r.strategyId === strategyId);
    for (const r of rows) {
      byOutcome[r.outcome] = (byOutcome[r.outcome] || 0) + 1;
      byRegime[r.regime] = (byRegime[r.regime] || 0) + 1;
    }
    return {
      total: rows.length,
      byOutcome,
      byRegime,
      requiresOosValidation: true
    };
  }

  return {
    OUTCOMES,
    init,
    recordExperience,
    listExperiences,
    summarizeExperiences
  };
}

let sharedMemory = null;
function getSharedExperienceMemory() {
  if (!sharedMemory) {
    const DB = require('../core/db');
    sharedMemory = createExperienceMemory({ sql: DB.isPg() ? DB.client() : null });
  }
  return sharedMemory;
}

module.exports = {
  OUTCOMES,
  createExperienceMemory,
  getSharedExperienceMemory
};
