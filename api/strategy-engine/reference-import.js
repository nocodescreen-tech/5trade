'use strict';

function sourceKey(input){
 try{
  const url=new URL(input);
  if(!['https:','http:'].includes(url.protocol)||url.username||url.password)return null;
  // Keep query strings and anchors: they can identify distinct material.
  return url.href;
 }catch{return null;}
}

function createReferenceImporter({load,save}){
 const pending=new Map();
 return async (url,build)=>{
  const key=sourceKey(url);
  if(!key)throw Error('URL de référence invalide.');
  if(pending.has(key)){
   const r=await pending.get(key);
   return {...r,reused:true};
  }
  const work=(async()=>{
   const docs=await load();
   const existing=docs.filter(x=>['web-strategy','forum-strategy'].includes(x?.type)&&sourceKey(x.sourceUrl)===key)
    .sort((a,b)=>String(a.createdAt??'').localeCompare(String(b.createdAt??''))||String(a.id).localeCompare(String(b.id)))[0];
   if(existing)return {strategy:existing,reused:true};
   const strategy=await build();
   if(!strategy)return {strategy:null,reused:false};
   await save(strategy);
   return {strategy,reused:false};
  })();
  pending.set(key,work);
  try{return await work;}finally{if(pending.get(key)===work)pending.delete(key);}
 };
}

module.exports={sourceKey,createReferenceImporter};
