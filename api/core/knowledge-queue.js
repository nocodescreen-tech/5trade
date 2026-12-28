'use strict';
const crypto = require('node:crypto');
const KEY = 'knowledge_description_jobs';
const LEASE = 15 * 60 * 1000;
const RETENTION = 7 * 86400000;

// Split losslessly, at nearby line/word boundaries where possible.
function splitComplete(text, max = 12000) {
  if (typeof text !== 'string' || !Number.isSafeInteger(max) || max < 2) throw new Error('Découpage invalide');
  const out = [];
  for (let start = 0; start < text.length;) {
    let end = Math.min(text.length, start + max);
    if (end < text.length) {
      const min = start + Math.floor(max / 2);
      const nl = text.lastIndexOf('\n', end - 1);
      const space = text.lastIndexOf(' ', end - 1);
      const boundary = nl >= min ? nl : space >= min ? space : -1;
      if (boundary >= min) end = boundary + 1;
      if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--;
    }
    out.push(text.slice(start, end));
    start = end;
  }
  return out;
}

function createKnowledgeQueue({db, analyze, save, now = Date.now, maxAttempts = Math.min(20, Math.max(1, Math.floor(Number(process.env.NVIDIA_KNOWLEDGE_RETRIES) || 8)))}) {
  let serial = Promise.resolve(), busy = false;
  // PostgreSQL serializes queue state across processes. Local JSON fallback is
  // serialized in-process; it requires a persistent disk for restart recovery.
  function mutate(fn) {
    const sql = db.client();
    if (sql) return sql.begin(async tx => {
      await tx`select pg_advisory_xact_lock(51005226)`;
      const rows = await tx`select data from kv where key = ${KEY}`;
      const jobs = rows[0]?.data || {};
      const result = fn(jobs);
      await tx`insert into kv (key,data) values (${KEY},${tx.json(jobs)})
        on conflict (key) do update set data=excluded.data`;
      return result;
    });
    // Never silently drop to ephemeral disk when PostgreSQL was configured.
    if (process.env.DATABASE_URL) throw new Error('PostgreSQL indisponible pour la file de connaissance');
    const task = serial.then(async () => {
      const jobs = await db.kvLire(KEY, {});
      const result = fn(jobs);
      await db.kvEcrire(KEY, jobs);
      return result;
    });
    serial = task.catch(() => {});
    return task;
  }
  async function enqueue(owner, text, enregistrer) {
    if (typeof owner !== 'string' || !owner.trim() || typeof text !== 'string' || !text.trim() || text.length > 1000000 || typeof enregistrer !== 'boolean') throw Object.assign(new Error('Demande de connaissance invalide'), {status:400});
    const hash = crypto.createHash('sha256').update(JSON.stringify([owner,text,enregistrer])).digest('hex');
    return mutate(jobs => {
      for (const [id,j] of Object.entries(jobs)) {
        if (['completed','failed'].includes(j.status) && now() - j.updatedAt > RETENTION) delete jobs[id];
      }
      const old = Object.values(jobs).find(j => j.owner === owner && j.hash === hash);
      if (old) {
        const reanalyserApercu=old.status==='completed'&&old.enregistrer===false&&old.sections.some(s=>s.result?.fiche?.extractionMode==='sections_source_non_compilees');
        if(reanalyserApercu){
          // Only previews can be reanalysed with the same identity. Never overwrite
          // an already saved strategy or reprocess previously validated sections.
          for(const s of old.sections)if(s.result?.fiche?.extractionMode==='sections_source_non_compilees'){s.result=null;s.attempts=0;}
          old.result=null;
        }
        if (old.status === 'failed'||reanalyserApercu) {
          old.status = 'queued'; old.error = null; old.nextAt = now(); old.leaseUntil = 0;
          for (const s of old.sections) if (!s.result) s.attempts = 0;
          old.publishAttempts = 0; old.updatedAt = now();
        }
        return {id:old.id,status:old.status};
      }
      const active = Object.values(jobs).filter(j => ['queued','running'].includes(j.status));
      if (active.some(j => j.owner === owner) || active.length >= 10 || Object.keys(jobs).length >= 100) {
        const e = new Error('File occupée : termine les analyses en cours avant un nouvel envoi.'); e.status = 429; throw e;
      }
      const id = crypto.randomUUID();
      jobs[id] = {id,owner,hash,enregistrer,status:'queued',nextAt:now(),updatedAt:now(),leaseUntil:0,
        sections:splitComplete(text).map(text => ({text,attempts:0,result:null})),publishAttempts:0};
      return {id,status:'queued'};
    });
  }
  async function get(owner,id) {
    if (process.env.DATABASE_URL && !db.client()) throw new Error('PostgreSQL indisponible');
    const jobs = await db.kvLire(KEY,{});
    const j = jobs[id];
    if (!j || j.owner !== owner) return null;
    const done = j.sections.filter(s=>s.result).length;
    return {status:j.status,done,total:j.sections.length,erreur:j.error,
      attempts:j.sections.find(s=>!s.result)?.attempts ?? j.publishAttempts,
      maxAttempts,nextRetryAt:j.status==='queued' && j.error ? j.nextAt : null,
      resultat:j.status==='completed'?j.result:null};
  }
  async function claim() {
    return mutate(jobs => {
      const j = Object.values(jobs).filter(j => (j.status==='queued' && j.nextAt<=now()) ||
        (j.status==='running' && j.leaseUntil<=now())).sort((a,b)=>a.nextAt-b.nextAt)[0];
      if (!j) return null;
      j.status='running'; j.leaseUntil=now()+LEASE; j.token=crypto.randomUUID(); j.updatedAt=now();
      return structuredClone(j);
    });
  }
  async function checkpoint(job, fn) {
    return mutate(jobs => {
      const j=jobs[job.id];
      if (!j || j.token!==job.token || j.status!=='running') return false;
      fn(j); j.updatedAt=now(); j.leaseUntil=0; delete j.token;
      return true;
    });
  }
  function retry(j, count, error) {
    j.error = error;
    j.status = count >= maxAttempts ? 'failed' : 'queued';
    j.nextAt = now()+Math.min(300000,5000*2**Math.min(count, 6));
  }
  async function tick() {
    if (busy) return;
    busy=true;
    try {
      const j=await claim();
      if (!j) return;
      const i=j.sections.findIndex(s=>!s.result);
      if (i>=0) {
        try {
          const r=await analyze(j.sections[i].text, j.sections[i].attempts);
          if (!r?.strategy || !r?.fiche || !r?.moteur) throw new Error('Fiche incomplète');
          // Deterministic id makes save retries idempotent.
          r.strategy.id='man_'+j.id.replace(/-/g,'')+'_'+i;
          if (r.profil) r.profil.id=r.strategy.id;
          await checkpoint(j,k=>{
            k.sections[i].result=r;k.status='queued';k.nextAt=now();k.error=null;
          });
        } catch(e) {
          await checkpoint(j,k=>{
            const section=k.sections[i];section.attempts++;
            const diagnostic=e.code==='KNOWLEDGE_FICHE_INVALID'?'La réponse de l’IA n’est pas conforme à la fiche. ':e.code==='KNOWLEDGE_AI_UNAVAILABLE'?'L’IA est indisponible ou n’a pas répondu dans le délai. ':'Analyse technique non aboutie. ';
            retry(k,section.attempts,'Section '+(i+1)+'/'+k.sections.length+' non validée. '+diagnostic+(section.attempts < maxAttempts ? 'Nouvelle tentative automatique prévue. ' : 'Renvoyer le même texte reprend les sections restantes. ')+'Les sections précédentes sont conservées.');
          });
        }
        return;
      }
      try {
        const resultats=j.sections.map(s=>{
          const r=s.result, doc=r.strategy;
          // Older jobs may contain a description compiled before active-by-default.
          // Only normalize during saving; explicit manual choices remain authoritative.
          return j.enregistrer && doc?.type==='strategy' && doc.source==='decrite' &&
            doc.actif!==true && doc.activationManuelle!==true
            ? {...r,strategy:{...doc,actif:true}} : r;
        });
        // Do not activate a partially analyzed document. All sections must validate first.
        if (j.enregistrer) for (const r of resultats) await save(r.strategy);
        const premier=resultats[0];
        const resultat={...premier,success:true,enregistree:j.enregistrer,nombre:resultats.length,
          decoupe:resultats.length>1,echecs:[],fiches:resultats};
        await checkpoint(j,k=>{k.result=resultat;k.status='completed';k.error=null;});
      } catch(e) {
        await checkpoint(j,k=>{k.publishAttempts++;retry(k,k.publishAttempts,'Sauvegarde incomplète. Les analyses sont conservées ; renvoie le même texte pour reprendre.');});
      }
    } finally {busy=false;}
  }
  return {enqueue,get,tick};
}
module.exports={createKnowledgeQueue,splitComplete};
