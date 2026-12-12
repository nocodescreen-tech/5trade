'use strict';
/**
 * 5TRADE PRO V2.0 — Macro Engine & Politique de Restriction (Lot 14).
 *
 * - Filtre les événements économiques vérifiables affectant XAUUSD.
 * - Ne fabrique jamais d'événement ; signale explicitement l'indisponibilité des données.
 * - Affiche les horaires en heure de Kinshasa (Africa/Kinshasa, UTC+1).
 * - Bloque les signaux exécutables pendant les fenêtres de restriction configurables.
 */

const GOLD_MACRO_KEYWORDS = /\b(CPI|PPI|NFP|NON-FARM|FOMC|PCE|GDP|INTEREST\s+RATE|UNEMPLOYMENT|FED|POWELL|CENTRAL\s+BANK|PAYROLL)\b/i;

function affectsXauUsd(event) {
  if (!event || typeof event !== 'object') return false;
  const currency = String(event.currency || '').trim().toUpperCase();
  const title = String(event.title || '');
  if (currency === 'USD' && GOLD_MACRO_KEYWORDS.test(title)) return true;
  return Boolean(event.affects_gold);
}

function formatKinshasaTime(isoOrMs) {
  const d = new Date(isoOrMs);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Africa/Kinshasa',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(d) + ' (Kinshasa)';
}

function evaluateMacroPolicy({
  events = null,
  instrument = 'XAUUSD',
  nowMs = Date.now(),
  preMinutes = 30,
  postMinutes = 15,
  blockOnUnavailable = false
} = {}) {
  if (!Array.isArray(events)) {
    return {
      dataAvailable: false,
      blocked: Boolean(blockOnUnavailable),
      reason: 'Calendrier économique indisponible',
      activeEvents: [],
      upcomingEvents: []
    };
  }

  const isGold = String(instrument || '').trim().toUpperCase() === 'XAUUSD';
  const relevant = events
    .filter(e => e && e.source && e.title && e.scheduled_at && (!isGold || affectsXauUsd(e)))
    .map(e => {
      const ts = new Date(e.scheduled_at).getTime();
      return {
        ...e,
        scheduledMs: ts,
        kinshasaTime: formatKinshasaTime(ts),
        minutesUntil: Number.isFinite(ts) ? Math.round((ts - nowMs) / 60_000) : null
      };
    })
    .filter(e => Number.isFinite(e.scheduledMs))
    .sort((a, b) => a.scheduledMs - b.scheduledMs);

  const preMs = Math.max(0, Number(preMinutes) || 0) * 60_000;
  const postMs = Math.max(0, Number(postMinutes) || 0) * 60_000;

  const activeEvents = relevant.filter(e =>
    String(e.impact || '').toLowerCase() === 'high' &&
    nowMs >= (e.scheduledMs - preMs) &&
    nowMs <= (e.scheduledMs + postMs)
  );

  const upcomingEvents = relevant.filter(e => e.scheduledMs > nowMs).slice(0, 10);

  return {
    dataAvailable: true,
    blocked: activeEvents.length > 0,
    reason: activeEvents.length > 0
      ? `Restriction macro active : ${activeEvents.map(e => e.title).join(', ')}`
      : null,
    activeEvents,
    upcomingEvents
  };
}

function normalizeImpact(rawImpact, impactNiveau) {
  if (Number(impactNiveau) >= 3) return 'high';
  if (Number(impactNiveau) === 2) return 'medium';
  if (Number(impactNiveau) === 1) return 'low';
  const s = String(rawImpact || '').trim().toLowerCase();
  if (s === 'high' || s === 'élevé' || s === 'eleve') return 'high';
  if (s === 'medium' || s === 'moyen') return 'medium';
  if (s === 'low' || s === 'faible') return 'low';
  return 'low';
}

function adaptNewsEvents(rawEvents) {
  if (!Array.isArray(rawEvents)) return null;
  return rawEvents
    .filter(e => e && typeof e === 'object')
    .map(e => {
      const title = e.title || e.titre || null;
      const currency = String(e.currency || e.devise || e.pays || '').trim().toUpperCase();
      const scheduledRaw = e.scheduled_at ?? e.date ?? null;
      const scheduled_at = typeof scheduledRaw === 'number' && Number.isFinite(scheduledRaw)
        ? new Date(scheduledRaw).toISOString()
        : scheduledRaw;
      return {
        ...e,
        title,
        currency,
        scheduled_at,
        impact: normalizeImpact(e.impact, e.impactNiveau),
        source: e.source || 'ForexFactory'
      };
    })
    .filter(e => e.title && e.scheduled_at && e.source);
}

async function loadMacroEvents(newsSource, force = false) {
  if (!newsSource || typeof newsSource !== 'object') return null;
  if (typeof newsSource.chargerCalendrier === 'function') {
    const res = await newsSource.chargerCalendrier(Boolean(force));
    const list = Array.isArray(res?.evenements) ? res.evenements : null;
    if (!list) return null;
    if (res.degrade) return null; // stale cache cannot confirm an open macro window
    return adaptNewsEvents(list);
  }
  if (typeof newsSource.calendrier === 'function') {
    const res = await newsSource.calendrier(Boolean(force));
    const list = Array.isArray(res) ? res : (Array.isArray(res?.evenements) ? res.evenements : null);
    return list ? adaptNewsEvents(list) : null;
  }
  return null;
}

module.exports = {
  affectsXauUsd,
  formatKinshasaTime,
  evaluateMacroPolicy,
  adaptNewsEvents,
  loadMacroEvents
};
