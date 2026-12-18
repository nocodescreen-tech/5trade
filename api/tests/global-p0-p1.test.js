'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Qualite = require('../data-engine/quality');
const Fundamentals = require('../sources/fundamentals');
const News = require('../sources/news');
const Orchestrateur = require('../strategy-engine/orchestrateur-tf');
const Signaux = require('../engine/signaux');
const Signals = require('../engine/signals');

test('P0-01/P0-02/P1-02 quality: weekend/rollover gaps on frxXAUUSD 1h, fresh 4h/1d, and closed-bar sync', () => {
  const step1h = 3600_000;
  // Build 300 1h candles starting Monday 2026-11-02T00:00:00Z skipping weekends (Fri 21h -> Sun 23h UTC)
  const start = Date.UTC(2026, 10, 2, 0, 0, 0);
  const candles = [];
  let t = start;
  while (candles.length < 300) {
    const d = new Date(t);
    const day = d.getUTCDay();
    const h = d.getUTCHours();
    const isWeekend = (day === 5 && h >= 21) || day === 6 || (day === 0 && h < 23);
    if (!isWeekend) {
      candles.push({ t, o: 2700, h: 2705, l: 2695, c: 2702, v: 100, closed: true });
    }
    t += step1h;
  }
  const nowAfterLast = candles.at(-1).t + step1h + 60_000;
  const q1h = Qualite.analyser(candles, { timeframe: '1h', maintenant: nowAfterLast, ignorerFermeturesMarche: true });
  assert.equal(q1h.ok, true, `Expected 1h with weekend closures to pass, got: ${JSON.stringify(q1h.problemes)}`);

  // Freshly closed 4h candle
  const step4h = 4 * 3600_000;
  const bars4h = Array.from({ length: 30 }, (_, i) => ({
    t: start + i * step4h, o: 2700, h: 2710, l: 2690, c: 2705, v: 100, closed: true
  }));
  const q4h = Qualite.analyserClotures(bars4h, { timeframe: '4h', maintenant: bars4h.at(-1).t + step4h + 120_000 });
  assert.equal(q4h.ok, true);

  // Sync 5m at 12:55 (closed 12:55) with 1h closed at 12:00 (open t=11:00)
  const baseDay = Date.UTC(2026, 10, 4, 11, 0, 0);
  const bar1h = { t: baseDay, o: 2700, h: 2710, l: 2690, c: 2705, closed: true };
  const bar5m = { t: baseDay + 105 * 60_000, o: 2704, h: 2706, l: 2703, c: 2705, closed: true }; // 12:45 -> close 12:50
  const sync = Qualite.synchroniser(
    [{ timeframe: '1h', bougies: [bar1h] }, { timeframe: '5m', bougies: [bar5m] }],
    { maintenant: baseDay + 115 * 60_000 }
  );
  assert.equal(sync.aligne, true, `Expected 1h+5m sync to pass, got: ${sync.raison}`);
});

test('P0-03 fundamentals: ignores Holiday in 3 days, still blocks high-impact USD in 15 min', () => {
  const now = new Date(Date.UTC(2026, 10, 4, 12, 0, 0));
  const in3Days = new Date(now.getTime() + 3 * 86400_000).toISOString();
  const eventsHoliday = [{ titre: 'Bank Holiday', devise: 'USD', impact: 'holiday', date: in3Days }];
  const vHoliday = Fundamentals.verdictDevise(eventsHoliday, 'USD', { maintenant: now });
  assert.equal(vHoliday.bloque, false);
  assert.equal(vHoliday.verifie, true);

  const in15Min = now.getTime() + 15 * 60_000;
  const eventsHigh = [{ titre: 'CPI m/m', devise: 'USD', impact: 'high', horodatageSource: in15Min }];
  const vHigh = Fundamentals.verdictDevise(eventsHigh, 'USD', { maintenant: now });
  assert.equal(vHigh.bloque, true);

  const normHoliday = News.normaliserEvenement({ title: 'US Bank Holiday', currency: 'USD', impact: 'Holiday', date: in3Days });
  assert.equal(normHoliday.impact, 'holiday');
});

test('P0-04 orchestrateur-tf: derives HTF bias from structural trend and rejects direct conflict', async () => {
  const okRes = await Orchestrateur.confluenceStrategie(
    { timeframes: { contexte: ['1h'], confirmation: ['15m'], execution: ['5m'] } },
    {
      exigerConfirmation: false,
      chargerUnite: async (_tf, role) => {
        if (role === 'contexte') return { direction: 'NEUTRE', trend: 'bullish', status: 'surveiller' };
        if (role === 'confirmation') return { direction: 'BUY', trend: 'bullish', status: 'surveiller' };
        return { direction: 'BUY', trend: 'bullish', status: 'confirme' };
      }
    }
  );
  assert.equal(okRes.aligne, true);
  assert.equal(okRes.direction, 'BUY');

  const conflictRes = await Orchestrateur.confluenceStrategie(
    { timeframes: { contexte: ['1h'], execution: ['5m'] } },
    {
      exigerConfirmation: true,
      chargerUnite: async (_tf, role) => (role === 'contexte'
        ? { direction: 'SELL', status: 'surveiller' }
        : { direction: 'BUY', status: 'confirme' })
    }
  );
  assert.equal(conflictRes.aligne, false);
  assert.match(conflictRes.motif, /conflit/);
});

test('P0-05/P1-01 signaux & signals: portesRR allows 2.5/3.0, rejects >5, and levelsFor fallback yields RR >= 1.5', () => {
  const ecartes = Signaux.portesRR([
    { id: 's1', source: 'strategie', entree: 100, stop: 99, rr: 2.5, status: 'confirme' },
    { id: 's2', source: 'strategie', entree: 100, stop: 99, rr: 3.0, status: 'confirme' },
    { id: 's3', source: 'strategie', entree: 100, stop: 99, rr: 6.0, status: 'confirme' }
  ], { rrMin: 1.5 });
  assert.equal(ecartes.length, 1);
  assert.equal(ecartes[0].id, 's3');

  const lv = Signals.levelsFor({ lastPrice: 2700, atr14: 10, structure: {}, liquidity: [] }, 'BUY', 1.5);
  assert.ok(Number.isFinite(lv.target1) && Number.isFinite(lv.target2));
  const rr = (lv.target1 - lv.entry) / (lv.entry - lv.stop);
  assert.ok(rr >= 1.5, `Expected default ATR fallback RR >= 1.5, got ${rr}`);
});
