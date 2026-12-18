/**
 * 5trade — couche de persistance
 *
 * • PostgreSQL si DATABASE_URL est défini (tables auto-créées)
 * • Repli automatique sur des fichiers JSON dans data/ sinon
 *
 * Le contenu est stocké en JSONB : la forme des objets reste identique,
 * aucune requête métier n'a besoin de changer.
 */
const path = require('path');
const fs = require('fs').promises;
const { randomUUID } = require('node:crypto');

// Dossier du repli « fichiers JSON » : résolu par dossiers.js, qui garantit qu'il
// est inscriptible (le code peut être monté en lecture seule sur un PaaS).
const { DATA_DIR } = require('./dossiers');

let sql = null;
let usePg = false;

const FILES = {
  account:    path.join(DATA_DIR, 'account.json'),
  sessions:   path.join(DATA_DIR, 'sessions.json'),
  otp:        path.join(DATA_DIR, 'otp.json'),
  history:    path.join(DATA_DIR, 'history.json'),
  strategies: path.join(DATA_DIR, 'strategies.json'),
  trades:     path.join(DATA_DIR, 'trades.json'),
  comptes:    path.join(DATA_DIR, 'comptes.json')
};

async function readJSON(file, fallback) {
  try { return JSON.parse(await fs.readFile(file, 'utf-8')); }
  catch { return fallback; }
}
const writeLocks = new Map();
async function writeJSON(file, data) {
  const prev = writeLocks.get(file) || Promise.resolve();
  const next = prev.catch(() => {}).then(async () => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    // Ecriture ATOMIQUE : on ecrit d'abord a cote, puis on renomme. Un
    // fs.writeFile direct expose a deux pannes : un process tue en cours
    // d'ecriture laisse un JSON tronque (donc illisible au redemarrage), et deux
    // ecritures simultanees s'ecrasent. Le rename, lui, est atomique.
    const temporaire = `${file}.${process.pid}.${randomUUID()}.tmp`;
    try {
      await fs.writeFile(temporaire, JSON.stringify(data, null, 2), { mode: 0o600, flag: 'wx' });
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          await fs.rename(temporaire, file);
          break;
        } catch (err) {
          if ((err.code === 'EPERM' || err.code === 'EBUSY') && attempt < 4) {
            await new Promise(r => setTimeout(r, 15 * (attempt + 1)));
            continue;
          }
          throw err;
        }
      }
    } finally {
      await fs.unlink(temporaire).catch(() => {});
    }
  });
  writeLocks.set(file, next);
  try {
    await next;
  } finally {
    if (writeLocks.get(file) === next) writeLocks.delete(file);
  }
}

async function init() {
  const url = process.env.DATABASE_URL;
  if (!url && process.env.NODE_ENV === 'production') {
    throw new Error('DATABASE_URL obligatoire en production');
  }
  if (url) {
    try {
      const postgres = require('postgres');
      // `max: 5` en dur bridait le pool : sous charge (scan + dashboard +
      // surveillance), les requêtes faisaient la queue sur cinq connexions.
      // Réglable par DB_MAX sans toucher au code, plafonné à 50 (au-delà, un
      // PaaS gratuit coupe de toute façon).
      const max = Number(process.env.DB_MAX) > 0
        ? Math.min(50, Math.round(Number(process.env.DB_MAX)))
        : 5;
      sql = postgres(url, { onnotice: () => {}, max });
      await sql`select 1`;
      await sql`
        create table if not exists kv (
          key  text primary key,
          data jsonb not null
        )`;
      await sql`
        create table if not exists strategies (
          id         text primary key,
          data       jsonb not null,
          created_at timestamptz default now()
        )`;
      await sql`
        create table if not exists trades (
          id         text primary key,
          data       jsonb not null,
          created_at timestamptz default now()
        )`;
      await require('../db/migrator').runMigrations(sql);
      usePg = true;
      const host = (url.match(/@([^/:]+)/) || [])[1] || '?';
      console.log(`   Stockage   : PostgreSQL (${host})`);
      await migrateFromFiles();
      return true;
    } catch (e) {
      const failedClient = sql;
      sql = null;
      usePg = false;
      if (failedClient) {
        try { await failedClient.end({ timeout: 5 }); } catch { /* client déjà fermé */ }
      }
      if (process.env.NODE_ENV === 'production') {
        throw new Error('PostgreSQL indisponible : démarrage refusé pour protéger les données');
      }
      console.error('   Stockage   : PostgreSQL indisponible → repli JSON local');
    }
  }
  console.log('   Stockage   : fichiers JSON locaux (data/)');
  return false;
}

const isPg = () => usePg;

/** Accès brut au client SQL (null en mode fichiers). Réservé aux modules qui ont
 *  besoin d'écrire hors des clés kv — par exemple la traçabilité des évaluations. */
const client = () => (usePg ? sql : null);

/**
 * Export complet, pour la sauvegarde. Aucune transformation : on veut pouvoir
 * restaurer à l'identique (comptes, sessions, OTP, stratégies, trades).
 */
async function exporterTout() {
  const at = new Date().toISOString();
  if (!usePg) {
    const fichiers = {};
    for (const [nom, f] of Object.entries(FILES)) {
      try { fichiers[nom] = JSON.parse(await fs.readFile(f, 'utf-8')); } catch { /* absent */ }
    }
    return { version: 1, at, mode: 'fichiers', fichiers };
  }
  const [kv, strategies, trades] = await sql.begin('isolation level repeatable read read only', tx => Promise.all([
    tx`select key, data from kv`,
    tx`select id, data, created_at from strategies`,
    tx`select id, data, created_at from trades`
  ]));
  return {
    version: 1, at, mode: 'postgresql',
    kv: kv.map(r => ({ key: r.key, data: r.data })),
    strategies: strategies.map(r => ({ id: r.id, data: r.data, created_at: r.created_at })),
    trades: trades.map(r => ({ id: r.id, data: r.data, created_at: r.created_at }))
  };
}

/**
 * Restaure une sauvegarde. Idempotent (upsert par clé) : on peut rejouer sans
 * créer de doublon. `urlCible` permet de restaurer dans une base de test.
 */
async function restaurer(sauvegarde, urlCible = null) {
  if (!sauvegarde || sauvegarde.version !== 1) throw new Error('sauvegarde illisible (version inconnue)');
  if (sauvegarde.mode !== 'postgresql') {
    throw new Error('cette sauvegarde est un export fichiers : à restaurer dans DATA_DIR, pas en base');
  }
  for (const [name, key] of [['kv','key'],['strategies','id'],['trades','id']]) {
    if (!Array.isArray(sauvegarde[name])) throw new Error('Sauvegarde invalide : ' + name);
    const seen = new Set();
    for (const row of sauvegarde[name]) {
      if (!row || typeof row[key] !== 'string' || !row[key].trim() ||
          row.data == null || seen.has(row[key])) {
        throw new Error('Sauvegarde invalide : ' + name);
      }
      seen.add(row[key]);
      if (name !== 'kv' && row.created_at != null && !Number.isFinite(Date.parse(row.created_at))) {
        throw new Error('Date invalide : ' + name);
      }
    }
  }
  let client = sql;
  let propre = false;
  if (urlCible) {
    const postgres = require('postgres');
    client = postgres(urlCible, { onnotice: () => {}, max: 2 });
    propre = true;
  }
  if (!client) throw new Error('PostgreSQL indisponible');
  try {
    return await client.begin(async tx => {
      await tx`create table if not exists kv (key text primary key, data jsonb not null)`;
      await tx`create table if not exists strategies (id text primary key, data jsonb not null, created_at timestamptz default now())`;
      await tx`create table if not exists trades (id text primary key, data jsonb not null, created_at timestamptz default now())`;
      let n = 0;
      for (const r of sauvegarde.kv) {
        await tx`insert into kv (key, data) values (${r.key}, ${tx.json(r.data)})
          on conflict (key) do update set data = excluded.data`;
        n++;
      }
      for (const r of sauvegarde.strategies) {
        await tx`insert into strategies (id, data, created_at) values (${r.id}, ${tx.json(r.data)}, ${r.created_at || new Date()})
          on conflict (id) do update set data = excluded.data, created_at = excluded.created_at`;
        n++;
      }
      for (const r of sauvegarde.trades) {
        await tx`insert into trades (id, data, created_at) values (${r.id}, ${tx.json(r.data)}, ${r.created_at || new Date()})
          on conflict (id) do update set data = excluded.data, created_at = excluded.created_at`;
        n++;
      }
      return n;
    });
  } finally {
    if (propre) await client.end({ timeout: 5 });
  }
}

/** Importe les données JSON existantes si la base est encore vide. */
async function migrateFromFiles() {
  const seedDir = path.join(__dirname, '..', '..', 'knowledge-base');
  const kbFiles = await fs.readdir(seedDir).catch(e => {
    if (e.code === 'ENOENT') return [];
    throw e;
  });
  await sql.begin(async tx => {
    // Serialize initial imports across concurrent application instances.
    await tx`select pg_advisory_xact_lock(53401203)`;
    const rows = await tx`select key from kv limit 1`;
    // Preserve the existing bootstrap policy: never re-seed an established DB.
    if (rows.length && kbFiles.length) return;
    for (const key of ['account', 'sessions', 'otp', 'history']) {
      const existing = await tx`select 1 from kv where key = ${key}`;
      if (existing.length) continue;
      let val;
      try { val = JSON.parse(await fs.readFile(FILES[key], 'utf8')); }
      catch (e) { if (e.code === 'ENOENT') continue; throw e; }
      if (val === null) continue;
      await tx`insert into kv (key, data) values (${key}, ${tx.json(val)})
        on conflict (key) do nothing`;
    }
    const count = await tx`select count(*)::int as n from strategies`;
    if (count[0].n !== 0) return;
    for (const f of kbFiles) {
      if (!f.endsWith('.json')) continue;
      const s = await readJSON(path.join(seedDir, f), null);
      if (!s || !s.id) continue;
      await tx`insert into strategies (id, data) values (${s.id}, ${tx.json(s)})
        on conflict (id) do nothing`;
    }
  });
}

async function kvGet(key, fallback) {
  if (usePg) {
    const rows = await sql`select data from kv where key = ${key}`;
    return rows[0] ? rows[0].data : fallback;
  }
  const f = FILES[key] || path.join(DATA_DIR, `${key}.json`);
  return readJSON(f, fallback);
}

async function kvSet(key, value) {
  if (usePg) {
    await sql`
      insert into kv (key, data) values (${key}, ${sql.json(value)})
      on conflict (key) do update set data = ${sql.json(value)}`;
    return;
  }
  const f = FILES[key] || path.join(DATA_DIR, `${key}.json`);
  await writeJSON(f, value);
}

// ── Compte ──
const getAccount  = ()     => kvGet('account', null);
const saveAccount = (acc)  => kvSet('account', acc);

// ── Sessions ──
const loadSessions = ()    => kvGet('sessions', {});
const saveSessions = (s)   => kvSet('sessions', s);

// ── Codes OTP ──
const loadOtp = ()         => kvGet('otp', {});
const saveOtp = (store)    => kvSet('otp', store);

// ── Historique d'analyses ──
const loadHistory = ()     => kvGet('history', []);
const saveHistory = (h)    => kvSet('history', h);

// ── Comptes de trading (multi-comptes) ──
const loadComptes = ()     => kvGet('comptes', {});
const saveComptes = (c)    => kvSet('comptes', c);

// ── Base de connaissance (stratégies) ──
async function listStrategies(userId = null) {
  if (usePg) {
    const rows = userId
      ? await sql`select data from strategies where coalesce(data->>'userId','owner') = ${userId} order by created_at desc`
      : await sql`select data from strategies order by created_at desc`;
    return rows.map(r => r.data);
  }
  const map = await kvGet('strategies', {});
  return Object.values(map)
    .filter(s => !userId || (s.userId || 'owner') === userId)
    .sort((a, b) =>
      new Date(b.createdAt || b.uploadDate || 0) - new Date(a.createdAt || a.uploadDate || 0));
}

// JSON fallback is serialized for strategy writes as well as compare-and-swap.
let strategySerial=Promise.resolve();
function serialStrategies(run){
 const next=strategySerial.then(run);
 strategySerial=next.catch(()=>{});
 return next;
}
async function replaceStrategyRecord(previous,next) {
  if(!previous?.id||previous.id!==next?.id)return false;
  if(usePg){
    const updated=await sql`update strategies set data=${sql.json(next)}
      where id=${previous.id} and data=${sql.json(previous)} returning id`;
    return updated.length===1;
  }
  return serialStrategies(async()=>{
    const map=await kvGet('strategies',{});
    if(!require('node:util').isDeepStrictEqual(map[previous.id],previous))return false;
    map[previous.id]=next;
    await kvSet('strategies',map);
    return true;
  });
}
async function saveStrategyRecord(strategy, userId = null) {
  const doc = userId && !strategy.userId ? { ...strategy, userId } : strategy;
  if (usePg) {
    await sql`
      insert into strategies (id, data) values (${doc.id}, ${sql.json(doc)})
      on conflict (id) do update set data = ${sql.json(doc)}`;
    return doc;
  }
  return serialStrategies(async()=>{
    const map = await kvGet('strategies', {});
    map[doc.id] = doc;
    await kvSet('strategies', map);
    return doc;
  });
}

async function removeStrategyRecord(id, userId = null) {
  if (usePg) {
    if (userId) {
      await sql`delete from strategies where id = ${id} and coalesce(data->>'userId','owner') = ${userId}`;
    } else {
      await sql`delete from strategies where id = ${id}`;
    }
    return true;
  }
  return serialStrategies(async()=>{
    const map = await kvGet('strategies', {});
    if (userId && map[id] && (map[id].userId || 'owner') !== userId) return false;
    delete map[id];
    await kvSet('strategies', map);
    return true;
  });
}

// ── Journal de trades ──
// All journal mutations through this boundary serialize risk reads and writes.
let tradeSerial=Promise.resolve();
async function withTradeTransaction(fn){
 if(usePg){
  return sql.begin(async tx=>{
   await tx`select pg_advisory_xact_lock(51005227)`;
   return fn({
    listTrades:async()=> (await tx`select data from trades order by created_at desc`).map(r=>r.data),
    saveTradeRecord:async trade=>{await tx`insert into trades (id,data) values (${trade.id},${tx.json(trade)}) on conflict(id) do update set data=excluded.data`;return trade;},
    removeTradeRecord:async id=>{await tx`delete from trades where id=${id}`;return true;}
   });
  });
 }
 if(process.env.NODE_ENV==='production'||process.env.DATABASE_URL)throw new Error('PostgreSQL indisponible');
 const task=tradeSerial.then(()=>fn({listTrades,saveTradeRecord,removeTradeRecord}));
 tradeSerial=task.catch(()=>{});return task;
}

async function listTrades(userId = null) {
  if (usePg) {
    const rows = userId
      ? await sql`select data from trades where coalesce(data->>'userId','owner') = ${userId} order by created_at desc`
      : await sql`select data from trades order by created_at desc`;
    return rows.map(r => r.data);
  }
  const map = await kvGet('trades', {});
  return Object.values(map)
    .filter(t => !userId || (t.userId || 'owner') === userId)
    .sort((a, b) =>
      new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
}

async function saveTradeRecord(trade, userId = null) {
  const doc = userId && !trade.userId ? { ...trade, userId } : trade;
  if (usePg) {
    await sql`
      insert into trades (id, data) values (${doc.id}, ${sql.json(doc)})
      on conflict (id) do update set data = ${sql.json(doc)}`;
    return doc;
  }
  const map = await kvGet('trades', {});
  map[doc.id] = doc;
  await kvSet('trades', map);
  return doc;
}

async function removeTradeRecord(id) {
  if (usePg) {
    await sql`delete from trades where id = ${id}`;
    return true;
  }
  const map = await kvGet('trades', {});
  delete map[id];
  await kvSet('trades', map);
  return true;
}

/**
 * Sonde de santé : prouve que la couche de stockage est réellement joignable.
 * Un /health qui répond 200 sans toucher la base ment (service « en ligne » dont
 * chaque requête échoue). En mode fichiers, on vérifie l'écriture du dossier.
 */
async function ping() {
  if (usePg) {
    await sql`select 1`;
    return 'postgresql';
  }
  await fs.access(DATA_DIR, fs.constants.W_OK);
  return 'fichiers-json';
}

async function close(){const active=sql;if(active)await active.end({timeout:5});sql=null;usePg=false;}

module.exports = {
  withTradeTransaction,
  close,
  init, isPg, ping, exporterTout, restaurer, client,
  kvLire: kvGet, kvEcrire: kvSet,
  getAccount, saveAccount,
  loadSessions, saveSessions,
  loadOtp, saveOtp,
  loadHistory, saveHistory,
  loadComptes, saveComptes,
  listStrategies, saveStrategyRecord, removeStrategyRecord, replaceStrategyRecord,
  listTrades, saveTradeRecord, removeTradeRecord,
  DATA_DIR
};
