'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Signals = require('../engine/signals');
const { autoCompleteStrategy, autoCompleteStrategyAsync, autoCompleteAllStrategies } = require('../strategy-engine/auto-completer');

test('autoCompleteStrategy turns a partial RSI/EMA strategy with no markets into an executable active strategy', () => {
  const doc = {
    id: 'strat_raw_1',
    type: 'strategy',
    title: 'RSI + EMA Trend Gold',
    content: 'Acheter sur XAUUSD en 15m et 1h quand le prix casse la structure au-dessus de EMA 50 avec RSI > 55.'
  };
  const out = autoCompleteStrategy(doc);
  assert.equal(out.changed, true);
  assert.ok(out.addedFields.includes('marches'));
  assert.ok(out.addedFields.includes('moteur'));
  assert.equal(out.strategy.actif, true);
  assert.equal(out.strategy.knowledgeReview.statut, 'verifie');
  assert.ok(out.strategy.marches.includes('metaux'));
  assert.ok(out.strategy.moteur.timeframes.includes('15m'));
  assert.ok(out.strategy.moteur.regles.includes('R2'));
  assert.ok(out.strategy.moteur.regles.includes('R7'));

  const profil = Signals.profilDepuisStrategie(out.strategy);
  assert.equal(profil.executable, true);
  assert.equal(/partiel/i.test(profil.motif || ''), false);
});

test('autoCompleteStrategy preserves explicit valid user moteur and respects manual deactivation', () => {
  const doc = {
    id: 'strat_custom_1',
    type: 'strategy',
    title: 'Custom Sweep',
    content: 'Balayage liquidité',
    version: '1.0.0',
    actif: false,
    manuallyDeactivated: true,
    marches: ['forex'],
    supportedMarkets: ['forex'],
    supportedRegimes: ['trending', 'ranging'],
    structured: { rules: { entree: 'Sweep', invalidation: 'Swing', objectif: '2R' } },
    moteur: {
      style: 'scalping',
      timeframes: ['5m'],
      regles: ['R1', 'R3'],
      obligatoires: ['R1', 'R3'],
      seuilRegles: 2,
      seuilAlignes: 1,
      seuilForce: 0.6,
      swingsWindow: 2,
      atrStop: 1,
      objectifR: 2
    }
  };
  const out = autoCompleteStrategy(doc);
  assert.equal(out.changed, false);
  assert.equal(out.strategy.actif, false);
  assert.deepEqual(out.strategy.moteur.regles, ['R1', 'R3']);
});

test('autoCompleteStrategy ignores non-strategy documents', () => {
  const concept = { id: 'concept_1', type: 'concept', title: 'FVG', content: 'Fair value gap explanation' };
  const out = autoCompleteStrategy(concept);
  assert.equal(out.changed, false);
});

test('autoCompleteAllStrategies completes all incomplete strategies in batch', async () => {
  const store = [
    { id: 's1', type: 'strategy', title: 'Breakout EURUSD', content: 'Cassure range H1 sur EURUSD' },
    { id: 'c1', type: 'concept', title: 'Concept', content: 'Info' }
  ];
  const saved = [];
  const res = await autoCompleteAllStrategies({
    loadStrategies: async () => store,
    saveStrategy: async (s) => { saved.push(s); return s; }
  });
  assert.equal(res.total, 2);
  assert.equal(res.completed, 1);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].id, 's1');
  assert.equal(Signals.profilDepuisStrategie(saved[0]).executable, true);
});

test('autoCompleteStrategyAsync uses analyserIA when available to populate moteur, marches and structured rules', async () => {
  const doc = {
    id: 'strat_ai_1',
    type: 'strategy',
    title: 'Ma méthode secrète',
    content: 'J attends une cassure propre puis un retour sur la zone avant de viser 3R.'
  };
  const fakeAI = async () => JSON.stringify({
    style: 'intraday',
    timeframes: ['15m', '1h'],
    regles: ['R1', 'R3', 'R7'],
    marches: ['metaux', 'forex'],
    atrStop: 1.2,
    entree: 'Rejet sur la zone après cassure',
    invalidation: 'Clôture sous la zone',
    objectif: '3R sur la liquidité opposée'
  });

  const out = await autoCompleteStrategyAsync(doc, { analyserIA: fakeAI });
  assert.equal(out.changed, true);
  assert.equal(out.usedAI, true);
  assert.equal(out.strategy.autoCompleted.source, 'ia+auto-completer');
  assert.deepEqual(out.strategy.marches, ['metaux', 'forex']);
  assert.deepEqual(out.strategy.moteur.regles, ['R1', 'R3', 'R7']);
  assert.equal(out.strategy.structured.rules.entree, 'Rejet sur la zone après cassure');
  assert.equal(Signals.profilDepuisStrategie(out.strategy).executable, true);
});

test('autoCompleteStrategyAsync falls back cleanly to deterministic completion if AI throws', async () => {
  const doc = {
    id: 'strat_ai_fallback',
    type: 'strategy',
    title: 'BTC Momentum H1',
    content: 'Suivre le momentum sur BTCUSDT en H1'
  };
  const failingAI = async () => { throw new Error('NVIDIA timeout'); };

  const out = await autoCompleteStrategyAsync(doc, { analyserIA: failingAI });
  assert.equal(out.changed, true);
  assert.equal(out.usedAI, false);
  assert.equal(out.strategy.autoCompleted.source, 'auto-completer');
  assert.ok(out.strategy.marches.includes('crypto'));
  assert.equal(Signals.profilDepuisStrategie(out.strategy).executable, true);
});
