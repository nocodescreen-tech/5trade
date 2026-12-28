'use strict';

const SR=require('../engine/sr-retest-research');
const SD=require('../engine/supply-demand-walk-forward');
const V1=require('../engine/supply-demand-mtf-v1');

const families=[
 {id:'supply-demand',title:V1.matchesFamily.bind(null),engine:{correspond:V1.matches},settingsVersion:V1.ID,missing:[
  'Interprétation V1.0 de recherche versionnée ; hypothèses de fraîcheur, de départ et de coût à valider séparément.',
 ]},
 {
  id:'sr-retest',title:/^s\s*\/\s*r retest indices synthétiques deriv$/iu,engine:SR,
  settingsVersion:SR.PREFS.id,
  missing:[
   'Définition exécutable du pivot, espacement des réactions et délais M15/M5 à confirmer pour les deux scénarios.',
   'Choix zone ou pivot significatif pour placer le stop ; allocations TP1/TP2 et règle de repli si le TP3 optionnel est indisponible.',
   'Périmètre exact à déclarer dans la fiche : Volatility Deriv couvertes par le rejeu ; Step Index et Range Break non couverts.'
  ]
 },
 {
  id:'supply-demand',title:/^supply\s*\/\s*demand deriv indices h4\s*[-–—]\s*m5$/i,engine:SD,
  settingsVersion:SD.AUTOMATIQUE.id,
  missing:[
   'Les seuils exacts de taille de base, de rejet M15 et de pivot doivent être confirmés.',
   'Déclenchement M5 à la clôture ou après retest à spécifier par scénario, avec délai et tolérance si le retest est requis.',
   'Allocations TP1/TP2 à déclarer ; TP2 reste principal. TP3 optionnel : si une part lui est attribuée, préciser le repli lorsqu’il est inaccessible.'
  ]
 }
];

function famille(doc){
 if(!doc?.id||(doc.type&&doc.type!=='strategy'))return null;
 const title=String(doc.title||'').trim().replace(/\s+/g,' ');
 return families.find(f=>typeof f.title==='function'?f.title(doc):f.title.test(title))||null;
}
const empreinte=doc=>SD.hash([doc.id,doc.title,doc.content]);
function decrire(doc){
 const f=famille(doc);
 if(!f)return null;
 const rechercheDisponible=f.engine.correspond(doc);
 const manque=[...f.missing,
  'Moteur spécialiste : parité du contrat versionné entre rejeu et surveillance non démontrée.'];
 if(!rechercheDisponible)manque.unshift('Fiche inactive ou texte source insuffisant pour reconnaître le préréglage de recherche.');
 return {mode:'variante_recherche',famille:f.id,rechercheDisponible,qualificationExacte:false,publicationAutorisee:false,ordresAutorises:false,
  ficheSha256:empreinte(doc),preparationVersion:f.settingsVersion,endpoint:rechercheDisponible?'/backtest/walk-forward/'+f.id:null,
  manquantsExact:manque};
}

function choix(doc,replay,exact){
 const liaison=decrire(doc);
 if(!liaison)return {id:doc.id,titre:doc.title||doc.id,eligible:exact.ok,motif:exact.motif,...(exact.suggestedTriggerTf?{suggestedTriggerTf:exact.suggestedTriggerTf}:{}),blocages:exact.blocages||[],conditionsNonImplementees:exact.profil?.nonImplementees||[],reviewBlockers:doc.knowledgeReview?.blocages||[]};
 return replay?{...replay,liaison}:{id:doc.id,titre:doc.title||doc.id,eligible:false,motif:liaison.manquantsExact[0],liaison};
}
module.exports={decrire,choix,empreinte};
