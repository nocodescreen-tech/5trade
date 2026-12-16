'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const EventBus = require('../core/event-bus');

const STATES = Object.freeze({
  DETECTED: 'DETECTED',
  APPROACHING: 'APPROACHING',
  ZONE_REACHED: 'ZONE_REACHED',
  AWAITING_CONFIRMATION: 'AWAITING_CONFIRMATION',
  CONFIRMED: 'CONFIRMED',
  PUBLISHED: 'PUBLISHED',
  INVALIDATED: 'INVALIDATED',
  EXPIRED: 'EXPIRED'
});

const TERMINAL_STATES = new Set([STATES.PUBLISHED, STATES.INVALIDATED, STATES.EXPIRED]);

function canonicalKey({ provider, symbol, tf, direction, zoneLow, zoneHigh }) {
  return `${provider}:${symbol}:${tf}:${direction}:${Number(zoneLow)}:${Number(zoneHigh)}`;
}

function createSetupTracker({ sql = null, filePath = null, eventBus = EventBus } = {}) {
  const storageFile = filePath || path.join(require('../core/dossiers').DATA_DIR, 'setup-watches.json');
  let initialized = false;
  let memoryCache = null;

  async function init() {
    if (initialized) return;
    if (sql) {
      await sql`create table if not exists setup_watches (
        id text primary key,
        watch_key text unique not null,
        symbol text not null,
        provider text not null,
        tf text not null,
        direction text not null,
        zone_low numeric not null,
        zone_high numeric not null,
        approach_distance numeric not null,
        invalidation numeric,
        state text not null,
        last_price numeric,
        last_tick_at bigint,
        strategy_id text,
        notes text,
        meta jsonb not null default '{}'::jsonb,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now()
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
      watchKey: r.watch_key || r.watchKey,
      symbol: r.symbol,
      provider: r.provider,
      tf: r.tf,
      direction: r.direction,
      zoneLow: Number(r.zone_low ?? r.zoneLow),
      zoneHigh: Number(r.zone_high ?? r.zoneHigh),
      approachDistance: Number(r.approach_distance ?? r.approachDistance),
      invalidation: r.invalidation == null ? null : Number(r.invalidation),
      state: r.state,
      lastPrice: r.last_price == null && r.lastPrice == null ? null : Number(r.last_price ?? r.lastPrice),
      lastTickAt: r.last_tick_at == null && r.lastTickAt == null ? null : Number(r.last_tick_at ?? r.lastTickAt),
      strategyId: r.strategy_id ?? r.strategyId ?? null,
      notes: r.notes ?? '',
      meta: r.meta || {},
      createdAt: r.created_at || r.createdAt,
      updatedAt: r.updated_at || r.updatedAt
    };
  }

  async function listWatches({ activeOnly = false } = {}) {
    await init();
    let rows;
    if (sql) {
      const dbRows = await sql`select * from setup_watches order by updated_at desc limit 100`;
      rows = dbRows.map(mapRow);
    } else {
      rows = loadFile().slice().sort((a, b) => Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0)).map(mapRow);
    }
    return activeOnly ? rows.filter((w) => !TERMINAL_STATES.has(w.state)) : rows;
  }

  async function registerWatch(input = {}) {
    await init();
    const symbol = String(input.symbol || '').trim();
    const provider = String(input.provider || 'deriv').trim().toLowerCase();
    const tf = String(input.tf || '15m').trim();
    const direction = String(input.direction || '').trim().toUpperCase();
    const zoneLow = Number(input.zoneLow);
    const zoneHigh = Number(input.zoneHigh);
    const approachDistance = Number(input.approachDistance);
    const invalidation = input.invalidation == null || input.invalidation === '' ? null : Number(input.invalidation);

    if (!symbol || !provider || !tf || !['BUY', 'SELL'].includes(direction)) {
      throw Error('Symbole, fournisseur, timeframe et direction (BUY/SELL) requis');
    }
    if (!Number.isFinite(zoneLow) || !Number.isFinite(zoneHigh) || zoneLow <= 0 || zoneHigh < zoneLow) {
      throw Error('Zone invalide (zoneLow <= zoneHigh > 0 requis)');
    }
    if (!Number.isFinite(approachDistance) || approachDistance <= 0) {
      throw Error('Distance d’approche positive requise');
    }
    if (invalidation !== null && (!Number.isFinite(invalidation) || invalidation <= 0)) {
      throw Error('Invalidation invalide');
    }

    const watchKey = canonicalKey({ provider, symbol, tf, direction, zoneLow, zoneHigh });
    const nowIso = new Date().toISOString();
    const id = 'sw_' + crypto.createHash('sha1').update(watchKey).digest('hex').slice(0, 12);

    const watch = {
      id,
      watchKey,
      symbol,
      provider,
      tf,
      direction,
      zoneLow,
      zoneHigh,
      approachDistance,
      invalidation,
      state: STATES.DETECTED,
      lastPrice: null,
      lastTickAt: null,
      strategyId: input.strategyId ? String(input.strategyId) : null,
      notes: input.notes ? String(input.notes).slice(0, 400) : '',
      meta: { surveillanceOnly: true, signal: false },
      createdAt: nowIso,
      updatedAt: nowIso
    };

    if (sql) {
      const rows = await sql`
        insert into setup_watches (
          id, watch_key, symbol, provider, tf, direction,
          zone_low, zone_high, approach_distance, invalidation,
          state, strategy_id, notes, meta, created_at, updated_at
        ) values (
          ${watch.id}, ${watch.watchKey}, ${watch.symbol}, ${watch.provider}, ${watch.tf}, ${watch.direction},
          ${watch.zoneLow}, ${watch.zoneHigh}, ${watch.approachDistance}, ${watch.invalidation},
          ${watch.state}, ${watch.strategyId}, ${watch.notes}, ${sql.json(watch.meta)}, now(), now()
        )
        on conflict (watch_key) do update set
          approach_distance = excluded.approach_distance,
          invalidation = excluded.invalidation,
          notes = excluded.notes,
          updated_at = now()
        returning *`;
      return mapRow(rows[0]);
    }

    const rows = loadFile();
    const idx = rows.findIndex((r) => (r.watchKey || r.watch_key) === watchKey);
    if (idx >= 0) {
      rows[idx] = { ...rows[idx], approachDistance, invalidation, notes: watch.notes, updatedAt: nowIso };
      saveFile(rows);
      return mapRow(rows[idx]);
    }
    rows.unshift(watch);
    saveFile(rows.slice(0, 200));
    return watch;
  }

  async function removeWatch(id) {
    await init();
    if (!id) return false;
    if (sql) {
      const rows = await sql`delete from setup_watches where id = ${String(id)} returning id`;
      return rows.length > 0;
    }
    const rows = loadFile();
    const next = rows.filter((r) => r.id !== String(id));
    if (next.length === rows.length) return false;
    saveFile(next);
    return true;
  }

  async function evaluateTick({ symbol, provider = 'deriv', price, tickAt = Date.now() } = {}) {
    await init();
    if (!symbol || !Number.isFinite(price) || price <= 0 || !Number.isSafeInteger(tickAt) || tickAt <= 0) {
      return { evaluated: 0, transitions: [], reason: 'Tick invalide ou horodatage manquant' };
    }
    const watches = await listWatches({ activeOnly: true });
    const matching = watches.filter((w) => w.symbol === symbol && w.provider === provider);
    const transitions = [];

    for (const w of matching) {
      if (w.lastTickAt !== null && tickAt <= w.lastTickAt) {
        continue; // Reject stale or duplicate tick
      }

      let nextState = w.state;
      const inZone = price >= w.zoneLow && price <= w.zoneHigh;
      const dist = inZone ? 0 : (price < w.zoneLow ? w.zoneLow - price : price - w.zoneHigh);
      const invalidated = w.invalidation !== null && (
        (w.direction === 'BUY' && price <= w.invalidation) ||
        (w.direction === 'SELL' && price >= w.invalidation)
      );

      if (invalidated) {
        nextState = STATES.INVALIDATED;
      } else if (inZone) {
        nextState = STATES.ZONE_REACHED;
      } else if (dist <= w.approachDistance && w.state === STATES.DETECTED) {
        nextState = STATES.APPROACHING;
      }

      const nowIso = new Date().toISOString();
      if (sql) {
        await sql`
          update setup_watches
          set state = ${nextState}, last_price = ${price}, last_tick_at = ${tickAt}, updated_at = now()
          where id = ${w.id}`;
      } else {
        const rows = loadFile();
        const idx = rows.findIndex((r) => r.id === w.id);
        if (idx >= 0) {
          rows[idx] = { ...rows[idx], state: nextState, lastPrice: price, lastTickAt: tickAt, updatedAt: nowIso };
          saveFile(rows);
        }
      }

      if (nextState !== w.state) {
        const payload = {
          id: w.id,
          symbol: w.symbol,
          provider: w.provider,
          tf: w.tf,
          direction: w.direction,
          previousState: w.state,
          state: nextState,
          price,
          tickAt,
          surveillanceOnly: true,
          signal: false
        };
        transitions.push(payload);
        if (eventBus && typeof eventBus.publish === 'function') {
          try {
            if (nextState === STATES.APPROACHING) eventBus.publish(eventBus.EVENTS.SETUP_APPROACHING, payload);
            else if (nextState === STATES.ZONE_REACHED) eventBus.publish(eventBus.EVENTS.SETUP_ZONE_REACHED, payload);
            else if (nextState === STATES.INVALIDATED) eventBus.publish(eventBus.EVENTS.SETUP_INVALIDATED, payload);
          } catch {}
        }
      }
    }

    return { evaluated: matching.length, transitions };
  }

  return {
    STATES,
    init,
    listWatches,
    registerWatch,
    removeWatch,
    evaluateTick
  };
}

let sharedTracker = null;
function getSharedSetupTracker() {
  if (!sharedTracker) {
    const DB = require('../core/db');
    sharedTracker = createSetupTracker({ sql: DB.isPg() ? DB.client() : null });
  }
  return sharedTracker;
}

module.exports = {
  STATES,
  createSetupTracker,
  getSharedSetupTracker
};
