'use strict';

// These are stage functions, not strategies. They never add a rule to a
// profile: the strategy owns any evidence that can authorize its trigger.
const Structure = require('../engine/structure');
const { OperatorRegistry } = require('../engine/operator-registry');
const SUBSETS = {
  // A setup declares location/reaction (sweep, break in a breakout strategy,
  // zone, extension-to-mean). A later check may also require displacement.
  setup: ['R1', 'R2', 'R3', 'R8', 'R9'],
  confirmation: ['R1', 'R2', 'R3', 'R7', 'R8', 'R9'],
  refinement: ['R1', 'R2', 'R3', 'R7', 'R8', 'R9']
};
const unique = xs => [...new Set(xs)];
const sides = {bullish:'BUY',bearish:'SELL'};
const directional = new Set(Object.values(sides));
const within = (v,lo,hi)=>Number.isFinite(v)&&v>=lo&&v<=hi;

function closedOhlc(bars) {
  return Array.isArray(bars) && bars.length >= 20 && bars.every((b,i)=>b?.closed===true
    && [b.t,b.o,b.h,b.l,b.c].every(Number.isFinite)
    && b.l>0 && b.h>=Math.max(b.o,b.c) && b.l<=Math.min(b.o,b.c)
    && (i===0 || b.t>bars[i-1].t));
}
function stageProfile(profile,role) {
  const declared=Array.isArray(profile.regles)?profile.regles:[];
  const spec=profile.roleStages?.[role];
  if(spec!==undefined && (!spec||typeof spec!=='object'||Array.isArray(spec)||(!Array.isArray(spec.regles)&&!Array.isArray(spec.operators))||
    (spec.obligatoires!==undefined&&!Array.isArray(spec.obligatoires))))return null;
  const operators=unique(spec?.operators??(Array.isArray(profile.operators)?profile.operators:[]));
  if(!spec&&role==='execution')return (declared.length||operators.length)?{...profile,operators}:null;
  const regles=unique(spec?.regles??declared.filter(x=>SUBSETS[role]?.includes(x)));
  if((!regles.length&&!operators.length)||regles.some(r=>!declared.includes(r)))return null;
  const globales=Array.isArray(profile.obligatoires)?profile.obligatoires:[];
  const obligatoires=unique([...(spec?.obligatoires??[]),...globales.filter(r=>regles.includes(r))]);
  if(obligatoires.some(r=>!regles.includes(r)))return null;
  // Keep the profile's force gate. Only the dedicated smaller stage has its
  // own evidence count; an override must be explicit, checked, and bounded.
  const seuilForce=spec?.seuilForce??profile.seuilForce;
  const seuilRegles=spec?.seuilRegles??(role==='execution'?regles.length:Math.max(1,obligatoires.length));
  if((seuilForce!==undefined&&!within(seuilForce,0,1))||
      (seuilRegles!==undefined&&(!Number.isInteger(seuilRegles)||!within(seuilRegles,Math.max(1,obligatoires.length),regles.length))))return null;
  return {...profile,regles,obligatoires,seuilRegles,seuilForce};
}

function verifierAllocation(profile,roles) {
  if(!profile.roleStages)return null;
  const requiredStages=['setup','confirmation','execution'].filter(x=>roles[x]?.length);
  const profiles=requiredStages.map(role=>stageProfile(profile,role));
  if(profiles.some(p=>!p))return 'Déclaration de règles incohérente pour une étape requise.';
  const rules=new Set(profiles.flatMap(p=>p.obligatoires??[]));
  const ignored=(profile.obligatoires??[]).filter(r=>!rules.has(r));
  return ignored.length?'Règles obligatoires non couvertes par les étapes requises : '+ignored.join(', '):null;
}

function contextStage(bars,profile,role) {
  const mode=role==='surveillance'?'trend':(profile.roleStages?.context?.mode??'trend');
  const window=Number.isInteger(profile.parametres?.swingsWindow)?profile.parametres.swingsWindow:2;
  if(!within(window,1,5)||!['trend','range','reversal'].includes(mode))
    return {direction:'NEUTRE',status:'refuse',raison:'Politique de lecture de contexte non implémentée.'};
  const st=Structure.marketStructure(bars,window), trend=st.trend, recent=st.recent??[];
  const high=st.lastSwingHigh,low=st.lastSwingLow;
  const proof=recent.map(x=>({type:'pivot-confirme',level:x.label,price:x.price,candleAt:x.t}));
  if(mode==='reversal'){
    const event=st.event;
    if(event?.type!=='CHoCH'||!sides[event.direction]||!Number.isFinite(event.level))
      return {direction:'NEUTRE',trend,status:'surveiller',raison:'Aucun CHoCH de contexte confirmé sur cette clôture.',preuves:proof};
    return {direction:sides[event.direction],trend,status:'contexte',support:true,
      raison:'CHoCH de contexte confirmé à la clôture (biais, pas entrée).',
      preuves:[{type:'CHoCH',price:event.level,candleAt:event.confirmedAt,pivotAt:event.pivotAt},...proof]};
  }
  if(mode==='range'){
    const known=trend==='range'&&st.counts.highs>=2&&st.counts.lows>=2&&high?.price>low?.price&&!st.event
      &&bars.at(-1).c>=low.price&&bars.at(-1).c<=high.price;
    return {direction:'NEUTRE',trend,status:known?'contexte':'surveiller',
      contexteNeutre:known,
      raison:known?'Contexte range vérifié ; il ne vote pas une direction.':'Range non démontré par les pivots et la clôture.',
      preuves:known?[{type:'bornes-range',low:low.price,high:high.price},...proof]:proof};
  }
  const direction=sides[trend]??'NEUTRE';
  const contradiction=!!(st.event&&sides[st.event.direction]&&sides[st.event.direction]!==direction);
  const known=directional.has(direction)&&!contradiction;
  return {direction:known?direction:'NEUTRE',trend,status:known?'contexte':'surveiller',support:known,
    raison:known?'Biais par sommets et creux confirmés (aucun ordre sur cette unité).'
      :contradiction?'Cassure opposée ou structure indécise : biais en attente.':'Deux sommets et deux creux concordants non observés.',
    preuves:proof};
}

function ouvrirEtape({bars,tf,role,profile,symbol,provider,at,closeAt,precedents=[],signals}) {
  const meta={symbol,provider,timeframe:tf};
  const common={pipelineRole:role,candleAt:bars?.at(-1)?.t??null,candleCloseAt:closeAt??null};
  if(!closedOhlc(bars)||!Number.isFinite(closeAt)||!(closeAt<=at))
    return {...common,direction:'NEUTRE',status:'refuse',raison:'Bougies clôturées valides non disponibles.'};
  if(role==='contexte'||role==='surveillance')return {...contextStage(bars,profile,role),...common};
  const p=stageProfile(profile,role);
  if(!p||(typeof signals?.detect!=='function'&&!(Array.isArray(p.operators)&&p.operators.length)))
    return {...common,direction:'NEUTRE',status:'refuse',raison:'Aucune règle de stratégie implémentée pour cette étape.'};
  const antecedents=precedents.filter(x=>x.role!=='surveillance'&&x.role!=='refinement');
  const upstreamBull=antecedents.find(x=>directional.has(x.direction))?.direction;
  const upstreamOpDir=upstreamBull==='BUY'?'BULLISH':(upstreamBull==='SELL'?'BEARISH':null);
  if(Array.isArray(p.operators)&&p.operators.length&&!p.regles.length){
    const reg=new OperatorRegistry();
    const matched=[];
    for(const opId of p.operators){
      const op=reg.get(opId);
      if(!op)continue;
      const res=op.evaluate(bars,{direction:upstreamOpDir});
      if(res?.matched){
        const dir=res.direction==='BULLISH'?'BUY':(res.direction==='BEARISH'?'SELL':'NEUTRE');
        matched.push({opId:op.id,dir,res,description:op.description});
      }
    }
    const dirCounts={BUY:0,SELL:0};
    for(const m of matched){if(m.dir==='BUY'||m.dir==='SELL')dirCounts[m.dir]++;}
    const votedDir=dirCounts.BUY>dirCounts.SELL?'BUY':(dirCounts.SELL>dirCounts.BUY?'SELL':'NEUTRE');
    const sign=directional.has(votedDir);
    const preuves=matched.filter(m=>m.dir===votedDir||!sign).map(m=>({
      type:'operator',operator:m.opId,id:`${m.opId}:${m.res.t||bars.at(-1).t}`,
      price:Number.isFinite(m.res.level)?m.res.level:(m.res.zone?.eq??null),
      zone:m.res.zone?{...m.res.zone,tf,role,operator:m.opId}:null,
      source:m.opId,raison:m.description
    }));
    const oppositions=antecedents.filter(x=>directional.has(x.direction)&&x.direction!==votedDir);
    const upstreamMissing=antecedents.filter(x=>!x.support&&!x.contexteNeutre);
    const status=sign&&preuves.length>0&&oppositions.length===0&&upstreamMissing.length===0?'confirme':sign?'surveiller':'surveiller';
    const raison=oppositions.length?'Direction opposée au plan de '+oppositions.map(x=>x.tf).join(', ')+'.'
      :upstreamMissing.length?'Étape amont non établie : '+upstreamMissing.map(x=>x.tf).join(', ')+'.'
      :sign?`Opérateur(s) ${matched.map(m=>m.opId).join(', ')} confirmé(s) sur ${tf}.`
      :`En attente de déclenchement (${p.operators.join(', ')}) sur ${tf}.`;
    return {
      ...common,direction:sign?votedDir:'NEUTRE',trend:sign?(votedDir==='BUY'?'bullish':'bearish'):'range',
      status,support:status==='confirme',confirmations:preuves.length,raison,preuves,
      regles:[],operators:p.operators,zones:preuves.map(x=>x.zone).filter(Boolean)
    };
  }
  const v=signals.detect(bars,meta,{...p,strict:true});
  if(!v||typeof v!=='object')return {...common,direction:'NEUTRE',status:'refuse',raison:'Détecteur sans verdict exploitable.'};
  // Proof must come from observed rule output, not a label, vote count, or
  // upstream direction used to fabricate an entry.
  const sign=directional.has(v.direction),reglesOK=Array.isArray(v.rules)?v.rules.filter(r=>p.regles.includes(r.rule)&&r.direction===v.direction&&r.preuve):[];
  const preuves=reglesOK.map(r=>({type:'regle',rule:r.rule,id:r.preuve,
    price:Number.isFinite(r.level)?r.level:null,source:r.source??null,raison:r.detail??null}));
  const oppositions=antecedents.filter(x=>directional.has(x.direction)&&x.direction!==v.direction);
  const upstreamMissing=antecedents.filter(x=>!x.support&&!x.contexteNeutre);
  const necessary=Math.max(1,p.seuilRegles??1);
  const enough=new Set(preuves.map(x=>x.id)).size>=necessary&&preuves.some(x=>x.rule!=='R4');
  const status=sign&&v.status==='confirme'&&enough&&!v.contradiction?.franche&&oppositions.length===0&&upstreamMissing.length===0?'confirme':sign?'surveiller':(v.status==='refuse'?'refuse':'surveiller');
  const raison=oppositions.length?'Direction opposée au plan de '+oppositions.map(x=>x.tf).join(', ')+'.'
    :upstreamMissing.length?'Étape amont non établie : '+upstreamMissing.map(x=>x.tf).join(', ')+'.'
    :!enough?(!preuves.some(x=>x.rule!=='R4')?'Aucun événement de déclenchement observé ; une position dans le range ne suffit pas.':'Preuves distinctes insuffisantes pour cette étape ('+new Set(preuves.map(x=>x.id)).size+'/'+necessary+').')
    :v.missing?.[0]??v.summary??'Conditions de cette étape évaluées.';
  const lv=v.levels, geo=lv&&[lv.entry,lv.stop,lv.target1].every(x=>Number.isFinite(x)&&x>0)&&
    (v.direction==='BUY'?lv.stop<lv.entry&&lv.target1>lv.entry:lv.stop>lv.entry&&lv.target1<lv.entry);
  return {
    ...common,direction:sign?v.direction:'NEUTRE',trend:v.trend,status,support:status==='confirme',
    confirmations:v.confirmations,raison,preuves,regles:p.regles,
    ...(role==='refinement'&&status==='confirme'&&geo?{niveauxIndicatifs:{entry:lv.entry,stop:lv.stop,target1:lv.target1}}:{}),
    ...(role==='execution'&&p!==profile?{executionProfile:{regles:p.regles,obligatoires:p.obligatoires,seuilRegles:p.seuilRegles,seuilForce:p.seuilForce}}:{})
  };
}

module.exports={ouvrirEtape,stageProfile,closedOhlc,verifierAllocation};
