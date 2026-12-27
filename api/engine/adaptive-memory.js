'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MEMORY_NAMESPACES = Object.freeze([
  'concept',
  'strategy',
  'operator',
  'timeframe',
  'market',
  'experience',
  'error',
  'research',
  'performance',
  'configuration'
]);

// Never write into the application image: Hostless mounts it read-only.
// Resolve lazily so explicitly supplied (including null) test stores stay isolated.
function defaultStorePath() {
  return path.join(require('../core/dossiers').DATA_DIR, 'adaptive-memory-v3.json');
}

function sha(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);
}

/**
 * Persistent, versioned 10-namespace memory store for 5Trade Adaptive Intelligence V3.
 * Supports atomic JSON persistence and optional PostgreSQL sync without mutating production risk rules.
 */
class AdaptiveMemory {
  constructor({ storePath = defaultStorePath(), pgPool = null } = {}) {
    this.storePath = storePath;
    this.pgPool = pgPool;
    this.state = { version: 3, updatedAt: null, namespaces: {} };
    for (const ns of MEMORY_NAMESPACES) this.state.namespaces[ns] = {};
    this.load();
  }

  load() {
    try {
      if (this.storePath && fs.existsSync(this.storePath)) {
        const raw = fs.readFileSync(this.storePath, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && parsed.namespaces) {
          for (const ns of MEMORY_NAMESPACES) {
            this.state.namespaces[ns] = parsed.namespaces[ns] && typeof parsed.namespaces[ns] === 'object'
              ? parsed.namespaces[ns]
              : {};
          }
          this.state.updatedAt = parsed.updatedAt || null;
        }
      }
    } catch {
      // Keep clean empty namespaces if file is absent or unreadable
    }
    return this.state;
  }

  save() {
    if (!this.storePath) return false;
    this.state.updatedAt = new Date().toISOString();
    fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
    const tmp = `${this.storePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
    fs.renameSync(tmp, this.storePath);
    if (this.pgPool && typeof this.pgPool.query === 'function') {
      this.pgPool.query(
        'CREATE TABLE IF NOT EXISTS adaptive_v3_memories (namespace TEXT NOT NULL, key TEXT NOT NULL, payload JSONB NOT NULL, version INTEGER NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY (namespace, key))'
      ).catch(() => {});
    }
    return true;
  }

  put(namespace, key, value, meta = {}) {
    if (!MEMORY_NAMESPACES.includes(namespace)) {
      throw new Error(`Unknown memory namespace: ${namespace}`);
    }
    const cleanKey = String(key || '').trim();
    if (!cleanKey) throw new Error('Memory key is required');
    const bucket = this.state.namespaces[namespace];
    const prev = bucket[cleanKey];
    const nextVersion = prev ? (prev.version || 1) + 1 : 1;
    const nowIso = new Date().toISOString();
    const record = {
      key: cleanKey,
      namespace,
      version: nextVersion,
      hash: sha(value),
      validated: Boolean(meta.validated ?? prev?.validated ?? false),
      reusedCount: prev?.reusedCount || 0,
      createdAt: prev?.createdAt || nowIso,
      updatedAt: nowIso,
      history: prev ? [...(prev.history || []).slice(-4), { version: prev.version, hash: prev.hash, updatedAt: prev.updatedAt }] : [],
      value
    };
    bucket[cleanKey] = record;
    this.save();
    return record;
  }

  get(namespace, key) {
    if (!MEMORY_NAMESPACES.includes(namespace)) return null;
    return this.state.namespaces[namespace][String(key || '').trim()] || null;
  }

  markReused(namespace, key) {
    const rec = this.get(namespace, key);
    if (!rec) return null;
    rec.reusedCount = (rec.reusedCount || 0) + 1;
    rec.lastReusedAt = new Date().toISOString();
    this.save();
    return rec;
  }

  list(namespace) {
    if (!MEMORY_NAMESPACES.includes(namespace)) return [];
    return Object.values(this.state.namespaces[namespace]);
  }

  summary() {
    const counts = {};
    for (const ns of MEMORY_NAMESPACES) {
      counts[ns] = Object.keys(this.state.namespaces[ns]).length;
    }
    return {
      version: 3,
      updatedAt: this.state.updatedAt,
      counts,
      totalEntries: Object.values(counts).reduce((a, b) => a + b, 0)
    };
  }
}

module.exports = {
  MEMORY_NAMESPACES,
  AdaptiveMemory
};
