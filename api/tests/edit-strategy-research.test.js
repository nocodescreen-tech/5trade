'use strict';
const {test}=require('node:test');
const A=require('node:assert/strict'),fs=require('node:fs');
const src=fs.readFileSync(require.resolve('../server'),'utf8');
const code=src.slice(src.indexOf("app.put('/api/knowledge/:id'"),src.indexOf("app.post('/api/strategies/complete-all'"));
function route({fail=false,change=false}={}){
 let handler,old={id:'f',title:'Original',content:'Ancien',type:'strategy',actif:true,researchPlan:{verificationContrat:{cle:'old'}}};
 let stored=old,calls=0,saves=0;
 const app={put:(_p,_a,h)=>{handler=h}};
 const complete={
  necessaire:d=>d.type==='strategy'&&d.actif!==false,
  completeStrategyContract:async d=>{
   calls++;A.equal(stored.content,d.content);A.equal(d.researchPlan,undefined);
   if(fail)throw Error('service indisponible');
   if(change)stored={...d,content:'Édition concurrente'};
   return {strategy:{...d,researchPlan:{completion:{etat:'hypotheses_enregistrees',publication:false}}},addedFields:['researchPlan']};
  }
 };
 new Function('app','requireAuth','loadAllStrategies','Signals','auditStrategy','extractTags','saveStrategy','analyserIA','require',code)(
  app,()=>{},async()=>[stored],{profilDepuisStrategie:()=>({publication:false})},()=>({reasons:[]}),()=>[],
  async(d,current)=>{if(stored!==current)return null;saves++;stored=d;return d;},null,
  p=>{A.match(p,/contract-completer/);return complete});
 return {run:async(body)=>{
  let result,status=200;
  await handler({params:{id:'f'},body},{status(i){status=i;return this;},json(x){result=x}});
  return {status,result,stored,calls,saves};
 }};
}
test('an edit persists before researching, archives the previous plan and saves only sourced proposals',async()=>{
 const x=await route().run({content:'Version éditée'});
 A.equal(x.status,200);A.equal(x.calls,1);A.equal(x.saves,2);
 A.equal(x.stored.content,'Version éditée');A.equal(x.stored.researchHistory[0].plan.verificationContrat.cle,'old');
 A.equal(x.stored.researchPlan.completion.publication,false);A.equal(x.result.rechercheEtat,'hypotheses_enregistrees');
});
test('a stale completion cannot overwrite a newer edit; failed research does not cancel saving',async()=>{
 let x=await route({change:true}).run({content:'Nouveau'});
 A.equal(x.status,200);A.equal(x.stored.content,'Édition concurrente');A.equal(x.saves,1);
 A.equal(x.stored.researchPlan,undefined);A.equal(x.result.rechercheEtat,'fiche_modifiee_entre_temps');
 x=await route({fail:true}).run({content:'Nouveau'});A.equal(x.stored.content,'Nouveau');A.equal(x.status,200);
 A.equal(x.result.rechercheEtat,'analyse_indisponible');
});
test('does not search on tags-only updates, documentation or explicit opt-out',async()=>{
 for(const body of [{tags:['tag']},{type:'concept'},{content:'Autre',autoComplete:false}]){
  const x=await route().run(body);A.equal(x.status,200);A.equal(x.calls,0);A.equal(x.saves,1);
 }
});
