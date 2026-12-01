'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const DB=require('../core/db');
const TYPES_MEMOIRE={FAIT_TEMPORAIRE:'fait_temporaire',PREFERENCE_PERMANENTE:'preference_permanente',INSTRUCTION_TACTIQUE:'instruction_tactique',CORRECTION_HUMAINE:'correction_humaine',CONNAISSANCE_VALIDEE:'connaissance_validee'};
const file=()=>process.env.MEMOIRE_UNIFIEE_FICHIER||path.join(process.env.DATA_DIR||require('../core/dossiers').DATA_DIR,'memoire-unifiee.json');
function readFile(){
 try{const r=JSON.parse(fs.readFileSync(file(),'utf8'));if(!Array.isArray(r))throw Error('format');return r;}catch(e){if(e.code==='ENOENT')return [];throw Error('Mémoire unifiée illisible');}
}
function saveFile(rows){
 const target=file(),tmp=target+'.'+crypto.randomUUID()+'.tmp';fs.mkdirSync(path.dirname(target),{recursive:true});
 try{fs.writeFileSync(tmp,JSON.stringify(rows,null,2),{flag:'wx',mode:0o600});fs.renameSync(tmp,target);}finally{try{fs.unlinkSync(tmp);}catch(e){if(e.code!=='ENOENT')throw e;}}
}
async function init(){
 const sql=DB.client();if(!sql)return {ok:true,mode:'fichier'};
 await sql`create table if not exists agent_memories(id text primary key, record jsonb not null, created_at timestamptz not null default now())`;
 for(const row of readFile())if(row?.id&&Object.values(TYPES_MEMOIRE).includes(row.type))
  await sql`insert into agent_memories(id,record) values(${row.id},${sql.json(row)}) on conflict(id) do nothing`;
 return {ok:true,mode:'postgresql'};
}
async function chargerSouvenirs(){
 const sql=DB.client();
 return sql?(await sql`select record from agent_memories order by created_at desc,id`).map(r=>r.record):readFile();
}
async function memoriser({type,contenu,source='utilisateur',portee='globale',ttlMs=null,metadonnees={}}={}){
 if(!Object.values(TYPES_MEMOIRE).includes(type))throw Error('Type de mémoire inconnu');
 if(typeof contenu!=='string'||!contenu.trim()||contenu.length>8000)throw Error('Contenu de mémoire invalide');
 if(typeof source!=='string'||!source.trim()||source.length>100||typeof portee!=='string'||!portee.trim()||portee.length>100)throw Error('Source ou portée invalide');
 if(type===TYPES_MEMOIRE.FAIT_TEMPORAIRE&&(!Number.isFinite(ttlMs)||ttlMs<=0||ttlMs>30*86400000))throw Error('TTL requis : de 1 ms à 30 jours');
 if(type===TYPES_MEMOIRE.CONNAISSANCE_VALIDEE&&(!metadonnees||typeof metadonnees.evidenceId!=='string'||!metadonnees.evidenceId.trim()))throw Error('Référence de preuve requise');
 const now=Date.now(),id='mem_'+crypto.randomUUID();
 const record={id,type,contenu:contenu.trim(),source,portee,creeLe:new Date(now).toISOString(),expireLe:type===TYPES_MEMOIRE.FAIT_TEMPORAIRE?new Date(now+ttlMs).toISOString():null,statut:'actif',metadonnees,preuve:'Enregistrement '+id};
 // Notes are not executable trading rules. Explicit preferences remain in preferences.js.
 const sql=DB.client();
 if(sql){const rows=await sql`insert into agent_memories(id,record) values(${id},${sql.json(record)}) returning id`;if(rows.length!==1)throw Error('Écriture non confirmée');}
 else{const rows=readFile();rows.push(record);saveFile(rows);}
 return {ok:true,id,type,horodatage:record.creeLe,statut:record.statut,preuve:record.preuve,stockage:sql?'postgresql':'fichier',executable:false};
}
async function obtenirSouvenirsActifs(typeFiltre=null,{portee=null,now=Date.now()}={}){
 return (await chargerSouvenirs()).filter(s=>s.statut==='actif'&&(!s.expireLe||(Number.isFinite(Date.parse(s.expireLe))&&Date.parse(s.expireLe)>now))&&(!typeFiltre||s.type===typeFiltre)&&(!portee||s.portee===portee||s.portee==='globale'));
}
async function desactiver(id){
 const sql=DB.client();
 if(sql){const rows=await sql`update agent_memories set record=record||${sql.json({statut:'inactif',desactiveLe:new Date().toISOString()})} where id=${id} returning id`;return {ok:rows.length===1,id};}
 const rows=readFile(),row=rows.find(s=>s.id===id);if(!row)return {ok:false,id};row.statut='inactif';row.desactiveLe=new Date().toISOString();saveFile(rows);return {ok:true,id};
}
module.exports={TYPES_MEMOIRE,init,memoriser,chargerSouvenirs,obtenirSouvenirsActifs,desactiver};
