'use strict';

const steps={'5m':300000,'15m':900000};
const scopes={ema:['frxEURUSD','15m'],fractal:['R_75','5m'],ob5:['R_75','5m']};
const key=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();

function uniqueTitle(profiles,title) {
  const matches=(Array.isArray(profiles)?profiles:[]).filter(p=>p?.monitoringEnabled!==false&&
    (!p?.etatBibliotheque||['active','active_a_verifier'].includes(p.etatBibliotheque))&&typeof p?.id==='string'&&p.id&&key(p.titre)===title);
  // A new fiche with the same title must never inherit another fiche's reading.
  return matches.length===1?matches[0]:null;
}

function summarize(diagnostics,research,instruments,at) {
  if(research?.mode!=='observation_recherche'||research.publication!==false||research.ordres!==false||
      !Number.isSafeInteger(at))return null;
  const selected=Array.isArray(diagnostics)?diagnostics:[];
  const reads=[['ema',research.piloteImporte],
    ...(Array.isArray(research.pilotesSynthetiques)?research.pilotesSynthetiques.map(p=>[p?.diagnostic,p]):[])];
  const fiches=selected.map(profile=>{
    const own=reads.filter(([,r])=>r?.id===profile.id);
    const [kind,r]=own.length===1?own[0]:[];
    const [symbol,tf]=Object.hasOwn(scopes,kind)?scopes[kind]:[];
    const scoped=r?.id&&r?.mode==='hypothese_recherche'&&r.publication===false&&r.ordres===false&&
      r.symbole===symbol&&r.tf===tf&&r.provider==='deriv'&&instruments.some(x=>x?.actif!==false&&
        x?.symbol===symbol&&x.provider==='deriv');
    const time=scoped&&Number.isSafeInteger(r.observeAt)&&Number.isSafeInteger(r.clotureAt)&&
      r.clotureAt>0&&r.clotureAt<=r.observeAt&&r.observeAt<=at&&r.observeAt-r.clotureAt<steps[tf]&&
      at-r.clotureAt<steps[tf];
    const observation=!scoped?null:{kind,symbol,provider:'deriv',tf,at:r.clotureAt,vu:r.observeAt,
      etat:r.statut!=='evalue'?'non_evalue':time?'evalue':'ancien',
      raison:typeof r.raison==='string'?r.raison.slice(0,300):''};
    return {id:profile.id,titre:profile.titre,classement:profile.executable===true,
      publication:false,observation,manquants:profile.manquants};
  });
  return {demandees:fiches.length,admissiblesClassement:fiches.filter(x=>x.classement).length,
    suiviesSurClotures:fiches.filter(x=>x.observation?.etat==='evalue').length,publication:false,ordres:false,fiches};
}
module.exports={summarize,uniqueTitle};
