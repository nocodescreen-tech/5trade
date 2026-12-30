'use strict';
/**
 * Cohérence du moteur — corrections mesurables incluses dans cette branche :
 *  1. EQH/EQL : les recherches haut/bas sont indépendantes (l'ancien `break`
 *     partagé masquait un amas dès que l'autre côté était trouvé avant).
 *  2. Profit factor de backtestUI : somme des gains / somme des pertes
 *     (l'ancien « gain moyen / perte moyenne » n'est un PF que si les deux
 *     effectifs sont égaux — presque jamais en pratique).
 *
 * Suivis volontairement hors de cette PR (fichiers de 89 Ko et 53 Ko :
 * correctifs prêts, diffs exacts dans la description de la PR) :
 *  - filtre RSI exigible dans engine/signals.js (CLES_FILTRES + ok:false
 *    quand la donnée est indisponible — « absent ≠ satisfait ») ;
 *  - default minRR 1 → 1,5 dans engine/DecisionEngine.js.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { analyzeLiquidityAndSmc } = require('../engine/market-structure-intelligence');

// ── 1. EQH/EQL indépendants ─────────────────────────────────────────────
test('EQH et EQL : un amas de chaque côté est détecté, sans masquage', () => {
  // Bougie de référence i=2 : high=100, low=50.
  // j=4 : low égal (EQL) mais high différent — l'ancien code s'arrêtait là
  // (break partagé) et ne voyait jamais le EQH de j=6.
  // j=6 : high égal (EQH), low différent.
  const c = i => ({
    t: (i + 1) * 60_000, o: 70, c: 70,
    h: i === 2 ? 100 : i === 6 ? 100 : 120 + i * 7,
    l: i === 2 ? 50 : i === 4 ? 50 : 5 + i * 3
  });
  const bougies = Array.from({ length: 8 }, (_, i) => c(i));
  const r = analyzeLiquidityAndSmc(bougies, {}, 1);
  assert.equal(r.equalLows.length, 1, 'le EQL est détecté');
  assert.equal(r.equalHighs.length, 1, "le EQH n'est plus masqué par le EQL trouvé avant lui");
  assert.equal(r.equalHighs[0].price, 100);
  assert.equal(r.equalLows[0].price, 50);
});

// ── 2. Profit factor réel dans backtestUI ──────────────────────────────
test('backtestUI : profit factor = somme des gains / somme des pertes (effectifs différents)', () => {
  const { backtestVisuel } = require('../engine/backtestUI');
  const candles = Array.from({ length: 30 }, (_, i) => {
    let { o, h, l, c } = { o: 100, h: 101, l: 99, c: 100 };
    if (i === 21) { o = 100; h = 112; l = 97; c = 105; }  // TP de la 1re position
    if (i === 26) { o = 100; h = 100.5; l = 94.5; c = 95; } // SL de la 2e
    if (i === 29) { o = 100; h = 112; l = 97; c = 105; }   // TP de la 3e
    return { t: i * 60_000, o, h, l, c, v: 1, closed: true };
  });
  const signalFn = hist => {
    const n = hist.length;
    if (n === 21) return { action: 'BUY', entry: 100, sl: 95, tp: 110 };
    if (n === 26) return { action: 'BUY', entry: 100, sl: 99, tp: 101 };
    if (n === 29) return { action: 'BUY', entry: 100, sl: 95, tp: 110 };
    return null;
  };
  const r = backtestVisuel({ candles, signalFn, riskPct: 1, initialCapital: 1000 });
  assert.equal(r.stats.totalTrades, 3);
  const gains = r.trades.filter(t => t.result === 'win').reduce((a, t) => a + t.pnl, 0);
  const pertes = Math.abs(r.trades.filter(t => t.result === 'loss').reduce((a, t) => a + t.pnl, 0));
  const pfAttendu = +(gains / pertes).toFixed(2);
  assert.equal(r.stats.profitFactor, pfAttendu,
    'le PF affiché doit être somme des gains / somme des pertes, pas gain moyen / perte moyenne');
  // Avec 2 gains et 1 perte, l'ancienne formule donnait un PF divisé par deux.
  assert.notEqual(r.stats.profitFactor, +(gains / 2 / pertes).toFixed(2));
});
