'use strict';
/**
 * 5TRADE PRO V2.0 — Gestionnaire de migrations PostgreSQL versionnées.
 *
 * - Exécution ordonnée et idempotente (table `schema_migrations`).
 * - Empreinte SHA-256 par fichier pour détecter toute altération d'une migration déjà appliquée.
 * - Verrou transactionnel `pg_advisory_xact_lock` pour empêcher les exécutions concurrentes.
 * - Garde-fou anti-destruction : refuse DROP / TRUNCATE / ALTER ... DROP sauf option explicite.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MIGRATIONS_DIR = path.join(__dirname, 'migrations');
const DESTRUCTIVE_RE = /\b(DROP\s+(TABLE|SCHEMA|DATABASE|COLUMN|INDEX|VIEW)|TRUNCATE\s+TABLE|ALTER\s+TABLE\b[^;]*\bDROP\b)/i;

function sha256(content) {
  return crypto.createHash('sha256').update(String(content).replace(/\r\n/g, '\n'), 'utf8').digest('hex');
}

function splitStatements(sql) {
  return sql
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter(line => !line.trim().startsWith('--'))
    .join('\n')
    .split(';')
    .map(stmt => stmt.trim())
    .filter(Boolean);
}

function detectDestructiveStatements(sql) {
  return splitStatements(sql).filter(stmt => DESTRUCTIVE_RE.test(stmt));
}

function listMigrationFiles(dir = MIGRATIONS_DIR) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter(f => /^\d{3}-.+\.sql$/.test(f))
    .sort()
    .map(file => {
      const fullPath = path.join(dir, file);
      const sql = fs.readFileSync(fullPath, 'utf8');
      return {
        version: file.replace(/\.sql$/, ''),
        file,
        fullPath,
        sql,
        checksum: sha256(sql),
        statements: splitStatements(sql)
      };
    });
}

async function runMigrations(sqlClient, { dir = MIGRATIONS_DIR, allowDestructive = false } = {}) {
  const migrations = listMigrationFiles(dir);
  for (const m of migrations) {
    const destructive = detectDestructiveStatements(m.sql);
    if (destructive.length > 0 && !allowDestructive) {
      throw new Error(`Migration destructive bloquée (${m.version}) : ${destructive[0].slice(0, 80)}`);
    }
  }

  const applied = [];
  const skipped = [];

  await sqlClient.begin(async tx => {
    await tx`select pg_advisory_xact_lock(53401205)`;
    await tx.unsafe(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version text PRIMARY KEY,
        checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    const existingRows = await tx`select version, checksum from schema_migrations`;
    const existing = new Map(existingRows.map(r => [r.version, r.checksum]));

    for (const m of migrations) {
      if (existing.has(m.version)) {
        const stored = existing.get(m.version);
        const legacyCrlf = crypto.createHash('sha256').update(String(m.sql).replace(/\r\n/g, '\n').replace(/\n/g, '\r\n'), 'utf8').digest('hex');
        if (stored !== m.checksum && stored !== legacyCrlf) {
          throw new Error(`Empreinte modifiée pour la migration déjà appliquée : ${m.version}`);
        }
        skipped.push(m.version);
        continue;
      }
      // PostgreSQL parses the complete versioned file, including semicolons
      // inside dollar-quoted blocks. No runtime values are interpolated.
      await tx.unsafe(m.sql).simple();
      await tx`insert into schema_migrations (version, checksum) values (${m.version}, ${m.checksum})`;
      applied.push(m.version);
    }
  });

  return { applied, skipped, total: migrations.length };
}

module.exports = {
  MIGRATIONS_DIR,
  sha256,
  splitStatements,
  detectDestructiveStatements,
  listMigrationFiles,
  runMigrations
};
