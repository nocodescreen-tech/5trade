'use strict';
function repository(sql){
 if(!sql)throw Object.assign(Error('Stockage PostgreSQL de qualification indisponible'),{status:503});
 async function init(){
  await sql`create table if not exists operational_qualifications_v4 (
   proof_id text primary key, strategy_id text not null, symbol text not null, provider text not null, timeframe text not null,
   evaluated_at bigint not null, evidence jsonb not null, check (evidence->>'publicationAuthorized'='false'),
   check (evidence->>'noRealOrders'='true'))`;
  await sql`create table if not exists operational_qualification_attempts_v4 (scope_hash text primary key, attempted_at bigint not null)`;
  await sql`create index if not exists operational_qualifications_v4_latest on operational_qualifications_v4(strategy_id,symbol,provider,timeframe,evaluated_at desc)`;
 }
 async function save(id,proof){
  const {scope}=proof;
  const [row]=await sql`insert into operational_qualifications_v4
   (proof_id,strategy_id,symbol,provider,timeframe,evaluated_at,evidence)
   values (${id},${scope.id},${scope.symbol},${scope.provider},${scope.tf},${proof.evaluatedAt},${sql.json(proof)})
   on conflict(proof_id) do nothing returning proof_id`;
  return row?.proof_id===id;
 }
 async function latest({id,symbol,provider,tf}){
  const [row]=await sql`select proof_id,evidence from operational_qualifications_v4 where strategy_id=${id}
   and symbol=${symbol} and provider=${provider} and timeframe=${tf} order by evaluated_at desc,proof_id desc limit 1`;
  return row?{...row.evidence,id:row.proof_id}:null;
 }
 async function listLatest(){
  return sql`select distinct on(strategy_id,symbol,provider,timeframe) proof_id,evidence
   from operational_qualifications_v4 order by strategy_id,symbol,provider,timeframe,evaluated_at desc,proof_id desc`;
 }
 async function claim(targets,now,minIntervalMs=6*3600_000){
  if(!targets.length)return null;
  return sql.begin(async tx=>{
   // One short lock protects selection, never held during the replay.
   const [lock]=await tx`select pg_try_advisory_xact_lock(hashtext('5trade/operational-qualification-v4')) as ok`;
   if(!lock?.ok)return null;
   const ids=targets.map(x=>x.key);
   const rows=await tx`select scope_hash,attempted_at from operational_qualification_attempts_v4 where scope_hash=any(${ids}::text[])`;
   const attempts=new Map(rows.map(r=>[r.scope_hash,Number(r.attempted_at)]));
   const next=targets.slice().sort((a,b)=>(attempts.get(a.key)??0)-(attempts.get(b.key)??0)||a.key.localeCompare(b.key))
    .find(x=>!attempts.has(x.key)||now-attempts.get(x.key)>=minIntervalMs);
   if(!next)return null;
   await tx`insert into operational_qualification_attempts_v4(scope_hash,attempted_at) values(${next.key},${now})
    on conflict(scope_hash) do update set attempted_at=excluded.attempted_at`;
   return next.scope;
  });
 }
 return {init,save,latest,listLatest,claim};
}
module.exports={repository};
