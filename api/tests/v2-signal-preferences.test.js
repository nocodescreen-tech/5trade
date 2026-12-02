'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { SIGNAL_STATES, validateLevels, createCanonicalSignal, expireIfStale } = require('../engine/signal-lifecycle');
const { DEFAULT_PREFERENCES, sanitizePreferences } = require('../controllers/preferences');

test('Signal Engine separates directional bias from execution permission and validates levels', () => {
  const waiting = createCanonicalSignal({
    strategyId: 'strat-1',
    bias: 'BULLISH',
    direction: 'BUY',
    missingConditions: ['Confirmation clôture M5']
  });
  assert.equal(waiting.state, SIGNAL_STATES.WAITING);
  assert.equal(waiting.executionPermission, false);

  const badLevels = validateLevels({ direction: 'BUY', entry: 2600, stopLoss: 2610, tp1: 2620 });
  assert.equal(badLevels.ok, false);

  const validBuy = createCanonicalSignal({
    strategyId: 'strat-1',
    bias: 'BULLISH',
    direction: 'BUY',
    entry: 2600,
    stopLoss: 2590,
    tp1: 2620,
    tp2: 2635,
    timestamp: 1_700_000_000_000,
    ttlMs: 600_000
  });
  assert.equal(validBuy.state, SIGNAL_STATES.BUY);
  assert.equal(validBuy.executionPermission, true);
  assert.equal(validBuy.rr, 2);

  const expired = expireIfStale(validBuy, 1_700_000_700_000);
  assert.equal(expired.state, SIGNAL_STATES.EXPIRED);
  assert.equal(expired.executionPermission, false);
});

test('Signal Engine blocks signal when risk, macro or data quality fails', () => {
  const blocked = createCanonicalSignal({
    strategyId: 'strat-1',
    direction: 'SELL',
    entry: 2600,
    stopLoss: 2610,
    tp1: 2580,
    macroBlocked: true,
    riskDecision: { allowed: false, blocks: ['Kill switch actif'] }
  });
  assert.equal(blocked.state, SIGNAL_STATES.BLOCKED);
  assert.equal(blocked.executionPermission, false);
  assert.equal(blocked.blocks.length, 2);
});

test('Preferences sanitizer enforces XAUUSD default, Kinshasa timezone and valid themes/locales', () => {
  assert.equal(DEFAULT_PREFERENCES.defaultInstrument, 'XAUUSD');
  assert.equal(DEFAULT_PREFERENCES.timezone, 'Africa/Kinshasa');

  const updated = sanitizePreferences({
    secondaryMarkets: ['r_75', 'R_75', 'XAUUSD'],
    theme: 'light',
    locale: 'en',
    timeframeProfile: { bias: '4h', structure: '1h', entry: '15m' }
  });
  assert.deepEqual(updated.secondaryMarkets, ['R_75']);
  assert.equal(updated.theme, 'light');
  assert.equal(updated.locale, 'en');

  assert.throws(() => sanitizePreferences({ theme: 'neon' }), /Thème invalide/);
  assert.throws(() => sanitizePreferences({ timezone: 'Mars/Olympus' }), /Fuseau horaire invalide/);
});
