'use strict';
const {test,after}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const sandbox=fs.mkdtempSync(path.join(os.tmpdir(),'ema-decision-journal-'));
process.env.JOURNAL_SIGNAUX_FICHIER=path.join(sandbox,'journal.json');
process.env.FRAIS_FICHIER=path.join(sandbox,'frais.json');
const Policy=require('../engine/signal-policy');
const M=require('../strategy-engine/monitoring-profile');
const S=require('../engine/signals');
const D=require('../engine/DecisionEngine');
const J=require('../engine/journal-signaux');
const draft=require('../../docs/research/ema-9-21-deriv-eurusd-m15.json');
const step=900000,start=Date.UTC(2026,11,10,8);
const market={symbol:'frxEURUSD',timeframe:'15m',provider:'deriv',classe:'forex'};
const bars=Array.from({length:120},(_,i)=>{
 const c=i===119?1.106:1.1;
 return {closed:true,t:start+i*step,o:1.1,c,h:c+.0002,l:1.0998};
});
const atClose=bars.at(-1).t+step;
after(()=>fs.rmSync(sandbox,{recursive:true,force:true}));
test('a true R9 cross still does not publish a research version or enter the isolated journal',()=>{
 const profile=M.profilDeclare({...draft,actif:true},S.profilDepuisStrategie);
 assert.equal(S.ruleEmaCross(bars).direction,'BUY');
 assert.equal(M.compatible(profile,market).ok,true);
 const decision=D.decider(bars,market,{profils:[profile],strategieStricte:true,ignorerPreferences:true,contexteMarche:{ok:false,refus:['Frais précis non vérifiés dans le bac à sable']}});
 assert.equal(decision.decision,'NO_TRADE');
 const result=Policy.publication({decision,profile:{...profile,versionEtat:'testee'},symbol:market.symbol,provider:market.provider,tf:market.timeframe,at:atClose,confluence:{aligne:true,direction:'BUY'},context:{ok:true}});
 assert.equal(result.ok,false);
 assert.equal(result.ordersEnabled,false);
 assert.deepEqual(J.lister(),[]);
});
test('a synthetic positive decision fixture reaches only a versioned, deduplicated research observation',()=>{
 const profile={id:'fixture-only',version:'1.0.0',versionEtat:'validee'};
 const winner={id:'strat:'+profile.id,source:'strategie',sens:'long',executable:true,entree:1.1,stop:1.09,objectifs:[1.12,1.13]};
 const verdict=Policy.publication({decision:{decision:'ACHAT',risque:{ok:true},signal:winner,signauxRetenus:[winner]},
    profile,symbol:market.symbol,provider:market.provider,tf:market.timeframe,at:atClose,
    confluence:{aligne:true,direction:'BUY'},context:{ok:true}});
 assert.equal(verdict.ok,true);
 assert.equal(verdict.ordersEnabled,false);
 assert.match(verdict.dedupKey,/:fixture-only:1\.0\.0:BUY:/);
 const meta={symbol:market.symbol,provider:market.provider,timeframe:market.timeframe,at:bars.at(-1).t};
 const rows=[{...verdict.winner,strategieVersion:profile.version}];
 assert.equal(J.enregistrer(rows,meta,{ignorerRisque:true}).ajoutes,1);
 assert.equal(J.enregistrer(rows,meta,{ignorerRisque:true}).ajoutes,0);
 const [row]=J.lister();
 assert.equal(row.strategyVersion,profile.version);
 assert.equal(row.provider,'deriv');
 assert.equal(row.timeframe,'15m');
 assert.equal(row.ordresExecutes,false);
 assert.equal(row.modeObservation,'simulation_ohlc');
});
