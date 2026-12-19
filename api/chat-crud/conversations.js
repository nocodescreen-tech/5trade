'use strict';

const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const fail = (status,message) => Object.assign(new Error(message),{status});
const MAX_MESSAGES = 120;
const MAX_BYTES = 2 * 1024 * 1024;
const titre = message => [...message.trim().replace(/\s+/g,' ')].slice(0,64).join('') || 'Nouvelle conversation';
const summary = ({id,title,updatedAt,revision}) => ({id,title,updatedAt,revision,commandes:false});

function create({sqlFor = require('../core/db').client, file = path.join(require('../core/dossiers').DATA_DIR,'chat-conversations.json'),
  requireDatabase = process.env.NODE_ENV === 'production' || !!process.env.DATABASE_URL} = {}) {
  let initialized;
  async function db(){
    const sql=sqlFor();
    if(!sql){if(requireDatabase)throw fail(503,'Stockage des conversations indisponible');return null;}
    if(!initialized) initialized=(async()=>{
      await sql`create table if not exists chat_conversation_threads (
        owner text not null, id uuid not null, title text not null,
        updated_at timestamptz not null, revision integer not null default 0,
        messages jsonb not null default '[]'::jsonb, primary key(owner,id)
      )`;
      await sql`create index if not exists chat_conversation_threads_recent on chat_conversation_threads(owner, updated_at desc)`;
    })().catch(e=>{initialized=null;throw e;});
    await initialized;return sql;
  }
  function read(){
    try{const rows=JSON.parse(fs.readFileSync(file,'utf8'));if(!Array.isArray(rows))throw Error('format');return rows;}
    catch(e){if(e.code==='ENOENT')return [];throw fail(503,'Historique des conversations indisponible');}
  }
  function write(rows){
    fs.mkdirSync(path.dirname(file),{recursive:true});
    const tmp=file+'.'+randomUUID()+'.tmp';
    try{fs.writeFileSync(tmp,JSON.stringify(rows),{mode:0o600});fs.renameSync(tmp,file);}
    finally{fs.rmSync(tmp,{force:true});}
  }
  async function list(owner){
    const sql=await db();
    return sql ? (await sql`select id,title,updated_at as "updatedAt",revision from chat_conversation_threads where owner=${owner} order by updated_at desc,id`).map(summary)
      : read().filter(x=>x.owner===owner).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)).map(summary);
  }
  async function add(owner){
    const row={id:randomUUID(),owner,title:'Nouvelle conversation',updatedAt:new Date().toISOString(),revision:0,messages:[]};
    const sql=await db();
    if(sql)await sql`insert into chat_conversation_threads(owner,id,title,updated_at) values(${owner},${row.id},${row.title},${row.updatedAt})`;
    else write([...read(),row]);
    return summary(row);
  }
  async function get(owner,id){
    const sql=await db();
    const row=sql ? (await sql`select id,title,updated_at as "updatedAt",revision,messages from chat_conversation_threads where owner=${owner} and id=${id}`)[0]
      : read().find(x=>x.owner===owner&&x.id===id);
    if(!row)throw fail(404,'Conversation introuvable');
    return {...summary(row),messages:row.messages};
  }
  async function replace(owner,id,revision,messages){
    if(messages.length>MAX_MESSAGES||Buffer.byteLength(JSON.stringify(messages))>MAX_BYTES)
      throw fail(422,'Conversation trop longue. Commence une nouvelle conversation.');
    const title=titre(messages.find(m=>m.role==='user')?.texte||''), updatedAt=new Date().toISOString();
    const sql=await db();
    if(sql){
      const rows=await sql`update chat_conversation_threads set title=${title}, updated_at=${updatedAt},
        revision=revision+1,messages=${sql.json(messages)} where owner=${owner} and id=${id} and revision=${revision} returning id`;
      if(!rows.length)throw fail(409,'Conversation modifiée pendant la réponse. Recharge le fil.');
    }else{
      const rows=read(), idx=rows.findIndex(x=>x.owner===owner&&x.id===id&&x.revision===revision);
      if(idx<0)throw fail(409,'Conversation modifiée pendant la réponse. Recharge le fil.');
      rows[idx]={...rows[idx],title,updatedAt,messages,revision:revision+1};
      write(rows);
    }
  }
  async function remove(owner,id){
    const sql=await db();
    if(sql){const rows=await sql`delete from chat_conversation_threads where owner=${owner} and id=${id} returning id`;if(!rows.length)throw fail(404,'Conversation introuvable');}
    else{const rows=read(),next=rows.filter(x=>x.owner!==owner||x.id!==id);if(next.length===rows.length)throw fail(404,'Conversation introuvable');write(next);}
  }
  return {list,add,get,replace,remove};
}

module.exports={create,fail,summary,MAX_MESSAGES};
