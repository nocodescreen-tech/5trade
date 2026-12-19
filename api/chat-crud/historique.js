/**
 * 5trade — CHAT : historique persistant.
 *
 * Le chat répondait mais ne se souvenait de rien : on fermait l'onglet et la
 * conversation disparaissait. Ici chaque échange est écrit (question et
 * réponse), avec l'action exécutée, pour être relu au chargement de l'écran.
 *
 * Deux niveaux de stockage, comme le reste du dépôt : table PostgreSQL
 * `chat_messages`, sinon un fichier JSON. Aucun message n'est inventé : on
 * n'écrit que ce que l'utilisateur a envoyé et ce que le système a répondu.
 */

const fs = require('fs');
const path = require('path');
const DB = require('../core/db');
const dossiers = require('../core/dossiers');

// Surchargeables : la suite de tests ne doit JAMAIS écrire ni effacer dans la
// conversation réelle. Elle travaille sur `chat_messages_verif` et son fichier.
const TABLE = process.env.CHAT_HISTORIQUE_TABLE || 'chat_messages';
const FICHIER = process.env.CHAT_HISTORIQUE_FICHIER
  || path.join(dossiers.DATA_DIR, 'chat-historique.json');
const MAX_MEMOIRE = 500;
const scope = utilisateur => utilisateur == null ? null : (typeof utilisateur === 'string' && utilisateur.trim() && utilisateur.length <= 200 ? utilisateur : (() => { throw new Error('Identité de conversation invalide'); })());

const conversationId = (value = 'legacy') => {
  if (value === 'legacy' || (typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value))) return value;
  throw Error('Identifiant de conversation invalide');
};
const fil = m => m.conversation || 'legacy';
let pret = false;

async function init() {
  const sql = DB.client();
  if (!sql) return false;
  try {
    await sql`
      create table if not exists ${sql(TABLE)} (
        id        bigserial primary key,
        utilisateur text,
        role      text not null,
        texte     text not null,
        verbe     text,
        sujet     text,
        action    jsonb,
        cree_at   timestamptz default now()
      )`;
    await sql`alter table ${sql(TABLE)} add column if not exists utilisateur text`;
    await sql`create index if not exists ${sql(TABLE + '_user_id_idx')} on ${sql(TABLE)} (utilisateur, id desc)`;
    await sql`alter table ${sql(TABLE)} add column if not exists conversation text not null default 'legacy'`;
    await sql`create index if not exists ${sql(TABLE + '_conversation_idx')} on ${sql(TABLE)} (utilisateur, conversation, id desc)`;
    pret = true;
    return true;
  } catch (e) {
    console.error('chat/historique init :', e.message);
    return false;
  }
}

const dispo = () => !!DB.client();
async function assurer() { if (!pret && dispo()) await init(); return pret; }

/** Repli fichier : lecture tolérante (un fichier absent n'est pas une erreur). */
function lireFichier() {
  try {
    const liste=JSON.parse(fs.readFileSync(FICHIER,'utf8'));
    if(!Array.isArray(liste))throw Error('Format invalide');
    return liste;
  } catch(e){if(e.code==='ENOENT')return [];throw Error('Historique fichier indisponible ou corrompu');}
}
function ecrireFichier(liste) {
  try {
    fs.mkdirSync(path.dirname(FICHIER), { recursive: true });
    const tmp = `${FICHIER}.${process.pid}.${require('node:crypto').randomUUID()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(liste, null, 1));
    fs.renameSync(tmp, FICHIER);          // écriture atomique
    return true;
  } catch (e) { console.error('chat/historique écriture :', e.message); return false; }
}

/**
 * @param {'user'|'assistant'} role
 */
async function enregistrer({ role, texte, verbe = null, sujet = null, action = null, utilisateur = null, conversation = 'legacy' }) {
  utilisateur = scope(utilisateur);
  conversation = conversationId(conversation);
  if (!['user','assistant'].includes(role) || !texte) return { ok: false, raison: 'role et texte requis' };
  const contenu = String(texte);
  if (contenu.length > (role === 'user' ? 8000 : 32000)) return {ok:false,raison:'Message trop long pour être conservé intégralement'};
  await assurer();
  if (dispo() && pret) {
    try {
      const sql = DB.client();
      await sql`
        insert into ${sql(TABLE)} (utilisateur, conversation, role, texte, verbe, sujet, action)
        values (${utilisateur}, ${conversation}, ${role}, ${contenu}, ${verbe}, ${sujet},
          ${action ? sql.json(action) : null})`;
      return { ok: true, stockage: 'postgresql' };
    } catch (e) { return { ok:false, raison:'Écriture PostgreSQL impossible' }; }
  }
  if (dispo()) return {ok:false,raison:'Initialisation historique indisponible'};
  const liste = lireFichier();
  liste.push({
    id:require('node:crypto').randomUUID(), utilisateur, conversation, role, texte: contenu, verbe, sujet, action,
    cree_at: new Date().toISOString()
  });
  const propres = liste.filter(m => (m.utilisateur ?? null) === utilisateur);
  const exces = new Set(propres.slice(0, Math.max(0, propres.length - MAX_MEMOIRE)));
  return { ok: ecrireFichier(liste.filter(m => !exces.has(m))), stockage: 'fichier' };
}

/** Les N derniers messages, du plus ancien au plus récent. */
async function lister({ limite = 60, utilisateur = null, conversation = 'legacy' } = {}) {
  utilisateur = scope(utilisateur);
  conversation = conversationId(conversation);
  const max = Math.min(300, Math.max(1, Number(limite) || 60));
  await assurer();
  if (dispo() && pret) {
    try {
      const sql = DB.client();
      const r = await sql`
        select id, role, texte, verbe, sujet, action, cree_at as "creeAt"
        from ${sql(TABLE)} where utilisateur is not distinct from ${utilisateur} and conversation = ${conversation} order by id desc limit ${max}`;
      return r.map(x => ({ ...x, creeAt: x.creeAt })).reverse();
    } catch (e) { throw new Error('Lecture historique PostgreSQL impossible'); }
  }
  if (dispo()) throw new Error('Initialisation historique indisponible');
  return lireFichier().filter(m => (m.utilisateur ?? null) === utilisateur && fil(m) === conversation).slice(-max).map((m,i)=>({...m,id:m.id || 'legacy:'+require('node:crypto').createHash('sha256').update(JSON.stringify(m)).digest('hex')+':'+i,creeAt:m.cree_at}));
}

/** Effacer la conversation (action explicite de l'utilisateur). */
async function effacer({ utilisateur = null, conversation = null } = {}) {
  utilisateur = scope(utilisateur);
  if (conversation !== null) conversation = conversationId(conversation);
  await assurer();
  if (dispo() && pret) {
    try {
      const sql = DB.client();
      await sql`delete from ${sql(TABLE)} where utilisateur is not distinct from ${utilisateur} and (${conversation}::text is null or conversation = ${conversation})`;
      return { ok: true, stockage: 'postgresql' };
    } catch (e) { return {ok:false,raison:'Suppression PostgreSQL impossible'}; }
  }
  if (dispo()) return {ok:false,raison:'Initialisation historique indisponible'};
  return { ok: ecrireFichier(lireFichier().filter(m => (m.utilisateur ?? null) !== utilisateur || (conversation !== null && fil(m) !== conversation))), stockage: 'fichier' };
}

async function conversations({ utilisateur = null } = {}) {
  utilisateur = scope(utilisateur);
  await assurer();
  if (dispo() && pret) {
    const sql = DB.client();
    const rows = await sql`
      select conversation as id, left((array_agg(texte order by id) filter (where role='user'))[1], 100) as titre,
        max(cree_at) as "modifieAt", count(*)::int as total
      from ${sql(TABLE)} where utilisateur is not distinct from ${utilisateur}
      group by conversation order by max(id) desc limit 300`;
    return rows.map(m => ({...m, titre: m.titre || 'Conversation'}));
  }
  if (dispo()) throw Error('Initialisation historique indisponible');
  const map = new Map();
  for (const m of lireFichier().filter(m => (m.utilisateur ?? null) === utilisateur)) {
    const id = fil(m);
    const item = map.get(id) || {id, titre: null, total: 0};
    if (!item.titre && m.role === 'user') item.titre = String(m.texte).slice(0,100);
    item.modifieAt = m.cree_at; item.total++;
    map.delete(id); map.set(id,item);
  }
  return [...map.values()].reverse().slice(0,300).map(m => ({...m,titre:m.titre || 'Conversation'}));
}
// Edit only a completed free-text exchange. Never replay an operational command.
function echangeEditable(rows, id, assistantId, ancien, ancienneReponse) {
  const [a,u] = rows;
  return rows.length===2 && u.role==='user' && a.role==='assistant'
    && !u.verbe && !a.verbe && !u.action && !a.action
    && String(u.id)===String(id) && String(a.id)===String(assistantId)
    && u.texte===ancien && a.texte===ancienneReponse;
}
async function modifierDernierEchange({utilisateur, conversation='legacy', id, assistantId, ancien, ancienneReponse, texte, reponse}) {
  utilisateur=scope(utilisateur); conversation=conversationId(conversation);
  if (!utilisateur || !texte || texte.length>8000 || !reponse || reponse.length>32000) return {ok:false};
  await assurer();
  if(dispo() && pret) {
    const sql=DB.client();
    return sql.begin(async tx=>{
      // Serialize the short compare-and-update against concurrent inserts/deletes.
      // The provider call happens before this transaction.
      await tx`lock table ${tx(TABLE)} in share row exclusive mode`;
      const rows=await tx`select id,role,texte,verbe,action from ${tx(TABLE)}
        where utilisateur=${utilisateur} and conversation=${conversation} order by id desc limit 2`;
      if(!echangeEditable(rows,id,assistantId,ancien,ancienneReponse))return {ok:false};
      await tx`update ${tx(TABLE)} set texte=${texte} where utilisateur=${utilisateur} and conversation=${conversation} and id=${rows[1].id}`;
      await tx`update ${tx(TABLE)} set texte=${reponse} where utilisateur=${utilisateur} and conversation=${conversation} and id=${rows[0].id}`;
      return {ok:true};
    });
  }
  if(dispo())return {ok:false};
  const all=lireFichier();
  const rows=all.filter(m=>(m.utilisateur??null)===utilisateur && fil(m)===conversation).slice(-2).reverse();
  if(!echangeEditable(rows,id,assistantId,ancien,ancienneReponse))return {ok:false};
  rows[1].texte=texte; rows[0].texte=reponse;
  return {ok:ecrireFichier(all)};
}
module.exports = { init, enregistrer, lister, effacer, conversations, conversationId, modifierDernierEchange, TABLE, FICHIER };
