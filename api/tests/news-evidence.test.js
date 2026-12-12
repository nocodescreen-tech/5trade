'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const News=require('../delivery/news-impact');
const Bias=require('../../frontend/src/pages/news-bias');
const source={titre:'La Fed indique que les taux pourraient baisser',resume:'Le calendrier est encore incertain.',sourceId:'test-source',date:1800000000000};
const verdict={preuve:'les taux pourraient baisser',faits:'La Fed évoque une possibilité, pas une décision.',canal:'taux',horizon:'plusieurs_seances',limites:'Si les statistiques font remonter les anticipations de taux.',expositions:[
  {actif:'usd',sens:'vente',raison:'Des taux plus bas réduiraient le soutien au dollar.'},
  {actif:'XAU',sens:'ACHAT',raison:'Un coût d’opportunité plus faible pourrait soutenir l’or.'}
]};
test('la preuve doit être textuelle et les expositions sont spécifiques',()=>{
  const v=News.normaliser(verdict,source);
  assert.equal(v.expositions.length,2);
  assert.equal(Bias.projection(v,'frxXAUUSD').sens,'ACHAT');
  assert.equal(Bias.projection(v,'USD/JPY').sens,null);
  assert.equal(Bias.projection(v,'USD/XAU').sens,'VENTE');
  assert.equal(News.normaliser({...verdict,preuve:'la Fed a déjà baissé de 50 points de base'},source),null);
  const contrad=News.normaliser({...verdict,expositions:[...verdict.expositions,{actif:'USD',sens:'ACHAT',raison:'Une justification opposée incompatible.'}]},source);
  assert.equal(Bias.projection(contrad,'XAU/USD').sens,null);
});
test('la route peut résoudre uniquement les textes provenant de la source',()=>{
  const copie={...source,resume:'Un résumé inventé',source:'Affichage différent'};
  assert.deepEqual(News.resolverArticles([copie], [source]),[source]);
  assert.deepEqual(News.resolverArticles([{...source,date:source.date+1}], [source]),[]);
  assert.equal(News.articleKey(source),Bias.articleKey(source));
  assert.notEqual(News.articleKey({...source,sourceId:'autre'}),Bias.articleKey(source));
});
