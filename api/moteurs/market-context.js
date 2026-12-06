'use strict';

const { classifier } = require('../market-intelligence/instrument-classifier');
const { statutMarche } = require('../temporal/sessions');

function sampleVolatility(xs) {
  if (xs.length < 2) return null;
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (xs.length - 1));
}

function common(closes) {
  if (!Array.isArray(closes) || closes.length < 30 || closes.some(p => !Number.isFinite(p) || p <= 0)) {
    return { convient: false, refus: ['30 clôtures numériques positives consécutives requises'], faits: [], statistiques: null, regime: 'unknown' };
  }
  const returns = closes.slice(1).map((x, i) => Math.log(x) - Math.log(closes[i]));
  const vol = sampleVolatility(returns);
  const recent = sampleVolatility(returns.slice(-14));
  const reference = sampleVolatility(returns.slice(0, -14));
  const ratio = reference > 0 ? recent / reference : null;
  const momentum = Math.log(closes.at(-1)) - Math.log(closes.at(-15));
  return { convient: vol > 0, refus: vol > 0 ? [] : ['Série figée'], faits: [],
    regime: ratio === null ? 'unknown' : ratio > 1.5 ? 'agite' : ratio < 0.67 ? 'calme' : 'normal',
    statistiques: { volatilite: vol, ratioVolatilite: ratio, momentum14: momentum, observations: returns.length } };
}

// A calendar hint is not a verified venue session. Optional provider evidence
// must cover the decision timestamp and refer to exactly the same instrument.
function providerSession(mark, { symbol, provider, now }) {
  if (!mark || typeof symbol !== 'string' || !provider || mark.provider !== provider ||
      typeof mark.symbol !== 'string' || mark.symbol.toUpperCase() !== symbol.toUpperCase() ||
      typeof mark.ouvert !== 'boolean' || ![now, mark.debut, mark.fin].every(Number.isFinite) ||
      mark.debut > now || now >= mark.fin) return null;

  return {
    ouvert: mark.ouvert, statut: mark.ouvert ? 'ouvert' : 'ferme', source: 'fournisseur', verifie: true,
    raison: mark.ouvert ? 'Séance ouverte selon le fournisseur' : 'Séance fermée selon le fournisseur',
    debut: mark.debut, fin: mark.fin
  };
}

function base(classe, closes, meta = {}) {
  const shared = common(closes);
  const info = classifier(meta.symbol, meta);
  const continuous = info.continu || info.proxy === true;
  const verified = providerSession(meta.sessionFournisseur, meta);
  const approx = !continuous && Number.isFinite(meta.now) ? statutMarche(meta.symbol, meta.now) : null;
  const session = verified || (approx ? { ...approx, source: 'estimation_application', verifie: false } : null);
  const result = { ...shared, famille: classe, contexte: { instrument: info, session }, manquants: [] };
  if (info.classe !== classe) {
    result.convient = false;
    result.refus.push('Classe de marché contradictoire');
  }
  if (info.proxy) result.faits.push('Série proxy : ne remplace pas ' + info.proxyDe + '.');
  if (!verified) result.manquants.push('Horaires et interruptions du contrat vérifiés par le fournisseur');
  if (session && !session.ouvert) {
    result.faits.push(session.raison);
    if (meta.live === true) { result.convient = false; result.refus.push(session.raison); }
  }
  result.faits.push('Diagnostic descriptif ; aucun avantage statistique ni direction prédictive démontrés.');
  return result;
}

function macro(result, meta, currencies = []) {
  result.contexte.devises = currencies;
  result.contexte.macro = meta.macro || null;
  if (!meta.macro?.verifie) result.manquants.push('Calendrier économique vérifié pour cet instrument');
  if (meta.live === true && meta.macro?.applicable === true &&
      (!meta.macro.verifie || meta.macro.bloque || meta.macro.ok === false)) {
    result.convient = false;
    result.refus.push(meta.macro.detail || 'Calendrier économique non vérifié');
  }
}

function relativeVolume(candles) {
  const values = (Array.isArray(candles) ? candles : []).slice(-20).map(c => c?.v);
  if (values.length < 20 || !values.every(v => Number.isFinite(v) && v >= 0)) return null;
  const previous = values.slice(0, -1).reduce((a, b) => a + b, 0) / 19;
  const ratio = previous > 0 ? values.at(-1) / previous : null;
  return Number.isFinite(ratio) ? ratio : null;
}

function attachVolume(result, meta) {
  const ratio = meta.provider ? relativeVolume(meta.candles) : null;
  result.contexte.volumeRelatif = ratio;
  if (ratio === null) result.manquants.push('Volume fournisseur exploitable');
  else result.contexte.volumeSource = { fournisseur: meta.provider, nature: 'volume_de_la_serie_uniquement', period: 20 };
}

function analyse(classe, closes, meta = {}) {
  // Historical export kept for consumers outside of the runtime dispatcher.
  return require('./index').analyser(classe, closes, meta);
}
module.exports = { analyse, base, macro, providerSession, relativeVolume, attachVolume, sampleVolatility };
