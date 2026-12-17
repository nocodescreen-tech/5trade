'use strict';
const {randomUUID}=require('node:crypto');
const CONFIRMATION='TEST_TELEGRAM_EMAIL';
const TITLE='[TEST] 5trade — recette technique Telegram et email';
const TEXT='Vérification des canaux configurés. Aucun signal de marché ni ordre.';
const VALID_ID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function repository(sql){
 if(!sql)throw Error('PostgreSQL requis pour tracer la recette');
 return {
  async init(){
   await sql`create table if not exists delivery_test_runs (
    id uuid primary key, owner_id text not null, created_at timestamptz not null default now(),
    finished_at timestamptz, outcomes jsonb not null default '{}'::jsonb
   )`;
   await sql`create index if not exists delivery_test_runs_owner_time on delivery_test_runs(owner_id,created_at desc)`;
  },
  async claim(ownerId){
   return sql.begin(async tx=>{
    await tx`select pg_advisory_xact_lock(53401207)`;
    const [pending]=await tx`select id from delivery_test_runs
     where owner_id=${ownerId} and created_at>now()-interval '5 minutes' limit 1`;
    if(pending)return null;
    const id=randomUUID();
    const [claimed]=await tx`insert into delivery_test_runs(id,owner_id) values(${id},${ownerId})
     returning id,created_at,finished_at,outcomes`;
    if(claimed?.id!==id)throw Error('Recette non réservée');
    return claimed;
   });
  },
  async finish(id,ownerId,outcomes){
   const [row]=await sql`update delivery_test_runs set finished_at=now(),outcomes=${sql.json(outcomes)}
    where id=${id} and owner_id=${ownerId} and finished_at is null returning id,created_at,finished_at,outcomes`;
   if(row?.id!==id)throw Error('Recette non finalisée');
   return row;
  },
  async latest(ownerId){
   const [row]=await sql`select id,created_at,finished_at,outcomes from delivery_test_runs
    where owner_id=${ownerId} order by created_at desc limit 1`;
   return row||null;
  },
  async get(id,ownerId){
   if(!VALID_ID.test(id))return null;
   const [row]=await sql`select id,created_at,finished_at,outcomes from delivery_test_runs where id=${id} and owner_id=${ownerId}`;
   return row||null;
  }
 };
}
const result=(row, state)=>({testId:row.id,state,createdAt:row.created_at,finishedAt:row.finished_at||null,
 channels:row.outcomes||{},testOnly:true,signalRecorded:false,ordersExecuted:false,receiptConfirmed:false});
module.exports={repository,CONFIRMATION,TITLE,TEXT,VALID_ID,result};
