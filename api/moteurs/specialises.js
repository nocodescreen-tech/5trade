'use strict';

const { base, macro, attachVolume } = require('./market-context');

function dateCompat(meta) {
  return !Number.isFinite(meta.now) && meta.date instanceof Date
    ? { ...meta, now: meta.date.getTime(), live: meta.live ?? true }
    : meta;
}

function analyserForex(closes, meta = {}) {
  meta = dateCompat(meta);
  const result = base('forex', closes, meta);
  const info = result.contexte.instrument;
  macro(result, meta, [info.deviseBase, info.deviseCote].filter(Boolean));
  result.contexte.microstructure = { type: 'OTC', volumeGlobalObserve: false };
  result.manquants.push('Spread bid/ask du contrat et fenêtre de rollover du courtier', 'Force relative multi-devises horodatée');
  return result;
}

function analyserIndices(closes, meta = {}) {
  meta = dateCompat(meta);
  const result = base('indices', closes, meta);
  attachVolume(result, meta);
  const candles = Array.isArray(meta.candles) ? meta.candles : [];
  const last = candles.at(-1), prior = candles.at(-2);
  result.contexte.gapDerniereBougie = Number.isFinite(last?.o) && Number.isFinite(prior?.c) && prior.c > 0
    ? (last.o - prior.c) / prior.c : null;
  result.contexte.gapDeSeanceVerifie = false;
  result.manquants.push('Calendrier officiel de la place et correspondance cash/CFD/futures', 'Référence de clôture et d’ouverture de séance');
  if (meta.macro?.applicable === true) macro(result, meta);
  return result;
}

function analyserCrypto(closes, meta = {}) {
  meta = dateCompat(meta);
  const result = base('crypto', closes, meta);
  attachVolume(result, meta);
  // Do not guess the type from a ticker. Spot and perpetual can share names.
  const type = ['spot', 'perpetuel', 'future', 'cfd', 'option'].includes(meta.typeContrat) ? meta.typeContrat : null;
  result.contexte.typeContrat = type;
  result.contexte.cotationTheoriqueContinue = true;
  if (type === 'perpetuel') result.manquants.push('Funding, open interest et liquidations de ce contrat');
  else if (!type) result.manquants.push('Nature du contrat non vérifiée (spot, perpétuel ou autre)');
  result.manquants.push('Carnet et liquidité de la plateforme');
  if (meta.macro?.applicable === true) macro(result, meta);
  return result;
}

function analyserMetaux(closes, meta = {}) {
  meta = dateCompat(meta);
  const result = base('metaux', closes, meta);
  const { instrument } = result.contexte;
  if (instrument.proxy === true) {
    attachVolume(result, meta);
    result.contexte.marcheSousJacentVerifie = false;
    result.manquants.push('Prime/décote du jeton et conditions de remboursement');
  } else {
    macro(result, meta, [instrument.deviseCote].filter(Boolean));
    result.manquants.push('Spread, portage et microstructure du fournisseur');
  }
  return result;
}

function analyserEnergies(closes, meta = {}) {
  meta = dateCompat(meta);
  const result = base('energies', closes, meta);
  attachVolume(result, meta);
  if (meta.macro?.applicable === true) macro(result, meta);
  result.contexte.contratIdentifie = result.contexte.instrument.contrat ?? null;
  result.manquants.push('Échéance, roulement et horaires du produit coté', 'Calendrier des stocks et publications énergie (EIA selon le contrat)');
  return result;
}

module.exports = { analyserForex, analyserMetaux, analyserIndices, analyserCrypto, analyserEnergies };
