(function(global){
  'use strict';
  global.SupplyDemandResearchPanel=function({api,symbol,provider}){
    const {createElement:e,useState}=global.React;
    const [params,setParams]=useState({pivot:'',baseAtrMax:'',rejetMecheRatio:'',atrStopUT:'',modeEntree:'',seuilRetestAtr:'',delaiRetestM5:''});
    const [busy,setBusy]=useState(false),[data,setData]=useState(null),[error,setError]=useState('');
    const update=(k,v)=>{setParams(p=>({...p,[k]:v}));setData(null);setError('');};
    const field=(k,label,choices)=>e('label',{key:k,style:{display:'grid',gap:4}},label,choices
      ?e('select',{className:'inp',value:params[k],onChange:ev=>update(k,ev.target.value)},
        e('option',{value:''},'Choisir'),...choices.map(x=>e('option',{key:x,value:x},x)))
      :e('input',{className:'inp',value:params[k],inputMode:'decimal',onChange:ev=>update(k,ev.target.value)}));
    const run=async ev=>{
      ev.preventDefault();setBusy(true);setError('');setData(null);
      try{
        const q=new URLSearchParams({...params,symbol,provider});
        const r=await api('/market/supply-demand/research?'+q.toString());const d=await r.json();
        if(!r.ok||!d.success)throw Error(d.error||'Diagnostic indisponible');
        setData(d);
      }catch(err){setError(err.message);}finally{setBusy(false);}
    };
    return e('section',{className:'panel',style:{padding:16,marginTop:12}},
      e('h3',null,'Supply/Demand · diagnostic H4 → H1 → M15 → M5'),
      e('p',{className:'research-muted'},'Lecture sur indices synthétiques Deriv actifs, pas une qualification. Les paramètres laissés ouverts dans la fiche doivent être choisis pour ce diagnostic. Aucun ordre ni publication.'),
      e('form',{onSubmit:run,style:{display:'grid',gap:8,gridTemplateColumns:'repeat(auto-fit,minmax(170px,1fr))'}},
        field('pivot','Bougies de chaque côté du pivot'),
        field('baseAtrMax','Taille maximale de base (ATR)'),
        field('rejetMecheRatio','Ratio mèche/corps du rejet'),
        field('atrStopUT','Unité ATR du stop',['H4','H1','M15','M5']),
        field('modeEntree','Déclenchement',['cloture','retest']),
        params.modeEntree==='retest'&&field('seuilRetestAtr','Tolérance du retest (ATR)'),
        params.modeEntree==='retest'&&field('delaiRetestM5','Délai maximal (bougies M5)'),
        e('button',{className:'btn ghost',type:'submit',disabled:busy||provider!=='deriv'||!symbol||
          !params.pivot||!params.baseAtrMax||!params.rejetMecheRatio||!params.atrStopUT||!params.modeEntree||
          (params.modeEntree==='retest'&&(!params.seuilRetestAtr||!params.delaiRetestM5))},busy?'Analyse…':'Examiner les règles Supply/Demand')),
      error&&e('p',{role:'alert',className:'research-error'},error),
      data&&e('p',{role:'status'},data.raison||'Diagnostic terminé.',
        data.candidat&&' Zone '+data.candidat.zone.type+' · confirmation '+data.candidat.confirmation.type+'.')
    );
  };
})(globalThis);
