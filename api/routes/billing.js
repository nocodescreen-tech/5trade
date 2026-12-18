'use strict';

/**
 * 5Trade Commercial Billing & Stripe Integration.
 * Uses native fetch + Node crypto HMAC-SHA256 for Stripe webhook verification
 * (zero extra npm dependency required).
 */
const crypto = require('node:crypto');
const Plans = require('../core/plans');
const Users = require('../core/users');
const { tenantId, roleOf } = require('../security/rbac');

function verifyStripeSignature(rawBody, sigHeader, secret, toleranceSec = 300) {
  if (!rawBody || !sigHeader || !secret) return { ok: false, reason: 'Signature ou secret manquant' };
  const parts = Object.fromEntries(
    String(sigHeader).split(',').map((kv) => {
      const idx = kv.indexOf('=');
      return idx > 0 ? [kv.slice(0, idx).trim(), kv.slice(idx + 1).trim()] : ['', ''];
    }).filter(([k]) => k)
  );
  const ts = Number(parts.t);
  const v1 = parts.v1;
  if (!Number.isFinite(ts) || !v1) return { ok: false, reason: 'En-tête stripe-signature malformé' };
  if (Math.abs(Math.floor(Date.now() / 1000) - ts) > toleranceSec) {
    return { ok: false, reason: 'Horodatage de signature expiré' };
  }
  const payload = `${ts}.${typeof rawBody === 'string' ? rawBody : rawBody.toString('utf8')}`;
  const expected = crypto.createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
  try {
    const a = Buffer.from(v1, 'hex');
    const b = Buffer.from(expected, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { ok: false, reason: 'Signature HMAC invalide' };
    }
  } catch {
    return { ok: false, reason: 'Signature HMAC illisible' };
  }
  return { ok: true };
}

function planFromPriceId(priceId) {
  if (!priceId) return 'free';
  if (process.env.STRIPE_PRICE_ELITE && priceId === process.env.STRIPE_PRICE_ELITE) return 'elite';
  if (process.env.STRIPE_PRICE_PRO && priceId === process.env.STRIPE_PRICE_PRO) return 'pro';
  return 'pro';
}

async function applyStripeEvent(event) {
  const id = String(event?.id || '');
  const type = String(event?.type || '');
  const obj = event?.data?.object || {};
  if (!id || !type) throw Object.assign(new Error('Événement Stripe invalide'), { status: 400 });

  const userId = obj.client_reference_id || obj.metadata?.userId || null;
  const fresh = await Users.recordBillingEventOnce(id, { userId, eventType: type, payload: { type, customer: obj.customer || null } });
  if (!fresh) return { duplicate: true, processed: false };

  if (type === 'checkout.session.completed' && userId) {
    const plan = obj.metadata?.plan || planFromPriceId(obj.metadata?.priceId) || 'pro';
    await Users.updateUser(userId, {
      plan,
      stripeCustomerId: obj.customer || null,
      subscriptionStatus: 'active'
    });
    return { processed: true, userId, plan, subscriptionStatus: 'active' };
  }

  if (type === 'customer.subscription.updated' && userId) {
    const priceId = obj.items?.data?.[0]?.price?.id || obj.metadata?.priceId;
    const status = String(obj.status || 'active');
    const plan = ['active', 'trialing'].includes(status) ? (obj.metadata?.plan || planFromPriceId(priceId)) : 'free';
    await Users.updateUser(userId, { plan, subscriptionStatus: status });
    return { processed: true, userId, plan, subscriptionStatus: status };
  }

  if (type === 'customer.subscription.deleted' && userId) {
    await Users.updateUser(userId, { plan: 'free', subscriptionStatus: 'canceled' });
    return { processed: true, userId, plan: 'free', subscriptionStatus: 'canceled' };
  }

  if (type === 'invoice.payment_failed' && userId) {
    await Users.updateUser(userId, { subscriptionStatus: 'past_due' });
    return { processed: true, userId, subscriptionStatus: 'past_due' };
  }

  return { processed: true, ignored: true, type };
}

function registerBillingRoutes(app, { requireAuth } = {}) {
  // Public pricing grid
  app.get('/api/billing/plans', (_req, res) => {
    res.json({ success: true, currency: 'EUR', plans: Plans.publicPlans() });
  });

  // Current user's plan and quota status
  app.get('/api/billing/status', requireAuth, async (req, res) => {
    try {
      const uid = tenantId(req);
      const isOwner = roleOf(req) === 'owner';
      const user = await Users.findById(uid);
      const planId = isOwner ? 'elite' : (user?.plan || 'free');
      const plan = Plans.getPlan(planId);
      const aiCalls = await Users.getAiUsage(uid);
      return res.json({
        success: true,
        plan: plan.id,
        planName: plan.name,
        subscriptionStatus: isOwner ? 'owner' : (user?.subscriptionStatus || 'none'),
        stripeConfigured: Boolean(process.env.STRIPE_SECRET_KEY),
        usage: {
          month: Users.monthKey(),
          aiCalls,
          aiQuota: Plans.checkQuota(plan.id, 'maxAiCallsPerMonth', aiCalls, { isOwner })
        },
        limits: plan.limits
      });
    } catch {
      return res.status(500).json({ success: false, error: 'Statut de facturation indisponible.' });
    }
  });

  // Create Stripe Checkout session
  app.post('/api/billing/checkout', requireAuth, async (req, res) => {
    const secret = process.env.STRIPE_SECRET_KEY;
    if (!secret) {
      return res.status(503).json({ success: false, error: 'Paiement Stripe non configuré sur cet environnement.' });
    }
    const planId = String(req.body?.plan || 'pro').toLowerCase();
    const priceId = planId === 'elite' ? process.env.STRIPE_PRICE_ELITE : process.env.STRIPE_PRICE_PRO;
    if (!priceId) {
      return res.status(400).json({ success: false, error: `Tarif Stripe manquant pour le plan ${planId}.` });
    }
    try {
      const uid = tenantId(req);
      const baseUrl = (process.env.APP_PUBLIC_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
      const form = new URLSearchParams({
        mode: 'subscription',
        'line_items[0][price]': priceId,
        'line_items[0][quantity]': '1',
        client_reference_id: uid,
        'metadata[userId]': uid,
        'metadata[plan]': planId,
        success_url: `${baseUrl}/?billing=success`,
        cancel_url: `${baseUrl}/?billing=cancel`
      });
      const response = await fetch('https://api.stripe.com/v1/checkout/sessions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString()
      });
      const data = await response.json();
      if (!response.ok) return res.status(502).json({ success: false, error: data?.error?.message || 'Erreur Stripe Checkout' });
      return res.json({ success: true, id: data.id, url: data.url });
    } catch (e) {
      return res.status(502).json({ success: false, error: e.message || 'Stripe indisponible.' });
    }
  });

  // Stripe Customer Portal
  app.post('/api/billing/portal', requireAuth, async (req, res) => {
    const secret = process.env.STRIPE_SECRET_KEY;
    if (!secret) {
      return res.status(503).json({ success: false, error: 'Portail Stripe non configuré sur cet environnement.' });
    }
    try {
      const user = await Users.findById(tenantId(req));
      if (!user?.stripeCustomerId) {
        return res.status(400).json({ success: false, error: 'Aucun abonnement Stripe actif pour ce compte.' });
      }
      const baseUrl = (process.env.APP_PUBLIC_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
      const form = new URLSearchParams({
        customer: user.stripeCustomerId,
        return_url: `${baseUrl}/`
      });
      const response = await fetch('https://api.stripe.com/v1/billing_portal/sessions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString()
      });
      const data = await response.json();
      if (!response.ok) return res.status(502).json({ success: false, error: data?.error?.message || 'Erreur Stripe Portal' });
      return res.json({ success: true, url: data.url });
    } catch (e) {
      return res.status(502).json({ success: false, error: e.message || 'Portail Stripe indisponible.' });
    }
  });

  // Stripe Webhook (HMAC-SHA256 verified + idempotent)
  app.post('/api/billing/webhook', async (req, res) => {
    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!webhookSecret) {
      return res.status(503).json({ success: false, error: 'STRIPE_WEBHOOK_SECRET non configuré.' });
    }
    const rawBody = typeof req.rawBody === 'string' || Buffer.isBuffer(req.rawBody)
      ? req.rawBody
      : JSON.stringify(req.body || {});
    const check = verifyStripeSignature(rawBody, req.headers['stripe-signature'], webhookSecret);
    if (!check.ok) {
      return res.status(400).json({ success: false, error: check.reason });
    }
    try {
      const event = typeof req.body === 'object' && req.body && !Buffer.isBuffer(req.body)
        ? req.body
        : JSON.parse(rawBody.toString('utf8'));
      const outcome = await applyStripeEvent(event);
      return res.json({ received: true, ...outcome });
    } catch (e) {
      return res.status(e.status || 400).json({ success: false, error: e.message });
    }
  });
}

module.exports = {
  verifyStripeSignature,
  applyStripeEvent,
  registerBillingRoutes
};
