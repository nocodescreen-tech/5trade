'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Contract = require('../strategy-engine/strategy-contract');

function makeValidFiche(overrides = {}) {
  return {
    id: 'strat-smc-h4-m5',
    name: 'SMC H4->M5',
    description: 'Stratégie SMC multi-timeframe avec sweep et OB',
    version: '1.0.0',
    ruleProvenance: { sourceType: 'manual', sourceId: 'doc-1', verified: true },
    supportedMarkets: ['forex'],
    supportedProviders: ['deriv'],
    timeframes: { context: ['4h'], confirmation: ['15m'], execution: ['5m'] },
    requiredConditions: ['LIQUIDITY_SWEEP', 'BOS'],
    optionalConditions: ['FVG'],
    chronologicalSequence: ['context_bias', 'liquidity_sweep', 'bos', 'entry'],
    entryConditions: ['retest_ob_closed'],
    invalidationConditions: ['close_beyond_ob'],
    riskModel: { stopLoss: 'beyond_swing', takeProfit: '2.5R', maxRiskPct: 1 },
    exitRules: { partialAtR: 1.5, trailingAfterBe: true },
    executionAssumptions: { spread: 0.2, commissionPct: 0, slippage: 0.05, intrabarConvention: 'conservative_sl_first' },
    qualificationCriteria: { minTrades: 20, minPf: 1.2, maxDdR: 12, oosRatio: 0.4 },
    ...overrides
  };
}

test('3.1 canonical contract normalizes all required fields and computes deterministic SHA-256', () => {
  const a = Contract.valider(makeValidFiche());
  const b = Contract.valider(makeValidFiche({
    executionAssumptions: { intrabarConvention: 'conservative_sl_first', slippage: 0.05, commissionPct: 0, spread: 0.2 }
  }));
  assert.equal(a.ok, true);
  assert.equal(b.ok, true);
  assert.equal(a.fiche.description, 'Stratégie SMC multi-timeframe avec sweep et OB');
  assert.deepEqual(a.fiche.supportedProviders, ['deriv']);
  assert.deepEqual(a.fiche.chronologicalSequence, ['context_bias', 'liquidity_sweep', 'bos', 'entry']);
  assert.deepEqual(a.fiche.entryConditions, ['retest_ob_closed']);
  assert.deepEqual(a.fiche.invalidationConditions, ['close_beyond_ob']);
  assert.equal(a.fiche.executionAssumptions.intrabarConvention, 'conservative_sl_first');
  assert.equal(a.fiche.qualificationCriteria.minTrades, 20);

  const hashA = Contract.contractHash(a.fiche);
  const hashB = Contract.contractHash(b.fiche);
  assert.match(hashA, /^[a-f0-9]{64}$/);
  assert.equal(hashA, hashB, 'Canonical SHA-256 must be invariant to key order');
});

test('3.1 detectSignificantChange flags rule/risk/tf changes and requires new version + requalification', () => {
  const prev = Contract.valider(makeValidFiche()).fiche;
  const same = Contract.valider(makeValidFiche()).fiche;
  const noChange = Contract.detectSignificantChange(prev, same);
  assert.equal(noChange.changed, false);
  assert.equal(noChange.requiresRequalification, false);

  const modified = Contract.valider(makeValidFiche({
    requiredConditions: ['LIQUIDITY_SWEEP', 'BOS', 'FVG'],
    optionalConditions: []
  })).fiche;
  const diff = Contract.detectSignificantChange(prev, modified);
  assert.equal(diff.changed, true);
  assert.equal(diff.requiresRequalification, true);
  assert.equal(diff.newVersionSuggested, '1.0.1');
  assert.ok(diff.changedFields.includes('requiredConditions'));
});
