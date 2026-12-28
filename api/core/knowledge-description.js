'use strict';

const sansAccent=s=>s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
function sectionsSource(source){
  if(typeof source!=='string')return [];
  const marks=[...source.matchAll(/^(?:##\s+(?:\d+[.)]\s*)?|\d+[.)]\s+)([^\r\n]+)$/gm)];
  return marks.map((m,i)=>({nom:m[1].trim(),texte:source.slice(m.index+m[0].length,marks[i+1]?.index??source.length).trim()}));
}
function unitesSource(source){
  const sections=sectionsSource(source).filter(s=>/^(architecture )?multi-timeframe$|^unites de temps$/.test(sansAccent(s.nom)));
  if(sections.length!==1)return null;
  const section=sections[0],raw=sansAccent(section.texte);
  // Never infer an optional/excluded unit or infer direction from a role label.
  if(/\b(?:optionnel(?:le)?s?|facultatif|facultative|sauf|exclu(?:e?s?|re|t|sion)|interdit\w*|alternativ\w*|ou)\b|ne pas/.test(raw))return null;
  const tfMatch=/\b(?:([mhdw])\s*(\d+)|(\d+)\s*([mhdw]))\b/gi;
  const norm=(m)=> (m[2]||m[3])+(m[1]||m[4]).toLowerCase();
  const declared=[...section.texte.matchAll(/^\s*(?:[-*]\s+)?([mhdw]\s*\d+|\d+\s*[mhdw])\s*:\s*\S.*$/gmi)];
  if(!declared.length)return null;
  const roles=declared.map(m=>({timeframe:norm([...m[1].matchAll(tfMatch)][0]),extrait:m[0].trim()}));
  const units=[...new Set(roles.map(r=>r.timeframe))];
  const mentioned=[...new Set([...section.texte.matchAll(tfMatch)].map(norm))];
  if(units.length!==roles.length||mentioned.length!==units.length||mentioned.some(t=>!units.includes(t)))return null;
  return {version:'explicit-mtf-source-v1',timeframes:units,roles,extrait:section.texte};
}

// A strategy is executable configuration, not prose. Never repair truncated
// output or silently replace missing rules with the motor's default rules.
function validerFicheDescription(raw, source = null) {
  if (typeof raw !== 'string') throw new Error('Réponse IA non textuelle');
  const texte = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  let f;
  try { f = JSON.parse(texte); } catch { throw Object.assign(new Error('JSON de stratégie invalide'),{code:'KNOWLEDGE_FICHE_INVALID',field:'structure'}); }
  const invalide = (champ='structure') => { throw Object.assign(new Error('Fiche de stratégie incomplète ou invalide : '+champ),{code:'KNOWLEDGE_FICHE_INVALID',field:champ}); };
  if (!f || typeof f !== 'object' || Array.isArray(f)) invalide();
  const nonVide = s => typeof s === 'string' && s.trim().length > 0;
  for (const k of ['titre', 'resume', 'entree']) if (!nonVide(f[k])) invalide(k);
  for (const k of ['invalidation', 'objectif', 'contexte']) {
    if (!Object.hasOwn(f, k) || (f[k] !== null && !nonVide(f[k]))) invalide(k);
  }
  if (!Array.isArray(f.regles) || (source === null && !f.regles.length) || f.regles.some(r => !['R1','R2','R3','R4','R7','R8','R9'].includes(r))) invalide('regles');
  if (new Set(f.regles).size !== f.regles.length) invalide('regles');
  if (!Array.isArray(f.filtres) || f.filtres.some(r => !['volatilite','session','range','structure'].includes(r))) invalide('filtres');
  if (![null,'scalping','intraday','swing'].includes(f.style)) invalide('style');
  // An explicitly declared role-by-unit section is authoritative. A model may
  // emit an object or a verbose label; do not replace the actual source units.
  delete f.timeframesProvenance;delete f.extractionMode;delete f.preuvesProvenance; // these attestations are server-owned
  const mtf=source!==null?unitesSource(source):null;
  if(mtf){f.timeframes=mtf.timeframes;f.timeframesProvenance=mtf;}
  else if(source!==null&&Array.isArray(f.timeframes))f.timeframes=f.timeframes.map(t=>typeof t==='string'&&/^[MHDW]\d+$/.test(t)?t.slice(1)+t[0].toLowerCase():t);
  if (!Array.isArray(f.timeframes) || f.timeframes.some(t => typeof t !== 'string' || !/^\d+[mhdw]$/.test(t))) invalide('timeframes');
  for (const k of ['concepts','motsCles']) if (!Array.isArray(f[k]) || f[k].some(t => !nonVide(t))) invalide(k);
  if (f.seuilAlignes != null && (!Number.isInteger(f.seuilAlignes) || f.seuilAlignes < 1 || f.seuilAlignes > new Set(f.timeframes).size)) invalide('seuilAlignes');
  if (f.seuilForce != null && (!Number.isFinite(f.seuilForce) || f.seuilForce < 0 || f.seuilForce > 1)) invalide('seuilForce');
  if (source !== null) {
    const norm = x => x.replace(/\s+/g,' ').trim();
    for (const key of ['marches','objectifs','risques','conditionsNonImplementees','incertitudes']) {
      if (!Array.isArray(f[key]) || f[key].some(x=>!nonVide(x))) invalide(key);
    }
    if (!Array.isArray(f.obligatoires) || f.obligatoires.some(r=>!f.regles.includes(r))) invalide('obligatoires');
    const indexed=extraireSectionsSource(source)?sectionsSource(source):[];
    if(!Array.isArray(f.preuves)||!f.preuves.length)invalide('preuves');
    let indexe=false;
    f.preuves=f.preuves.map(p=>{
      if(!p||!nonVide(p.condition))invalide('preuves');
      // The model references the original section by its one-based index.
      // The server copies the actual source bytes; this proves provenance,
      // not semantic correctness of an AI-derived trading condition.
      if(Object.hasOwn(p,'section')){
        const section=typeof p.section==='string'&&/^\d{1,3}$/.test(p.section)?Number(p.section):p.section;
        if(!Number.isSafeInteger(section)||section<1||section>indexed.length||!indexed[section-1].texte)invalide('preuves');
        indexe=true;
        return {section,extrait:indexed[section-1].texte,condition:p.condition,source:'section_originale'};
      }
      if(!nonVide(p.extrait)||!norm(source).includes(norm(p.extrait)))invalide('preuves');
      return p;
    });
    if(indexe)f.preuvesProvenance='sections-indexees-source-v1';
  }
  return JSON.stringify(f);
}
// Lossless source-preserving import for a formally sectioned document when
// the AI cannot produce a validated extraction. This does not compile a rule.
function extraireSectionsSource(source){
  if(typeof source!=='string')return null;
  const titre=(source.match(/^#\s+([^\r\n]+)$/m)?.[1]||source.trim().split(/\r?\n/,1)[0])?.trim();
  if(!titre||titre.length>90)return null;
  const sections=sectionsSource(source);
  if(sections.length<5)return null;
  const select=re=>sections.filter(s=>re.test(sansAccent(s.nom))&&s.texte);
  const marches=select(/^marches? compatibles?$/),unites=select(/^(architecture )?multi-timeframe$|^unites de temps$/);
  const entree=select(/^conditions d['’]achat|^conditions de vente|^conditions d['’]entree/);
  const invalidation=select(/^invalidation$|^stop loss$/),objectifs=select(/^take profit$|^objectifs?$/);
  if(!marches.length||!unites.length||!entree.length||!invalidation.length||!objectifs.length)return null;
  const text=ss=>ss.map(s=>s.texte).join('\n\n');
  const mtf=unitesSource(source);
  const timeframes=mtf?.timeframes||[...new Set([...text(unites).matchAll(/\b([MHDW])\s*(\d+)\b/gi)].map(m=>m[2]+m[1].toLowerCase()))];
  if(!timeframes.length)return null;
  return {titre,resume:'Sections originales conservées ; extraction déterministe sans compilation des règles.',entree:text(entree),
    invalidation:text(invalidation),objectif:text(objectifs),contexte:null,regles:[],filtres:[],style:null,timeframes,
    seuilAlignes:null,seuilForce:null,concepts:[],motsCles:[],marches:marches.map(s=>s.texte),objectifs:objectifs.map(s=>s.texte),
    risques:invalidation.map(s=>s.texte),obligatoires:[],conditionsNonImplementees:['Compilation des conditions originales non démontrée.'],
    incertitudes:['Analyse IA indisponible : les sections sont conservées, pas validées pour exécution.'],
    preuves:sections.filter(s=>s.texte).map(s=>({extrait:s.texte,condition:'Section source : '+s.nom})),
    ...(mtf?{timeframesProvenance:mtf}:{}),extractionMode:'sections_source_non_compilees'};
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
  if(fiche.preuvesProvenance==='sections-indexees-source-v1')blocages.push('Interprétation IA liée à des sections : contrat exécutable exact non démontré.');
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

module.exports = { validerFicheDescription, bilanExecutabilite, normaliserMarchesDeclares, extraireSectionsSource, unitesSource, sectionsSource };
