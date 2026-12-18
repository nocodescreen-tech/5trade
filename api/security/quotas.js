'use strict';

/**
 * 5Trade Per-User AI Quota Enforcement Middleware.
 */
const Users = require('../core/users');
const Plans = require('../core/plans');
const { tenantId, roleOf } = require('./rbac');

function enforceAiQuota(metric = 'maxAiCallsPerMonth') {
  return async (req, res, next) => {
    try {
      const uid = tenantId(req);
      const isOwner = roleOf(req) === 'owner';
      if (isOwner) return next();
      const user = await Users.findById(uid);
      const planId = user?.plan || req.session?.plan || 'free';
      const used = await Users.getAiUsage(uid);
      const verdict = Plans.checkQuota(planId, metric, used, { isOwner });
      if (!verdict.allowed) {
        return res.status(402).json({
          success: false,
          code: 'AI_QUOTA_EXCEEDED',
          plan: verdict.plan,
          used: verdict.current,
          limit: verdict.limit,
          error: verdict.reason || 'Quota mensuel IA atteint. Passez au plan supérieur.'
        });
      }
      await Users.incrementAiUsage(uid, 1);
      return next();
    } catch {
      return next();
    }
  };
}

module.exports = { enforceAiQuota };
