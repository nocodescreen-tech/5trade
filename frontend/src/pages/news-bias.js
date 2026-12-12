'use strict';
(function(global){
  const norm=t=>String(t||'').toLowerCase().replace(/\s+/g,' ').trim();
  const articleKey=a=>String(a.sourceId||a.source||'')+'|'+norm(a.titre)+'|'+(Number.isFinite(a.date)?a.date:'');
  const sides={ACHAT:1,VENTE:-1,NEUTRE:0};
  function pairParts(symbol){
    const sym=String(symbol||'').replace(/^frx/i,'').replace('/','').toUpperCase();
    if(/^[A-Z]{6}$/.test(sym))return [sym.slice(0,3),sym.slice(3)];
    return [];
  }
  function projection(impact,pair){
    const [base,quote]=pairParts(pair);
    if(!base||!quote||base===quote)return {sens:null,etat:'paire indisponible'};
    const x=impact?.expositions?.find(a=>a.actif===base);
    const y=impact?.expositions?.find(a=>a.actif===quote);
    if(!x||!y)return {sens:null,etat:x||y?'un seul côté documenté':'aucun biais établi pour cette paire'};
    const a=sides[x.sens],b=sides[y.sens];
    if(a===undefined||b===undefined)return {sens:null,etat:'lecture non vérifiée'};
    if(a===b&&a!==0)return {sens:null,etat:'pressions concurrentes, écart non déterminé'};
    return {sens:a>b?'ACHAT':a<b?'VENTE':'NEUTRE',etat:'lecture indicative, non exécutable'};
  }
  const out={articleKey,pairParts,projection};
  if(typeof module!=='undefined'&&module.exports)module.exports=out;
  global.NewsBias=out;
})(typeof window!=='undefined'?window:globalThis);
