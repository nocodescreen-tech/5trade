'use strict';

// A strategy is executable configuration, not prose. Never repair truncated
// output or silently replace missing rules with the motor's default rules.
function validerFicheDescription(raw, source = null) {
  if (typeof raw !== 'string') throw new Error('Réponse IA non textuelle');
  const texte = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  let f;
  try { f = JSON.parse(texte); } catch { throw new Error('JSON de stratégie invalide'); }
  const invalide = () => { throw new Error('Fiche de stratégie incomplète ou invalide'); };
  if (!f || typeof f !== 'object' || Array.isArray(f)) invalide();
  const nonVide = s => typeof s === 'string' && s.trim().length > 0;
  for (const k of ['titre', 'resume', 'entree']) if (!nonVide(f[k])) invalide();
  for (const k of ['invalidation', 'objectif', 'contexte']) {
    if (!Object.hasOwn(f, k) || (f[k] !== null && !nonVide(f[k]))) invalide();
  }
  if (!Array.isArray(f.regles) || (source === null && !f.regles.length) || f.regles.some(r => !['R1','R2','R3','R4','R7','R8','R9'].includes(r))) invalide();
  if (new Set(f.regles).size !== f.regles.length) invalide();
  if (!Array.isArray(f.filtres) || f.filtres.some(r => !['volatilite','session','range','structure'].includes(r))) invalide();
  if (![null,'scalping','intraday','swing'].includes(f.style)) invalide();
  if (!Array.isArray(f.timeframes) || f.timeframes.some(t => typeof t !== 'string' || !/^\d+[mhd]$/.test(t))) invalide();
  for (const k of ['concepts','motsCles']) if (!Array.isArray(f[k]) || f[k].some(t => !nonVide(t))) invalide();
  if (f.seuilAlignes != null && (!Number.isInteger(f.seuilAlignes) || f.seuilAlignes < 1 || f.seuilAlignes > f.regles.length)) invalide();
  if (f.seuilForce != null && (!Number.isFinite(f.seuilForce) || f.seuilForce < 0 || f.seuilForce > 1)) invalide();
  if (source !== null) {
    const norm = x => x.replace(/\s+/g,' ').trim();
    for (const key of ['marches','objectifs','risques','conditionsNonImplementees','incertitudes']) {
      if (!Array.isArray(f[key]) || f[key].some(x=>!nonVide(x))) invalide();
    }
    if (!Array.isArray(f.obligatoires) || f.obligatoires.some(r=>!f.regles.includes(r))) invalide();
    if (!Array.isArray(f.preuves) || !f.preuves.length || f.preuves.some(p=>!p || !nonVide(p.extrait) ||
        !nonVide(p.condition) || !norm(source).includes(norm(p.extrait)))) invalide();
  }
  return JSON.stringify(f);
}
function normaliserMarchesDeclares(marchesBruts) {
  const liste = (Array.isArray(marchesBruts) ? marchesBruts : [marchesBruts])
    .map(x => String(x || '').trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu, ''))
    .filter(Boolean);
  if (!liste.length) return [];
  const classes = new Set();
  for (const item of liste) {
    if (item === 'synthetique:deriv' || /^indices? synthetiques deriv$/.test(item) || item.startsWith('symbol:')) {
      classes.add(item.startsWith('symbol:') ? item : 'synthetique:deriv');
    } else if (['tous', 'all', '*', 'multi', 'tous marches'].includes(item)) {
      classes.add('*');
    } else if (/deriv|volatilit|v\d+|r_\d+|1hz\d+v|boom|crash|step|jump|synthetique|synthetic/.test(item)) {
      classes.add('synthetique');
    } else if (/forex|\bfx\b|eur\/?usd|gbp\/?usd|usd\/?jpy|aud\/?usd|usd\/?cad|nzd\/?usd|usd\/?chf|eur\/?gbp|eur\/?jpy|gbp\/?jpy|paires|majors|devises/.test(item)) {
      classes.add('forex');
    } else if (/xau\/?usd|xag\/?usd|xau|xag|gold|\bor\b|silver|argent|metal|metaux/.test(item)) {
      classes.add('metaux');
    } else if (/nas100|us100|us30|us500|sp500|spx|dax|ger40|fr40|uk100|dji|indice|indices|nasdaq/.test(item)) {
      classes.add('indices');
    } else if (/btc|eth|sol|crypto|binance|usdt/.test(item)) {
      classes.add('crypto');
    } else if (/oil|wti|brent|usoil|energie|energies/.test(item)) {
      classes.add('energies');
    }
  }
  return [...classes];
}

function bilanExecutabilite(fiche, moteur) {
  const blocages = [...(fiche.conditionsNonImplementees || []), ...(fiche.incertitudes || [])];
  if (!Array.isArray(fiche.regles) || !fiche.regles.length) blocages.push('Aucune règle native correspondante (R1-R4).');
  if (!Array.isArray(fiche.timeframes) || !fiche.timeframes.length) blocages.push('Unités de temps non spécifiées.');
  if (!fiche.invalidation || !String(fiche.invalidation).trim()) blocages.push('Règle d’invalidation (Stop Loss) manquante.');
  if ((!fiche.objectif || !String(fiche.objectif).trim()) && (!Array.isArray(fiche.objectifs) || !fiche.objectifs.length)) {
    blocages.push('Règle d’objectif (Take Profit) manquante.');
  }
  if (moteur?.timeframesRefusees?.length) blocages.push('Unités non prises en charge : ' + moteur.timeframesRefusees.join(', '));

  const avertissements = [];
  if (fiche.invalidation) avertissements.push('Invalidation déclarée : ' + fiche.invalidation);
  if (fiche.objectif || fiche.objectifs?.length) {
    avertissements.push('Objectifs déclarés : ' + (fiche.objectifs?.join(' ; ') || fiche.objectif));
  }
  if (fiche.risques?.length) avertissements.push('Gestion du risque déclarée : ' + fiche.risques.join(' ; '));

  const blocagesUniques = [...new Set(blocages)];
  const statut = blocagesUniques.length === 0 ? 'valide' : 'a_verifier';
  return {
    version: 3,
    statut,
    autoValide: statut === 'valide',
    blocages: blocagesUniques,
    avertissements: [...new Set(avertissements)]
  };
}

module.exports = { validerFicheDescription, bilanExecutabilite, normaliserMarchesDeclares };
