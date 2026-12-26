'use strict';

// Étage DATA QUALITY : une série trouée ou figée ne produit pas un signal, elle
// produit une illusion de signal. C'est le MÊME module que la surveillance.
const Qualite = require('../data-engine/quality');
const { radarSessionQuality } = require('../data-engine/radar-session-quality');
const Moteurs = require('../moteurs');
// SIGNAL NORMALIZER : une ligne de scan est rendue aussi dans la forme commune.
const Contrat = require('../engine/contrat');
const Regime = require('../market-intelligence/regime-detector');
const Frais = require('../core/frais');
const Monitoring = require('../strategy-engine/monitoring-profile');
const {createDiagnostics}=require('./scanner-health');
const Research = require('../engine/strategies-research');
const EmaRadarPilote = require('./ema-structure-radar-pilot');
const SyntheticRadar = require('./synthetic-imported-radar');
const History = require('../data-engine/research-candles');
const UNITS_RESEARCH = new Set(['5m','15m','1h','4h']);

/**
 * Deux niveaux de lecture du marché — à ne pas confondre.
 *
 *  1. SCAN COMPLET (ce module) : tous les symboles, silencieux. Aucune
 *     notification, aucun dédoublonnage : on regarde, on classe, on garde le
 *     résultat à disposition de l'écran. C'est là qu'on inspecte l'univers entier.
 *
 *  2. SURVEILLANCE (delivery/alerts) : liste courte et explicite de marchés,
 *     avec cooldown et anti-doublon, seule autorisée à envoyer un email ou un
 *     push. On n'alerte que sur ce qu'on a choisi de suivre.
 *
 * Mélanger les deux, c'est envoyer quarante notifications par jour : le
 * destinataire coupe les alertes et le système perd toute valeur.
 */

const INTERVALLE_MIN = 15;     // fréquence du scan silencieux
const BOUGIES = 300;           // même fenêtre que la surveillance
const MIN_BOUGIES = 20;        // en dessous, pas d'évaluation honnête
// Plafond de stratégies par scan : au-delà, mieux vaut découper la demande que
// faire durer un cycle pendant lequel les données changent sous les pieds.
const MAX_STRATEGIES = 8;
const Policy=require('../engine/signal-policy');

const MODES_SCAN = {
  EXPLORATION: 'exploration',
  SURVEILLANCE: 'surveillance',
  TRADING_AUTORISE: 'trading_autorise'
};

const STATUTS_SIGNAL = {
  WAITING: 'WAITING',
  CONFIRMED: 'CONFIRMED',
  REJECTED: 'REJECTED',
  ACTIVE: 'ACTIVE',
  TP1: 'TP1',
  TP2: 'TP2',
  SL: 'SL',
  EXPIRED: 'EXPIRED'
};

const etat = {
  demarre: false,
  dernier: null,               // { at, tf, marches, signaux, dureeMs }
  timer: null,
  erreurs: [],
  diagnosticsScan: null,
  automatique: null,
  generation: 0
};

/**
 * Parcourt TOUS les symboles connus et rend les verdicts, sans rien envoyer.
 * @param {{market:object, signals:object, tf?:string, intervalleMin?:number, mode?:string, symbolesAutorises?:Array}} deps
 */
/**
 * Unités à parcourir pour un symbole : l'unité de travail du scan, PLUS celles
 * sous lesquelles le marché est surveillé. Fonction pure → testable seule.
 */
function unitesPour(symbole, tf, tfsPour, TF_MS) {
  const brut = typeof tfsPour === 'function' ? (tfsPour(symbole) || []) : [];
  const sup = (Array.isArray(brut) ? brut : [brut]).filter(u => u && (!TF_MS || TF_MS[u]));
  return [...new Set([tf, ...sup])];
}

function unitesScan({symbole,provider,tf,tfsPour,profils,TF_MS,autoriserParDefaut}){
 const O=require('../strategy-engine/orchestrateur-tf');
 const canon=x=>O.tfCanonique(x);
 const valid=x=>x&&(!TF_MS||Object.hasOwn(TF_MS,x));
 const configured=typeof tfsPour==='function'?(tfsPour(symbole,provider)||[]):[];
 const values=Array.isArray(configured)?configured:[configured];
 const configuredFrames=values.map(canon).filter(valid);
 const {classe}=require('../market-intelligence/instrument-classifier').classifier(symbole,{provider});
 const {marcheCompatible}=require('../strategy-engine/strategy-contract');
 const applicable=(profils||[]).filter(p=>marcheCompatible(p.marches||[],{classe,symbol:symbole,provider}));
 const frames=applicable.flatMap(p=>O.rolesDe({timeframes:p.timeframesDeclares??p.timeframes}).execution).map(canon).filter(valid);
 return [...new Set([...configuredFrames,...frames,...(!configuredFrames.length&&!frames.length&&autoriserParDefaut&&valid(canon(tf))?[canon(tf)]:[])])];
}

async function scanComplet({ market, signals, tf = '15m', intervalleMin = INTERVALLE_MIN, strategies = null, tfsPour = null, mode = MODES_SCAN.EXPLORATION, symbolesAutorises = null, observer = null, calendar = null, confluencesLive = null, decisionEngine = null, loadPatternState = null, radarSessionMode = process.env.RADAR_DERIV_EURUSD_SESSION ?? '1', radarDerivSessionMode = process.env.RADAR_DERIV_FX_METALS_SESSION ?? '1', radarRecherche = false, clock = Date.now } = {}) {
  if (!market || !signals) throw new Error('scan complet : market et signals sont requis');
  const debut = Date.now();
  const diagnostics=createDiagnostics(),add=diagnostics.add;
  const recherche = radarRecherche && mode !== MODES_SCAN.EXPLORATION
    ? {mode:'observation_recherche', publication:false, ordres:false, lectures:[], refus:[]} : null;
  let symboles = market.listSymbols() || [];

  // An explicit empty selection is not permission to scan the default market.
  if (mode === MODES_SCAN.TRADING_AUTORISE || mode === MODES_SCAN.SURVEILLANCE) {
    const bruts = typeof symbolesAutorises === 'function' ? symbolesAutorises() : symbolesAutorises;
    const cibles = (bruts == null ? require('../core/instruments-actifs').obtenirActifs() : bruts);
    if (!Array.isArray(cibles)) throw new Error('Sélection de marchés invalide');
    const autorises = cibles.filter(s=>s && s.actif !== false);
    symboles = symboles.filter(s => autorises.some(a =>
      String(a.symbol || a).toUpperCase() === String(s.symbol || s).toUpperCase()
      && (!a.provider || a.provider === s.provider)));
    if (!symboles.length) {
      add('configuration','AUCUN_INSTRUMENT','Aucun instrument actif : scan automatique suspendu');
      const resultat = {at:new Date(clock()).toISOString(),tf,tfs:[],strategies:[],marches:0,signaux:0,resultats:[],erreurs:diagnostics.errors,diagnosticsScan:diagnostics.summary(),dureeMs:Date.now()-debut,mode,...(recherche?{recherche}:{})};
      etat.dernier = resultat;
      etat.erreurs = resultat.erreurs;etat.diagnosticsScan=resultat.diagnosticsScan;
      return resultat;
    }
  }
  const signaux = [];

  // PROFILS À ÉVALUER : zéro (repérage générique), une, ou plusieurs stratégies.
  // Les bougies sont chargées UNE fois par (marché, unité) puis chaque stratégie
  // tourne dessus : multiplier les stratégies ne multiplie pas le réseau.
  // `strategies` peut être une fonction : la configuration de surveillance change
  // en cours de route, et un scan périodique doit relire les stratégies à jour.
  // Une sélection explicite (même vide, invalide ou entièrement désactivée)
  // ne constitue jamais une autorisation de remplacer les règles originales.
  const selectionExplicite = strategies != null;
  const liste = (typeof strategies === 'function') ? await strategies() : strategies;
  if (selectionExplicite && !Array.isArray(liste)) add('configuration','SELECTION_INVALIDE','Sélection de stratégies invalide : aucune évaluation générique');
  const demandees = (Array.isArray(liste) && liste.length) ? liste.filter(p=>p&&p.monitoringEnabled!==false&&(p.actif!==false||p.monitoringEnabled===true)) : [];
  const diagnosticsStrategies=demandees.map(p=>({id:p.id,titre:p.titre||p.id,monitoringEnabled:true,executable:Monitoring.executable(p),publicationAutorisee:false,qualificationParMarche:p.qualifiedMonitoringScopes||[],etat:Monitoring.executable(p)?'admissible_au_scan':'diagnostic_contrat',manquants:p.manquants||[],raison:p.motif||null}));
  if (mode!==MODES_SCAN.SURVEILLANCE && demandees.length > MAX_STRATEGIES) {
    add('configuration','LIMITE_STRATEGIES',`${demandees.length} stratégies demandées : ${MAX_STRATEGIES} évaluées au maximum`);
  }
  const profils = (mode===MODES_SCAN.SURVEILLANCE?demandees:demandees.slice(0,MAX_STRATEGIES)).filter(Monitoring.executable);
  if (demandees.length && !profils.length) add('configuration','PROFILS_NON_EXECUTABLES','Aucun profil demandé exécutable');
  if (selectionExplicite && !demandees.length) add('configuration','SELECTION_VIDE','Aucune stratégie active sélectionnée : aucune évaluation générique');
  const patternState=typeof loadPatternState==='function'?await loadPatternState():undefined;
  const optionsDe = p => (p ? {
    profils: [p], strategieStricte: true, strict: true,
    filtres: p.filtres || [],
    regles: p.regles,
    obligatoires: p.obligatoires || [],
    seuilForce: p.seuilForce,
    seuilRegles: p.seuilRegles,
    parametres: p.parametres,
    strategie: { id: p.id, titre: p.titre }
  } : {});
  const passes = profils.length
    ? profils.map(p => ({ profil: p, options: optionsDe(p) }))
    : (selectionExplicite ? [] : [{ profil: null, options: {} }]);

  // Unités de temps d'un symbole : l'unité de travail du scan, PLUS celles sous
  // lesquelles il est surveillé. Sans cela, les deux parcours pouvaient juger le
  // même marché sur deux unités différentes et se contredire sans que personne
  // ne le voie. Le coût reste borné : une ou deux unités par marché.
  const unitesVues = new Set();
  const couverture = Object.create(null);
  const profilsDemandes = demandees.length;
  const profilsAdmissibles = profils.length;
  for (const s of symboles) {
    // `s.provider` n'est pas un symbole : le prendre comme tel demandait des
    // bougies pour « deriv » et l'instrument disparaissait du scan en silence.
    const symbole = (s && s.symbol) || (typeof s === 'string' ? s : null);
    if (!symbole) { add('erreur','INSTRUMENT_INVALIDE',`entrée de scan sans symbole : ${JSON.stringify(s)}`); continue; }
    const provider = (s && s.provider) || undefined;
    const unites=mode===MODES_SCAN.SURVEILLANCE?unitesScan({symbole,provider,tf,tfsPour,profils,TF_MS:market.TF_MS,autoriserParDefaut:!demandees.length}):unitesPour(symbole,tf,tfsPour,market.TF_MS);
    if(!unites.length){add('configuration','AUCUNE_UNITE_COMPATIBLE',symbole+' : aucune unité d’exécution compatible',{symbol:symbole,provider});continue;}
    for (const unite of unites) {
      unitesVues.add(unite);
      const scope={symbol:symbole,provider,tf:unite};
      const bilan = couverture[unite] ??= { demandes: 0, cotationsValides: 0, evaluations: 0 };
      bilan.demandes++;
      try {
        const r = await market.getCandles(symbole, unite, BOUGIES, provider);
        if (r.offline === true || r.source === 'cache') { add('non_fiable','HISTORIQUE_HORS_LIGNE',symbole+' '+unite+' : historique hors ligne, signal non évalué',scope); continue; }
        if((calendar&&mode!==MODES_SCAN.EXPLORATION&&!r.provider)||(provider&&r.provider&&r.provider!==provider)){add('non_fiable','FOURNISSEUR_INCOMPATIBLE',symbole+' '+unite+' : fournisseur incompatible',scope);continue;}
        const now = clock();
        const closes = (r.candles || []).filter(c => c.closed === true && Number.isFinite(c.t) && (!market.TF_MS?.[unite] || c.t + market.TF_MS[unite] <= now));
        const qualityOptions={timeframe:unite,maintenant:now,
          // H4/D1 stay measured from the last completed candle.
          ageDepuisCloture:Qualite.TF_MS[unite]>=4*3600000};
        const baseline=Qualite.analyser(r.candles||[],qualityOptions);
        const {quality:q,details:session,closedSession,closedSessionEvidence,proof} = await radarSessionQuality({
          baseline,qualityOptions,market,symbol:symbole,requestedProvider:provider,feed:r,tf:unite,closes,now,clock,broaderMode:radarDerivSessionMode,mode:mode===MODES_SCAN.SURVEILLANCE?radarSessionMode:undefined
        });
        if(session){
          (bilan.sessionsDeriv??={})[symbole]=session;
          // Keep the pre-existing EUR/USD contract for diagnostics consumers.
          if(symbole==='frxEURUSD')bilan.sessionsEURUSD=session;
        }
        if(closedSessionEvidence)(bilan.fermeturesActuellesDeriv??={})[symbole]=closedSessionEvidence;
        if (!q.ok) {
          const cause=q.problemes.filter(p => p.gravite === 'critique').map(p => p.detail).join(', ');
          add(closedSession?'fermeture_confirmee':'non_fiable',closedSession?'MARCHE_FERME_ATTESTE':'QUALITE_CRITIQUE',closedSession
            ? `${symbole} ${unite} : marché fermé selon les horaires Deriv — cotation non utilisée (${cause})`
            : `${symbole} ${unite} : données non fiables — ${cause}`,closedSessionEvidence?{...scope,calendar:closedSessionEvidence}:scope);
          continue;
        }
        if (closes.length < MIN_BOUGIES) {
          add('non_fiable','BOUGIES_INSUFFISANTES',`${symbole} ${unite} : ${closes.length} bougie(s)`,scope);
          continue;
        }
        bilan.cotationsValides++;
        // Couloir séparé : aucune réinjection dans resultats, le classement ou
        // l'observateur papier. Réutilise exactement le lot de bougies du Radar.
        if(recherche && UNITS_RESEARCH.has(unite)){
          const cible={symbole,provider,tf:unite};
          try {
            if(!provider||r.provider!==provider||r.offline||!Array.isArray(r.candles)||
             r.candles.length>BOUGIES||r.candles.some(b=>b?.provider&&b.provider!==provider))
              throw Error('Origine des bougies non vérifiée.');
            const step=market.TF_MS?.[unite];
            const {candles}=History.prepare(r.candles,{provider,step,now});
            const lecture=Research.observer(candles,{step,now});
            recherche.lectures.push({...cible,observeAt:now,clotureAt:lecture.clotureAt,empreinte:lecture.empreinte,methodes:lecture.lectures});
          } catch(e){
            recherche.refus.push({...cible,raison:e.message});
          }
        }
        // ── MOTEUR DE LA CLASSE ─────────────────────────────────────────
        // Le scan appliquait la même grille à tous les instruments. Ici, la
        // classe de l'instrument choisit son moteur. Quand la classe a un
        // moteur dédié, il peut REFUSER la lecture (produit à sauts, série
        // autocorrélée…) : dans ce cas aucun signal n'est publié, et la raison
        // est écrite. Quand elle n'en a pas, la ligne le dit au lieu de laisser
        // croire à une analyse spécialisée.
        const { classifier } = require('../market-intelligence/instrument-classifier');
        const classe = classifier(symbole, { provider }).classe;
        const moteur = Moteurs.pour(classe);
        // Paramètres réellement appliqués : instrument, famille ou classe. Un
        // signal issu d'un simple profil de classe ne doit pas se lire comme
        // une analyse calibrée sur cet instrument.
        const Calibration = require('../market-intelligence/calibration');
        const calib = Calibration.pour(symbole, { timeframe: unite, classe });
        let diagnostic = null;
        let contexte=null;
        if(calendar&&mode!==MODES_SCAN.EXPLORATION){
          contexte=await require('../moteurs/live-context').collect(closes,{symbol:symbole,provider:r.provider||provider,timeframe:unite},{calendar,now:clock(),
            fermetureRadar:proof});
          if(!contexte.ok){add('non_fiable','CONTEXTE_NON_ADMISSIBLE',symbole+' '+unite+' : '+contexte.refus.join(' · '),scope);continue;}
          bilan.contextesValides=(bilan.contextesValides||0)+1;
          diagnostic=contexte.diagnostic;
        } else if (moteur.specialise&&moteur.analyser) {
          diagnostic = Moteurs.analyser(classe, closes.map(c => c.c), { symbol: symbole, classe, timeframe: unite });
          if (diagnostic && diagnostic.convient === false) {
            add('refus_moteur','CLASSE_REFUSEE',`${symbole} ${unite} : lecture refusée par le moteur ${moteur.id} — `
              + (diagnostic.refus || []).join(' · '),scope);
            continue;
          }
        }

        // Pour CHAQUE profil : ses règles, ses conditions obligatoires et ses
        // seuils — sinon le scan annoncerait des signaux que la stratégie refuse.
        // Les bougies, elles, ont été chargées une seule fois.
        const regime = Regime.detecter(closes, { classe }).regime;
        let mtfParStrategie;
        if (confluencesLive && profils.length) {
          try { mtfParStrategie = await confluencesLive({profils,symbol:symbole,tf:unite,provider:r.provider||provider,feed:r}); }
          catch { mtfParStrategie = Object.create(null); }
        }
        for (const passe of passes) {
          const profil = passe.profil;
          const eligible = Monitoring.compatible(profil,{classe,symbol:symbole,provider:r.provider||provider,timeframe:unite,regime});
          if (!eligible.ok) { add('strategie_incompatible','STRATEGIE_INCOMPATIBLE',symbole+' '+unite+' : '+eligible.reason,{...scope,strategy:profil?.id}); continue; }
          let v = null;
          let refusMoteur = null;
          // Unification du moteur : le scan et le rejeu fidèle partagent le même cerveau décisionnel
          const engine = decisionEngine || signals;
          if (typeof engine.decider === 'function' && passe.options.moteurBrut !== true) {
            const opts=profil?optionsDe(Policy.executionProfile(profil,mtfParStrategie)):passe.options;
            const dec=engine.decider(closes,{symbol:symbole,provider:r.provider||provider,timeframe:unite,verifierSession:true},{
              ...opts,contexteMarche:contexte,patternState,evidenceOnly:mode!==MODES_SCAN.EXPLORATION,
              confluencesStrategie:profil?mtfParStrategie:undefined,exigerAlignement:!!(profil&&confluencesLive),
              sansRisqueCompte:true,verifierFrais:mode===MODES_SCAN.EXPLORATION?undefined:(process.env.FRAIS_STRICT==='0'?true:'strict')
            });
            if (dec) {
              if (['ACHAT','VENTE','ATTENTE','NO_TRADE'].includes(dec.decision)) bilan.evaluations++;
              if (dec.decision === 'ACHAT' || dec.decision === 'VENTE' || dec.decision === 'ATTENTE') {
                const sig = dec.signal || dec.meilleurSignal || (dec.arbitrage && dec.arbitrage.signauxRetenus && dec.arbitrage.signauxRetenus[0]);
                const objs = (sig && Array.isArray(sig.objectifs)) ? sig.objectifs : [];
                v = {
                  direction: dec.decision === 'ACHAT' ? 'BUY' : (dec.decision === 'VENTE' ? 'SELL' : 'NEUTRAL'),
                  status: sig ? (sig.status || 'surveiller') : 'surveiller',
                  force: sig && typeof sig.force === 'number' ? sig.force : 0,
                  trend: sig ? sig.trend : null,
                  confirmations: (dec.confirmation && dec.confirmation.details) ? dec.confirmation.details.length : 1,
                  raison: dec.raison,
                  decision: dec.decision,
                  levels: sig ? (sig.levels || {
                    entry: sig.entree,
                    stop: sig.stop,
                    target1: objs[0] !== undefined ? objs[0] : null,
                    target2: objs[1] !== undefined ? objs[1] : null
                  }) : null
                };
              } else if (dec.decision === 'NO_TRADE') {
                // Le moteur a explicitement refusé l'opportunité (ex: marché fermé, risque, etc.).
                // On conserve le refus et son motif : interdiction formelle de repêcher un faux candidat via detect().
                refusMoteur = dec.raison || 'Refus du moteur décisionnel';
              }
            }
          }
          // Détection brute réservée uniquement au mode d'exploration explicite
          if (!v && !refusMoteur && mode === MODES_SCAN.EXPLORATION && typeof signals.detect === 'function') {
            v = signals.detect(closes, { symbol: symbole, timeframe: unite }, passe.options);
            if (v) bilan.evaluations++;
          }
          if (refusMoteur) {
            add('refus_moteur','NO_TRADE',`${symbole} ${unite} : refus moteur — ${refusMoteur}`,{...scope,strategy:profil?.id});
            continue;
          }
          if (!v) continue;
          // On ne garde que ce qui dit quelque chose : un univers entier de
          // « NEUTRE » n'aide personne à décider.
          if(!v.direction||(['NEUTRE','NEUTRAL'].includes(v.direction)&&v.decision!=='ATTENTE'))continue;
          // Forme COMMUNE attachée à chaque ligne : le scan parle « symbole/tf/
          // direction », le reste de l'app parle « sens/entree/stop ». Un
          // consommateur ne doit pas avoir à connaître les deux.
          const ligne = {
            symbole,
            autorisationExecution:false, // scanner informatif, aucun ordre ni validation du compte
            provider: r.provider || provider || null,
            tf: unite,
            clotureAt: Number.isFinite(market.TF_MS?.[unite]) ? closes.at(-1).t + market.TF_MS[unite] : null,
            decision: v.decision || null,
            regime,modeAnalyse:'observation',ordersEnabled:false,
            macro:contexte?.macro??null,
            direction: v.direction,
            status: v.status || null,
            force: typeof v.force === 'number' ? v.force : (v.strength || 0),
            trend: v.trend || null,
            confirmations: v.confirmations || 0,
            levels: v.levels || null,
            // Quelle stratégie a produit cette ligne : null = moteur générique.
            strategie: passe.profil ? (passe.profil.titre || passe.profil.id) : null,
            raison: v.raison || null,
            confluenceStrategie: profil && mtfParStrategie ? mtfParStrategie['strat:'+profil.id] || null : null,
            // Qualité de la série qui a produit ce signal : 100 = rien à signaler.
            qualite: q.score,
            // D'où vient la lecture : classe, moteur, et s'il est réellement dédié.
            classe,
            moteur: moteur.id,
            moteurSpecialise: !!moteur.specialise,
            moteurVersion: moteur.version || null,
            // D'où viennent les paramètres : instrument calibré, famille, ou classe.
            calibration: { source: calib.source, famille: calib.famille,
              calibre: calib.calibre, note: calib.note },
            // Le diagnostic du moteur quand il en produit un (synthétiques).
            diagnostic: diagnostic ? {
              famille: diagnostic.famille, regime: diagnostic.regime,
              faits: diagnostic.faits, statistiques: diagnostic.statistiques,manquants:diagnostic.manquants||[],mode:diagnostic.mode||null
            } : null
          };
          const exactProof=profil?.qualifiedMonitoringScopes?.find(q=>q.symbol===symbole&&q.provider===(r.provider||provider)&&q.tf===unite);
          ligne.surveillanceQualification=exactProof?{etat:'qualifiee',preuveId:exactProof.proofId}:{etat:'observation'};
          ligne.contrat = Contrat.normaliser(ligne, { source: 'scan' });
          signaux.push(ligne);
          // Observation statistique uniquement; aucun ordre ni validation du compte.
          if (mode === MODES_SCAN.SURVEILLANCE && observer && profil && ligne.provider && (!provider || ligne.provider === provider)) {
            try {
              await observer(ligne, profil, closes, Frais.fraisPour(symbole, ligne.contrat.entree), market.TF_MS?.[unite]);
            } catch (e) { add('erreur','OBSERVATION_NON_ENREGISTREE',symbole+' '+unite+' : observation non enregistrée — '+e.message,{...scope,strategy:profil?.id}); }
          }
        }
      } catch (e) {
        add('erreur','TRAITEMENT_EXCEPTION',`${symbole} ${unite} : ${e.message}`,scope);
      }
    }
  }

  signaux.sort((a, b) => (b.force || 0) - (a.force || 0));
  if (recherche && mode===MODES_SCAN.SURVEILLANCE) {
    [recherche.piloteImporte,recherche.pilotesSynthetiques]=await Promise.all([
      EmaRadarPilote.lire({market,symboles,profils:demandees,clock,sessionMode:radarSessionMode}),
      SyntheticRadar.lire({market,symboles,profils:demandees,clock})
    ]);
  }
  const fin=clock();
  const surveillanceFiches=require('./profile-surveillance-cycle').summarize(diagnosticsStrategies,recherche,symboles,fin);
  const resultat = {
    at: new Date(fin).toISOString(),
    ...(surveillanceFiches?{surveillanceFiches}:{}),
    tf,
    mode,
    // Unités réellement parcourues : l'écran peut dire sur quoi le scan a porté.
    tfs: [...unitesVues],
    couverture, profilsDemandes, profilsAdmissibles, diagnosticsStrategies, ...(recherche?{recherche}:{}),
    // Stratégies réellement évaluées (vide = moteur générique, simple repérage).
    strategies: profils.map(p => p.titre || p.id),
    marches: symboles.length,
    signaux: signaux.length,
    // Les erreurs voyagent AVEC le résultat : un scan qui échoue sur 20 marchés
    // rendait une liste vide sans un mot d'explication.
    erreurs: diagnostics.errors,
    diagnosticsScan:diagnostics.summary(),
    dureeMs: Date.now() - debut,
    resultats: signaux
  };
  etat.dernier = resultat;
  etat.erreurs = resultat.erreurs;etat.diagnosticsScan=resultat.diagnosticsScan;
  try {
    const EventBus = require('../core/event-bus');
    EventBus.publish(EventBus.EVENTS.SCANNER_CYCLE, {
      at: resultat.at,
      tf,
      mode,
      marches: symboles.length,
      signaux: signaux.length,
      dureeMs: resultat.dureeMs
    });
  } catch {}
  try {
    const { getSharedSetupTracker } = require('../engine/setup-tracker');
    const tracker = getSharedSetupTracker();
    const active = await tracker.listWatches({ activeOnly: true });
    for (const w of active) {
      const match = signaux.find((s) => (s.symbole || s.symbol) === w.symbol && s.provider === w.provider && Number.isFinite(s.prix ?? s.entry));
      let price = match ? Number(match.prix ?? match.entry) : null;
      let tickAt = fin;
      if (!Number.isFinite(price) && market && typeof market.series === 'function') {
        try {
          const s = await market.series(w.symbol, w.tf || tf, w.provider, 5);
          const lastC = Array.isArray(s?.candles) && s.candles.length ? s.candles[s.candles.length - 1] : null;
          if (lastC && Number.isFinite(lastC.c) && lastC.c > 0) {
            price = Number(lastC.c);
            if (Number.isSafeInteger(lastC.t) && lastC.t > 0) tickAt = lastC.t;
          }
        } catch {}
      }
      if (Number.isFinite(price) && price > 0) {
        await tracker.evaluateTick({ symbol: w.symbol, provider: w.provider, price, tickAt });
      }
    }
  } catch {}
  // Une lecture manuelle peut terminer pendant la phase de suivi asynchrone.
  return resultat;
}

/** Démarre le scan silencieux périodique. Idempotent. */
function start(deps) {
  if (etat.demarre) return etat;
  etat.demarre = true;
  etat.chevauchements = 0;
  const generation = ++etat.generation;
  const intervalleMin = Number.isFinite(deps.intervalleMin) && deps.intervalleMin > 0
    ? deps.intervalleMin : INTERVALLE_MIN;
  const automatique = etat.automatique = {
    intervalleMin, demarreAt: Date.now(), dernier: null, erreurs: [], diagnosticsScan:null, lastAttemptAt:null, derniereErreurCycle:null, enCoursDepuis: null
  };

  // VERROU D'EXÉCUTION. Avant, `setInterval` relançait `scanComplet` sans se
  // soucier du précédent : un cycle long (téléchargements lents, fournisseur
  // muet) en voyait un second démarrer par-dessus, les deux écrivant le même
  // `etat.dernier` et martelant les mêmes instruments. Un seul cycle à la fois.
  const lancer = () => {
    if (etat.enCours) {
      etat.chevauchements++;
      return;
    }
    etat.enCours = true;
    automatique.enCoursDepuis = Date.now();automatique.lastAttemptAt=automatique.enCoursDepuis;
    scanComplet(deps)
      .then(resultat => {
        if (etat.generation !== generation) return;
        automatique.dernier = resultat;
        automatique.erreurs = resultat.erreurs;automatique.diagnosticsScan=resultat.diagnosticsScan;automatique.derniereErreurCycle=null;
      })
      .catch(e => {
        if (etat.generation !== generation) return;
        const failure=createDiagnostics();failure.add('erreur','CYCLE_EXCEPTION',e.message);
        automatique.erreurs = failure.errors;automatique.diagnosticsScan=failure.summary();automatique.derniereErreurCycle=Date.now();
        etat.erreurs = failure.errors;etat.diagnosticsScan=failure.summary();
      })
      .finally(() => { etat.enCours = false; automatique.enCoursDepuis = null; });
  };

  lancer();
  etat.timer = setInterval(lancer, intervalleMin * 60_000);
  if (etat.timer.unref) etat.timer.unref();
  return etat;
}

function stop() {
  if (etat.timer) clearInterval(etat.timer);
  etat.timer = null;
  etat.demarre = false;
  etat.generation++;
  return etat;
}

/** Dernier scan, pour l'écran : jamais de données inventées si rien n'a tourné. */
function dernierScan({ automatique = false } = {}) {
  if (automatique) {
    const auto = etat.automatique;
    return {
      source: 'planificateur', actif: etat.demarre, intervalleMin: auto?.intervalleMin ?? INTERVALLE_MIN,
      demarreAt: auto?.demarreAt ?? null, dernier: auto?.dernier ?? null, erreurs: auto?.erreurs ?? [],
      diagnosticsScan:auto?.diagnosticsScan??null,lastAttemptAt:auto?.lastAttemptAt??null,derniereErreurCycle:auto?.derniereErreurCycle??null,
      enCours: auto?.enCoursDepuis != null, enCoursDepuis: auto?.enCoursDepuis ?? null,
      chevauchementsEvites: etat.chevauchements || 0
    };
  }
  return {
    actif: etat.demarre,
    intervalleMin: INTERVALLE_MIN,
    dernier: etat.dernier,
    erreurs: etat.erreurs,diagnosticsScan:etat.diagnosticsScan,
    // Visible : un cycle en cours et le nombre de déclenchements évités.
    enCours: !!etat.enCours,
    chevauchementsEvites: etat.chevauchements || 0
  };
}

module.exports = { scanComplet, start, stop, dernierScan, unitesPour, unitesScan, INTERVALLE_MIN, MODES_SCAN, STATUTS_SIGNAL };
