'use strict';

// Compatibilité avec les lecteurs synchrones du moteur : le fichier reste un
// cache de travail, mais un déploiement avec PostgreSQL restaure ses observations
// avant d'ouvrir la surveillance. Le stockage n'autorise aucune exécution.
const META_KEY = 'signal_journal_mirror_v1';
const sensible = s => s && typeof s.cle === 'string' && s.cle.length > 0 && !s.cle.includes('\0');
const terminal = s => Boolean(s.resultat && s.resultat !== 'ouvert');
const date = v => typeof v === 'number' && Number.isFinite(v) ? v : 0;
function fusionLigne(remote, local) {
  if (!remote) return local;
  if (!local) return remote;
  const tr = terminal(remote), tl = terminal(local);
  // Le suivi d'une issue ne doit jamais effacer la preuve d'une publication.
  const publications = new Map();
  for (const row of [remote,local]) for (const proof of (Array.isArray(row.publications)?row.publications:[])) {
    if (typeof proof?.key==='string' && !publications.has(proof.key))publications.set(proof.key,proof);
  }
  const preuves=publications.size?{publications:[...publications.values()]}:{};
  // Une clôture divergente n'est pas remplacée en silence ni transformée en R.
  if (tr && tl && remote.resultat !== local.resultat) return {
    ...remote, ...preuves, conflitHistorique:true,
    issueAlternative:{resultat:local.resultat,leveLe:local.leveLe ?? null,r:local.r ?? null}
  };
  const winner = tr !== tl ? (tr ? remote : local) :
    date(local.suiviJusqua) > date(remote.suiviJusqua) ? local :
      date(local.suiviJusqua) < date(remote.suiviJusqua) ? remote : {...remote,...local};
  const concepts = [...new Set([...(Array.isArray(remote.concepts)?remote.concepts:[]),
    ...(Array.isArray(local.concepts)?local.concepts:[])])];
  const detections = new Map([...((Array.isArray(remote.detections)?remote.detections:[])),
    ...((Array.isArray(local.detections)?local.detections:[]))].filter(Boolean).map(d=>[JSON.stringify([d.id,d.version]),d]));
  return {...winner,...preuves,...((remote.conflitHistorique || local.conflitHistorique) ? {conflitHistorique:true,issueAlternative:remote.issueAlternative ?? local.issueAlternative ?? null} : {}),...(concepts.length?{concepts}:{}),...(detections.size?{detections:[...detections.values()]}:{})};
}
function fusionDonnees(remote, local) {
  const lignes = new Map((remote.signaux || []).filter(sensible).map(s=>[s.cle,s]));
  const sansCle = [];
  for (const item of local.signaux || []) {
    if (!sensible(item)) { sansCle.push(item); continue; }
    lignes.set(item.cle,fusionLigne(lignes.get(item.cle),item));
  }
  const data = {...remote,...local,signaux:[...lignes.values(),...sansCle].sort((a,b)=>date(a?.at)-date(b?.at))};
  for (const champ of ['majLe','reinitialiseLe']) {
    const dernier = Math.max(date(remote[champ]),date(local[champ]));
    if (dernier) data[champ] = dernier;
  }
  return data;
}

function postgres(sql) {
  return {
    async lire(n) {
      return sql.begin(async tx=>{
        await tx`select pg_advisory_xact_lock(53401204)`;
        await tx`create table if not exists signal_journal_records (
          cle text primary key, ordre bigserial not null, data jsonb not null
        )`;
        await tx`create index if not exists signal_journal_records_ordre on signal_journal_records(ordre desc)`;
        const [meta] = await tx`select data from kv where key = ${META_KEY}`;
        const rows = await tx`select data from signal_journal_records order by ordre desc limit ${n}`;
        return {...(meta?.data || {}),signaux:rows.reverse().map(r=>r.data)};
      });
    },
    async ecrire(data) {
      const {signaux,...meta}=data;
      const rows = signaux.filter(sensible);
      await sql.begin(async tx=>{
        await tx`select pg_advisory_xact_lock(53401204)`;
        if (rows.length) {
          // Revoir la ligne existante même si elle n'était plus dans les
          // 800 dernières. L'archivage ne détruit aucun historique.
          const keys = [...new Set(rows.map(s=>s.cle))];
          const existants = await tx`select cle,data from signal_journal_records where cle=any(${keys}::text[])`;
          const precedents = new Map(existants.map(row=>[row.cle,row.data]));
          const values = [...new Map(rows.map(r=>[r.cle,fusionLigne(precedents.get(r.cle),r)])).values()];
          await tx`insert into signal_journal_records (cle,data)
            select r->>'cle',r from jsonb_array_elements(${tx.json(values)}::jsonb) as j(r)
            on conflict(cle) do update set data=excluded.data
            where signal_journal_records.data is distinct from excluded.data`;
        }
        const [avant] = await tx`select data from kv where key = ${META_KEY}`;
        const {signaux:_ignored,...finalMeta} = fusionDonnees(avant?.data || {},meta);
        await tx`insert into kv(key,data) values(${META_KEY},${tx.json(finalMeta)})
          on conflict(key) do update set data=excluded.data`;
      });
    }
  };
}

function creerMiroir({repo}) {
  let etat = {mode:'fichier',synchronise:false,dernierSucces:null,erreur:null};
  let active = null, enAttente = null;
  const erreurs = () => { etat={...etat,mode:'postgresql',synchronise:false,erreur:'Journal PostgreSQL indisponible ; sauvegarde locale conservée'}; };
  const succes = () => {etat={mode:'postgresql',synchronise:true,dernierSucces:Date.now(),erreur:null};};
  function planifier(data) {
    enAttente = enAttente ? fusionDonnees(enAttente,data) : data;
    etat = {...etat,mode:'postgresql',synchronise:false};
    return vider();
  }
  function vider() {
    if (active) return active.then(ok=>ok && enAttente ? vider() : ok);
    if (!enAttente) return Promise.resolve(etat.synchronise);
    active = (async()=>{
      while (enAttente) {
        const courant = enAttente;
        enAttente = null;
        try { await repo.ecrire(courant); succes(); }
        catch {
          enAttente = enAttente ? fusionDonnees(courant,enAttente) : courant;
          erreurs(); return false;
        }
      }
      return true;
    })().finally(()=>{active=null;});
    return active;
  }
  async function hydrater(local,max) {
    const distant = await repo.lire(max);
    const data = fusionDonnees(distant,local);
    if (!await planifier(data)) throw Error('Migration du journal non confirmée');
    return data;
  }
  return {hydrater,planifier,vider,etat:()=>({...etat,attente:!!enAttente}),degrader:erreurs};
}
module.exports={postgres,creerMiroir,fusionDonnees,fusionLigne};
