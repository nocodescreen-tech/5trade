'use strict';

// Repair only the two known specialist import formats, and only from the
// unmodified original declaration. AI summaries and web snippets are not proof.
const FAMILY = [
 {id:'sr-retest',title:/^s\s*\/\s*r retest indices synthétiques deriv$/iu,
  markets:/^Volatility 10, 25, 50, 75, 100, leurs variantes 1s, Step Index et Range Break\.?$/i},
 {id:'supply-demand',title:/^supply\s*\/\s*demand deriv indices h4\s*[-–—]\s*m5$/iu,
  markets:/^Volatility 10, 25, 50, 75, 100, 150, 250 et leurs variantes disponibles, Boom, Crash et Jump Index\.?$/i}
];
function famille(doc){
 if(require('../engine/supply-demand-mtf-v1').matchesFamily(doc))return 'supply-demand-mtf-v1';
 if(!doc||(doc.type&&doc.type!=='strategy'))return null;
 return FAMILY.find(x=>x.title.test(String(doc.title||'').trim()))?.id||null;
}
function decrire(doc){
 if(!doc||doc.source!=='decrite'||(doc.type&&doc.type!=='strategy')||doc.rechercherSurTexteEdite)return null;
 const f=FAMILY.find(x=>x.id===famille(doc));
 if(!f)return null;
 const parts=String(doc.content||'').split(/^--- description d'origine ---\s*$/im);
 if(parts.length!==2)return null;
 const original=parts[1];
 const lines=original.split(/\r?\n/).map(x=>x.trim());
 const declarations=lines.filter(x=>/^Marchés\s*:/i.test(x));
 if(declarations.length!==1||!lines.some(x=>/indices synthétiques Deriv\.?$/i.test(x)))return null;
 const instruments=declarations[0].replace(/^Marchés\s*:\s*/i,'').replace(/\s+/g,' ');
 if(!f.markets.test(instruments))return null;
 return {famille:f.id,marche:'synthetique:deriv',instruments,preuve:declarations[0],
  provenance:'description d’origine',qualificationExacte:false};
}
function corriger(doc,now=()=>new Date().toISOString()){
 const source=decrire(doc);
 if(!source)return {strategy:doc,changed:false,addedFields:[]};
 // Leave non-legacy selections alone, including explicit exclusions and
 // mixtures of market families. Never convert a manual override to a scope.
 const old=[doc.supportedMarkets,doc.marches];
 const updateable=old.every(a=>a==null||Array.isArray(a)&&(a.length===0||a.length===1&&['indices','synthetique','synthetique:deriv'].includes(a[0])));
 if(!updateable||doc.marchesSource==='manual'||doc.marketScopeCorrection)return {strategy:doc,changed:false,addedFields:[]};
 const at=now();
 return {strategy:{...doc,supportedMarkets:[source.marche],marches:[source.marche],
   marketScopeCorrection:{...source,previous:{supportedMarkets:doc.supportedMarkets??null,marches:doc.marches??null,marchesSource:doc.marchesSource??null},at},
   marchesSource:'description-originale',updatedAt:at},changed:true,addedFields:['marches','marketScopeCorrection']};
}
module.exports={famille,decrire,corriger};
