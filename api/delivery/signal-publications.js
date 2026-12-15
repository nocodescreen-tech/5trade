'use strict';

/** Persist an idempotent claim before an alert reaches any external channel. */
function repository(sql) {
 if(!sql)throw Error('PostgreSQL requis pour publier');
 return {
  async init(){
   await sql`create table if not exists signal_publications (
    publication_key text primary key, evaluation_id bigint not null, signal jsonb not null,
    created_at timestamptz not null default now(), state text not null,
    channels jsonb not null default '{}'::jsonb, finished_at timestamptz
   )`;
  },
  async claim(key,evaluationId,signal){
   if(typeof key!=='string'||!key||key.length>400||!/^\d+$/.test(String(evaluationId))||!signal?.symbol||!signal?.provider)return false;
   const rows=await sql`insert into signal_publications (publication_key,evaluation_id,signal,state)
     values (${key},${evaluationId},${sql.json(signal)},'sending')
     on conflict(publication_key) do nothing returning publication_key`;
   return rows.length===1;
  },
  async finish(key,results){
   const channels={email:results.email===true,push:results.push===true,telegram:results.telegram===true};
   const state=Object.values(channels).some(Boolean)?'sent':'uncertain';
   const rows=await sql`update signal_publications set state=${state},channels=${sql.json(channels)},finished_at=now()
      where publication_key=${key} and state='sending' returning publication_key,state`;
   if(rows.length!==1||rows[0].publication_key!==key||rows[0].state!==state)throw Error('Accusé de publication non enregistré ou déjà finalisé');
   if (state === 'sent') {
    try {
     const EventBus = require('../core/event-bus');
     EventBus.publish(EventBus.EVENTS.SIGNAL_PUBLISHED, { publicationKey: key, channels, state });
    } catch {}
   }
   return state;
  },
  async recent(limit=25){
   const n=Math.min(100,Math.max(1,Number.isFinite(Number(limit))?Math.floor(Number(limit)):25));
   return sql`select publication_key,evaluation_id,signal,channels,created_at,finished_at,
    case when state='sending' and created_at<now()-interval '2 minutes' then 'uncertain' else state end as state
    from signal_publications order by created_at desc limit ${n}`;
  }
 };
}
module.exports={repository};
