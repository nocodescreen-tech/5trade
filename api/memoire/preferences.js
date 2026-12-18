/**
 * 5trade — Mémoire cognitive persistante : PRÉFÉRENCES & CONSIGNES PERMANENTES.
 *
 * Différence fondamentale avec `faits.js` :
 *  - Les faits sont des observations temporaires de marché qui expirent (TTL).
 *  - Les préférences et consignes utilisateur sont PERMANENTES : elles ne meurent pas
 *    après 7 jours. Exemples :
 *      - « Le Forex est fermé le samedi »
 *      - « Ne jamais risquer plus de 1 % sur l'or »
 *      - « Préviens-moi sur Telegram 30 min avant la clôture du vendredi »
 *
 * Stockage : table PostgreSQL `preferences_agent` si DB disponible, fichier JSON `data/preferences-agent.json` sinon.
 */

const fs = require('fs');
const path = require('path');
const DB = require('../core/db');

const TABLE = 'preferences_agent';
const FICHIER_REPLI = process.env.PREFERENCES_FICHIER || path.join(require('../core/dossiers').DATA_DIR, 'preferences-agent.json');

let snapshotPg = null;
async function actualiserSnapshot(sql) {
  snapshotPg = await sql`select * from ${sql(TABLE)} order by cree_at desc`;
  return snapshotPg;
}

async function init() {
  const sql = DB.client();
  if (sql) {
    try {
      await sql`
        create table if not exists ${sql(TABLE)} (
          cle         text primary key,
          categorie   text not null default 'consigne',
          contenu     text not null,
          source      text not null default 'utilisateur',
          active      boolean default true,
          cree_at     timestamptz default now(),
          maj_at      timestamptz default now()
        )`;
      await sql`create index if not exists pref_agent_cat_idx on ${sql(TABLE)} (categorie)`;
      await actualiserSnapshot(sql);
      return true;
    } catch (e) {
      snapshotPg = null;
      console.error('memoire/preferences init :', e.message);
      return false;
    }
  }
  // Repli fichier
  try {
    if (!fs.existsSync(FICHIER_REPLI)) {
      fs.mkdirSync(path.dirname(FICHIER_REPLI), { recursive: true });
      fs.writeFileSync(FICHIER_REPLI, JSON.stringify([], null, 2));
    }
    return true;
  } catch { return false; }
}

function lireRepli() {
  try {
    if (fs.existsSync(FICHIER_REPLI)) {
      const data = JSON.parse(fs.readFileSync(FICHIER_REPLI, 'utf8'));
      if (!Array.isArray(data)) throw new Error('Mémoire invalide');
      return data;
    }
  } catch (e) { throw new Error('Mémoire des préférences illisible'); }
  return [];
}

function ecrireRepli(liste) {
  try {
    fs.mkdirSync(path.dirname(FICHIER_REPLI), { recursive: true });
    const tmp = FICHIER_REPLI + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(liste, null, 2), 'utf8');
    fs.renameSync(tmp, FICHIER_REPLI);
    return { ok: true };
  } catch (e) {
    return { ok: false, raison: e.message };
  }
}

/**
 * Enregistre ou met à jour une consigne permanente de l'utilisateur.
 * @param {object} p
 * @param {string} p.cle        clé unique ou identifiant de consigne
 * @param {string} p.contenu    texte explicite de la consigne
 * @param {string} [p.categorie='consigne']  'consigne'|'session'|'risque'|'strategie'
 * @param {string} [p.source='utilisateur']  'utilisateur'|'ia'|'chat'
 * @returns {Promise<{ok:boolean, cle?:string, raison?:string}>}
 */
async function enregistrer({ cle, contenu, categorie = 'consigne', source = 'utilisateur' }) {
  if (!cle || !contenu) return { ok: false, raison: 'cle et contenu requis' };
  const sql = DB.client();
  if (sql) {
    try {
      await sql`
        insert into ${sql(TABLE)} (cle, categorie, contenu, source, active, maj_at)
        values (${cle}, ${categorie}, ${contenu}, ${source}, true, now())
        on conflict (cle) do update set
          contenu = excluded.contenu,
          categorie = excluded.categorie,
          source = excluded.source,
          active = true,
          maj_at = now()`;
      await actualiserSnapshot(sql);
      return { ok: true, cle };
    } catch (e) {
      console.warn('[Memoire/Preferences] Erreur PostgreSQL temporaire, snapshot conservé :', e.message);
      return { ok: false, raison: 'Persistance ou synchronisation PostgreSQL impossible' };
    }
  }

  // Repli JSON sécurisé avec vérification d'écriture
  const liste = lireRepli();
  const idx = liste.findIndex(x => x.cle === cle);
  const now = new Date().toISOString();
  if (idx >= 0) {
    liste[idx] = { ...liste[idx], contenu, categorie, source, active: true, maj_at: now };
  } else {
    liste.push({ cle, contenu, categorie, source, active: true, cree_at: now, maj_at: now });
  }
  const resEcriture = ecrireRepli(liste);
  if (!resEcriture.ok) {
    return { ok: false, raison: `Échec d'écriture disque persistance : ${resEcriture.raison}` };
  }
  return { ok: true, cle };
}

/**
 * Liste les préférences enregistrées.
 * @param {object} [filtre]
 * @param {string} [filtre.categorie]
 * @param {boolean} [filtre.activesSeulement=true]
 */
async function lister({ categorie, activesSeulement = true } = {}) {
  const sql = DB.client();
  if (sql) {
    try {
      let r = await actualiserSnapshot(sql);
      if (activesSeulement) r = r.filter(x => x.active === true);
      if (categorie) r = r.filter(x => x.categorie === categorie);
      return r;
    } catch { snapshotPg = null; throw new Error('Lecture des préférences PostgreSQL impossible'); }
  }

  let liste = lireRepli();
  if (activesSeulement) liste = liste.filter(x => x.active !== false);
  if (categorie) liste = liste.filter(x => x.categorie === categorie);
  return liste;
}

/**
 * Désactive une consigne.
 */
async function desactiver(cle) {
  const sql = DB.client();
  if (sql) {
    try {
      const rows = await sql`update ${sql(TABLE)} set active = false, maj_at = now() where cle = ${cle} returning cle`;
      await actualiserSnapshot(sql);
      return rows.length ? {ok:true} : {ok:false,raison:'Consigne introuvable'};
    } catch (e) { snapshotPg = null; return { ok: false, raison: 'Persistance ou synchronisation PostgreSQL impossible' }; }
  }
  const liste = lireRepli();
  const item = liste.find(x => x.cle === cle);
  if (!item) return {ok:false,raison:'Consigne introuvable'};
  if (item) {
    item.active = false;
    item.maj_at = new Date().toISOString();
    const resEcriture = ecrireRepli(liste);
    if (!resEcriture.ok) {
      return { ok: false, raison: `Échec d'écriture disque persistance : ${resEcriture.raison}` };
    }
  }
  return { ok: true };
}

/**
 * Analyse une liste de préférences et produit un objet de contraintes structurées.
 */
function analyserContraintes(prefs) {
  const symbolesInterdits = new Set();
  const joursInterdits = new Set();
  let risqueMaxPct = null;
  let drawdownMaxPct = null;
  const reglesTexte = [];

  for (const p of prefs) {
    if (p.active === false) continue;
    const txt = String(p.contenu || '').toLowerCase();
    reglesTexte.push(p.contenu);

    // 1. Détection des symboles interdits
    const mSymbole = txt.match(/(?:ne pas trader|interdire|bloquer|jamais(?: de)? trade(?:r)? sur)\s+([a-z0-9_]{3,10})/i);
    if (mSymbole) {
      symbolesInterdits.add(mSymbole[1].toUpperCase());
    }

    // 2. Détection des jours interdits
    if (/(?:ne pas trader|pas de trade|bloquer)\s+(?:le\s+)?vendredi/i.test(txt)) joursInterdits.add(5);
    if (/(?:ne pas trader|pas de trade|bloquer)\s+(?:le\s+)?samedi/i.test(txt)) joursInterdits.add(6);
    if (/(?:ne pas trader|pas de trade|bloquer)\s+(?:le\s+)?dimanche/i.test(txt)) joursInterdits.add(0);
    if (/(?:ne pas trader|pas de trade|bloquer)\s+(?:le\s+)?lundi/i.test(txt)) joursInterdits.add(1);

    // 3. Détection plafond de risque
    const mRisque = txt.match(/(?:risque max(?:imum)?|ne pas risquer plus de|plafond risque)\s*[:=]?\s*([0-9]+(?:[\.,][0-9]+)?)\s*%/i);
    if (mRisque) {
      const v = parseFloat(mRisque[1].replace(',', '.'));
      if (Number.isFinite(v) && v > 0) {
        risqueMaxPct = risqueMaxPct !== null ? Math.min(risqueMaxPct, v) : v;
      }
    }

    // 4. Détection drawdown max
    const mDD = txt.match(/drawdown max(?:imum)?\s*[:=]?\s*([0-9]+(?:[\.,][0-9]+)?)\s*%/i);
    if (mDD) {
      const v = parseFloat(mDD[1].replace(',', '.'));
      if (Number.isFinite(v) && v > 0) {
        drawdownMaxPct = drawdownMaxPct !== null ? Math.min(drawdownMaxPct, v) : v;
      }
    }
  }

  return {
    total: prefs.length,
    symbolesInterdits,
    joursInterdits: Array.from(joursInterdits),
    risqueMaxPct,
    drawdownMaxPct,
    reglesTexte
  };
}

/**
 * Analyse synchrone des contraintes (lecture repli local pour moteurs temps-réel).
 */
function obtenirContraintesActivesSync() {
  if (DB.client()) {
    if (!snapshotPg) throw new Error('Préférences PostgreSQL non synchronisées');
    return analyserContraintes(snapshotPg);
  }
  return analyserContraintes(lireRepli());
}

/**
 * Analyse et synthétise les consignes permanentes actives en contraintes exécutables
 * pour le DecisionEngine et le RiskEngine.
 */
async function obtenirContraintesActives() {
  const prefs = await lister({ activesSeulement: true });
  return analyserContraintes(prefs);
}

module.exports = { init, enregistrer, lister, desactiver, obtenirContraintesActives, obtenirContraintesActivesSync, analyserContraintes };
