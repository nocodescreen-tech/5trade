'use strict';

// Traduction du noyau de la fiche EMA 9/21 + Structure, pour la recherche.
// Le périmètre de marché et l'unité sont choisis par le test, pas par la fiche.
// La largeur de pivot est aussi une hypothèse explicite, jamais une valeur de
// la source. Aucun prix d'exécution, stop chiffré, objectif ou ordre n'est créé.
const {ruleEmaCross}=require('./signals');
const {marketStructure}=require('./structure');
const MIN=60; // Minimum technique du détecteur R9 existant.
const SIDES={bullish:'BUY',bearish:'SELL'};

const validBar=b=>b?.closed===true&&Number.isSafeInteger(b.t)&&b.t>=0&&
  [b.o,b.h,b.l,b.c].every(x=>Number.isFinite(x)&&x>0)&&
  b.l<=Math.min(b.o,b.c)&&b.h>=Math.max(b.o,b.c);
const base={mode:'observation_recherche',publication:false,ordres:false};

function observer(candles,{step,swingsWindow,at,positionDirection=null}={}){
  if(!Number.isSafeInteger(step)||step<=0||!Number.isInteger(swingsWindow)||
     swingsWindow<1||swingsWindow>5||!Number.isSafeInteger(at)||at<0||
     (positionDirection!==null&&positionDirection!=='BUY'&&positionDirection!=='SELL')){
    throw new TypeError('Intervalle, largeur explicite de pivot, date d’observation ou sens du scénario invalides.');
  }
  // Un lot est une suite de bougies effectivement clôturées au moment demandé.
  // Les anciennes lacunes, si présentes, doivent être vérifiées par la source.
  // Sans continuité récente, aucun croisement ni pivot final ne peut être conclu.
  const none=raison=>({...base,statut:'non_evalue',raison,clotureAt:null,structure:null,
    croisement:null,entree:null,invalidation:null});
  if(!Array.isArray(candles)||candles.length<MIN)return none('historique_insuffisant');
  if(!candles.every((bar,i)=>validBar(bar)&&bar.t+step<=at&&
      (i===0||(bar.t>candles[i-1].t&&(bar.t-candles[i-1].t)%step===0)))){
    return none('historique_incoherent_ou_non_cloture');
  }
  const recent=candles.slice(-(2*swingsWindow+2));
  if(recent.some((bar,i)=>i>0&&bar.t-recent[i-1].t!==step))return none('clotures_recentes_discontinues');

  const last=candles.at(-1);
  const st=marketStructure(candles,swingsWindow);
  const structure=st.counts.highs>=2&&st.counts.lows>=2?st.trend:'indeterminee';
  const croisement=ruleEmaCross(candles)?.direction??null;
  const sortie={...base,statut:'evalue',clotureAt:last.t+step,structure,croisement,
    entree:null,invalidation:null,raison:null};
  if(positionDirection){
    const motifs=[];
    if(croisement&&croisement!==positionDirection)motifs.push('croisement_inverse');
    if(structure!=='indeterminee'&&SIDES[structure]!==positionDirection)motifs.push('perte_structure_directionnelle');
    if(motifs.length)sortie.invalidation={motifs};
    else if(structure==='indeterminee')sortie.raison='structure_indeterminee';
    return sortie;
  }
  if(structure==='range'||structure==='indeterminee')sortie.raison=structure==='range'?'range':'structure_indeterminee';
  else if(!croisement)sortie.raison='croisement_absent';
  else if(croisement!==SIDES[structure])sortie.raison='croisement_hors_structure';
  else sortie.entree={direction:croisement};
  return sortie;
}

module.exports={observer,MIN};
