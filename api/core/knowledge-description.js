'use strict';

// A strategy is executable configuration, not prose. Never repair truncated
// output or silently replace missing rules with the motor's default rules.
function validerFicheDescription(raw) {
  if (typeof raw !== 'string') throw new Error('Réponse IA non textuelle');
  const texte = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  let f;
  try { f = JSON.parse(texte); } catch { throw new Error('JSON de stratégie invalide'); }
  const invalide = () => { throw new Error('Fiche de stratégie incomplète ou invalide'); };
  if (!f || typeof f !== 'object' || Array.isArray(f)) invalide();
  const nonVide = s => typeof s === 'string' && s.trim().length > 0;
  for (const k of ['titre', 'resume']) if (!nonVide(f[k])) invalide();
  for (const k of ['entree', 'invalidation', 'objectif', 'contexte']) {
    if (!Object.hasOwn(f, k) || (f[k] !== null && !nonVide(f[k]))) invalide();
  }
  if (!Array.isArray(f.regles) || f.regles.some(r => !['R1','R2','R3','R4'].includes(r))) invalide();
  if (!Array.isArray(f.filtres) || f.filtres.some(r => !['volatilite','session','range','structure'].includes(r))) invalide();
  if (![null,'scalping','intraday','swing'].includes(f.style)) invalide();
  if (!Array.isArray(f.timeframes) || f.timeframes.some(t => typeof t !== 'string' || !/^\d+[mhd]$/.test(t))) invalide();
  for (const k of ['concepts','motsCles']) if (!Array.isArray(f[k]) || f[k].some(t => !nonVide(t))) invalide();
  if (f.seuilAlignes != null && (!Number.isInteger(f.seuilAlignes) || f.seuilAlignes < 1)) invalide();
  if (f.seuilForce != null && (!Number.isFinite(f.seuilForce) || f.seuilForce < 0 || f.seuilForce > 1)) invalide();
  return JSON.stringify(f);
}
const crypto=require('node:crypto');
const PRESETS=[
  {
    "texte": "Stratégie Scalping Volatility Deriv en M1/M5. J'attends un épuisement de volatilité et une mèche de balayage sur le dernier swing high ou low. Clôture avec reprise de force dans le sens opposé. Entrée immédiate avec Stop Loss protégé derrière la mèche. Objectif 1 au Point of Control (POC), Objectif 2 sur la borne opposée de la Value Area.",
    "titre": "Scalping Deriv — Sweep et Volume Profile",
    "resume": "Épuisement de volatilité, balayage du dernier swing et reprise opposée à la clôture.",
    "regles": [
      "R1"
    ],
    "filtres": [],
    "style": "scalping",
    "timeframes": [
      "1m",
      "5m"
    ],
    "entree": "Clôture de reprise opposée après balayage, entrée immédiate.",
    "invalidation": "Stop derrière la mèche de balayage.",
    "objectif": "TP1 : Point of Control (POC). TP2 : borne opposée de la Value Area.",
    "contexte": null,
    "concepts": [
      "Sweep",
      "POC",
      "Value Area"
    ],
    "motsCles": [
      "Deriv",
      "Volatility",
      "scalping"
    ],
    "marches": [
      "synthetique"
    ],
    "manquants": [
      "Mesure de l'épuisement de volatilité",
      "Critère chiffré de reprise opposée",
      "Stop derrière la mèche (pas un multiple ATR arbitraire)",
      "POC et Value Area : méthode, fenêtre et source de volume à définir"
    ]
  },
  {
    "texte": "Stratégie Breakout & Confluence Or (XAUUSD) en M15. Je trade exclusivement les sessions de Londres et New York. J'attends une cassure franche de la structure de séance avec confirmation du volume et du delta acheteur/vendeur. Invalidation sous la bougie d'impulsion, TP1 à 1:2 R:R et TP2 en extension.",
    "titre": "Or — Breakout et confluence",
    "resume": "Cassure de structure en session Londres ou New York, avec volume et delta.",
    "regles": [
      "R2"
    ],
    "filtres": [
      "session"
    ],
    "style": null,
    "timeframes": [
      "15m"
    ],
    "entree": "Cassure de la structure de séance confirmée par volume et delta.",
    "invalidation": "Sous la bougie d'impulsion.",
    "objectif": "TP1 : 2R. TP2 : extension non chiffrée.",
    "contexte": "Sessions de Londres et New York uniquement.",
    "concepts": [
      "Breakout",
      "Volume",
      "Delta"
    ],
    "motsCles": [
      "XAUUSD",
      "or",
      "breakout"
    ],
    "marches": [
      "metaux"
    ],
    "manquants": [
      "Seuil de volume et de delta",
      "Règle exacte de cassure et de stop",
      "Définition de l'extension TP2"
    ]
  },
  {
    "texte": "Stratégie Suivi de Tendance Forex Majeur (EURUSD/GBPUSD) en H1/M15. Alignement de tendance sur les unités supérieures H4. Entrée sur repli en zone d'équilibre (Discount pour achat, Premium pour vente) avec confirmation de divergence RSI. Sortie 50% à 1:2 R:R et passage du stop à Break-Even.",
    "titre": "Forex — Repli et divergence RSI",
    "resume": "Suivi de tendance H4 et repli premium/discount sur H1/M15 confirmé par divergence RSI.",
    "regles": [
      "R4"
    ],
    "filtres": [
      "structure"
    ],
    "style": null,
    "timeframes": [
      "1h",
      "15m",
      "4h"
    ],
    "entree": "Repli discount pour achat, premium pour vente, confirmé par divergence RSI et alignement H4.",
    "invalidation": null,
    "objectif": "Sortie de 50 % à 2R puis stop au break-even.",
    "contexte": null,
    "concepts": [
      "Premium",
      "Discount",
      "RSI"
    ],
    "motsCles": [
      "Forex",
      "EURUSD",
      "GBPUSD"
    ],
    "marches": [
      "forex"
    ],
    "manquants": [
      "Règle de divergence RSI et période",
      "Stop initial",
      "Définition des rôles H1/M15/H4",
      "Gestion du solde de position"
    ]
  }
];
const normalize=s=>s.normalize('NFC').trim().replace(/\s+/g,' ');
function preset(texte){
 const p=PRESETS.find(x=>normalize(x.texte)===normalize(texte));
 if(!p)return null;
 const {texte:_,...fiche}=p;
 return {...fiche,seuilAlignes:null,seuilForce:null};
}
function brouillon(texte){
 const first=texte.split(/[\n.!?]/)[0].trim();
 const units=[...new Set([...texte.matchAll(/\b(?:([MHD])(\d+)|(\d+)([mhd]))\b/gi)].map(m=>m[1]?m[2]+m[1].toLowerCase():m[3]+m[4].toLowerCase()).filter(t=>['1m','5m','15m','30m','1h','4h','1d'].includes(t)))];
 return {titre:(first||'Description de stratégie').slice(0,90),resume:'Description conservée intégralement ; extraction NVIDIA non confirmée.',regles:[],filtres:[],style:null,timeframes:units,seuilAlignes:null,seuilForce:null,entree:null,invalidation:null,objectif:null,contexte:null,concepts:[],motsCles:[],marches:[],manquants:['Structuration des conditions d’entrée, invalidation et objectifs à compléter']};
}
async function extraireDescription(texte,analyser){
 const known=preset(texte);
 if(known)return {fiche:known,mode:'modele_local',raison:'Modèle intégré reconnu sans dépendance réseau.'};
 try{
   const raw=await analyser();
   const fiche=JSON.parse(validerFicheDescription(raw));
   return {fiche,mode:'nvidia',raison:'Extraction IA à vérifier ; aucune exécution automatique.'};
 }catch{
   return {fiche:brouillon(texte),mode:'brouillon_local',raison:'NVIDIA indisponible ou réponse invalide ; texte original conservé.'};
 }
}
function identifiant(texte){return 'desc_'+crypto.createHash('sha256').update(normalize(texte)).digest('hex').slice(0,32);}
function peutEnrichir(old,next){
 return old?.ingestion?.mode==='brouillon_local'&&old.ingestion.reviewRequired===true&&old.actif===false&&!old.updatedAt
   &&['nvidia','modele_local'].includes(next?.ingestion?.mode)&&old.ingestion.original===next.ingestion.original;
}
module.exports={validerFicheDescription,preset,brouillon,extraireDescription,identifiant,peutEnrichir,PRESETS};
