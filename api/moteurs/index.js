'use strict';
const Synthetique = require('./synthetique');
const Spec = require('./specialises');
const Gold = require('./gold');

const context = (id, libelle, analyser, apports, limites, sources) => ({
  id, libelle, analyser, apports, limites, sources, version: id + '-context-1.0.0',
  // Specialise = statistical engine, not a market-calibrated strategy.
  specialise: false, diagnosticContextuel: true,
  motif: 'Diagnostic propre à cette classe, sans stratégie directionnelle calibrée.'
});

const REGISTRE = {
  synthetique: {
    id: 'synthetique', libelle: 'Indices synthétiques Deriv', version: Synthetique.VERSION,
    specialise: true, diagnosticContextuel: true,
    apports: ['volatilité réalisée', 'régime statistique', 'part de sauts', 'autocorrélation'],
    limites: ['ne prédit pas la direction', 'ne mesure ni flux d’ordres, ni volume, ni actualité macro'],
    sources: ['https://deriv.com/markets/derived-indices/synthetic-indices'],
    analyser: Synthetique.analyser
  },
  forex: context('forex', 'Forex', Spec.analyserForex,
    ['identité de la paire', 'situation de séance et macro', 'volatilité réalisée'],
    ['volume agrégé, spread et rollover non mesurés'],
    ['https://www.bis.org/statistics/rpfx25_fx.htm', 'https://developers.deriv.com/docs/system/trading-times/']),
  indices: context('indices', 'Indices réels', Spec.analyserIndices,
    ['contrat', 'écart entre deux bougies', 'volume de la série si disponible'],
    ['un écart entre bougies n’est pas un gap de séance vérifié'],
    ['https://www.nyse.com/markets/hours-calendars', 'https://developers.deriv.com/docs/system/trading-times/']),
  crypto: context('crypto', 'Crypto', Spec.analyserCrypto,
    ['volatilité réalisée', 'volume de la série si disponible', 'distinction spot et perpétuel si connue'],
    ['le funding n’est pas déductible des prix spot'],
    ['https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/Get-Funding-Rate-History']),
  metaux: context('metaux', 'Métaux', Gold.analyse,
    ['contrat et distinction du proxy', 'contexte USD et rendements FRED quotidiens pour XAUUSD si disponibles'],
    ['corrélation non établie ; portage et spread non mesurés'],
    ['https://fred.stlouisfed.org/series/DTWEXBGS', 'https://fred.stlouisfed.org/series/DFII10', 'https://fred.stlouisfed.org/series/DGS10']),
  energies: context('energies', 'Énergies', Spec.analyserEnergies,
    ['identité du contrat', 'volatilité et volume fournisseur si disponibles'],
    ['pas de donnée d’échéance vérifiée ni publication énergie ingérée'],
    ['https://www.eia.gov/petroleum/supply/weekly/schedule.php']),
  inconnu: {
    id: 'inconnu', libelle: 'Inconnu', version: null, specialise: false, diagnosticContextuel: false,
    motif: 'Classe de marché non identifiée : aucun moteur ne peut être choisi.',
    apports: [], limites: [], sources: [], analyser: null
  }
};

function pour(classe) {
  return Object.hasOwn(REGISTRE, classe) ? REGISTRE[classe] : REGISTRE.inconnu;
}
function analyser(classe, closes, meta = {}) {
  const moteur = pour(classe);
  if (!moteur.analyser) return null;
  const result = moteur.analyser(closes, meta);
  return { ...result, moteurId: moteur.id, moteurVersion: moteur.version,
    mode: moteur.specialise ? 'statistique' : 'contextuel', directionPredictive: false, calibre: false };
}
function etat() {
  return Object.values(REGISTRE).map(({ id: classe, libelle, version, specialise, motif, apports, limites, sources, diagnosticContextuel }) =>
    ({ classe, libelle, version, specialise, motif: motif || null, apports, limites, sources, diagnosticContextuel, calibre: false }));
}
module.exports = { pour, analyser, etat, REGISTRE };
