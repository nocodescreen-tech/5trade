'use strict';

// Read-only evidence for the Forex reopen. Uses only the public Deriv socket;
// does not touch server caches, profile settings, orders or delivery.
const Q = require('../data-engine/quality');
const {symbolSchedule, disposition} = require('./radar-session-evidence');
const SYMBOL = 'frxEURUSD';
const HOUR = 3600_000;
const iso = t => new Date(t).toISOString();
const date = t => iso(t).slice(0, 10);

function summarize(rows, timeframe, now) {
  const step = Q.TF_MS[timeframe];
  if (!['5m', '15m'].includes(timeframe) || !Number.isFinite(now) || !Array.isArray(rows)) throw Error('Invalid read-only input');
  const completed = rows.filter(x => x?.closed === true && Number.isSafeInteger(x.t) && x.t > 0 && x.t + step <= now);
  const close = completed.at(-1)?.t;
  const radar = Q.analyser(rows, { timeframe, maintenant: now });
  const strict = Q.analyserClotures(completed, { timeframe, maintenant: now });
  const gaps = [];
  for (let i = 1; i < completed.length; i++) {
    const prev = completed[i - 1].t;
    const next = completed[i].t;
    if (next - prev > 1.5 * step) gaps.push({
      from: iso(prev + step), to: iso(next), missing: Math.round((next - prev) / step) - 1,
      durationHours: (next - prev - step) / HOUR
    });
  }
  return {
    timeframe, fetched: rows.length, completed: completed.length,
    lastClose: close === undefined ? null : iso(close + step),
    closeAgeMinutes: close === undefined ? null : Math.floor((now - close - step) / 60000),
    radarQuality: radar.ok, strictQuality: strict.ok,
    radarCritical: radar.problemes.filter(p => p.gravite === Q.GRAVITE.critique),
    critical: strict.problemes.filter(p => p.gravite === Q.GRAVITE.critique),
    gaps: gaps.sort((a, b) => b.missing - a.missing).slice(0, 10)
  };
}

function datesFor(reports, now) {
  const dates = new Set([date(now)]);
  for (const report of reports) {
    const biggest = report.gaps[0];
    if (!biggest) continue;
    const start = Date.parse(biggest.from);
    const end = Date.parse(biggest.to);
    // Bound the number of public calls. A long or incomplete calendar should
    // be reported as unverified instead of guessed or fetched indefinitely.
    for (let t = Math.floor(start / (24 * HOUR)) * 24 * HOUR; t <= end && dates.size < 5; t += 24 * HOUR) dates.add(date(t));
  }
  return [...dates].sort();
}

async function collect(provider, now = Date.now()) {
  if (provider?.id !== 'deriv') throw Error('Deriv public source required');
  const reports = [], raw = new Map();
  for (const tf of ['5m', '15m']) {
    try {
      const rows = await provider.candles(SYMBOL, tf, 300);
      reports.push(summarize(rows, tf, now));
      raw.set(tf, rows);
    }
    catch (e) { reports.push({ timeframe: tf, error: e.message, gaps: [] }); }
  }
  const schedule = [];
  if (reports.some(r => !r.error)) for (const day of datesFor(reports, now)) {
    try {
      const reply = await provider._askOnce({ trading_times: day, req_id: 9 }, 'trading_times', 6500);
      const entry = reply?.echo_req?.trading_times === day ? symbolSchedule(reply) : null;
      schedule.push(entry ? { day, ...entry } : { day, error: 'Horaires non confirmés pour le symbole exact' });
    } catch (e) {
      schedule.push({ day, error: e.message });
      break; // Do not repeat a failed request across the remaining dates.
    }
  }
  for (const report of reports) if (raw.has(report.timeframe)) {
    try { report.sessionGapEvidence = disposition(raw.get(report.timeframe), Q.TF_MS[report.timeframe], schedule, now); }
    catch (e) { report.sessionGapEvidence = { error: e.message }; }
  }
  return { source: 'Deriv public Options', symbol: SYMBOL, at: iso(now), reports, schedule };
}

if (require.main === module) {
  collect(require('../sources/market').providerById('deriv'))
    .then(result => {
      console.log(JSON.stringify(result, null, 2));
      if (result.reports.some(r => r.error)) process.exitCode = 1;
    })
    .catch(e => { console.error(e.message); process.exitCode = 1; });
}
module.exports = { summarize, symbolSchedule, collect };
