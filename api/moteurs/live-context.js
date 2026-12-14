'use strict';
const crypto = require('node:crypto');
const Moteurs = require('./index');
const { classifier } = require('../market-intelligence/instrument-classifier');
const Qualite = require('../data-engine/quality');
const { TF_MS } = Qualite;

const macroInapplicable = () => ({
  applicable: false, verifie: false, bloque: false, ok: true,
  detail: 'Événements macroéconomiques non utilisés pour les indices synthétiques.'
});

function build(candles, meta, { macro = null, now = Date.now(), historical = false, goldMacro = null, fermetureRadar = null } = {}) {
  const info = classifier(meta.symbol, meta);
  const tf = meta.timeframe;
  const step = Object.hasOwn(TF_MS, tf) ? TF_MS[tf] : null;
  const refus = [];
  const rows = Array.isArray(candles) ? candles : [];
  const calendarState = info.synthetique ? macroInapplicable() : historical ? null : macro;
  if (!info.reconnu) refus.push('Instrument non reconnu');
  if (!historical && !meta.provider) refus.push('Fournisseur de cotation non identifié');
  if (!step || !Number.isFinite(now) || rows.some(c => !c || c.closed !== true || !Number.isFinite(c.t) || c.t <= 0 || c.t + step > now)) {
    refus.push('Bougie non clôturée ou horodatage invalide');
  }
  let quality = Qualite.analyser(rows, { timeframe: tf, maintenant: now, historique: historical, ageDepuisCloture: step >= 4 * 3600000 });
  // The Radar already verified the exact dated provider calendar for these
  // same rows. Preserve that proof across the second quality check only.
  const critiquesRadar = quality.problemes.filter(p => p.gravite === Qualite.GRAVITE.critique);
  if (!historical && meta.symbol === 'frxEURUSD' && meta.provider === 'deriv' &&
      ['5m', '15m'].includes(tf) && fermetureRadar?.rows === rows &&
      fermetureRadar?.status === 'applique' && fermetureRadar.retained === 0 &&
      fermetureRadar.closedConfirmed > 0 && fermetureRadar.closedConfirmed === quality.mesures.manquantes &&
      critiquesRadar.length === 1 && critiquesRadar[0].type === 'trous') {
    const problemes = quality.problemes.filter(p => p.type !== 'trous');
    quality = {...quality, ok: true, critiques: 0, avertissements: problemes.length, problemes,
      score: Math.round((1 - Math.min(.35, problemes.length * .08)) * 100) / 100,
      mesures: {...quality.mesures, trous: 0, manquantes: 0, fermeturesConfirmees: fermetureRadar.closedConfirmed}};
  }
  if (!quality.ok) {
    const critiques = quality.problemes.filter(p => p.gravite === Qualite.GRAVITE.critique);
    refus.push('Qualité des cotations insuffisante : ' + critiques.map(p => p.detail).join(' · '));
  }
  if (rows.some((c, i) => !c || ![c.t, c.o, c.h, c.l, c.c].every(Number.isFinite) ||
    c.l <= 0 || c.h < Math.max(c.o, c.c, c.l) || c.l > Math.min(c.o, c.c) || (i > 0 && c.t <= rows[i - 1]?.t))) {
    refus.push('OHLC ou ordre chronologique invalide');
  }
  const diagnostic = Moteurs.analyser(info.classe, rows.map(c => c?.c), {
    ...meta, candles: rows, now, live: !historical, historical, macro: calendarState, goldMacro
  });
  if (diagnostic?.convient === false) refus.push(...diagnostic.refus);
  if (calendarState?.applicable === true && (!calendarState.verifie || calendarState.bloque || calendarState.ok === false)) {
    refus.push(calendarState.detail || 'Calendrier non vérifié');
  }
  return {
    ok: refus.length === 0, instrument: info, provider: meta.provider || null, timeframe: tf,
    at: now, quality, diagnostic, macro: calendarState, refus: [...new Set(refus)], calibre: false,
    directionPredictive: false, hash: crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex')
  };
}

async function collect(candles, meta, { calendar, now = Date.now(), goldMacro = null, sessionFor, fermetureRadar } = {}) {
  const info = classifier(meta.symbol, meta);
  let macro = null;
  if (info.reconnu && !info.synthetique && typeof calendar === 'function') {
    try { macro = await calendar(meta.symbol, { strict: true }); }
    catch { macro = { applicable: true, verifie: false, bloque: true, ok: false, detail: 'Calendrier indisponible' }; }
  }
  let sessionFournisseur = meta.sessionFournisseur || null;
  // Inject only trusted server adapters; no provider schedule is invented.
  if (info.reconnu && typeof sessionFor === 'function') {
    try { sessionFournisseur = await sessionFor(meta.symbol, { provider: meta.provider, at: now }); }
    catch { sessionFournisseur = null; }
  }
  return build(candles, { ...meta, sessionFournisseur }, { macro, now, goldMacro, fermetureRadar });
}

module.exports = { build, collect };
