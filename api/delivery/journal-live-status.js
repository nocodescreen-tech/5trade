'use strict';

// Configuration active n'est pas synonyme de cibles réellement évaluées.
function journalLiveStatus({ config = {}, cycle = {}, preuves = {}, now = Date.now() } = {}) {
 const marches = Array.isArray(config.marches) ? config.marches.length : 0;
 const strategies = Array.isArray(config.strategies) ? config.strategies.filter(Boolean).length : 0;
 const intervalleMs = Number.isFinite(config.intervalleMs) && config.intervalleMs > 0 ? config.intervalleMs : 60000;
 const recent = Number.isFinite(cycle.fin) && cycle.fin > 0 && cycle.fin <= now && now-cycle.fin <= Math.max(180000,3*intervalleMs);
 const coverage = recent ? cycle.portee : null;
 const ciblesEvaluees = Number.isSafeInteger(coverage?.ciblesEvaluees) ? coverage.ciblesEvaluees : null;
 const explicitStop = config.actif !== true || (recent && (cycle.erreur || cycle.raison || ciblesEvaluees === 0));
 const lignes = Array.isArray(preuves.statuts) ? preuves.statuts : [];
 const courant = recent && ciblesEvaluees > 0 && !explicitStop && preuves.disponible === true;
 const evaluationIds = new Set(Array.isArray(cycle.evaluationIds) ? cycle.evaluationIds.filter(id => id != null).map(String) : []);
 const statuts = [], historique = [];
 for (const ligne of lignes) {
   if (!ligne || typeof ligne !== 'object') continue;
   (courant && ligne.frais === true && ligne.evaluationId != null && evaluationIds.has(String(ligne.evaluationId)) ? statuts : historique).push(ligne);
 }
 const raison = config.actif !== true ? 'Surveillance désactivée.'
   : preuves.disponible !== true ? 'Les évaluations enregistrées sont indisponibles.'
   : recent && typeof (cycle.erreur || cycle.raison) === 'string' ? cycle.erreur || cycle.raison
   : recent && ciblesEvaluees === 0 ? 'Aucune cible évaluée au dernier cycle.'
   : !recent ? 'Aucun cycle récent vérifié.'
   : statuts.length === 0 ? 'Aucune trace récente rattachée au dernier cycle.'
   : null;
 return {
   success: true,
   surveillance: { active: config.actif === true, marches, strategies, intervalleSec: Math.round(intervalleMs/1000),
     mode: !courant || statuts.length === 0 ? 'sans_evaluation' : strategies ? 'strategies' : 'generique',
     ciblesEvaluees, dernierCycle: recent ? cycle.fin : null, raison },
   disponible: preuves.disponible === true, statuts, historique
 };
}
module.exports = {journalLiveStatus};
