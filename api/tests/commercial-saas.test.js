'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const Users = require('../core/users');
const Plans = require('../core/plans');
const RBAC = require('../security/rbac');
const Billing = require('../routes/billing');
const Legal = require('../routes/legal');

function withTempUsersStore(fn) {
  const tmpFile = path.join(os.tmpdir(), `users-saas-test-${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
  const prev = process.env.USERS_FICHIER;
  process.env.USERS_FICHIER = tmpFile;
  return Promise.resolve()
    .then(() => fn(tmpFile))
    .finally(() => {
      if (prev === undefined) delete process.env.USERS_FICHIER;
      else process.env.USERS_FICHIER = prev;
      try { fs.unlinkSync(tmpFile); } catch {}
    });
}

test('multi-tenant user creation, password verification, duplicate rejection and RGPD deletion', async () => {
  await withTempUsersStore(async () => {
    const u1 = await Users.createUser({
      email: 'alice@example.com',
      username: 'alice',
      password: 'Password2026',
      termsVersion: Legal.LEGAL_VERSION
    });
    assert.ok(u1.id.startsWith('usr_'));
    assert.equal(u1.role, 'user');
    assert.equal(u1.plan, 'free');
    assert.equal(u1.termsVersion, Legal.LEGAL_VERSION);
    assert.equal(u1.passwordHash, undefined, 'sanitized user must never expose passwordHash');

    await assert.rejects(
      () => Users.createUser({ email: 'ALICE@example.com', username: 'alice2', password: 'Password2026' }),
      (e) => e.status === 409
    );

    const withSecrets = await Users.findByEmail('alice@example.com', { includeSecrets: true });
    assert.equal(Users.verifyPassword('Password2026', withSecrets.salt, withSecrets.passwordHash), true);
    assert.equal(Users.verifyPassword('WrongPass2026', withSecrets.salt, withSecrets.passwordHash), false);

    assert.equal(await Users.deleteUser(u1.id), true);
    assert.equal(await Users.findById(u1.id), null);
  });
});

test('self-service auth tokens are single-use and purpose-scoped', async () => {
  await withTempUsersStore(async () => {
    const u = await Users.createUser({ email: 'bob@example.com', username: 'bob', password: 'Password2026' });
    const { rawToken } = await Users.issueAuthToken(u.id, 'reset_password', 60_000);

    // Wrong purpose must fail
    assert.equal(await Users.consumeAuthToken(rawToken, 'verify_email'), null);
    // Right purpose succeeds once
    const consumed = await Users.consumeAuthToken(rawToken, 'reset_password');
    assert.equal(consumed.userId, u.id);
    // Replay must fail
    assert.equal(await Users.consumeAuthToken(rawToken, 'reset_password'), null);
  });
});

test('RBAC separates admin/owner from standard users and enforces plan tiers', () => {
  const mockRes = () => {
    const r = { statusCode: 200, body: null };
    r.status = (code) => { r.statusCode = code; return r; };
    r.json = (obj) => { r.body = obj; return r; };
    return r;
  };

  let called = false;
  const resUser = mockRes();
  RBAC.requireAdmin({ session: { userId: 'usr_1', role: 'user' } }, resUser, () => { called = true; });
  assert.equal(called, false);
  assert.equal(resUser.statusCode, 403);

  const resOwner = mockRes();
  RBAC.requireAdmin({ session: { username: 'owner', role: 'owner' } }, resOwner, () => { called = true; });
  assert.equal(called, true);

  let planCalled = false;
  const resFree = mockRes();
  RBAC.requirePlan('pro')({ session: { userId: 'usr_1', role: 'user', plan: 'free' } }, resFree, () => { planCalled = true; });
  assert.equal(planCalled, false);
  assert.equal(resFree.statusCode, 402);
  assert.equal(resFree.body.code, 'PLAN_UPGRADE_REQUIRED');
});

test('plans & per-user AI quotas enforce limits for free/pro/elite', async () => {
  await withTempUsersStore(async () => {
    const u = await Users.createUser({ email: 'quota@example.com', username: 'quota', password: 'Password2026' });
    assert.equal(Plans.checkQuota('free', 'maxAiCallsPerMonth', 9).allowed, true);
    assert.equal(Plans.checkQuota('free', 'maxAiCallsPerMonth', 10).allowed, false);
    assert.equal(Plans.checkQuota('pro', 'maxAiCallsPerMonth', 10).allowed, true);
    assert.equal(Plans.checkQuota('free', 'maxAiCallsPerMonth', 999, { isOwner: true }).allowed, true);

    assert.equal(await Users.incrementAiUsage(u.id, 1), 1);
    assert.equal(await Users.incrementAiUsage(u.id, 2), 3);
    assert.equal(await Users.getAiUsage(u.id), 3);
  });
});

test('Stripe webhook verifies HMAC-SHA256 signature and upgrades/downgrades user idempotently', async () => {
  await withTempUsersStore(async () => {
    const u = await Users.createUser({ email: 'pay@example.com', username: 'pay', password: 'Password2026' });
    const secret = 'whsec_test_secret_5trade';
    const event = {
      id: 'evt_test_checkout_001',
      type: 'checkout.session.completed',
      data: { object: { client_reference_id: u.id, customer: 'cus_123', metadata: { plan: 'pro' } } }
    };
    const raw = JSON.stringify(event);
    const ts = Math.floor(Date.now() / 1000);
    const sig = crypto.createHmac('sha256', secret).update(`${ts}.${raw}`, 'utf8').digest('hex');

    assert.equal(Billing.verifyStripeSignature(raw, `t=${ts},v1=${sig}`, secret).ok, true);
    assert.equal(Billing.verifyStripeSignature(raw, `t=${ts},v1=deadbeef`, secret).ok, false);

    const first = await Billing.applyStripeEvent(event);
    assert.equal(first.processed, true);
    assert.equal(first.plan, 'pro');

    // Duplicate webhook event must be idempotent
    const second = await Billing.applyStripeEvent(event);
    assert.equal(second.duplicate, true);

    const updated = await Users.findById(u.id);
    assert.equal(updated.plan, 'pro');
    assert.equal(updated.stripeCustomerId, 'cus_123');
    assert.equal(updated.subscriptionStatus, 'active');

    // Cancellation downgrades back to free
    await Billing.applyStripeEvent({
      id: 'evt_test_cancel_002',
      type: 'customer.subscription.deleted',
      data: { object: { metadata: { userId: u.id } } }
    });
    const downgraded = await Users.findById(u.id);
    assert.equal(downgraded.plan, 'free');
    assert.equal(downgraded.subscriptionStatus, 'canceled');
  });
});

test('legal documents expose versioned financial risk disclaimer and RGPD rights', () => {
  assert.ok(Legal.DOCUMENTS.financialDisclaimer.summary.includes('aucun conseil en investissement'));
  assert.ok(Legal.DOCUMENTS.privacy.rights.some((r) => r.includes('/api/account/export')));
  assert.ok(Legal.DOCUMENTS.privacy.rights.some((r) => r.includes('DELETE /api/account')));
});

test('enforceAiQuota blocks free users at limit with HTTP 402 and allows owner', async () => {
  await withTempUsersStore(async () => {
    const { enforceAiQuota } = require('../security/quotas');
    const u = await Users.createUser({ email: 'limit@example.com', username: 'limit', password: 'Password2026' });
    await Users.incrementAiUsage(u.id, 10);

    const mockRes = () => {
      const r = { statusCode: 200, body: null };
      r.status = (c) => { r.statusCode = c; return r; };
      r.json = (b) => { r.body = b; return r; };
      return r;
    };

    let nextCalled = false;
    const resBlocked = mockRes();
    await enforceAiQuota('maxAiCallsPerMonth')({ session: { userId: u.id, role: 'user', plan: 'free' } }, resBlocked, () => { nextCalled = true; });
    assert.equal(nextCalled, false);
    assert.equal(resBlocked.statusCode, 402);
    assert.equal(resBlocked.body.code, 'AI_QUOTA_EXCEEDED');

    let ownerNext = false;
    await enforceAiQuota('maxAiCallsPerMonth')({ session: { userId: 'owner', role: 'owner' } }, mockRes(), () => { ownerNext = true; });
    assert.equal(ownerNext, true);
  });
});

test('SSE stream enforces strict tenant isolation for user-scoped events', () => {
  const { isEventVisibleToTenant } = require('../routes/stream');
  const evtA = { type: 'signal', userId: 'usr_A', payload: { symbol: 'XAUUSD' } };
  const evtB = { type: 'alert', payload: { userId: 'usr_B', msg: 'private' } };
  const evtGlobal = { type: 'heartbeat', payload: { ok: true } };

  assert.equal(isEventVisibleToTenant(evtA, 'usr_A'), true);
  assert.equal(isEventVisibleToTenant(evtA, 'usr_B'), false);
  assert.equal(isEventVisibleToTenant(evtB, 'usr_B'), true);
  assert.equal(isEventVisibleToTenant(evtB, 'usr_A'), false);
  assert.equal(isEventVisibleToTenant(evtGlobal, 'usr_A'), true);
  assert.equal(isEventVisibleToTenant(evtGlobal, 'usr_B'), true);
});

test('POST /api/auth/register enforces termsAccepted and creates isolated free user', async () => {
  await withTempUsersStore(async () => {
    const { registerCommercialAuthRoutes } = require('../routes/commercial-auth');
    const routes = new Map();
    const fakeApp = {
      post: (p, ...handlers) => routes.set(`POST ${p}`, handlers.at(-1)),
      get: (p, ...handlers) => routes.set(`GET ${p}`, handlers.at(-1)),
      delete: (p, ...handlers) => routes.set(`DELETE ${p}`, handlers.at(-1))
    };
    let createdSessionMeta = null;
    registerCommercialAuthRoutes(fakeApp, {
      requireAuth: (_req, _res, next) => next(),
      createSession: async (username, meta) => { createdSessionMeta = { username, ...meta }; return 'tok_123'; },
      setSessionCookie: () => {}
    });

    const handler = routes.get('POST /api/auth/register');
    const mockRes = () => {
      const r = { statusCode: 200, body: null };
      r.status = (c) => { r.statusCode = c; return r; };
      r.json = (b) => { r.body = b; return r; };
      return r;
    };

    const resNoTerms = mockRes();
    await handler({ body: { email: 'new@example.com', username: 'newuser', password: 'Password2026', termsAccepted: false } }, resNoTerms);
    assert.equal(resNoTerms.statusCode, 400);
    assert.equal(resNoTerms.body.code, 'TERMS_REQUIRED');

    const resOk = mockRes();
    await handler({ body: { email: 'new@example.com', username: 'newuser', password: 'Password2026', termsAccepted: true } }, resOk);
    assert.equal(resOk.statusCode, 201);
    assert.equal(resOk.body.user.role, 'user');
    assert.equal(resOk.body.user.plan, 'free');
    assert.equal(createdSessionMeta.role, 'user');
    assert.equal(createdSessionMeta.userId, resOk.body.user.id);
  });
});

test('forgot-password & reset-password send HTML email and reset owner account password', async () => {
  await withTempUsersStore(async () => {
    const { registerCommercialAuthRoutes } = require('../routes/commercial-auth');
    const routes = new Map();
    const fakeApp = {
      post: (p, ...handlers) => routes.set(`POST ${p}`, handlers.at(-1)),
      get: (p, ...handlers) => routes.set(`GET ${p}`, handlers.at(-1)),
      delete: (p, ...handlers) => routes.set(`DELETE ${p}`, handlers.at(-1))
    };
    let ownerAccount = { id: 'owner', username: 'boss', email: 'boss@gmail.com', salt: 'old', hash: 'old' };
    const sent = [];
    registerCommercialAuthRoutes(fakeApp, {
      requireAuth: (_req, _res, next) => next(),
      sendMail: async (msg) => { sent.push(msg); return { ok: true }; },
      getOwnerAccount: async () => ownerAccount,
      saveOwnerAccount: async (acc) => { ownerAccount = acc; return acc; }
    });

    const mockRes = () => {
      const r = { statusCode: 200, body: null };
      r.status = (c) => { r.statusCode = c; return r; };
      r.json = (b) => { r.body = b; return r; };
      return r;
    };

    const resForgot = mockRes();
    await routes.get('POST /api/auth/forgot-password')({ body: { email: 'boss@gmail.com' } }, resForgot);
    assert.equal(resForgot.statusCode, 200);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, 'boss@gmail.com');
    assert.ok(sent[0].html && sent[0].html.includes('5</span>TRADE'));

    const tokenMatch = sent[0].text.match(/:\s*([a-f0-9]{48,128})/);
    assert.ok(tokenMatch, 'reset token must be present in email');

    const resReset = mockRes();
    await routes.get('POST /api/auth/reset-password')({ body: { token: tokenMatch[1], password: 'NewPassword2026' } }, resReset);
    assert.equal(resReset.statusCode, 200);
    assert.equal(Users.verifyPassword('NewPassword2026', ownerAccount.salt, ownerAccount.hash), true);
  });
});
