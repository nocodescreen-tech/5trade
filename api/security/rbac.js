'use strict';

/**
 * 5Trade RBAC & Multi-Tenant Helpers (Commercial SaaS).
 * Separates 'owner'/'admin' operations from standard 'user' accounts
 * while remaining 100% compatible with existing owner sessions.
 */

function roleOf(req) {
  const actor = req?.session || req?.user;
  if (!actor) return 'anonymous';
  if (actor.role) return String(actor.role).toLowerCase();
  return (actor.username || actor.user || actor.id) ? 'owner' : 'anonymous';
}

function tenantId(req) {
  return String(req?.session?.userId || req?.user?.id || 'owner');
}

function requireAdmin(req, res, next) {
  if (!req?.session && !req?.user) {
    return res.status(401).json({ success: false, error: 'Authentification requise.' });
  }
  const role = roleOf(req);
  if (role !== 'owner' && role !== 'admin') {
    return res.status(403).json({ success: false, error: 'Accès réservé aux administrateurs.' });
  }
  return next();
}

const PLAN_RANK = { free: 0, pro: 1, elite: 2 };

function requirePlan(minPlan = 'pro') {
  const needed = PLAN_RANK[minPlan] ?? 1;
  return (req, res, next) => {
    if (!req?.session && !req?.user) {
      return res.status(401).json({ success: false, error: 'Authentification requise.' });
    }
    const role = roleOf(req);
    if (role === 'owner' || role === 'admin') return next();
    const userPlan = String(req?.session?.plan || req?.user?.plan || 'free').toLowerCase();
    if ((PLAN_RANK[userPlan] ?? 0) < needed) {
      return res.status(402).json({
        success: false,
        code: 'PLAN_UPGRADE_REQUIRED',
        requiredPlan: minPlan,
        currentPlan: userPlan,
        error: `Cette fonctionnalité nécessite le plan ${minPlan.toUpperCase()}.`
      });
    }
    return next();
  };
}

module.exports = {
  roleOf,
  tenantId,
  requireAdmin,
  requirePlan,
  PLAN_RANK
};
