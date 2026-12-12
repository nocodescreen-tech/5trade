'use strict';
const Sessions=require('../temporal/sessions');
const { classifier }=require('../market-intelligence/instrument-classifier');

function fermetureHebdomadaireAttendue(symbol,now){
  if(!['forex','metaux'].includes(classifier(symbol).classe))return false;
  const s=Sessions.statutMarche(symbol,now);
  return s.weekend===true&&s.statut==='ferme';
}

function suivre(portee){
  const cibles=[];
  return {
    cible(){
      const line={tentatives:0,evaluations:0,fermee:false,incident:false,dernierAt:null};
      cibles.push(line);
      return {
        tentee(){line.tentatives++;},
        fermee(){line.fermee=true;},
        evaluee(at){line.evaluations++;line.dernierAt=at;},
        incident(){line.incident=true;}
      };
    },
    resultat(){
      return {portee:{...portee,ciblesDuLot:cibles.length,
        tentatives:cibles.filter(c=>c.tentatives>0).length,
        ciblesEvaluees:cibles.filter(c=>c.evaluations>0).length,
        evaluations:cibles.reduce((n,c)=>n+c.evaluations,0),
        fermeturesAttendues:cibles.filter(c=>c.fermee).length,
        ciblesNonEvaluees:cibles.filter(c=>!c.fermee&&(!c.evaluations||c.incident)).length},
        derniereEvaluation:Math.max(0,...cibles.map(c=>c.dernierAt||0))||null};
    }
  };
}

function statut(loop,age,maxAge){
  const p=loop.portee;
  let state='observed',error=loop.erreur||loop.raison||null;
  if(age===null)state='not_checked';
  else if(age>maxAge)state='stale';
  else if(error)state='degraded';
  else if(p?.ciblesDuLot&&p.fermeturesAttendues===p.ciblesDuLot)state='market_closed';
  else if(!p?.ciblesEvaluees){state='degraded';error='Aucune cible évaluée';}
  else if(p.ciblesNonEvaluees){state='degraded';error='Certaines cibles n’ont pas pu être évaluées complètement';}
  return {state,error,lastRun:loop.fin,lastSuccessfulEvaluation:loop.derniereEvaluation||null,
    coverage:p||null,busy:loop.enCours};
}

module.exports={fermetureHebdomadaireAttendue,suivre,statut};
