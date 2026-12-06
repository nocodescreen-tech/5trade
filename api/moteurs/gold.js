'use strict';
const { analyserMetaux } = require('./specialises');
const Macro = require('../sources/gold-macro');

function analyse(closes, meta = {}) {
  const base = analyserMetaux(closes, meta);
  if (!/^(frx)?XAUUSD$/i.test(meta.symbol || '')) return base;
  // FRED uses revisable daily observations. Do not backfill a replay with a
  // snapshot fetched later, or read missing changes as neutral.
  const now = Number.isFinite(meta.now) ? meta.now : Date.now();
  const data = meta.goldMacro;
  const usable = meta.historical !== true && Number.isFinite(data?.fetchedAt) && data.fetchedAt <= now && now - data.fetchedAt <= 3_600_000
    && Array.isArray(data.series);
  const get = id => usable ? data.series.find(s => s?.id === id && s.available === true && Number.isFinite(s.latest) && Number.isFinite(s.change5)) || null : null;
  const dollar = get('DTWEXBGS'), real = get('DFII10'), nominal = get('DGS10');
  base.contexte.gold = {
    available: Boolean(dollar && real && nominal), dollar, realYield: real, nominalYield: nominal,
    environment: dollar && real ? (dollar.change5 > 0 && real.change5 > 0 ? 'dollar_et_rendement_en_hausse'
      : dollar.change5 < 0 && real.change5 < 0 ? 'dollar_et_rendement_en_baisse' : 'mixte') : 'indisponible',
    note: 'Indicateurs FRED quotidiens révisables, ni cours temps réel, ni prédiction directionnelle.'
  };
  if (!base.contexte.gold.available) base.manquants.push('Séries FRED fraîches et disponibles : dollar large et rendements US à 10 ans');
  return base;
}

module.exports = { analyse, snapshot: Macro.snapshot };
