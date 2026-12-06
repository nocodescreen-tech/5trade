'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Engines = require('../moteurs');
const Live = require('../moteurs/live-context');

const at = Date.UTC(2026, 11, 1, 10);
const closes = Array.from({ length: 60 }, (_, i) => 100 + Math.sin(i / 8));
const bars = closes.map((c, i) => ({ t: at - (closes.length - i) * 60_000,
  closed: true, o: c + .1, h: c + 1, l: c - 1, c, v: i === 59 ? 200 : 100 }));
const ctx = (symbol, more = {}) => ({ symbol, provider: 'deriv', candles: bars, timeframe: '1m', now: at, ...more });

test('genuine distinct engines do not claim directional calibration', () => {
  const data = [['forex', 'EURUSD'], ['indices', 'US30'], ['crypto', 'BTCUSDT'], ['metaux', 'XAUUSD'], ['energies', 'XTIUSD'], ['synthetique', 'R_75']];
  assert.equal(new Set(data.map(([id]) => Engines.pour(id).analyser)).size, 6);
  const actual = data.map(([id, symbol]) => Engines.analyser(id, closes, ctx(symbol)));
  assert.equal(new Set(actual.map(x => x.moteurVersion)).size, 6);
  for (const result of actual) {
    assert.equal(result.calibre, false);
    assert.equal(result.directionPredictive, false);
  }
  assert.deepEqual(actual[0].contexte.devises, ['EUR', 'USD']);
  assert.equal(actual[0].contexte.microstructure.volumeGlobalObserve, false);
  assert.equal(actual[1].contexte.volumeRelatif, 2);
  assert.equal(actual[1].contexte.gapDeSeanceVerifie, false);
  assert.equal(actual[1].contexte.session.verifie, false);
  assert.equal(actual[2].contexte.typeContrat, null);
  assert.equal(actual[3].contexte.gold.available, false);
  assert.equal(actual[4].contexte.contratIdentifie, 'XTI');
  assert.equal(actual[5].contexte.macroNonApplicable, true);
  assert.equal(Engines.analyser('constructor', closes, ctx('EURUSD')), null);
});

test('contract session evidence must cover decision, symbol and provider', async () => {
  const meta = ctx('EURUSD');
  const session = { provider: 'deriv', symbol: 'EURUSD', debut: at - 10, fin: at + 10, ouvert: false };
  const result = await Live.collect(bars, meta, { now: at, sessionFor: async () => session });
  assert.equal(result.ok, false);
  assert.equal(result.diagnostic.contexte.session.verifie, true);
  assert.ok(result.refus.includes('Séance fermée selon le fournisseur'));
  for (const incorrect of [{ ...session, provider: 'autre' }, { ...session, symbol: 'USDJPY' }, { ...session, fin: at }]) {
    const result = await Live.collect(bars, meta, { now: at, sessionFor: async () => incorrect });
    assert.equal(result.diagnostic.contexte.session.verifie, false);
    assert.equal(result.ok, true);
  }
});

test('future, unclosed or unproven bars and live requests missing provider fail closed', () => {
  const meta = ctx('EURUSD');
  for (const candidate of [{ ...bars.at(-1), closed: undefined }, { ...bars.at(-1), closed: false },
    { ...bars.at(-1), t: at }, { ...bars.at(-1), h: 10 }]) {
    assert.equal(Live.build([...bars.slice(0, -1), candidate], meta, { now: at }).ok, false);
  }
  assert.equal(Live.build(bars, { ...meta, provider: null }, { now: at }).ok, false);
});

test('synthetic is segregated from live macro, while a verified Forex release gate still blocks', async () => {
  let calls = 0;
  const calendar = async () => { calls++; throw new Error('indisponible'); };
  const synth = await Live.collect(bars, ctx('R_75'), { now: at, calendar });
  assert.equal(calls, 0);
  assert.equal(synth.macro.applicable, false);
  assert.ok(synth.refus.every(text => !/calendrier/i.test(text)));
  const maintenance = await Live.collect(bars, ctx('R_75'), { now: at, calendar, sessionFor: async () =>
    ({ provider: 'deriv', symbol: 'R_75', debut: at, fin: at + 60000, ouvert: false }) });
  assert.equal(calls, 0);
  assert.ok(maintenance.refus.includes('Séance fermée selon le fournisseur'));
  assert.equal((await Live.collect(bars, ctx('EURUSD'), { now: at, calendar })).ok, false);
  assert.equal(calls, 1);
  assert.equal(Engines.analyser('synthetique', closes, ctx('StepIndex')).famille, 'step');
  assert.equal(Engines.analyser('synthetique', closes, ctx('BTCUSDT')).convient, false);
});

test('gold macro must be current and nonhistorical; a token must not inherit spot gold context', () => {
  const snapshot = { fetchedAt: at - 100, series: ['DTWEXBGS', 'DFII10', 'DGS10'].map(id =>
    ({ id, available: true, latest: 3, change5: .15, source: 'FRED' })) };
  const direct = Engines.analyser('metaux', closes, ctx('frxXAUUSD', { goldMacro: snapshot }));
  assert.equal(direct.contexte.gold.available, true);
  assert.equal(direct.contexte.gold.environment, 'dollar_et_rendement_en_hausse');
  for (const change of [{ fetchedAt: at + 1 }, { fetchedAt: at - 3_600_001 }]) {
    const result = Engines.analyser('metaux', closes, ctx('frxXAUUSD', { goldMacro: { ...snapshot, ...change } }));
    assert.equal(result.contexte.gold.available, false);
  }
  const replay = Live.build(bars, ctx('frxXAUUSD'), { now: at, historical: true, goldMacro: snapshot,
    macro: { applicable: true, verifie: true, bloque: true } });
  assert.equal(replay.diagnostic.contexte.gold.available, false);
  assert.equal(replay.macro, null);
  const token = Engines.analyser('metaux', closes, ctx('PAXGUSDT', { goldMacro: snapshot }));
  assert.equal(token.contexte.gold, undefined);
  assert.equal(token.contexte.marcheSousJacentVerifie, false);
});

test('volume is local to one provider; spot funding and energy stocks are not invented', () => {
  const crypto = Engines.analyser('crypto', closes, ctx('BTCUSDT', { provider: 'binance', typeContrat: 'spot' }));
  assert.equal(crypto.contexte.volumeSource.fournisseur, 'binance');
  assert.ok(crypto.manquants.every(text => !/funding/i.test(text)));
  const perpetual = Engines.analyser('crypto', closes, ctx('BTCUSDT', { typeContrat: 'perpetuel' }));
  assert.ok(perpetual.manquants.some(text => /funding/i.test(text)));
  const energy = Engines.analyser('energies', closes, ctx('XBRUSD', { candles: bars.map(x => ({ ...x, v: 0 })) }));
  assert.equal(energy.contexte.volumeRelatif, null);
  assert.ok(energy.manquants.some(text => /stocks/i.test(text)));
});
