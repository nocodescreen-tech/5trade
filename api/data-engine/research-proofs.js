'use strict';
const crypto=require('node:crypto');
const DB=require('../core/db');
const digest=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const ownerValid=x=>typeof x==='string'&&x.length>0&&x.length<=200;
function prepare(owner,report){
 if(!ownerValid(owner)||report?.success!==true||report.mode!=='variante_recherche'||report.publicationAutorisee!==false||report.evidence?.publicationAutorisee!==false)
  throw Error('Preuve de recherche invalide');
 const {instrument,data,evidence,preparation,dataMtf,candidates,folds,outOfSample,qualificationRecherche,method}=report;
 if(!evidence.ficheId||!Array.isArray(candidates)||candidates.length!==1||!Array.isArray(folds)||!Array.isArray(dataMtf)||dataMtf.length!==4)
  throw Error('Preuve MTF incomplète');
 const payload={schema:1,mode:'variante_recherche',instrument,data,evidence,preparation,dataMtf,candidates,folds,outOfSample,qualificationRecherche,method,publicationAutorisee:false,independentValidationProven:false};
 const encoded=JSON.stringify(payload);
 if(Buffer.byteLength(encoded)>512000)throw Error('Preuve trop volumineuse');
 return {id:digest(payload),owner,ficheId:evidence.ficheId,payload};
}
function repository(sql=DB.client()){
 if(!sql)throw Error('PostgreSQL requis pour les preuves');
 async function init(){
  await sql`create table if not exists research_proofs (
   owner text not null,id text not null,fiche_id text not null,payload jsonb not null,created_at timestamptz not null default now(),
   primary key(owner,id),check(payload->>'publicationAutorisee'='false'),check(payload->>'mode'='variante_recherche'))`;
  await sql`create index if not exists research_proofs_owner_fiche_at on research_proofs(owner,fiche_id,created_at desc)`;
 }
 async function save(owner,report){
  const p=prepare(owner,report);
  await sql`insert into research_proofs(owner,id,fiche_id,payload) values(${p.owner},${p.id},${p.ficheId},${sql.json(p.payload)}) on conflict(owner,id) do nothing`;
  return {id:p.id,persisted:true};
 }
 async function list(owner,ficheId){
  if(!ownerValid(owner)||typeof ficheId!=='string'||!ficheId||ficheId.length>120)throw Error('Identité de recherche invalide');
  return sql`select id,created_at,payload from research_proofs where owner=${owner} and fiche_id=${ficheId} order by created_at desc,id desc limit 20`;
 }
 return {init,save,list};
}
module.exports={repository,prepare};
