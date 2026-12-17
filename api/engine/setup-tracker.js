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
  EXPIRED: 'EXPIRED',
  SUSPENDED: 'SUSPENDED',
  DATA_UNAVAILABLE: 'DATA_UNAVAILABLE'
});

const TERMINAL_STATES = new Set([STATES.PUBLISHED, STATES.INVALIDATED, STATES.EXPIRED, STATES.SUSPENDED]);

function canonicalKey({ provider, symbol, tf, direction, zoneLow, zoneHigh }) {
  return `${provider}:${symbol}:${tf}:${direction}:${Number(zoneLow)}:${Number(zoneHigh)}`;
}

function buildContractFields(w, overrides = {}) {
  const meta = (w && w.meta && typeof w.meta === 'object') ? w.meta : {};
  const status = overrides.status || w.state || STATES.DETECTED;
  const reasons = Array.isArray(overrides.reasons)
    ? overrides.reasons
    : (Array.isArray(meta.reasons) ? meta.reasons : []);
  const notifyOnApproach = Boolean(meta.notifyOnApproach);
  return {
    setup_id: w.id,
    instrument: w.symbol,
    fournisseur: w.provider,
    strategy_id: w.strategyId ?? null,
    rules_version: meta.rulesVersion || '1.0.0',
    timeframe_profile: Array.isArray(meta.timeframeProfile) && meta.timeframeProfile.length
      ? meta.timeframeProfile
      : [w.tf],
    source_candle_ids: Array.isArray(meta.sourceCandleIds) ? meta.sourceCandleIds : [],
    object_ids: Array.isArray(meta.objectIds) ? meta.objectIds : [],
    status,
    reasons,
    evaluated_at: overrides.evaluated_at || w.updatedAt || new Date().toISOString(),
    quality_status: overrides.quality_status || meta.qualityStatus || 'VALIDATED',
    notification_status: overrides.notification_status || meta.notificationStatus || (notifyOnApproach ? 'SURVEILLANCE_OPT_IN' : 'NONE')
  };
}

function formatSurveillanceAlert(transition) {
  const state = transition?.state;
  let tag = '[SURVEILLANCE / approche]';
  let label = 'Approche de zone';
  if (state === STATES.ZONE_REACHED || state === STATES.AWAITING_CONFIRMATION) {
    tag = '[ATTENTE / bougie ouverte]';
    label = state === STATES.AWAITING_CONFIRMATION ? 'Attente de clôture' : 'Zone atteinte (bougie ouverte)';
  } else if (state === STATES.INVALIDATED) {
    tag = '[SURVEILLANCE / invalidé]';
    label = 'Setup invalidé';
  }
  const dir = transition?.direction || '';
  const sym = transition?.symbol || '';
  const tf = transition?.tf || '';
  const price = transition?.price != null ? transition.price : '—';
  return {
    tag,
    label,
    title: `${tag} ${sym} ${tf} ${dir}`.trim(),
    message: `${tag} ${sym} (${transition?.provider || 'deriv'} · ${tf}) ${dir} @ ${price} — ${label}. Ceci est une alerte de surveillance, pas un signal qualifié.`,
    surveillanceOnly: true,
    signal: false,
    setupId: transition?.id,
    state,
    tickAt: transition?.tickAt || Date.now()
  };
}

function createSetupTracker({ sql = null, filePath = null, eventBus = EventBus, onSurveillanceAlert = null, onExperience = null } = {}) {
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
    const base = {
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
    return { ...base, contract: buildContractFields(base) };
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

    const notifyOnApproach = Boolean(input.notifyOnApproach);
    const meta = {
      surveillanceOnly: true,
      signal: false,
      notifyOnApproach,
      notificationStatus: notifyOnApproach ? 'SURVEILLANCE_OPT_IN' : 'NONE',
      rulesVersion: input.rulesVersion ? String(input.rulesVersion) : '1.0.0',
      timeframeProfile: Array.isArray(input.timeframeProfile) && input.timeframeProfile.length
        ? input.timeframeProfile.map(String)
        : [tf],
      sourceCandleIds: Array.isArray(input.sourceCandleIds) ? input.sourceCandleIds.map(String) : [],
      objectIds: Array.isArray(input.objectIds) ? input.objectIds.map(String) : [],
      reasons: Array.isArray(input.reasons) ? input.reasons.map(String) : [],
      qualityStatus: input.qualityStatus ? String(input.qualityStatus) : 'VALIDATED'
    };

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
      meta,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    watch.contract = buildContractFields(watch);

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

  async function evaluateTick({ symbol, provider = 'deriv', price, tickAt = Date.now(), awaitingClose = false } = {}) {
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
        nextState = awaitingClose ? STATES.AWAITING_CONFIRMATION : STATES.ZONE_REACHED;
      } else if (dist <= w.approachDistance && w.state === STATES.DETECTED) {
        nextState = STATES.APPROACHING;
      }

      const nowIso = new Date().toISOString();
      const updatedMeta = { ...(w.meta || {}) };
      let surveillanceAlert = null;

      if (nextState !== w.state) {
        const basePayload = {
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
        if (updatedMeta.notifyOnApproach === true) {
          surveillanceAlert = formatSurveillanceAlert(basePayload);
          updatedMeta.notificationStatus = 'SURVEILLANCE_SENT';
          if (typeof onSurveillanceAlert === 'function') {
            try {
              await onSurveillanceAlert(surveillanceAlert);
            } catch {
              updatedMeta.notificationStatus = 'SURVEILLANCE_ERROR';
            }
          }
          if (eventBus && typeof eventBus.publish === 'function') {
            try {
              eventBus.publish('setup.surveillance_alert', surveillanceAlert);
            } catch {}
          }
        }
        const contract = buildContractFields({ ...w, meta: updatedMeta, updatedAt: nowIso }, {
          status: nextState,
          evaluated_at: nowIso,
          notification_status: updatedMeta.notificationStatus
        });
        const payload = {
          ...basePayload,
          contract,
          ...(surveillanceAlert ? { surveillanceAlert } : {})
        };
        transitions.push(payload);
        if (eventBus && typeof eventBus.publish === 'function') {
          try {
            if (nextState === STATES.APPROACHING) eventBus.publish(eventBus.EVENTS.SETUP_APPROACHING, payload);
            else if (nextState === STATES.ZONE_REACHED || nextState === STATES.AWAITING_CONFIRMATION) eventBus.publish(eventBus.EVENTS.SETUP_ZONE_REACHED, payload);
            else if (nextState === STATES.INVALIDATED) eventBus.publish(eventBus.EVENTS.SETUP_INVALIDATED, payload);
          } catch {}
        }
        if (typeof onExperience === 'function' && (nextState === STATES.ZONE_REACHED || nextState === STATES.AWAITING_CONFIRMATION || nextState === STATES.INVALIDATED)) {
          try {
            await onExperience({
              setupId: w.id,
              symbol: w.symbol,
              provider: w.provider,
              tf: w.tf,
              strategyId: w.strategyId,
              outcome: nextState === STATES.INVALIDATED ? 'INVALIDATED' : 'OBSERVED',
              lesson: nextState === STATES.INVALIDATED ? `Invalidé @ ${price}` : `Zone atteinte @ ${price}`,
              meta: { state: nextState, direction: w.direction, price, tickAt }
            });
          } catch {}
        }
      }

      if (sql) {
        await sql`
          update setup_watches
          set state = ${nextState}, last_price = ${price}, last_tick_at = ${tickAt}, meta = ${sql.json(updatedMeta)}, updated_at = now()
          where id = ${w.id}`;
      } else {
        const rows = loadFile();
        const idx = rows.findIndex((r) => r.id === w.id);
        if (idx >= 0) {
          rows[idx] = { ...rows[idx], state: nextState, lastPrice: price, lastTickAt: tickAt, meta: updatedMeta, updatedAt: nowIso };
          saveFile(rows);
        }
      }
    }

    return { evaluated: matching.length, transitions };
  }

  async function expireStaleWatches(maxAgeMs = 86_400_000, nowMs = Date.now()) {
    await init();
    const active = await listWatches({ activeOnly: true });
    let expiredCount = 0;
    for (const w of active) {
      const updatedMs = Date.parse(w.updatedAt || w.createdAt || 0);
      if (Number.isFinite(updatedMs) && (nowMs - updatedMs) > maxAgeMs) {
        if (sql) {
          await sql`update setup_watches set state = ${STATES.EXPIRED}, updated_at = now() where id = ${w.id}`;
        } else {
          const rows = loadFile();
          const idx = rows.findIndex((r) => r.id === w.id);
          if (idx >= 0) {
            rows[idx] = { ...rows[idx], state: STATES.EXPIRED, updatedAt: new Date(nowMs).toISOString() };
            saveFile(rows);
          }
        }
        expiredCount++;
      }
    }
    return { expiredCount };
  }

  return {
    STATES,
    init,
    listWatches,
    registerWatch,
    removeWatch,
    evaluateTick,
    expireStaleWatches
  };
}

async function dispatchSurveillanceAlert(alert) {
  const token = String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = String(process.env.TELEGRAM_CHAT_ID || '').trim();
  if (!token || !chatId || !alert?.message || alert?.surveillanceOnly !== true || alert?.signal !== false) {
    return { sent: false, reason: 'skipped' };
  }
  const { fetchAvecReprise } = require('../core/reseau');
  const url = `https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`;
  const resp = await fetchAvecReprise(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text: alert.message,
      disable_web_page_preview: true
    })
  });
  return { sent: Boolean(resp?.ok), status: resp?.status || 0 };
}

let sharedTracker = null;
function getSharedSetupTracker() {
  if (!sharedTracker) {
    const DB = require('../core/db');
    const { getSharedExperienceMemory } = require('./experience-memory');
    sharedTracker = createSetupTracker({
      sql: DB.isPg() ? DB.client() : null,
      onSurveillanceAlert: dispatchSurveillanceAlert,
      onExperience: (exp) => getSharedExperienceMemory().recordExperience(exp)
    });
  }
  return sharedTracker;
}

module.exports = {
  STATES,
  buildContractFields,
  formatSurveillanceAlert,
  createSetupTracker,
  getSharedSetupTracker
};
