'use strict';
const {createHash}=require('node:crypto');
const VERSION='sd-sortie-sourcee-v1';
const normaliser=x=>typeof x==='string'?x.normalize('NFC').toLowerCase().replace(/\s+/g,' ').trim().replace(/[.!]$/,''):'';
function cible(x){
 // Deliberately closed vocabulary. No code evaluation, partial matching,
 // translation, or interpretation of arbitrary research text.
 const m=/^sortie intégrale (?:au|à) (?:tp([23])(?: \(\1\s*r\))?|([23])\s*r)$/.exec(normaliser(x));
 return m?Number(m[1]||m[2]):null;
}
function diagnostiquer(doc){
 const h=doc?.researchPlan?.completion?.hypotheses;
 const hypotheses=Array.isArray(h)?h.filter(x=>x?.champ==='objectifs'):[];
 if(!hypotheses.length)return {etat:'aucun_objectif_source',regle:null};
 const candidates=[];
 for(const x of hypotheses){
  const target=cible(x.valeur);
  const src=x.source;
  if(!target||cible(src?.citation)!==target||typeof src.url!=='string'||src.url.length>500)continue;
  let link;
  try{link=new URL(src.url);}catch{continue;}
  if(link.protocol!=='https:'||link.username||link.password)continue;
  const source={url:link.href,citation:src.citation};
  const id=createHash('sha256').update(JSON.stringify([VERSION,doc.id,doc.title,doc.content,doc.updatedAt,doc.researchPlan?.verificationContrat?.cle,target,source])).digest('hex');
  candidates.push({id,version:VERSION,libelle:'Sortie intégrale au TP'+target,source,target});
 }
 if(!candidates.length)return {etat:'objectif_non_compatible',regle:null};
 if(new Set(candidates.map(x=>x.target)).size>1)return {etat:'objectifs_contradictoires',regle:null};
 candidates.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
 return {etat:'compatible',regle:candidates[0]};
}
const exposer=doc=>diagnostiquer(doc).regle;
module.exports={exposer,diagnostiquer};
