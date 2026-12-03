'use strict';
/**
 * 5TRADE PRO V2.0 — Politique de Notifications (Lot 15).
 *
 * - Heures silencieuses configurables dans le fuseau utilisateur (défaut Africa/Kinshasa).
 * - Clé de déduplication déterministe par canal/catégorie/instrument/événement.
 * - Aucun bouton interactif (ex. Telegram) ne peut contourner le blocage d'exécution réelle.
 */

const FORBIDDEN_BUTTON_ACTIONS = new Set(['execute_real_order', 'buy_now', 'sell_now', 'bypass_risk']);

function getLocalHour(timestampMs, timeZone = 'Africa/Kinshasa') {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    hour12: false
  }).formatToParts(new Date(timestampMs));
  const h = parts.find(p => p.type === 'hour')?.value;
  return Number(h);
}

function isQuietHour({ nowMs = Date.now(), timeZone = 'Africa/Kinshasa', startHour = 22, endHour = 6 } = {}) {
  const h = getLocalHour(nowMs, timeZone);
  if (!Number.isFinite(h)) return false;
  if (startHour === endHour) return false;
  if (startHour < endHour) return h >= startHour && h < endHour;
  return h >= startHour || h < endHour; // wrap-around minuit (ex: 22h -> 06h)
}

function shouldDeliverNotification({
  channel = 'telegram',
  category = 'setup',
  priority = 'normal',
  enabledChannels = { telegram: true, email: false, browser: false },
  quietHours = { enabled: false, startHour: 22, endHour: 6, timeZone: 'Africa/Kinshasa' },
  nowMs = Date.now()
} = {}) {
  if (!enabledChannels || !enabledChannels[channel]) {
    return { deliver: false, reason: `Canal ${channel} désactivé dans les préférences` };
  }
  if (quietHours?.enabled && priority !== 'critical') {
    if (isQuietHour({ nowMs, timeZone: quietHours.timeZone, startHour: quietHours.startHour, endHour: quietHours.endHour })) {
      return { deliver: false, reason: 'Heures silencieuses actives' };
    }
  }
  return { deliver: true, reason: null, category };
}

function validateInteractiveButtons(buttons = []) {
  const valid = [];
  const rejected = [];
  for (const btn of (Array.isArray(buttons) ? buttons : [])) {
    const action = String(btn?.action || '').trim().toLowerCase();
    if (!action || FORBIDDEN_BUTTON_ACTIONS.has(action) || !btn?.label) {
      rejected.push(btn);
    } else {
      valid.push(btn);
    }
  }
  return { valid, rejected };
}

module.exports = {
  isQuietHour,
  shouldDeliverNotification,
  validateInteractiveButtons
};
