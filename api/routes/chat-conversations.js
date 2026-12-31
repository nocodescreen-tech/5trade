'use strict';

const {randomUUID}=require('node:crypto');
const {fail,summary,MAX_MESSAGES}=require('../chat-crud/conversations');
const validId = id => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
const legacy = messages => ({id:'legacy',title:'Historique précédent',updatedAt:messages.at(-1)?.creeAt||null,revision:0,readOnly:true,commandes:false});
const base='/api/chat/conversations';

function register(app,{requireAuth,quota,repo,history,answer}){
  if(typeof requireAuth!=='function')throw Error('Authentification requise pour les conversations');
  const protect=fn=>async(req,res)=>{
    const abort=new AbortController();
    let modeFlux=false,deltas=false,heartbeat;
    const cancel=()=>{clearInterval(heartbeat);abort.abort();};
    const event=(event,data)=>{
      if(!abort.signal.aborted&&!res.destroyed)res.write('event: '+event+'\ndata: '+JSON.stringify(data)+'\n\n');
    };
    const start=()=>{
      if(res.destroyed){cancel();throw fail(409,'Réponse interrompue. Le fil n’a pas été modifié.');}
      if(!String(req.get?.('accept')||'').split(',').some(v=>v.trim().split(';')[0]==='text/event-stream'))return;
      modeFlux=true;
      res.set({'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-cache, no-transform','X-Accel-Buffering':'no'});
      res.once('close',cancel);
      res.flushHeaders();res.write(': ready\n\n');
      heartbeat=setInterval(()=>{if(!res.destroyed)res.write(': heartbeat\n\n');},12000);
      heartbeat.unref?.();
      return {delta:text=>{deltas=true;event('delta',{text});},reset:()=>{if(deltas){deltas=false;event('reset',{});}}};
    };
    try{
      const owner=req.session?.username;
      if(typeof owner!=='string'||!owner.trim()||owner.length>200)throw fail(403,'Identité de conversation absente');
      const id=req.params?.id;
      if(id&&id!=='legacy'&&!validId(id))throw fail(404,'Conversation introuvable');
      const value=await fn(req,owner,id,{start,signal:abort.signal});
      if(modeFlux){event('done',{success:true,...value});if(!res.destroyed)res.end();return;}
      return res.json({success:true,...value});
    }catch(e){
      const result={success:false,error:e.status?e.message:'Conversations indisponibles. Réessaie plus tard.'};
      if(modeFlux){event('error',result);if(!res.destroyed)res.end();return;}
      return res.status(e.status||503).json(result);
    }finally{clearInterval(heartbeat);res.removeListener('close',cancel);}
  };
  const listLegacy=owner=>history.lister({utilisateur:owner,limite:300});
  app.get(base,requireAuth,protect(async(_req,owner)=>{
    const [conversations,old]=await Promise.all([repo.list(owner),listLegacy(owner)]);
    return {conversations:old.length?[...conversations,legacy(old)]:conversations};
  }));
  app.post(base,requireAuth,protect(async(_req,owner)=>({conversation:await repo.add(owner)})));
  app.get(base+'/:id',requireAuth,protect(async(_req,owner,id)=>{
    if(id==='legacy'){
      const messages=await listLegacy(owner);
      if(!messages.length)throw fail(404,'Conversation introuvable');
      return {conversation:legacy(messages),messages};
    }
    const item=await repo.get(owner,id);
    return {conversation:summary(item),messages:item.messages};
  }));
  app.delete(base+'/:id',requireAuth,protect(async(_req,owner,id)=>{
    if(id==='legacy'){
      const result=await history.effacer({utilisateur:owner});
      if(!result.ok)throw fail(503,'Suppression de l’ancien historique non confirmée');
    }else await repo.remove(owner,id);
    return {};
  }));
  function exchange(edit){
    return protect(async(req,owner,id,{start,signal})=>{
      if(id==='legacy')throw fail(409,'L’ancien historique reste consultable. Ouvre une nouvelle conversation pour écrire.');
      const message=typeof req.body?.message==='string'?req.body.message.trim():'';
      if(!message||message.length>8000)throw fail(400,'Message requis (8000 caractères maximum)');
      const item=await repo.get(owner,id);
      if(edit && (!Number.isSafeInteger(req.body.revision)||req.body.revision<0))
        throw fail(400,'Révision du fil requise avant modification.');
      if(req.body.revision!==undefined&&req.body.revision!==item.revision)
        throw fail(409,'Conversation mise à jour. Recharge le fil avant de continuer.');
      const idx=edit?item.messages.findIndex(m=>m.role==='user'&&m.id===req.params.messageId):item.messages.length;
      if(idx<0)throw fail(404,'Message à modifier introuvable');
      if(idx+2>MAX_MESSAGES)throw fail(422,'Conversation trop longue. Commence une nouvelle conversation.');
      const earlier=item.messages.slice(0,idx);
      // This endpoint deliberately uses conversational generation, never the action dispatcher.
      const stream=start();
      const result=await answer(message,{utilisateur:owner,historique:earlier,sansContexteGlobal:true,stream,signal});
      if(signal.aborted)throw fail(409,'Réponse interrompue. Le fil n’a pas été modifié.');
      const texte=typeof result?.texte==='string'?result.texte.trim():'';
      if(!texte||result.erreurIA)throw fail(503,'La réponse n’a pas pu être terminée. Le fil n’a pas été modifié.');
      const user={id:edit?item.messages[idx].id:randomUUID(),role:'user',texte:message,editable:true,creeAt:new Date().toISOString()};
      const assistant={id:randomUUID(),role:'assistant',texte,creeAt:new Date().toISOString()};
      await repo.replace(owner,id,item.revision,[...earlier,user,assistant]);
      return {
        texte,
        revision:item.revision+1,
        ...(result?.confirmation_requise?{confirmation_requise:true}:{}),
        ...(result?.action?{action:result.action}:{}),
        ...(result?.resultat?{resultat:result.resultat}:{})
      };
    });
  }
  const generation=typeof quota==='function'?[quota]:[];
  app.post(base+'/:id/messages',requireAuth,...generation,exchange(false));
  app.patch(base+'/:id/messages/:messageId',requireAuth,...generation,exchange(true));
}
module.exports={register};
