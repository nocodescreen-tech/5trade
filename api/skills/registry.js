/**
 * 5TRADE — Registre & Gestionnaire des Compétences (Skills Registry)
 *
 * Permet à l'agent autonome d'explorer, charger, activer et exécuter
 * des compétences modulaires (skills) spécialisées.
 *
 * Chaque compétence réside dans son propre dossier sous `api/skills/installed/<id>/`
 * comprenant :
 *  - `SKILL.md` (documentation et instructions cognitives)
 *  - `index.js` (implémentation exécutable validée)
 */

const fs = require('fs');
const crypto = require('node:crypto');
const APPROVED_NATIVE = '4e6812190b2eb27610064ee6d231c7c942e47f5f';
const path = require('path');
const { validerSkill } = require('./validator');
const { executerMethodeSecurisee } = require('./sandbox');

const DOSSIER_INSTALLES = path.join(__dirname, 'installed');
const DATA_DIR=require('../core/dossiers').DATA_DIR;
const FICHIER_ETAT = path.join(DATA_DIR,'skills-registry.json');
const DOSSIER_GENERES = path.join(DATA_DIR,'skills-generated');

const competences = new Map();
const etatActif = new Map(); // native boolean or exact approved declarative fingerprint

function chargerEtat() {
  etatActif.clear();
  try {
    if (fs.existsSync(FICHIER_ETAT)) {
      const data = JSON.parse(fs.readFileSync(FICHIER_ETAT, 'utf8'));
      if (typeof data === 'object' && data !== null) {
        for (const [k, v] of Object.entries(data)) {
          etatActif.set(k, v===true?true:typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)?v:false);
        }
      }
    }
  } catch {etatActif.clear();}
}

function sauvegarderEtat() {
  try {
    const obj = Object.create(null);
    for (const [k, v] of etatActif.entries()) {
      obj[k] = v;
    }
    fs.mkdirSync(path.dirname(FICHIER_ETAT), { recursive: true });
    const tmp=FICHIER_ETAT+'.'+crypto.randomUUID()+'.tmp';
    try{fs.writeFileSync(tmp,JSON.stringify(obj,null,2),{flag:'wx',mode:0o600});fs.renameSync(tmp,FICHIER_ETAT);}finally{try{fs.unlinkSync(tmp);}catch(e){if(e.code!=='ENOENT')throw e;}}
    return true;
  } catch {return false;}
}

/**
 * Enregistre une compétence en mémoire après validation stricte.
 */
function enregistrer(skill) {
  const v = validerSkill(skill);
  if (!v.valide) {
    throw new Error(`Compétence non valide (${(skill && skill.id) || 'sans id'}) : ${v.erreurs.join(', ')}`);
  }
  if(skill.declaratif&&(!skill.fingerprint||etatActif.get(skill.id)!==skill.fingerprint))etatActif.set(skill.id,false);
  competences.set(skill.id, skill);
  if (!etatActif.has(skill.id)) {
    etatActif.set(skill.id, skill.actif !== false);
  }
  return true;
}

/**
 * Charge un skill depuis un dossier de manière sécurisée (analyse préalable).
 */
function chargerDossierSkill(dossierSkill, nomDossier) {
  const { compile, ID } = require('./declarative');
  if (!ID.test(nomDossier)) return false;
  const dossierStat = fs.lstatSync(dossierSkill);
  if (!dossierStat.isDirectory() || dossierStat.isSymbolicLink()) return false;
  let skillObj;
  if (nomDossier === 'forex-session-monitor') {
    const indexPath = path.join(dossierSkill, 'index.js');
    const stat = fs.lstatSync(indexPath);
    if (!stat.isFile() || stat.isSymbolicLink()) return false;
    // Native code must match the reviewed Git blob; proposals remain declarative.
    const bytes = Buffer.from(fs.readFileSync(indexPath,'utf8').replace(/\r\n/g,'\n'),'utf8');
    const digest = crypto.createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
    if (digest !== APPROVED_NATIVE) return false;
    // Only the built-in, version-controlled module is trusted native code.
    skillObj = require(indexPath);
  } else {
    const jsonPath = path.join(dossierSkill, 'skill.json');
    if (!fs.existsSync(jsonPath)) {
      console.warn('[Skills] Ancien skill JavaScript ignoré : ' + nomDossier);
      return false;
    }
    const stat = fs.lstatSync(jsonPath);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 32768) return false;
    skillObj = compile(JSON.parse(fs.readFileSync(jsonPath,'utf8')));
  }
  if (skillObj.id !== nomDossier) return false;
  enregistrer(skillObj);
  return true;
}

/**
 * Initialise le registre et charge toutes les compétences installées.
 */
function charger() {
  competences.clear();
  chargerEtat();
  if (!fs.existsSync(DOSSIER_INSTALLES)) {
    fs.mkdirSync(DOSSIER_INSTALLES, { recursive: true });
    return competences.size;
  }

  for(const root of [DOSSIER_INSTALLES,DOSSIER_GENERES]){
  if(!fs.existsSync(root))continue;
  const entrees = fs.readdirSync(root, { withFileTypes: true });
  for (const ent of entrees) {
    if (ent.isDirectory()) {
      if(root===DOSSIER_GENERES&&ent.name==='forex-session-monitor')continue;
      if(root===DOSSIER_INSTALLES&&ent.name!=='forex-session-monitor'&&fs.existsSync(path.join(DOSSIER_GENERES,ent.name)))continue;
      const dossierSkill = path.join(root, ent.name);
      try {
        chargerDossierSkill(dossierSkill, ent.name);
      } catch (e) {
        console.warn(`[Skills] Erreur chargement ${ent.name} : ${e.message}`);
      }
    }
  }
  }
  return competences.size;
}

/**
 * Liste les compétences disponibles avec leur statut.
 */
function lister() {
  if (competences.size === 0) charger();
  const liste = [];
  for (const [id, skill] of competences.entries()) {
    liste.push({
      id: skill.id,
      nom: skill.nom,
      version: skill.version,
      description: skill.description,
      actif: estActif(skill),
      declaratif:skill.declaratif===true,
      fingerprint:skill.fingerprint||null,
      actions: Array.isArray(skill.actions) ? skill.actions : []
    });
  }
  return liste;
}

/**
 * Récupère une compétence par son ID.
 */
function obtenir(id) {
  if (competences.size === 0) charger();
  return competences.get(id) || null;
}

function estActif(skill){return skill.declaratif?etatActif.get(skill.id)===skill.fingerprint:etatActif.get(skill.id)===true;}

// Review the exact declarative specification and rerun stored examples.
function examiner(id){
  const skill=obtenir(id);
  if(!skill)return null;
  if(!skill.declaratif)return {id,mode:'native',fingerprint:null,tests:null,specification:null,reviewable:false};
  const {compile,ID}=require('./declarative');
  if(!ID.test(id))return null;
  const dossier=[DOSSIER_GENERES,DOSSIER_INSTALLES].map(root=>path.join(root,id)).find(p=>fs.existsSync(p));
  if(!dossier)return {id,reviewable:false,raison:'Spécification indisponible'};
  try{
    const st=fs.lstatSync(dossier);
    if(!st.isDirectory()||st.isSymbolicLink())throw Error('Dossier non autorisé');
    function read(name,max){const p=path.join(dossier,name),s=fs.lstatSync(p);if(!s.isFile()||s.isSymbolicLink()||s.size>max)throw Error('Document invalide');return JSON.parse(fs.readFileSync(p,'utf8'));}
    const specification=read('skill.json',32768),compiled=compile(specification);
    if(compiled.id!==id||compiled.fingerprint!==skill.fingerprint)throw Error('Empreinte modifiée : rechargement et nouvelle validation nécessaires');
    let tests=null;
    try{const cases=read('tests.json',262144);if(!Array.isArray(cases)||cases.length<1||cases.length>30)throw Error('Tests absents ou invalides');
      tests={total:cases.length,passed:cases.filter(t=>{try{return JSON.stringify(compiled.executer(t.params||{}))===JSON.stringify(t.attendu);}catch{return false;}}).length};
    }catch{tests=null;}
    return {id,mode:'declarative',fingerprint:compiled.fingerprint,specification,tests,reviewable:!!tests&&tests.passed===tests.total,actif:estActif(skill)};
  }catch(e){return {id,reviewable:false,raison:String(e.message).slice(0,160)};}
}
/**
 * Active une compétence.
 */
function activer(id) {
  if (!competences.has(id)) {
    return { ok: false, raison: `Compétence « ${id} » inconnue` };
  }
  const before=etatActif.get(id);
  const skill=competences.get(id);
  etatActif.set(id,skill.declaratif?skill.fingerprint:true);
  if(!sauvegarderEtat()){etatActif.set(id,before);return {ok:false,raison:'État du skill non persisté'};}
  return { ok: true, id, actif: true };
}

/**
 * Désactive une compétence.
 */
function desactiver(id) {
  if (!competences.has(id)) {
    return { ok: false, raison: `Compétence « ${id} » inconnue` };
  }
  const before=etatActif.get(id);
  etatActif.set(id, false);
  if(!sauvegarderEtat()){etatActif.set(id,before);return {ok:false,raison:'État du skill non persisté'};}
  return { ok: true, id, actif: false };
}

/**
 * Exécute une compétence de manière sécurisée (avec timeout strict).
 */
async function executer(id, params = {}, ctx = {}) {
  const skill = obtenir(id);
  if (!skill) {
    return { ok: false, raison: `Compétence « ${id} » introuvable` };
  }
  if (!estActif(skill)) {
    return { ok: false, raison: `La compétence « ${id} » est désactivée` };
  }

  // Exécution sécurisée avec protection anti-blocage (timeout 10s)
  const res = await executerMethodeSecurisee(skill.executer.bind(skill), [params, ctx], 10000);
  if (!res.ok) {
    return {
      ok: false,
      skillId: id,
      raison: `Erreur d'exécution du skill ${id} : ${res.erreur}`
    };
  }

  return {
    ok: true,
    skillId: id,
    resultat: res.resultat
  };
}

/**
 * Supprime une compétence du registre et de l'état persisté.
 */
function supprimer(id) {
  competences.delete(id);
  etatActif.delete(id);
  sauvegarderEtat();
  return true;
}

module.exports = {
  charger,
  enregistrer,
  supprimer,
  lister,
  obtenir,
  examiner,
  activer,
  desactiver,
  executer
};
