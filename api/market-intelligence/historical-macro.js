'use strict';

// A scheduled release can be known before the observation itself. This reader
// evaluates archived schedule revisions only; it never supplies release values
// or attests that the relevant economic calendar is complete.
const { evaluateMacroPolicy } = require('./macro-policy');
const fiat = new Set(Intl.supportedValuesOf('currency').filter(code => !code.startsWith('X')));

function utc(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return NaN;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString() === value ? ms : NaN;
}

function scope(instrument, provider) {
  if (provider !== 'deriv') return null;
  const match = /^frx([A-Z]{3})([A-Z]{3})$/.exec(instrument);
  if (!match) return null;
  return match[1] === 'XAU' && match[2] === 'USD'
    ? { gold: true, currencies: ['USD'] }
    : match.slice(1).every(code => fiat.has(code)) && match[1] !== match[2]
      ? { gold: false, currencies: match.slice(1) }
      : null;
}

function evaluateHistoricalMacro({ provider, instrument, decisionAt, preMinutes, postMinutes, revisions = [] }) {
  const market = scope(instrument, provider);
  const nowMs = utc(decisionAt);
  const unknown = reason => ({ state: 'unknown', reason, activeEvents: [], calendarComplete: false, qualification: false });
  if (!market || !Number.isFinite(nowMs) ||
      ![preMinutes, postMinutes].every(n => Number.isInteger(n) && n >= 0 && n <= 1440) ||
      !Array.isArray(revisions)) return unknown('invalid_replay_scope');

  const seen = new Map();
  let ambiguous = false;
  const latest = new Map();
  for (const row of revisions) {
    const knownMs = utc(row?.knownAt);
    if (!Number.isFinite(knownMs)) { ambiguous = true; continue; }
    if (knownMs > nowMs) continue;
    const scheduledMs = utc(row?.scheduledAt);
    if (typeof row.id !== 'string' || !row.id ||
        !/^[A-Z]{3}$/.test(row.currency) || !['scheduled', 'cancelled'].includes(row.status) ||
        typeof row.title !== 'string' || !row.title.trim() ||
        typeof row.source !== 'string' || !/^https:\/\//.test(row.source) ||
        (row.status === 'scheduled' && !Number.isFinite(scheduledMs)) ||
        !['high', 'medium', 'low'].includes(row.impact)) { ambiguous = true; continue; }
    const comparable = [row.status, row.scheduledAt ?? null, row.currency, row.title, row.source, row.impact, row.affects_gold === true];
    const key = JSON.stringify([row.id, knownMs]);
    const serialized = JSON.stringify(comparable);
    if (seen.has(key) && seen.get(key) !== serialized) ambiguous = true;
    seen.set(key, serialized);
    if (!latest.has(row.id) || latest.get(row.id).knownMs < knownMs) latest.set(row.id, { row, knownMs });
  }
  if (ambiguous) return unknown('ambiguous_schedule_evidence');
  const events = Array.from(latest.values(), ({row}) => row).filter(row => row.status === 'scheduled')
    .filter(row => market.currencies.includes(row.currency) || (market.gold && row.affects_gold === true))
    .map(row => ({
      id: row.id, title: row.title, currency: row.currency, impact: row.impact, source: row.source,
      scheduled_at: row.scheduledAt, scheduleKnownAt: row.knownAt, affects_gold: row.affects_gold === true
    }));
  const { activeEvents } = evaluateMacroPolicy({
    events, instrument: market.gold ? 'XAUUSD' : instrument, nowMs, preMinutes, postMinutes
  });
  if (!activeEvents.length) return unknown('calendar_coverage_not_proven');
  return { state: 'restricted', reason: 'known_schedule_window', activeEvents, calendarComplete: false, qualification: false };
}
module.exports = { evaluateHistoricalMacro };
