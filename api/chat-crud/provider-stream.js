'use strict';
const incomplete=()=>Object.assign(Error('Réponse IA incomplète'),{code:'AI_CHAT_INCOMPLETE'});
// NIM/OpenAI stream: only public answer deltas, never reasoning/tool calls.
async function readNimStream(body,onDelta){
 if(!body?.getReader)throw incomplete();
 const reader=body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
 let pending='',text='',usage={},reason=null,done=false,size=0,events=[];
 function dispatch(){
  if(!events.length)return;
  const data=events.join('\n');events=[];
  if(data==='[DONE]'){done=true;return;}
  const d=JSON.parse(data);
  if(d.error)throw incomplete();
  if(d.usage)usage=d.usage;
  const choice=(d.choices||[]).find(c=>(c.index??0)===0);
  if(!choice)return;
  const part=choice.delta?.content;
  if(typeof part==='string'&&part){
   if(reason||text.length+part.length>32000)throw incomplete();
   text+=part;onDelta(part);
  }
  if(choice.finish_reason)reason=choice.finish_reason;
 }
 try{
  while(!done){
   const chunk=await reader.read();
   if(chunk.done)break;
   size+=chunk.value.byteLength;if(size>4*1024*1024)throw incomplete();
   pending+=decoder.decode(chunk.value,{stream:true});
   let end;
   while(!done&&(end=pending.indexOf('\n'))>=0){
    const line=pending.slice(0,end).replace(/\r$/,'');pending=pending.slice(end+1);
    if(!line)dispatch();
    else if(line.startsWith('data:'))events.push(line.slice(5).replace(/^ /,''));
   }
  }
  if(!done||reason!=='stop'||!text.trim())throw incomplete();
  return {choices:[{message:{content:text},finish_reason:reason}],usage};
 }catch(e){throw incomplete();}
 finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
module.exports={readNimStream};
