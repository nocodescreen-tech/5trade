'use strict';

/** A signal is not a broker order. UI, scan and delivery use the same evidence gates. */
const { buildDeduplicationKey, validateLevels } = require('./signal-lifecycle');
const { classifier } = require('../market-intelligence/instrument-classifier');

function executionProfile(profile, confluences) {
 const derived=confluences?.['strat:'+profile?.id]?.executionProfile;
 if(!derived||!Array.isArray(derived.regles)||!derived.regles.length)return profile;
 // Only execution fields may override a strategy; provenance and identity remain those of the full fiche.
 const all=new Set(profile.regles||[]);
 if(derived.regles.some(r=>!all.has(r))||(derived.obligatoires||[]).some(r=>!derived.regles.includes(r)))return profile;
 return {...profile,regles:derived.regles,obligatoires:derived.obligatoires,
  seuilForce:derived.seuilForce??profile.seuilForce,seuilRegles:derived.seuilRegles??profile.seuilRegles,
  filtres:derived.filtres??profile.filtres,parametres:derived.parametres??profile.parametres};
}
function activeMatch(instrument,active){
 return !!(instrument?.symbol&&instrument?.provider&&(active||[]).some(x=>x?.actif!==false&&
  String(x.symbol||'').toUpperCase()===String(instrument.symbol).toUpperCase()&&x.provider===instrument.provider));
}
function publication({decision,profile,symbol,provider,tf,at,confluence,context,minRR=1.5,forceMin=0}={}){
 const fail=reason=>({ok:false,reason,ordersEnabled:false});
 if(!symbol||!provider||!tf||!Number.isFinite(at)||at<=0)return fail('Identité ou clôture du signal non vérifiée');
 if(classifier(symbol,{provider}).classe==='synthetique')return fail('Indices synthétiques : recherche et observation uniquement');
 if(!profile?.id||!profile.version||profile.versionEtat!=='validee')return fail('Fiche de stratégie non validée ou version non vérifiée');
 if(context?.ok!==true)return fail('Contexte de marché non vérifié');
 if(confluence?.aligne!==true)return fail('Séquence des unités non confirmée');
 if(decision?.risque?.ok!==true||!['ACHAT','VENTE'].includes(decision?.decision))return fail('Décision ou contrôle de risque non validés');
 const d=decision.decision==='ACHAT'?'BUY':'SELL';
 if(confluence.direction!==d)return fail('Direction de la séquence incompatible');
 const id='strat:'+profile.id;
 const winner=decision.signauxRetenus?.find(s=>s.id===id&&s.source==='strategie'&&s.executable===true);
 if(!winner||decision.signal?.id!==id||winner.diagnosticOnly===true)return fail('Aucune décision rattachée à la fiche retenue');
 if(forceMin>0&&(!Number.isFinite(winner.force)||winner.force<forceMin))return fail('Force sous le seuil déclaré de notification');
 const entry=winner.levels?.entry??winner.entree,stop=winner.levels?.stop??winner.stop;
 const target1=winner.levels?.target1??winner.objectifs?.[0]??null;
 const target2=winner.levels?.target2??winner.objectifs?.[1]??null;
 const target3=winner.levels?.target3??winner.objectifs?.[2]??null;
 const valid=validateLevels({direction:d,entry,stopLoss:stop,tp1:target1,tp2:target2,tp3:target3,minRR});
 if(!valid.ok)return fail(valid.reason);
 const dedupKey=buildDeduplicationKey({instrument:symbol,provider,timeframe:tf,strategyId:profile.id,strategyVersion:profile.version,direction:d,barTimestamp:at});
 return {ok:true,dedupKey,rr:valid.rr,ordersEnabled:false,winner,levels:{entry,stop,target1,target2,target3},direction:d};
}
function advisoryPublication({decision,profile,symbol,provider,tf,at,confluence,context,minRR=1.5,forceMin=0}={}){
 const fail=reason=>({ok:false,reason,ordersEnabled:false,advisory:true});
 if(!symbol||!provider||!tf||!Number.isFinite(at)||at<=0)return fail('Identité ou clôture du signal non vérifiée');
 if(!['ACHAT','VENTE'].includes(decision?.decision))return fail('Aucune direction ACHAT/VENTE établie');
 const d=decision.decision==='ACHAT'?'BUY':'SELL';
 if(confluence?.direction&&['BUY','SELL'].includes(confluence.direction)&&confluence.direction!==d)return fail('Direction de la séquence incompatible');
 const id=profile?.id?'strat:'+profile.id:null;
 const winner=(id&&decision.signauxRetenus?.find(s=>s.id===id))||decision.signal||decision.signauxRetenus?.[0];
 if(!winner)return fail('Aucun signal rattaché à la décision');
 if(forceMin>0&&Number.isFinite(winner.force)&&winner.force<forceMin)return fail('Force sous le seuil déclaré de notification');
 const entry=winner.levels?.entry??winner.entree,stop=winner.levels?.stop??winner.stop;
 const target1=winner.levels?.target1??winner.objectifs?.[0]??null;
 const target2=winner.levels?.target2??winner.objectifs?.[1]??null;
 const target3=winner.levels?.target3??winner.objectifs?.[2]??null;
 const valid=validateLevels({direction:d,entry,stopLoss:stop,tp1:target1,tp2:target2,tp3:target3,minRR});
 if(!valid.ok)return fail(valid.reason);
 const dedupKey=buildDeduplicationKey({instrument:symbol,provider,timeframe:tf,strategyId:profile?.id||'advisory',strategyVersion:profile?.version||'0.0.0-obs',direction:d,barTimestamp:at});
 return {
  ok:true,advisory:true,qualificationState:profile?.versionEtat||'draft',
  contextVerified:context?.ok===true,confluenceAligned:confluence?.aligne===true,
  dedupKey,rr:valid.rr,ordersEnabled:false,winner,
  levels:{entry,stop,target1,target2,target3},direction:d
 };
}
// The Journal follows TP1/TP2; TP3 remains visible in the publication record.
function planJournal(resultat){
 if(resultat?.ok!==true)return null;
 const {entry,stop,target1,target2}=resultat.levels;
 return {...resultat.winner,sens:resultat.direction==='BUY'?'long':'short',
   entree:Number(entry),stop:Number(stop),
   objectifs:[target1,target2].filter(x=>x!=null).map(Number),rr:resultat.rr};
}
module.exports={executionProfile,activeMatch,publication,advisoryPublication,planJournal};
