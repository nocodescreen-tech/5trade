'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { lire } = require('../../frontend/src/features/pilote-stream');
const frame = (type,data,sep='\n') => 'event: '+type+sep+'data: '+JSON.stringify(data)+sep+sep;
function flux(texte, pas = 1) {
  const bytes=new TextEncoder().encode(texte);
  let i=0;
  return new Response(new ReadableStream({pull(c) {
    if(i>=bytes.length){c.close();return;}
    c.enqueue(bytes.slice(i,i+=pas));
  }}),{headers:{'Content-Type':'text/event-stream'}});
}
const valide={success:true,texte:'Réponse finale complète',revision:7};
test('découpe CRLF, UTF-8 multioctet, ping et reset sans rendre de faux succès', async()=>{
  let preview='';const events=[];
  const response=flux(': heartbeat\r\n\r\n'+frame('delta',{text:'Étape 🧪'},'\r\n')+frame('reset',{},'\r')+
    frame('delta',{text:'Fini ✅'},'\n')+frame('done',valide,'\r\n'));
  const result=await lire(response,{onDelta:t=>{preview+=t;events.push(preview);},onReset:()=>{preview='';events.push('<reset>');}});
  assert.deepEqual(events,['Étape 🧪','<reset>','Fini ✅']);
  assert.deepEqual(result,valide);
});
test('l’erreur terminale lève le message serveur, même après une notification provisoire',async()=>{
  const réponse=flux(frame('delta',{text:'provisoire'})+frame('error',{success:false,error:'Historique modifié'}));
  const deltas=[];
  await assert.rejects(lire(réponse,{onDelta:t=>deltas.push(t)}),/Historique modifié/);
  assert.deepEqual(deltas,['provisoire']);
});
test('absence d’engagement final, événements incomplets ou révision non valide : échec',async()=>{
  for(const texte of [frame('delta',{text:'partiel'}),
    frame('done',valide).slice(0,-1),frame('done',{...valide,revision:'7'}),
    frame('done',{...valide,texte:''}),frame('delta',{text:42}),
    'event: done\ndata: {\n\n']){
    await assert.rejects(lire(flux(texte,3)),/interrompu/);
  }
});
test('ignorer un événement inconnu ; accepter plusieurs lignes data',async()=>{
  const texte=frame('notice',{ignore:true})+'event: done\ndata: {"success":true,\ndata: "texte":"validé","revision":1}\n\n';
  assert.deepEqual(await lire(flux(texte,20)),{success:true,texte:'validé',revision:1});
});
