'use strict';
(function(global){
  const norm=t=>String(t||'').toLowerCase().replace(/\s+/g,' ').trim();
  const articleKey=a=>String(a.sourceId||a.source||'')+'|'+norm(a.titre)+'|'+(Number.isFinite(a.date)?a.date:'');
  const sides={ACHAT:1,VENTE:-1,NEUTRE:0};
  function pairParts(symbol){
    const sym=String(symbol||'').replace(/^(?:frx|cry)/i,'').replace('/','').toUpperCase();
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
  // These mentions only decide what to read first, never infer direction or
  // turn a missing article into a neutral bias.
  const terms={
    XAU:/\b(?:gold|bullion|spot gold)\b|\bonce d[’']or\b/,
    XAG:/\b(?:silver|spot silver)\b/,
    USD:/\b(?:usd|u\.?s\.? dollar|us dollar|greenback|federal reserve|fomc|fed|powell)\b/,
    EUR:/\b(?:eur|euro|ecb|bce|european central bank)\b/,
    GBP:/\b(?:gbp|sterling|bank of england|boe|british pound|pound sterling)\b/,
    JPY:/\b(?:jpy|yen|bank of japan|boj)\b/,
    CHF:/\b(?:chf|swiss franc|swiss national bank|snb)\b/,
    CAD:/\b(?:cad|canadian dollar|bank of canada|boc|loonie)\b/,
    AUD:/\b(?:aud|australian dollar|reserve bank of australia|rba|aussie dollar)\b/,
    NZD:/\b(?:nzd|new zealand dollar|reserve bank of new zealand|rbnz)\b/,
    BTC:/\b(?:btc|bitcoin)\b/,ETH:/\b(?:eth|ethereum)\b/
  };
  function lotPourPaire(articles,pair,dejaAnalyse=()=>false){
    const [base,quote]=pairParts(pair);
    if(!base||!quote||base===quote||!terms[base]||!terms[quote])return [];
    const direct=new RegExp('(?:^|[^a-z])(?:'+base+'[ /-]?'+quote+'|'+quote+'[ /-]?'+base+')(?:[^a-z]|$)','i');
    const score=a=>{
      const t=norm(a.titre)+' '+norm(a.resume);
      if(direct.test(t))return 3;
      return Number(terms[base].test(t))+Number(terms[quote].test(t));
    };
    return (Array.isArray(articles)?articles:[]).filter(a=>typeof a?.titre==='string'&&!dejaAnalyse(a))
      .map(a=>({a,n:score(a)})).filter(x=>x.n>0)
      .sort((x,y)=>y.n-x.n).slice(0,6).map(x=>x.a);
  }
  const out={articleKey,pairParts,projection,lotPourPaire};
  if(typeof module!=='undefined'&&module.exports)module.exports=out;
  global.NewsBias=out;
})(typeof window!=='undefined'?window:globalThis);
