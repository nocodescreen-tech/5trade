'use strict';

/**
 * Motifs diagnostiques : les identifiants des détecteurs restent stables dans
 * le journal ; les anciens identifiants du catalogue servent d’alias.
 */
const {validateSpec,METRICS,OPS}=require('./pattern-declarative');
const PATTERNS_KV_KEY = 'patterns_catalog_v2';
const RAW = [
  ['avalement-haussier','avalement','Avalement haussier','chandelier','BUY','Corps haussier englobant un corps baissier; seuil de range relatif à l’ATR.'],
  ['avalement-baissier','avalement-baissier','Avalement baissier','chandelier','SELL','Corps baissier englobant un corps haussier; seuil de range relatif à l’ATR.'],
  ['double-top','double-top','Double sommet','graphique','SELL','Deux sommets proches et cassure de la ligne de col en clôture.'],
  ['double-bottom','double-bottom','Double creux','graphique','BUY','Deux creux proches et cassure de la ligne de col en clôture.'],
  ['etoile-filante','etoile-filante','Étoile filante','chandelier','SELL','Rejet de la mèche haute après une pression haussière.'],
  ['marteau','marteau','Marteau','chandelier','BUY','Rejet de la mèche basse après une pression baissière.'],
  ['doji','doji','Doji','chandelier','NEUTRAL','Corps étroit relativement à un range significatif.'],
  ['marubozu','marubozu','Marubozu','chandelier','NEUTRAL','Corps couvrant presque tout le range; sens selon la bougie.'],
  ['harami','harami','Harami','chandelier','NEUTRAL','Corps courant contenu dans le corps précédent; sens lié au contexte.'],
  ['pin-bar','pin-bar','Pin bar','chandelier','NEUTRAL','Mèche dominante; sens déterminé par la mèche dominante.'],
  ['inside-bar','inside-bar','Inside Bar','chandelier','NEUTRAL','Bougie entièrement contenue dans la précédente; pas de direction.'],
  ['compression-triangle','compression','Compression de volatilité','graphique','NEUTRAL','ATR court plus faible que l’ATR de référence; ne prouve pas une forme triangulaire.'],
  ['cassure-trendline','trendline','Cassure d’oblique','graphique','NEUTRAL','Franchissement d’une oblique en clôture; distinct d’un BOS SMC.'],
  ['support-resistance','support-resistance','Proximité support/résistance','structure','NEUTRAL','Niveau horizontal à plusieurs touches; ne prouve pas un retest réussi.'],
  ['head_and_shoulders','head_and_shoulders','Épaule–tête–épaule','graphique','SELL','Hypothèse sur trois extrêmes, affichée après franchissement du col.','graphique'],
  ['head_and_shoulders_inverse','head_and_shoulders_inverse','Épaule–tête–épaule inversée','graphique','BUY','Hypothèse sur trois extrêmes, affichée après franchissement du col.','graphique'],
  ['flag_haussier','flag_haussier','Impulsion et repli haussier potentiel','graphique','BUY','Proportions impulsion/repli observées; cassure non contrôlée.','graphique'],
  ['flag_baissier','flag_baissier','Impulsion et rebond baissier potentiel','graphique','SELL','Proportions impulsion/rebond observées; cassure non contrôlée.','graphique']
];
const NATIVE_PATTERNS = Object.freeze(RAW.map(([id, detectorId, name, category, direction, description, scope = 'partage']) =>
  Object.freeze({ id, detectorId, name, category, direction, description, scope, native:true, diagnosticOnly:true, supportsDetection:true })));
const byAny = new Map(NATIVE_PATTERNS.flatMap(p => [[p.id,p],[p.detectorId,p]]));
const publicId = id => byAny.get(id)?.id || null;

function normalizePatternState(raw, available = true) {
  return {
    available: available && raw?.available !== false,
    disabledNative: [...new Set((Array.isArray(raw?.disabledNative) ? raw.disabledNative : []).filter(id=>typeof id==='string').map(id=>publicId(id)||id))],
    custom: Array.isArray(raw?.custom) ? raw.custom.filter(p => p && typeof p.id === 'string') : []
  };
}

async function loadPatternState(db) {
  try {
    if (typeof db?.kvLire !== 'function') throw Error('Stockage catalogue indisponible');
    return normalizePatternState(await db.kvLire(PATTERNS_KV_KEY, null));
  } catch {
    return normalizePatternState(null, false);
  }
}

function nativeAllowed(detectorId, state) {
  const def = byAny.get(detectorId);
  return !!def && state?.available !== false &&
    !(state?.disabledNative || []).some(id => publicId(id) === def.id);
}

function presentCustom(p) {
  const declarative=validateSpec(p.declarative);
  return {
    ...p, native:false, enabled:p.enabled !== false, diagnosticOnly:true,
    declarative,supportsDetection:!!declarative,
    mode:declarative?'diagnostic_declaratif':'documentation',
    detectionReason:declarative?'Conditions mesurées sur les bougies, sans signal ni niveau de transaction.':'Une description libre ne peut pas être exécutée sur les bougies.'
  };
}

function presentCatalog(state) {
  return {
    native:NATIVE_PATTERNS.map(p=>({...p, enabled:nativeAllowed(p.id,state)})),
    custom:(state?.custom || []).map(presentCustom)
  };
}

module.exports={PATTERNS_KV_KEY,NATIVE_PATTERNS,publicId,normalizePatternState,loadPatternState,nativeAllowed,presentCustom,presentCatalog,METRICS,OPS,validateSpec};
