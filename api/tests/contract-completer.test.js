'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { completeStrategyContract } = require('../strategy-engine/contract-completer');

test('completeStrategyContract fills missing fields deterministically without auto-validating publication', async () => {
  const raw = {
    id: 'strat_incomplete_1',
    title: 'Breakout Gold M5 Liquidity Sweep',
    content: 'Attend un balayage de liquidité sur XAUUSD puis cassure BOS et retest Order Block.',
    type: 'strategy'
  };

  const out = await completeStrategyContract(raw, { analyserIA: null });
  assert.equal(out.mode, 'deterministic-fallback');
  assert.ok(out.addedFields.includes('marches'));
  assert.ok(out.addedFields.includes('moteur.regles'));
  assert.ok(out.addedFields.includes('moteur.timeframes'));
  assert.ok(out.strategy.marches.includes('metaux'));
  assert.ok(out.strategy.moteur.regles.includes('R1'));
  assert.ok(out.strategy.moteur.regles.includes('R2'));
  assert.equal(out.strategy.aiCompletion.requiresOosValidation, true);
  assert.equal(out.strategy.aiCompletion.contractOk, true);
  assert.notEqual(out.strategy.versionEtat, 'validee');
});

test('completeStrategyContract uses AI proposal when available and preserves explicit user fields', async () => {
  const raw = {
    id: 'strat_ai_2',
    title: 'EURUSD EMA Cross',
    content: 'Croisement EMA 9/21 sur EURUSD.',
    marches: ['forex'],
    type: 'strategy'
  };

  const fakeAI = async () => JSON.stringify({
    marches: ['metaux'], // should NOT overwrite user's explicit marches=['forex']
    timeframes: { context: ['4h'], confirmation: ['1h'], execution: ['15m'] },
    regles: ['R9', 'R2'],
    obligatoires: ['R9'],
    seuilForce: 0.65,
    atrStop: 1.8,
    rrMin: 2.5,
    exitRule: 'Croisement inverse ou 2.5R'
  });

  const out = await completeStrategyContract(raw, { analyserIA: fakeAI });
  assert.equal(out.mode, 'ai-assisted');
  assert.deepEqual(out.strategy.marches, ['forex']); // user field preserved
  assert.deepEqual(out.strategy.moteur.regles, ['R9', 'R2']);
  assert.equal(out.strategy.moteur.atrStop, 1.8);
  assert.equal(out.strategy.moteur.rrMin, 2.5);
  assert.equal(out.strategy.exitRule, 'Croisement inverse ou 2.5R');
  assert.equal(out.strategy.aiCompletion.requiresOosValidation, true);
});
