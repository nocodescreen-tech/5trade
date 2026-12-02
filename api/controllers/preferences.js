'use strict';
/**
 * 5TRADE PRO V2.0 — Contrôleur Préférences Utilisateur (Lots 01 & 02).
 *
 * Persiste XAUUSD par défaut, les marchés secondaires sélectionnés explicitement,
 * le profil MTF (H1/M30/M5 par défaut), le thème (dark/light/system), la langue (fr/en)
 * et le fuseau horaire (Africa/Kinshasa par défaut).
 */

const DEFAULT_PREFERENCES = Object.freeze({
  defaultInstrument: 'XAUUSD',
  secondaryMarkets: [],
  timeframeProfile: { bias: '1h', structure: '30m', entry: '5m' },
  theme: 'dark',
  locale: 'fr',
  timezone: 'Africa/Kinshasa',
  notifications: { telegram: false, email: false, browser: false }
});

const VALID_THEMES = new Set(['dark', 'light', 'system']);
const VALID_LOCALES = new Set(['fr', 'en']);
const VALID_TF = new Set(['1m', '5m', '15m', '30m', '1h', '4h', '1d']);

function sanitizePreferences(input = {}, current = DEFAULT_PREFERENCES) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw Object.assign(new Error('Préférences invalides'), { status: 400, public: true });
  }
  const next = { ...DEFAULT_PREFERENCES, ...current };

  if (Object.hasOwn(input, 'defaultInstrument')) {
    const sym = String(input.defaultInstrument || '').trim().toUpperCase();
    if (!/^[A-Z0-9_.-]{2,20}$/.test(sym)) {
      throw Object.assign(new Error('Instrument par défaut invalide'), { status: 400, public: true });
    }
    next.defaultInstrument = sym;
  }

  if (Object.hasOwn(input, 'secondaryMarkets')) {
    if (!Array.isArray(input.secondaryMarkets) || input.secondaryMarkets.length > 20) {
      throw Object.assign(new Error('Liste de marchés secondaires invalide (max 20)'), { status: 400, public: true });
    }
    const clean = [];
    for (const s of input.secondaryMarkets) {
      const sym = String(s || '').trim().toUpperCase();
      if (!/^[A-Z0-9_.-]{2,20}$/.test(sym)) {
        throw Object.assign(new Error(`Marché secondaire invalide : ${s}`), { status: 400, public: true });
      }
      if (!clean.includes(sym) && sym !== next.defaultInstrument) clean.push(sym);
    }
    next.secondaryMarkets = clean;
  }

  if (Object.hasOwn(input, 'timeframeProfile')) {
    const p = input.timeframeProfile;
    if (!p || typeof p !== 'object' || !VALID_TF.has(p.bias) || !VALID_TF.has(p.structure) || !VALID_TF.has(p.entry)) {
      throw Object.assign(new Error('Profil multi-timeframe invalide'), { status: 400, public: true });
    }
    next.timeframeProfile = { bias: p.bias, structure: p.structure, entry: p.entry };
  }

  if (Object.hasOwn(input, 'theme')) {
    if (!VALID_THEMES.has(input.theme)) {
      throw Object.assign(new Error('Thème invalide (dark, light ou system)'), { status: 400, public: true });
    }
    next.theme = input.theme;
  }

  if (Object.hasOwn(input, 'locale')) {
    if (!VALID_LOCALES.has(input.locale)) {
      throw Object.assign(new Error('Langue invalide (fr ou en)'), { status: 400, public: true });
    }
    next.locale = input.locale;
  }

  if (Object.hasOwn(input, 'timezone')) {
    const tz = String(input.timezone || '').trim();
    try {
      new Intl.DateTimeFormat('fr-FR', { timeZone: tz });
    } catch {
      throw Object.assign(new Error('Fuseau horaire invalide'), { status: 400, public: true });
    }
    next.timezone = tz;
  }

  return next;
}

function resolveAuthenticatedUser(req) {
  const candidate = req?.session?.user || req?.session?.username || req?.user?.username;
  return (typeof candidate === 'string' && candidate.trim()) ? candidate.trim() : null;
}

function createPreferencesController({ load, save }) {
  return {
    get: async (req, res) => {
      try {
        const userId = resolveAuthenticatedUser(req);
        if (!userId) return res.status(401).json({ success: false, error: 'Session utilisateur requise' });
        const stored = await load(userId);
        res.json({ success: true, preferences: { ...DEFAULT_PREFERENCES, ...(stored || {}) } });
      } catch {
        res.status(503).json({ success: false, error: 'Préférences indisponibles' });
      }
    },
    update: async (req, res) => {
      try {
        const userId = resolveAuthenticatedUser(req);
        if (!userId) return res.status(401).json({ success: false, error: 'Session utilisateur requise' });
        const current = (await load(userId)) || DEFAULT_PREFERENCES;
        const next = sanitizePreferences(req.body, current);
        await save(userId, next);
        res.json({ success: true, preferences: next });
      } catch (e) {
        const status = e.public === true ? e.status : 503;
        res.status(status).json({ success: false, error: e.public === true ? e.message : 'Sauvegarde impossible' });
      }
    }
  };
}

module.exports = {
  DEFAULT_PREFERENCES,
  sanitizePreferences,
  createPreferencesController
};
