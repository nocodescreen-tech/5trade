'use strict';
// Search only technique names, never the user's prose, labels, links or credentials.
const FAMILLES=[
 {id:'ema-9-21',re:/\b(?:ema\s*9\s*(?:et|\/|x|&)\s*(?:ema\s*)?21|ema\s*21\s*(?:et|\/|x|&)\s*(?:ema\s*)?9)\b/i,query:'EMA crossover close confirmation timeframe'},
 {id:'support-resistance',re:/\bsupports?\b.{0,15}\br[ée]sistances?\b/i,query:'support resistance price levels breakout retest technical analysis'},
 {id:'supply-demand',re:/\bsupply\s*(?:&|and|et|\/)\s*demand\b|\boffre\s*(?:&|and|et|\/)\s*demande\b/i,query:'supply demand zones technical analysis price structure'},
 {id:'structure',re:/\b(?:order block|fvg|choch|smc|ict|liquidity sweep)\b/i,query:'market structure swing highs lows futures stop validation'},
 {id:'donchian',re:/\bdonchian\b/i,query:'Donchian channels breakout price timeframe'},
 {id:'bollinger',re:/\bbollinger\b/i,query:'Bollinger bands reentry bar close'},
 {id:'rsi',re:/\brsi\b/i,query:'RSI indicator trend oscillator close'},
];
const DOMAINS=new Set(['www.tradingview.com','tradingview.com','www.cmegroup.com','cmegroup.com','www.investor.gov','investor.gov']);
const EXEMPLES={ema:'https://www.tradingview.com/pine-script-docs/concepts/bar-states/'};
const cache=new Map();
const compact=(v,n)=>String(v||'').replace(/\s+/g,' ').trim().slice(0,n);
function extraireUnites(texte){
  const a=[...String(texte).matchAll(/\b(?:([mhd])\s*(1|2|4|5|8|15|30)|(?:1|2|4|5|8|15|30)\s*(?:m|min(?:utes?)?|h|heures?|d|jours?))\b/gi)];
  const map=require('./timeframes').TIMEFRAMES;
  return [...new Set(a.map(m=>{
    const n=m[0].match(/\d+/)?.[0], raw=m[0].replace(/\d|\s/g,'').toLowerCase();
    return n+(raw.startsWith('heure')?'h':raw.startsWith('jour')?'d':raw[0]);
  }).filter(t=>map.includes(t)))];
}
function normaliserSources(hits,famille){
  const seen=new Set();
  return (Array.isArray(hits)?hits:[]).flatMap(x=>{
    try{
      const u=new URL(x.url);
      if(u.protocol!=='https:'||u.username||u.password||!DOMAINS.has(u.hostname)||!x.title)return [];
      if(famille==='ema-9-21'&&(!['tradingview.com','www.tradingview.com'].includes(u.hostname)||!/^\/pine-script-docs\//.test(u.pathname)))return [];
      u.hash='';u.search='';
      if(seen.has(u.href))return [];
      seen.add(u.href);
      return [{titre:compact(x.title,100),url:u.href,extrait:compact(x.snippet,220)}];
    }catch{return [];}
  }).slice(0,3);
}
async function pistes(texte, chercher, {delaiMs=4000,now=Date.now}={}){
  const famille=FAMILLES.find(f=>f.re.test(texte))||{id:'autre',query:'trading strategy closed candles timeframes validation transaction costs'};
  const tNow=now();
  let pending=cache.get(famille.id);
  if(!pending||pending.expire<=tNow){
    let timer;
    const p=Promise.race([
      Promise.resolve().then(()=>chercher(famille.query+(famille.id==='ema-9-21'?' site:tradingview.com/pine-script-docs':' site:tradingview.com'),5)).then(hits=>normaliserSources(hits,famille.id)).catch(()=>[]),
      new Promise(resolve=>{timer=setTimeout(()=>resolve([]),delaiMs);})
    ]).finally(()=>clearTimeout(timer));
    pending={value:p,expire:tNow+5*60000};
    cache.set(famille.id,pending);
  }
  const sources=await pending.value;
  const unites=extraireUnites(texte);
  // Options de test, pas un choix extrait du brief ni une promesse de performance.
  const options=famille.id==='ema-9-21'&&!unites.length?['15m','5m','1h']:[];
  return {famille:famille.id,sources,etatRecherche:sources.length?'resultats_reperes':'aucune_source_trouvee',
    referencesMethodologiques:famille.id==='ema-9-21'?[{titre:'TradingView · clôture confirmée',url:EXEMPLES.ema}]:[],
    unitesExplicites:unites,unitesProposees:options,
    configTest:famille.id==='ema-9-21'?{strategie:'ema-9-21',unite:unites.length===1?unites[0]:options[0]||null,
      comparaison:options.slice(1),marche:'à choisir parmi les instruments actifs',confirmation:'clôture de la bougie',
      criteres:['séparer réglage et validation chronologiquement','inclure spread, frais et glissement','comparer les unités sans modifier la fenêtre de validation'],
      publication:false}:null};
}
function textePistes(r){
  const titre=r.etatRecherche==='resultats_reperes'?'Sources web repérées (pas une validation de rentabilité) : ':'Recherche web : aucune source exploitable retournée.';
  const sources=r.sources.map(x=>x.titre+' — '+x.url).join(' ; ');
  const refs=r.referencesMethodologiques.map(x=>x.titre+' — '+x.url).join(' ; ');
  const hypotheses=r.unitesProposees.length?'Hypothèse de test, non fournie dans le texte : '+r.unitesProposees.join(' puis ')+'. Aucune unité universellement optimale.':'';
  return [titre+sources,refs?'Référence technique : '+refs:'',hypotheses,
    r.configTest?'Quant Lab : choisir le croisement EMA 9/21, un instrument actif et garder la confirmation à la clôture. Comparer avec frais et spread. Aucune alerte ne part du brouillon.':''].filter(Boolean).join(' ');
}
// La file conserve les résultats sept jours. Applique la politique actuelle à
// l’affichage d’un aperçu ancien, sans relancer l’IA ni réécrire le brouillon.
function filtrerApercu(resultat){
  if(resultat?.enregistree!==false)return resultat;
  function filtrerFiche(ligne){
    const ancien=ligne?.strategy?.researchPlan;
    if(ancien?.famille!=='ema-9-21')return ligne;
    const sources=normaliserSources((Array.isArray(ancien.sources)?ancien.sources:[]).map(s=>({
      url:s?.url,title:s?.titre,snippet:s?.extrait
    })),ancien.famille);
    const recherche={...ancien,sources,etatRecherche:sources.length?'resultats_reperes':'aucune_source_trouvee',
      referencesMethodologiques:[{titre:'TradingView · clôture confirmée',url:EXEMPLES.ema}]};
    const notesRecherche=[textePistes(recherche),require('./written-strategy-completion').notes(recherche.completion)].filter(Boolean).join(' ');
    const fiche={...ligne.fiche,recherche,notesRecherche};
    const strategie={...ligne.strategy,researchPlan:recherche,sourceAnalysis:fiche};
    const anciennesNotes=ligne.fiche?.notesRecherche;
    if(typeof anciennesNotes==='string'&&anciennesNotes&&typeof strategie.content==='string'){
      strategie.content=strategie.content.replace(anciennesNotes,()=>notesRecherche);
    }
    return {...ligne,fiche,strategy:strategie};
  }
  return {...filtrerFiche(resultat),
    ...(Array.isArray(resultat.fiches)?{fiches:resultat.fiches.map(filtrerFiche)}:{})};
}
module.exports={pistes,extraireUnites,normaliserSources,textePistes,filtrerApercu};
