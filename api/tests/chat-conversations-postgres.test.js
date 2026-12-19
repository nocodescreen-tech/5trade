'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const postgres=require('postgres');
const {randomUUID}=require('node:crypto');
const url=process.env.TEST_DATABASE_URL||'';
test('PostgreSQL chat threads migrate legacy rows, isolate users and edit atomically',{skip:!url},async()=>{
  const target=new URL(url);
  assert(['localhost','127.0.0.1','[::1]'].includes(target.hostname));
  assert.equal(target.pathname,'/5trade_test');
  assert.equal(target.username,'5trade_ci');
  const sql=postgres(url,{max:2,onnotice:()=>{}});
  const DB=require('../core/db'),original=DB.client;
  const table='chat_ci_'+process.pid+'_'+Date.now();
  process.env.CHAT_HISTORIQUE_TABLE=table;
  DB.client=()=>sql;
  const H=require('../chat-crud/historique');
  try{
    await sql`create table ${sql(table)} (id bigserial primary key, utilisateur text, role text not null, texte text not null, verbe text, sujet text, action jsonb, cree_at timestamptz default now())`;
    await sql`insert into ${sql(table)} (utilisateur,role,texte) values ('alice','user','ancien historique')`;
    assert.equal(await H.init(),true);
    const conversation=randomUUID();
    assert.equal((await H.lister({utilisateur:'alice'}))[0].texte,'ancien historique');
    assert.equal((await H.enregistrer({utilisateur:'alice',conversation,role:'user',texte:'question'})).ok,true);
    assert.equal((await H.enregistrer({utilisateur:'alice',conversation,role:'assistant',texte:'réponse'})).ok,true);
    assert.equal((await H.conversations({utilisateur:'alice'})).length,2);
    assert.equal((await H.conversations({utilisateur:'bob'})).length,0);
    const [u,a]=await H.lister({utilisateur:'alice',conversation});
    const edit={conversation,id:u.id,assistantId:a.id,ancien:u.texte,ancienneReponse:a.texte,texte:'question corrigée',reponse:'réponse corrigée'};
    assert.equal((await H.modifierDernierEchange({...edit,utilisateur:'bob'})).ok,false);
    const attempts=await Promise.all([H.modifierDernierEchange({...edit,utilisateur:'alice'}),H.modifierDernierEchange({...edit,utilisateur:'alice'})]);
    assert.equal(attempts.filter(x=>x.ok).length,1);
    assert.deepEqual((await H.lister({utilisateur:'alice',conversation})).map(m=>m.texte),['question corrigée','réponse corrigée']);
    await H.enregistrer({utilisateur:'alice',conversation,role:'user',texte:'commande',verbe:'MODIFIER'});
    await H.enregistrer({utilisateur:'alice',conversation,role:'assistant',texte:'effectuée',action:{verbe:'MODIFIER'}});
    const [cu,ca]=(await H.lister({utilisateur:'alice',conversation})).slice(-2);
    assert.equal((await H.modifierDernierEchange({...edit,utilisateur:'alice',id:cu.id,assistantId:ca.id,ancien:cu.texte,ancienneReponse:ca.texte})).ok,false);
    assert.equal((await H.effacer({utilisateur:'bob',conversation})).ok,true);
    assert.equal((await H.lister({utilisateur:'alice',conversation})).length,4);
    assert.equal((await H.effacer({utilisateur:'alice',conversation})).ok,true);
    assert.equal((await H.lister({utilisateur:'alice',conversation})).length,0);
    assert.equal((await H.lister({utilisateur:'alice'})).length,1);
  }finally{
    DB.client=original;delete process.env.CHAT_HISTORIQUE_TABLE;
    try{await sql`drop table if exists ${sql(table)}`;}finally{await sql.end({timeout:5});}
  }
});
