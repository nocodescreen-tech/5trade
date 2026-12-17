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
        setup_id text,
        symbol text not null,
        provider text not null,
        tf text not null,
        strategy_id text,
        regime text,
        volatility_atr numeric,
        outcome text not null,
        lesson text,
        meta jsonb not null default '{}'::jsonb,
        created_at timestamptz not null default now()
      )`;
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
      setupId: r.setup_id ?? r.setupId ?? null,
      symbol: r.symbol,
      provider: r.provider,
      tf: r.tf,
      strategyId: r.strategy_id ?? r.strategyId ?? null,
      regime: r.regime || 'UNKNOWN',
      volatilityAtr: r.volatility_atr == null && r.volatilityAtr == null ? null : Number(r.volatility_atr ?? r.volatilityAtr),
      outcome: r.outcome,
      lesson: r.lesson || '',
      meta: r.meta || {},
      createdAt: r.created_at || r.createdAt
    };
  }

  async function recordExperience(input = {}) {
    await init();
    const symbol = String(input.symbol || '').trim();
    const provider = String(input.provider || 'deriv').trim().toLowerCase();
    const tf = String(input.tf || '15m').trim();
    const outcome = String(input.outcome || OUTCOMES.OBSERVED).trim().toUpperCase();
    if (!symbol || !provider || !tf || !Object.values(OUTCOMES).includes(outcome)) {
      throw Error('Symbole, fournisseur, timeframe et outcome valides requis');
    }
    const id = 'exp_' + crypto.randomBytes(6).toString('hex');
    const entry = {
      id,
      setupId: input.setupId ? String(input.setupId) : null,
      symbol,
      provider,
      tf,
      strategyId: input.strategyId ? String(input.strategyId) : null,
      regime: input.regime ? String(input.regime).toUpperCase() : 'UNKNOWN',
      volatilityAtr: Number.isFinite(Number(input.volatilityAtr)) ? Number(input.volatilityAtr) : null,
      outcome,
      lesson: input.lesson ? String(input.lesson).slice(0, 500) : '',
      meta: { ...(input.meta && typeof input.meta === 'object' ? input.meta : {}), requiresOosValidation: true },
      createdAt: new Date().toISOString()
    };

    if (sql) {
      const rows = await sql`
        insert into setup_experiences (
          id, setup_id, symbol, provider, tf, strategy_id, regime, volatility_atr, outcome, lesson, meta, created_at
        ) values (
          ${entry.id}, ${entry.setupId}, ${entry.symbol}, ${entry.provider}, ${entry.tf}, ${entry.strategyId},
          ${entry.regime}, ${entry.volatilityAtr}, ${entry.outcome}, ${entry.lesson}, ${sql.json(entry.meta)}, now()
        ) returning *`;
      return mapRow(rows[0]);
    }

    const rows = loadFile();
    rows.unshift(entry);
    saveFile(rows.slice(0, 500));
    return entry;
  }

  async function listExperiences({ symbol = '', strategyId = '', limit = 50 } = {}) {
    await init();
    let rows;
    if (sql) {
      const dbRows = await sql`select * from setup_experiences order by created_at desc limit 200`;
      rows = dbRows.map(mapRow);
    } else {
      rows = loadFile().map(mapRow);
    }
    if (symbol) rows = rows.filter((r) => r.symbol === symbol);
    if (strategyId) rows = rows.filter((r) => r.strategyId === strategyId);
    return rows.slice(0, Math.max(1, Math.min(200, Number(limit) || 50)));
  }

  async function summarizeExperiences({ symbol = '', strategyId = '' } = {}) {
    const rows = await listExperiences({ symbol, strategyId, limit: 200 });
    const byOutcome = {};
    const byRegime = {};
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
