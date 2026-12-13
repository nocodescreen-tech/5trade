'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { SIGNAL_STATES, validateLevels, createCanonicalSignal, expireIfStale } = require('../engine/signal-lifecycle');
const { DEFAULT_PREFERENCES, sanitizePreferences } = require('../controllers/preferences');

test('Signal Engine is fail-closed by default, requires confirmed conditions and validates levels', () => {
  // Fail-closed by default (no implicit dataQualityOk or riskDecision.allowed)
  const implicit = createCanonicalSignal({
    strategyId: 'strat-1',
    direction: 'BUY',
    entry: 2600,
    stopLoss: 2590,
    tp1: 2620
  });
  assert.equal(implicit.state, SIGNAL_STATES.BLOCKED);
  assert.equal(implicit.executionPermission, false);

  const waiting = createCanonicalSignal({
    strategyId: 'strat-1',
    bias: 'BULLISH',
    direction: 'BUY',
    dataQualityOk: true,
    riskDecision: { allowed: true, blocks: [] },
    confirmedConditions: [],
    missingConditions: ['Confirmation clôture M5']
  });
  assert.equal(waiting.state, SIGNAL_STATES.WAITING);
  assert.equal(waiting.executionPermission, false);

  const badLevels = validateLevels({ direction: 'BUY', entry: 2600, stopLoss: 2610, tp1: 2620 });
  assert.equal(badLevels.ok, false);

  const validBuy = createCanonicalSignal({
    strategyId: 'strat-1',
    strategyVersion: '2.1.0',
    bias: 'BULLISH',
    direction: 'BUY',
    entry: 2600,
    stopLoss: 2590,
    tp1: 2620,
    tp2: 2635,
    confirmedConditions: ['H1_BULLISH', 'M5_BOS_CLOSED'],
    dataQualityOk: true,
    riskDecision: { allowed: true, blocks: [] },
    barTimestamp: 1_700_000_000_000,
    timestamp: 1_700_000_000_000,
    ttlMs: 600_000
  });
  assert.equal(validBuy.state, SIGNAL_STATES.BUY);
  assert.equal(validBuy.executionPermission, true);
  assert.equal(validBuy.rr, 2);
  assert.ok(validBuy.dedupKey.includes(':2.1.0:'));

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
  assert.equal(blocked.blocks.length, 3);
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

test('Signal validity rejects malformed time windows and risk thresholds', () => {
  const valid = { strategyId:'test', direction:'BUY', entry:100, stopLoss:95, tp1:110,
    timestamp:1700000000000, ttlMs:600000, confirmedConditions:['closed'], dataQualityOk:true,
    riskDecision:{allowed:true} };
  for (const override of [{ttlMs:Infinity},{ttlMs:-1},{ttlMs:0},{timestamp:'1700000000000'},
    {timestamp:NaN},{timestamp:Number.MAX_SAFE_INTEGER},{minRR:NaN},{minRR:0},{minRR:Infinity}]) {
    const result = createCanonicalSignal({...valid,...override});
    assert.equal(result.state,SIGNAL_STATES.BLOCKED);
    assert.equal(result.executionPermission,false);
  }
  const signal = createCanonicalSignal(valid);
  assert.equal(expireIfStale(signal,signal.expiresAt-1).executionPermission,true);
  assert.equal(expireIfStale(signal,signal.expiresAt).state,SIGNAL_STATES.EXPIRED);
  for (const malformed of [{...signal,expiresAt:null},{...signal,expiresAt:Infinity},{...signal,timestamp:NaN}]) {
    const result=expireIfStale(malformed,valid.timestamp);
    assert.equal(result.state,SIGNAL_STATES.INVALIDATED);
    assert.equal(result.executionPermission,false);
  }
  assert.equal(expireIfStale(signal,valid.timestamp-1).state,SIGNAL_STATES.INVALIDATED);
  assert.equal(expireIfStale({...signal,state:SIGNAL_STATES.WAITING},valid.timestamp).executionPermission,false);
});
