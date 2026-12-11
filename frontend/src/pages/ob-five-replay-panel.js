'use strict';

// One research-only form shared by Quant Lab and Centre des signaux.
(function(global) {
  const displayTime=value=>{
    const d=new Date(value??NaN);
    return Number.isFinite(d.getTime())?new Intl.DateTimeFormat('fr-CD',{dateStyle:'short',timeStyle:'short',timeZone:'Africa/Kinshasa'}).format(d)+' · Kinshasa':'Non disponible';
  };
  const value=v=>v===null||v===undefined||v===''?'—':v;
  function replayChart(e,row){
    const bars=(row.bougies||[]).filter(b=>[b.t,b.o,b.h,b.l,b.c].every(Number.isFinite)).slice(-20);
    if(!bars.length)return e('p',{className:'research-muted'},'Pas de bougies clôturées à afficher pour ce cas.');
    const zone=row.zone||row.preuve?.zone;
    const hi=Math.max(...bars.map(b=>b.h),zone?.high??-Infinity),lo=Math.min(...bars.map(b=>b.l),zone?.low??Infinity);
    const py=n=>104-88*(n-lo)/(hi-lo||1), step=290/bars.length;
    const color=(b)=>b.c>=b.o?'#31b99c':'#ee7780';
    return e('figure',{style:{margin:'8px 0',maxWidth:540}},
      e('svg',{viewBox:'0 0 330 112',width:'100%',height:'auto',role:'img',
        'aria-label':'Bougies '+row.tf+' clôturées au moment de la décision'},
        zone&&Number.isFinite(zone.low)&&Number.isFinite(zone.high)&&e('rect',{x:14,y:py(zone.high),width:290,
          height:Math.max(2,py(zone.low)-py(zone.high)),fill:'#6095ff',opacity:.22}),
        ...bars.map((b,i)=>{const x=14+(i+.5)*step,w=Math.max(3,step*.57),last=i===bars.length-1;
          return e('g',{key:b.t},
            e('title',null,displayTime(b.t)+' · O '+b.o+' · H '+b.h+' · B '+b.l+' · C '+b.c),
            last&&e('rect',{x:x-step/2,y:10,width:step,height:97,fill:'#efb952',opacity:.16}),
            e('line',{x1:x,x2:x,y1:py(b.h),y2:py(b.l),stroke:color(b),strokeWidth:1.45}),
            e('rect',{x:x-w/2,y:Math.min(py(b.o),py(b.c)),width:w,height:Math.max(1.3,Math.abs(py(b.o)-py(b.c))),fill:color(b)}));
        })),
      e('figcaption',{className:'research-muted'},row.tf+' · '+bars.length+' bougies avant ou à la décision'+(zone?' · zone bleue : '+zone.low+'–'+zone.high:'')));
  }
  function replayExplanation(e,d){
    if(!d)return null;
    const labels={donnees:'Données',H4:'Biais H4',H1:'Zone H1',M15:'Confirmation M15',M5:'Entrée M5',liquidite:'Liquidité et ratio',risque:'Contrôle du risque'};
    const zones=d.auditH1;
    return e('div',{style:{marginTop:14}},
      e('h4',null,'Pourquoi le moteur a dit non'),
      e('p',{className:'research-muted'},d.bougiesEvaluees+' bougies M5 évaluées · '+d.admissiblesAvantSimulation+
        ' admissibles avant la simulation · '+d.bougiesIgnorees+' bougies ignorées. Le diagnostic compte le premier blocage de chaque bougie à '+d.ratioDiagnostic+'R, pas un nombre de trades.'),
      ...(d.etapes||[]).map(x=>e('details',{key:x.etape},
        e('summary',null,(labels[x.etape]||x.etape)+' : '+x.nombre),
        ...(x.exemples||[]).map(row=>e('div',{key:row.at+':'+row.raison,style:{marginBottom:14}},
          e('p',null,displayTime(row.at)+' · '+row.raison),
          row.preuve&&e('p',null,'Zone '+row.preuve.direction+' · '+row.preuve.note+'/5 · '+
            (row.preuve.etat==='fresh'?'fraîche':row.preuve.etat==='mitigated'?'déjà testée':row.preuve.etat==='invalidated'?'invalidée':'fraîcheur indéterminée')),
          row.preuve?.criteres?.length>0&&e('ul',null,...row.preuve.criteres.map(c=>e('li',{key:c.label},(c.ok?'Vérifié : ':'Non établi : ')+c.label))),
          row.tf==='M15'&&row.preuve&&e('p',null,row.preuve.structureM15?
            'Dernière bougie M15 vérifiée : '+row.preuve.structureM15.type+' '+(row.preuve.structureM15.direction==='bullish'?'haussier':'baissier')+'.':
            'Aucune cassure sur la dernière bougie M15 vérifiée par la règle actuelle.'),
          Number.isFinite(row.preuve?.ema20)&&e('p',null,'EMA 20 : '+row.preuve.ema20.toFixed(2)+' · EMA 50 : '+row.preuve.ema50.toFixed(2)),
          Number.isFinite(row.preuve?.objectifMinimal)&&e('p',null,'Objectif requis : '+row.preuve.objectifMinimal.toFixed(2)+' · liquidité : '+value(row.preuve.liquidite)),
          replayChart(e,row))))),
      zones&&e('details',{open:zones.nbSortiesRefusees>0||undefined},
        e('summary',null,'Cassures H1 sans sortie complète : '+zones.nbSortiesRefusees),
        e('p',{className:'research-muted'},'Contrôle séparé des cassures H1 dans la fenêtre récente : ces cas ne s’ajoutent pas au compteur M5.'),
        ...(zones.exemples||[]).map(row=>e('div',{key:row.at,style:{marginBottom:14}},
          e('p',null,displayTime(row.at)+' · '+row.structure.type+' '+row.direction+' · '+row.raison),
          e('p',null,(row.direction==='haussier'?'Plus haut des bas : ':'Plus bas des hauts : ')+row.meilleurExtreme+
            ' · devait être strictement '+(row.direction==='haussier'?'au-dessus de ':'au-dessous de ')+row.bordRequis+'.'),
          replayChart(e,row)))));
  }
  function ObFiveReplayPanel({api,symbol,provider}) {
    const {useState,useEffect,useRef,createElement:e}=global.React;
    const [cost,setCost]=useState(''),[buffer,setBuffer]=useState(''),[replaySource,setReplaySource]=useState('direct');
    const [replay,setReplay]=useState(null),[replayError,setReplayError]=useState(''),[replayLoading,setReplayLoading]=useState(false);
    const replayId=useRef(0);
    useEffect(()=>()=>{replayId.current++;},[]);
    const replayOb=async ev=>{
      ev.preventDefault();
      if(replayLoading||!symbol||!provider||cost===''||buffer==='')return;
      const id=++replayId.current;setReplayLoading(true);setReplayError('');setReplay(null);
      const p=new URLSearchParams({symbol,provider,coutPrix:cost,bufferStop:buffer,source:replaySource});
      try{const data=await api('/market/ob-five-stars/replay?'+p);
        const body=await data.json().catch(()=>null);
        if(!data.ok||!body||body.success!==true)throw Error(body?.error||'Rejeu indisponible.');
        if(body.symbol!==symbol||body.provider!==provider||body.source!==replaySource)
          throw Error('La réponse ne correspond pas à l’instrument et à la source demandés.');if(id===replayId.current)setReplay(body);}
      catch(ex){if(id===replayId.current)setReplayError(ex.message||'Rejeu indisponible');}
      finally{if(id===replayId.current)setReplayLoading(false);}
    };
    const table=(headers,rows,empty)=>rows.length?e('div',{className:'research-table-wrap',style:{maxWidth:'100%',overflowX:'auto'}},e('table',{className:'research-table'},
      e('thead',null,e('tr',null,...headers.map(x=>e('th',{key:x,scope:'col'},x)))),
      e('tbody',null,...rows.map((row,i)=>e('tr',{key:i},...row.map((x,j)=>e('td',{key:j},value(x))))))))
      :e('p',{className:'research-muted'},empty);
    return e('section',{className:'panel',style:{padding:16,minWidth:0},'aria-label':'Rejeu OB 5 étoiles'},
        e('h3',null,'Rejeu OB 5 étoiles · simulation'),
        e('p',null,symbol&&provider?symbol+' · '+provider:'Choisis un instrument et son fournisseur.'),
        e('p',{className:'research-muted'},'Le rejeu utilise le moteur OB 5★ intégré. Il ne teste pas ta fiche importée, ne l’active pas et ne publie aucun signal. Ce n’est pas un Walk-forward.'),
        e('p',{className:'research-muted'},'H4 → H1 → M15 → M5 · EMA 20/50 sur M5 · risque simulé 0,5 %. Compare 2R, 3R et 4R avec ou sans breakeven à 1R, sur l’historique du fournisseur sélectionné.'),
        e('p',{className:'research-muted'},'Coût aller-retour et marge du stop : hypothèses à saisir en unités de prix. Le rejeu ne mesure pas les frais, le spread ni le slippage.'),
        e('form',{onSubmit:replayOb,style:{display:'flex',gap:10,flexWrap:'wrap',alignItems:'end'}},
          e('label',null,'Source du rejeu',e('select',{className:'fld',disabled:replayLoading,value:replaySource,onChange:ev=>{setReplaySource(ev.target.value);setReplay(null);setReplayError('');}},
            e('option',{value:'archive'},'Archives vérifiées'),e('option',{value:'direct'},'Historique récent du fournisseur'))),
          e('label',null,'Coût aller-retour (prix)',e('input',{className:'fld',type:'number',min:0,step:'any',value:cost,disabled:replayLoading,required:true,onChange:ev=>{setCost(ev.target.value);setReplay(null);}})),
          e('label',null,'Marge du stop (prix)',e('input',{className:'fld',type:'number',min:'0.00000001',step:'any',value:buffer,disabled:replayLoading,required:true,onChange:ev=>{setBuffer(ev.target.value);setReplay(null);}})),
          e('button',{type:'submit',className:'btn ghost sm',disabled:replayLoading||!symbol||!provider},replayLoading?'Rejeu en cours…':'Comparer en simulation')),
        replayError&&e('p',{role:'alert',className:'research-error'},replayError),
        replay&&e('div',{role:'status'},
          e('p',null,replay.raison||(replay.resultats?.length&&replay.resultats.every(x=>x.cas===0)
            ?'Aucun setup sur cette fenêtre. L’espérance n’est pas calculable.'
            :'Les issues ambiguës ne comptent pas comme des gains.')),
          replay.coverage&&e('p',null,(replay.source==='direct'?'Bougies du fournisseur : ':'Bougies archivées : ')+Object.entries(replay.coverage).map(([k,v])=>k+' : '+v.count).join(' · ')),
          replay.coverage?.M5?.count>0&&e('p',null,'Ouvertures M5 de '+displayTime(replay.coverage.M5.from)+' à '+displayTime(replay.coverage.M5.to)),
          replayExplanation(e,replay.diagnostic),
          table(['Ratio','Breakeven','Cas','Résolus','Ambigus','Espérance nette'],
            (replay.resultats||[]).map(x=>[x.ratio+'R',x.breakeven?'1R':'Non',x.cas,x.resolues,x.ambigues,
              Number.isFinite(x.esperanceR)?x.esperanceR.toFixed(2)+'R':null]),'Échantillon non disponible.')));
  }
  global.ObFiveReplayPanel=ObFiveReplayPanel;
})(typeof window !== 'undefined' ? window : globalThis);
