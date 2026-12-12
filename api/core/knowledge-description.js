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
// The current native signal engine cannot prove an arbitrary strategy contract.
// Keep explicit requirements separate from generic engine defaults.
function bilanExecutabilite(fiche, moteur) {
  const blocages = [...(fiche.conditionsNonImplementees || []), ...(fiche.incertitudes || [])];
  if (!fiche.regles.length) blocages.push('Aucune règle native correspondante.');
  if (!fiche.timeframes.length) blocages.push('Unités de temps non spécifiées.');
  if (moteur.timeframesRefusees?.length) blocages.push('Unités non prises en charge : '+moteur.timeframesRefusees.join(', '));
  if (fiche.invalidation) blocages.push('Invalidation spécifique à vérifier : '+fiche.invalidation);
  if (fiche.objectif || fiche.objectifs?.length) blocages.push('Objectifs spécifiques à vérifier : '+(fiche.objectifs?.join(' ; ') || fiche.objectif));
  if (fiche.risques?.length) blocages.push('Gestion du risque spécifique à vérifier : '+fiche.risques.join(' ; '));
  // A text extraction is not a verified, backtested executable contract.
  blocages.push('Contrat de stratégie à vérifier avant utilisation pour des signaux.');
  return {version:2,statut:'a_verifier',blocages:[...new Set(blocages)]};
}
module.exports = { validerFicheDescription, bilanExecutabilite };
