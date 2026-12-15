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
function exposer(doc){
 const h=doc?.researchPlan?.completion?.hypotheses;
 if(!Array.isArray(h))return null;
 for(const x of h){
  if(x?.champ!=='objectifs')continue;
  const target=cible(x.valeur);
  const src=x.source;
  if(!target||cible(src?.citation)!==target||typeof src.url!=='string'||src.url.length>500)continue;
  let link;
  try{link=new URL(src.url);}catch{continue;}
  if(link.protocol!=='https:'||link.username||link.password)continue;
  const source={url:link.href,citation:src.citation};
  const id=createHash('sha256').update(JSON.stringify([VERSION,doc.id,doc.title,doc.content,doc.updatedAt,doc.researchPlan?.verificationContrat?.cle,target,source])).digest('hex');
  return {id,version:VERSION,libelle:'Sortie intégrale au TP'+target,source,target};
 }
 return null;
}
module.exports={exposer};
