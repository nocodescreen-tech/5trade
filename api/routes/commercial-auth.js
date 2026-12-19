'use strict';

/**
 * 5Trade Commercial Self-Service Auth & RGPD Routes.
 * - POST /api/auth/forgot-password
 * - POST /api/auth/reset-password
 * - POST /api/auth/verify-email
 * - GET  /api/account/export (RGPD data portability)
 * - DELETE /api/account      (RGPD right to erasure)
 */
const Users = require('../core/users');
const Legal = require('./legal');
const { tenantId } = require('../security/rbac');

function registerCommercialAuthRoutes(app, {
  requireAuth,
  sendMail = null,
  loadAllStrategies = async () => [],
  loadAllTrades = async () => [],
  getOwnerAccount = null,
  saveOwnerAccount = null,
  createSession = null,
  setSessionCookie = null,
  clearSessionsForUser = async () => {}
} = {}) {
  // Multi-user SaaS self-service registration (with mandatory financial risk disclaimer acceptance)
  app.post('/api/auth/register', async (req, res) => {
    try {
      const { email, username, password, displayName, timezone, locale, termsAccepted } = req.body || {};
      if (termsAccepted !== true) {
        return res.status(400).json({
          success: false,
          code: 'TERMS_REQUIRED',
          error: "Vous devez accepter les CGU et l'avertissement sur les risques financiers pour créer un compte."
        });
      }
      const user = await Users.createUser({
        email,
        username,
        password,
        displayName,
        timezone,
        locale,
        role: 'user',
        plan: 'free',
        termsVersion: Legal.LEGAL_VERSION
      });
      const { rawToken, expiresAt } = await Users.issueAuthToken(user.id, 'verify_email', 24 * 60 * 60 * 1000);
      if (typeof sendMail === 'function') {
        const baseUrl = (process.env.APP_PUBLIC_URL || '').replace(/\/$/, '');
        const link = baseUrl ? `${baseUrl}/verify-email?token=${rawToken}` : rawToken;
        const text = `Bienvenue sur 5TRADE. Confirmez votre email avant le ${expiresAt} : ${link}`;
        const html = `<div style="font-family:-apple-system,Segoe UI,sans-serif;max-width:480px;margin:auto;background:#0b0e14;color:#e6edf3;padding:28px;border-radius:14px">
          <h2 style="margin:0 0 8px"><span style="color:#ff824c">5</span>TRADE</h2>
          <p style="color:#9db0b8;font-size:14px">Confirmez votre adresse email (valide jusqu'au ${expiresAt}) :</p>
          <div style="font-size:13px;word-break:break-all;background:#142127;padding:14px;border-radius:10px;margin:14px 0;color:#fff">${link}</div>
        </div>`;
        await sendMail({
          to: user.email,
          subject: '5TRADE — Confirmez votre adresse email',
          text,
          html
        }).catch((err) => { console.error('[Auth] Échec envoi email verify-email:', err?.message || err); });
      }
      if (typeof createSession === 'function' && typeof setSessionCookie === 'function') {
        const token = await createSession(user.username, {
          userId: user.id,
          role: user.role,
          plan: user.plan,
          email: user.email
        });
        setSessionCookie(res, token);
      }
      return res.status(201).json({
        success: true,
        user,
        emailVerificationSent: typeof sendMail === 'function'
      });
    } catch (e) {
      return res.status(e.status || 400).json({
        success: false,
        error: e.message || 'Inscription impossible.'
      });
    }
  });
  // Anti-enumeration: always returns 200 even if email does not exist.
  app.post('/api/auth/forgot-password', async (req, res) => {
    try {
      const email = String(req.body?.email || '').trim().toLowerCase();
      if (!email || !email.includes('@')) {
        return res.status(400).json({ success: false, error: 'Adresse email requise.' });
      }
      let target = await Users.findByEmail(email);
      if (!target && typeof getOwnerAccount === 'function') {
        const owner = await getOwnerAccount().catch(() => null);
        if (owner && String(owner.email || '').trim().toLowerCase() === email) {
          target = (await Users.ensureOwnerUser(owner)) || { id: 'owner', email: owner.email };
        }
      }
      if (target) {
        const { rawToken, expiresAt } = await Users.issueAuthToken(target.id, 'reset_password', 30 * 60 * 1000);
        if (typeof sendMail === 'function') {
          const baseUrl = (process.env.APP_PUBLIC_URL || '').replace(/\/$/, '');
          const link = baseUrl ? `${baseUrl}/reset-password?token=${rawToken}` : null;
          const text = `5TRADE — Réinitialisation de mot de passe.\nJeton (valide 30 min, jusqu'à ${expiresAt}) : ${rawToken}${link ? `\nLien : ${link}` : ''}`;
          const html = `<div style="font-family:-apple-system,Segoe UI,sans-serif;max-width:480px;margin:auto;background:#0b0e14;color:#e6edf3;padding:28px;border-radius:14px">
            <h2 style="margin:0 0 6px"><span style="color:#ff824c">5</span>TRADE</h2>
            <p style="color:#9db0b8;font-size:14px;margin:4px 0 12px">Réinitialisation de votre mot de passe</p>
            <p style="font-size:13px;color:#cbd5e1">Copiez ce jeton dans l'écran « Mot de passe oublié » (valide 30 min) :</p>
            <div style="font-family:monospace;font-size:14px;word-break:break-all;background:#142127;padding:14px;border-radius:10px;margin:14px 0;color:#fff;border:1px solid #253740">${rawToken}</div>
            ${link ? `<p style="font-size:12px;color:#9db0b8">Lien direct : <a href="${link}" style="color:#ff824c">${link}</a></p>` : ''}
            <p style="font-size:12px;color:#7a8e96;margin-top:14px">Expire le ${expiresAt}. Si vous n'êtes pas à l'origine de cette demande, ignorez cet email.</p>
          </div>`;
          await sendMail({
            to: target.email,
            subject: '5TRADE — Réinitialisation de votre mot de passe',
            text,
            html
          }).catch((err) => { console.error('[Auth] Échec envoi email forgot-password:', err?.message || err); });
        }
      }
      return res.json({
        success: true,
        message: 'Si un compte correspond à cet email, un jeton de réinitialisation a été envoyé.'
      });
    } catch (err) {
      console.error('[Auth] Erreur forgot-password:', err?.message || err);
      return res.status(500).json({ success: false, error: 'Erreur lors de la demande de réinitialisation.' });
    }
  });

  app.post('/api/auth/reset-password', async (req, res) => {
    try {
      const token = String(req.body?.token || '').trim();
      const newPassword = String(req.body?.password || '');
      if (!token) return res.status(400).json({ success: false, error: 'Jeton de réinitialisation manquant.' });
      const issues = Users.validatePassword(newPassword);
      if (issues.length) {
        return res.status(400).json({ success: false, error: `Mot de passe trop faible : ${issues.join(', ')}.` });
      }
      const consumed = await Users.consumeAuthToken(token, 'reset_password');
      if (!consumed) {
        return res.status(400).json({ success: false, error: 'Lien invalide, déjà utilisé ou expiré.' });
      }
      const { salt, hash } = Users.hashPassword(newPassword);
      if (consumed.userId === 'owner' && typeof getOwnerAccount === 'function' && typeof saveOwnerAccount === 'function') {
        const owner = await getOwnerAccount().catch(() => null);
        if (owner) {
          await saveOwnerAccount({ ...owner, salt, hash, updatedAt: new Date().toISOString() });
        }
      }
      await Users.updateUser(consumed.userId, { salt, passwordHash: hash }).catch(() => {});
      await clearSessionsForUser(consumed.userId);
      return res.json({ success: true, message: 'Mot de passe mis à jour. Vous pouvez vous connecter.' });
    } catch {
      return res.status(500).json({ success: false, error: 'Impossible de réinitialiser le mot de passe.' });
    }
  });

  app.post('/api/auth/verify-email', async (req, res) => {
    try {
      const token = String(req.body?.token || '').trim();
      if (!token) return res.status(400).json({ success: false, error: 'Jeton de vérification manquant.' });
      const consumed = await Users.consumeAuthToken(token, 'verify_email');
      if (!consumed) {
        return res.status(400).json({ success: false, error: 'Jeton invalide ou expiré.' });
      }
      const updated = await Users.updateUser(consumed.userId, { emailVerified: true });
      return res.json({ success: true, user: updated });
    } catch {
      return res.status(500).json({ success: false, error: 'Vérification impossible.' });
    }
  });

  // RGPD Article 20 — Right to data portability (never exports hashes or encrypted broker/telegram tokens).
  app.get('/api/account/export', requireAuth, async (req, res) => {
    try {
      const uid = tenantId(req);
      const user = (await Users.findById(uid)) || {
        id: uid,
        username: req.session?.username || 'owner',
        email: req.session?.email || null,
        role: req.session?.role || 'owner'
      };
      const [allStrategies, allTrades, aiUsage] = await Promise.all([
        Promise.resolve(loadAllStrategies()).catch(() => []),
        Promise.resolve(loadAllTrades()).catch(() => []),
        Users.getAiUsage(uid).catch(() => 0)
      ]);
      const strategies = (allStrategies || []).filter((s) => !s.userId || s.userId === uid);
      const trades = (allTrades || []).filter((t) => !t.userId || t.userId === uid);
      return res.json({
        success: true,
        exportedAt: new Date().toISOString(),
        rgpd: true,
        profile: Users.sanitizeUser(user),
        usage: { month: Users.monthKey(), aiCalls: aiUsage },
        strategies,
        trades
      });
    } catch {
      return res.status(500).json({ success: false, error: 'Export RGPD indisponible.' });
    }
  });

  // RGPD Article 17 — Right to erasure (requires password confirmation for SaaS accounts).
  app.delete('/api/account', requireAuth, async (req, res) => {
    try {
      const uid = tenantId(req);
      if (uid === 'owner') {
        return res.status(403).json({
          success: false,
          error: 'Le compte propriétaire principal ne peut pas être supprimé via cette route.'
        });
      }
      const password = String(req.body?.password || '');
      const user = await Users.findById(uid, { includeSecrets: true });
      if (!user) return res.status(404).json({ success: false, error: 'Compte introuvable.' });
      if (!Users.verifyPassword(password, user.salt, user.passwordHash)) {
        return res.status(401).json({ success: false, error: 'Mot de passe de confirmation incorrect.' });
      }
      await Users.deleteUser(uid);
      await clearSessionsForUser(uid);
      return res.json({ success: true, deleted: true, message: 'Compte et données associées supprimés.' });
    } catch {
      return res.status(500).json({ success: false, error: 'Suppression du compte impossible.' });
    }
  });
}

module.exports = { registerCommercialAuthRoutes };
