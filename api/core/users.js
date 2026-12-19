'use strict';

/**
 * 5Trade Multi-Tenant User Store (SaaS Commercial Foundation).
 * Persists users, one-time auth tokens (reset password / verify email),
 * monthly AI usage quotas, and Stripe billing linkage in PostgreSQL
 * with atomic JSON fallback for local dev/tests.
 */
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs').promises;
const DB = require('./db');
const { DATA_DIR } = require('./dossiers');

const USERS_FILE = () => process.env.USERS_FICHIER || path.join(DATA_DIR, 'users-saas.json');

const PASSWORD_MIN = 8;

function validatePassword(password) {
  const s = String(password || '');
  const issues = [];
  if (s.length < PASSWORD_MIN) issues.push(`au moins ${PASSWORD_MIN} caractères`);
  if (!/[A-Z]/.test(s)) issues.push('une majuscule');
  if (!/[a-z]/.test(s)) issues.push('une minuscule');
  if (!/[0-9]/.test(s)) issues.push('un chiffre');
  return issues;
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return { salt, hash };
}

function verifyPassword(password, salt, expectedHash) {
  if (!password || !salt || !expectedHash) return false;
  try {
    const computed = crypto.scryptSync(String(password), salt, 64);
    const expected = Buffer.from(expectedHash, 'hex');
    return computed.length === expected.length && crypto.timingSafeEqual(computed, expected);
  } catch {
    return false;
  }
}

function hashToken(raw) {
  return crypto.createHash('sha256').update(String(raw || '')).digest('hex');
}

function monthKey(date = new Date()) {
  return date.toISOString().slice(0, 7); // YYYY-MM
}

function sanitizeUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    email: u.email,
    username: u.username,
    role: u.role || 'user',
    plan: u.plan || 'free',
    subscriptionStatus: u.subscriptionStatus || u.subscription_status || 'none',
    stripeCustomerId: u.stripeCustomerId || u.stripe_customer_id || null,
    timezone: u.timezone || 'UTC',
    locale: u.locale || 'fr',
    emailVerified: Boolean(u.emailVerified ?? u.email_verified),
    termsAcceptedAt: u.termsAcceptedAt || u.terms_accepted_at || null,
    termsVersion: u.termsVersion || u.terms_version || null,
    createdAt: u.createdAt || u.created_at || null
  };
}

async function readStore() {
  try {
    return JSON.parse(await fs.readFile(USERS_FILE(), 'utf8'));
  } catch {
    return { users: {}, tokens: {}, aiUsage: {}, billingEvents: {} };
  }
}

async function writeStore(store) {
  const file = USERS_FILE();
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(store, null, 2), { mode: 0o600 });
  await fs.rename(tmp, file);
}

async function createUser({ email, username, password, role = 'user', plan = 'free', timezone = 'UTC', locale = 'fr', termsVersion = null }) {
  const normEmail = String(email || '').trim().toLowerCase();
  if (!normEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normEmail)) {
    throw Object.assign(new Error('Adresse email invalide.'), { status: 400 });
  }
  const issues = validatePassword(password);
  if (issues.length) {
    throw Object.assign(new Error(`Mot de passe trop faible : ${issues.join(', ')}.`), { status: 400 });
  }
  const { salt, hash } = hashPassword(password);
  const id = `usr_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const now = new Date().toISOString();
  const record = {
    id,
    email: normEmail,
    username: String(username || normEmail.split('@')[0]).trim().slice(0, 60),
    passwordHash: hash,
    salt,
    role: ['user', 'admin', 'owner'].includes(role) ? role : 'user',
    plan: ['free', 'pro', 'elite'].includes(plan) ? plan : 'free',
    stripeCustomerId: null,
    subscriptionStatus: 'none',
    timezone: String(timezone || 'UTC').slice(0, 60),
    locale: ['fr', 'en'].includes(locale) ? locale : 'fr',
    emailVerified: false,
    termsAcceptedAt: termsVersion ? now : null,
    termsVersion: termsVersion || null,
    createdAt: now,
    updatedAt: now,
    deletedAt: null
  };

  if (DB.isPg()) {
    const sql = DB.client();
    const existing = await sql`SELECT id FROM users WHERE LOWER(email) = ${normEmail} AND deleted_at IS NULL LIMIT 1`;
    if (existing.length) throw Object.assign(new Error('Un compte existe déjà avec cet email.'), { status: 409 });
    await sql`
      INSERT INTO users (id, email, username, password_hash, salt, role, plan, timezone, locale, email_verified, terms_accepted_at, terms_version, created_at, updated_at)
      VALUES (${record.id}, ${record.email}, ${record.username}, ${record.passwordHash}, ${record.salt}, ${record.role}, ${record.plan}, ${record.timezone}, ${record.locale}, ${record.emailVerified}, ${record.termsAcceptedAt}, ${record.termsVersion}, ${record.createdAt}, ${record.updatedAt})
    `;
    return sanitizeUser(record);
  }

  const store = await readStore();
  if (Object.values(store.users).some((u) => !u.deletedAt && u.email === normEmail)) {
    throw Object.assign(new Error('Un compte existe déjà avec cet email.'), { status: 409 });
  }
  store.users[id] = record;
  await writeStore(store);
  return sanitizeUser(record);
}

async function findByEmail(email, { includeSecrets = false } = {}) {
  const normEmail = String(email || '').trim().toLowerCase();
  if (!normEmail) return null;
  if (DB.isPg()) {
    const rows = await DB.client()`SELECT * FROM users WHERE LOWER(email) = ${normEmail} AND deleted_at IS NULL LIMIT 1`;
    if (!rows.length) return null;
    const r = rows[0];
    const u = { ...r, passwordHash: r.password_hash, stripeCustomerId: r.stripe_customer_id, subscriptionStatus: r.subscription_status, emailVerified: r.email_verified, termsAcceptedAt: r.terms_accepted_at, termsVersion: r.terms_version, createdAt: r.created_at };
    return includeSecrets ? u : sanitizeUser(u);
  }
  const store = await readStore();
  const u = Object.values(store.users).find((x) => !x.deletedAt && x.email === normEmail) || null;
  return includeSecrets ? u : sanitizeUser(u);
}

async function findById(id, { includeSecrets = false } = {}) {
  if (!id) return null;
  if (DB.isPg()) {
    const rows = await DB.client()`SELECT * FROM users WHERE id = ${id} AND deleted_at IS NULL LIMIT 1`;
    if (!rows.length) return null;
    const r = rows[0];
    const u = { ...r, passwordHash: r.password_hash, stripeCustomerId: r.stripe_customer_id, subscriptionStatus: r.subscription_status, emailVerified: r.email_verified, termsAcceptedAt: r.terms_accepted_at, termsVersion: r.terms_version, createdAt: r.created_at };
    return includeSecrets ? u : sanitizeUser(u);
  }
  const store = await readStore();
  const u = store.users[id];
  if (!u || u.deletedAt) return null;
  return includeSecrets ? u : sanitizeUser(u);
}

async function updateUser(id, patch = {}) {
  const now = new Date().toISOString();
  if (DB.isPg()) {
    const current = await findById(id, { includeSecrets: true });
    if (!current) return null;
    const next = { ...current, ...patch, updatedAt: now };
    await DB.client()`
      UPDATE users SET
        username = ${next.username},
        password_hash = ${next.passwordHash},
        salt = ${next.salt},
        plan = ${next.plan},
        stripe_customer_id = ${next.stripeCustomerId},
        subscription_status = ${next.subscriptionStatus},
        timezone = ${next.timezone},
        locale = ${next.locale},
        email_verified = ${Boolean(next.emailVerified)},
        updated_at = ${now}
      WHERE id = ${id}
    `;
    return sanitizeUser(next);
  }
  const store = await readStore();
  const current = store.users[id];
  if (!current || current.deletedAt) return null;
  store.users[id] = { ...current, ...patch, updatedAt: now };
  await writeStore(store);
  return sanitizeUser(store.users[id]);
}

async function deleteUser(id) {
  if (DB.isPg()) {
    const res = await DB.client()`DELETE FROM users WHERE id = ${id} RETURNING id`;
    return res.length > 0;
  }
  const store = await readStore();
  if (!store.users[id]) return false;
  delete store.users[id];
  delete store.aiUsage[id];
  for (const [h, tok] of Object.entries(store.tokens)) {
    if (tok.userId === id) delete store.tokens[h];
  }
  await writeStore(store);
  return true;
}

async function issueAuthToken(userId, purpose, ttlMs = 30 * 60 * 1000) {
  if (!['verify_email', 'reset_password'].includes(purpose)) throw new Error('Purpose invalide');
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();
  if (DB.isPg()) {
    await DB.client()`
      INSERT INTO auth_tokens (token_hash, user_id, purpose, expires_at)
      VALUES (${tokenHash}, ${userId}, ${purpose}, ${expiresAt})
    `;
    return { rawToken, expiresAt };
  }
  const store = await readStore();
  store.tokens[tokenHash] = { userId, purpose, expiresAt, usedAt: null };
  await writeStore(store);
  return { rawToken, expiresAt };
}

async function consumeAuthToken(rawToken, purpose) {
  const tokenHash = hashToken(rawToken);
  const nowMs = Date.now();
  if (DB.isPg()) {
    const rows = await DB.client()`
      SELECT * FROM auth_tokens WHERE token_hash = ${tokenHash} AND purpose = ${purpose} LIMIT 1
    `;
    if (!rows.length) return null;
    const row = rows[0];
    if (row.used_at || Date.parse(row.expires_at) <= nowMs) return null;
    await DB.client()`UPDATE auth_tokens SET used_at = NOW() WHERE token_hash = ${tokenHash}`;
    return { userId: row.user_id, purpose: row.purpose };
  }
  const store = await readStore();
  const row = store.tokens[tokenHash];
  if (!row || row.purpose !== purpose || row.usedAt || Date.parse(row.expiresAt) <= nowMs) return null;
  row.usedAt = new Date(nowMs).toISOString();
  await writeStore(store);
  return { userId: row.userId, purpose: row.purpose };
}

async function getAiUsage(userId, mKey = monthKey()) {
  if (DB.isPg()) {
    const rows = await DB.client()`
      SELECT ai_calls FROM user_ai_usage WHERE user_id = ${userId} AND month_key = ${mKey} LIMIT 1
    `;
    return rows.length ? Number(rows[0].ai_calls) : 0;
  }
  const store = await readStore();
  return Number(store.aiUsage?.[userId]?.[mKey] || 0);
}

async function incrementAiUsage(userId, delta = 1, mKey = monthKey()) {
  if (DB.isPg()) {
    const rows = await DB.client()`
      INSERT INTO user_ai_usage (user_id, month_key, ai_calls, updated_at)
      VALUES (${userId}, ${mKey}, ${delta}, NOW())
      ON CONFLICT (user_id, month_key)
      DO UPDATE SET ai_calls = user_ai_usage.ai_calls + ${delta}, updated_at = NOW()
      RETURNING ai_calls
    `;
    return Number(rows[0]?.ai_calls || delta);
  }
  const store = await readStore();
  store.aiUsage[userId] = store.aiUsage[userId] || {};
  store.aiUsage[userId][mKey] = Number(store.aiUsage[userId][mKey] || 0) + delta;
  await writeStore(store);
  return store.aiUsage[userId][mKey];
}

async function recordBillingEventOnce(stripeEventId, { userId = null, eventType, payload = {} }) {
  if (DB.isPg()) {
    const rows = await DB.client()`
      INSERT INTO billing_events (stripe_event_id, user_id, event_type, payload)
      VALUES (${stripeEventId}, ${userId}, ${eventType}, ${DB.client().json(payload)})
      ON CONFLICT (stripe_event_id) DO NOTHING
      RETURNING stripe_event_id
    `;
    return rows.length > 0;
  }
  const store = await readStore();
  if (store.billingEvents[stripeEventId]) return false;
  store.billingEvents[stripeEventId] = { userId, eventType, processedAt: new Date().toISOString() };
  await writeStore(store);
  return true;
}

async function ensureOwnerUser(ownerAccount) {
  if (!ownerAccount || !ownerAccount.email) return null;
  const email = String(ownerAccount.email).trim().toLowerCase();
  const username = String(ownerAccount.username || 'owner').trim();
  const salt = ownerAccount.salt || crypto.randomBytes(16).toString('hex');
  const hash = ownerAccount.hash || ownerAccount.passwordHash || crypto.scryptSync(crypto.randomBytes(24).toString('hex'), salt, 64).toString('hex');
  if (DB.isPg()) {
    const rows = await DB.client()`
      INSERT INTO users (id, email, username, password_hash, salt, role, plan, email_verified, updated_at)
      VALUES ('owner', ${email}, ${username}, ${hash}, ${salt}, 'owner', 'elite', TRUE, NOW())
      ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, username = EXCLUDED.username, updated_at = NOW()
      RETURNING *
    `;
    return sanitizeUser(rows[0]);
  }
  const store = await readStore();
  store.users.owner = {
    ...(store.users.owner || {}),
    id: 'owner',
    email,
    username,
    passwordHash: hash,
    salt,
    role: 'owner',
    plan: 'elite',
    emailVerified: true,
    updatedAt: new Date().toISOString()
  };
  await writeStore(store);
  return sanitizeUser(store.users.owner);
}

module.exports = {
  validatePassword,
  hashPassword,
  verifyPassword,
  sanitizeUser,
  monthKey,
  createUser,
  ensureOwnerUser,
  findByEmail,
  findById,
  updateUser,
  deleteUser,
  issueAuthToken,
  consumeAuthToken,
  getAiUsage,
  incrementAiUsage,
  recordBillingEventOnce
};
