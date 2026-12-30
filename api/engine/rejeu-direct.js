/**
 * REJEU FIDÈLE DU DIRECT — le backtest qui appelle le VRAI moteur de décision.
 *
 * Défaut mesuré par trois audits successifs : `engine/backtest.js` appelait
 * `Multi.detecterTout()` puis simulait des sorties. Il ne rejouait ni la
 * validation, ni l'alignement MTF, ni les frais, ni le risque, ni l'arbitrage.
 * Ses statistiques ne décrivaient donc pas ce que le direct aurait fait — elles
 * décrivaient un autre système, plus permissif.
 *
 * Ici, chaque pas de temps appelle `DecisionEngine.decider()` sur la fenêtre que
 * le direct aurait eue. Un trade n'existe que si le moteur l'aurait publié, avec
 * SES niveaux. La sortie est évaluée par `JournalSignaux.evaluer`, la même
 * fonction que le suivi réel, frais déduits.
 *
 * Coût : une décision complète par pas. C'est cher, et c'est le prix de la
 * fidélité — un rejeu approximatif ne prouve rien.
 */

const DecisionEngine = require('./DecisionEngine');
const JournalSignaux = require('./journal-signaux');
const SignalPolicy = require('./signal-policy');

const traceMtf=path=>path?{
  pipeline:path.pipeline??null,aligne:path.aligne===true,at:path.at??null,
  etapes:(path.detail||[]).map(x=>({tf:x.tf,role:x.role,closeAt:x.candleCloseAt??null,status:x.status,raison:x.raison??x.erreur??null,
    ...(x.preuves?.length?{preuves:x.preuves.map(p=>({type:p.type,rule:p.rule,candleAt:p.candleAt,price:p.price,id:p.id}))}:{})})),
}:null;

/**
 * @param {Array}  candles  série complète (attendu : triée, bougies clôturées)
 * @param {object} meta     { symbol, timeframe }
 * @param {object} opts     options transmises au moteur (profils, confluence…)
 * @param {object} reglages { fenetre=300, pas=5, maxEtapes=200, optionsDecision }
 */
function rejouer(candles, meta, opts = {}, reglages = {}) {
  const serie = (candles || []).filter(c => c && c.closed !== false).sort((a, b) => a.t - b.t);
  const fenetre = Math.max(60, Number(reglages.fenetre) || 300);
  const pas = Math.max(1, Number(reglages.pas) || 1);
  const maxEtapes = Math.max(1, Number(reglages.maxEtapes) || 1000);

  const trades = [];
  const etapes = [];
  let i = fenetre - 1;
  let n = 0;
  let skipsPosition=0,skipsSampling=0;
  let qualityBlocked=0;const blockedReasons=Object.create(null);

  // Validation stricte de la stratégie demandée
  const optionsGlobales = Object.assign({}, opts, reglages.optionsDecision);
  const profils = Array.isArray(optionsGlobales.profils) ? optionsGlobales.profils.filter(Boolean) : [];
  let strategieExecutee = profils.length === 1 ? {id:profils[0].id,titre:profils[0].titre,version:profils[0].version || null} : null;
  if (optionsGlobales.strategie) {
    const nomStrat = typeof optionsGlobales.strategie === 'string'
      ? optionsGlobales.strategie
      : (optionsGlobales.strategie.id || optionsGlobales.strategie.titre || optionsGlobales.strategie.nom);
    const stratsValides = ['defaut', 'SMC', 'smc', 'SMC_Institutionnel', 'smc_institutionnel', 'retour-moyenne', 'breakout'];
    const estValide = stratsValides.includes(nomStrat)
      || (Array.isArray(optionsGlobales.profils) && optionsGlobales.profils.some(p => p.id === nomStrat || p.titre === nomStrat));
    if (!estValide) {
      return {
        ok: false,
        error: `Stratégie « ${nomStrat} » inconnue ou incompatible avec cet instrument`,
        trades: [],
        etapes: [],
        stats: { rTotal: 0, tauxReussite: 0, esperance: 0 },
        strategieExecutee: null
      };
    }
    const choisi = profils.find(p=>p.id === nomStrat || p.titre === nomStrat);
    strategieExecutee = choisi ? {id:choisi.id,titre:choisi.titre,version:choisi.version || null} : null;
    if (choisi) optionsGlobales.profils = [choisi];
  }

  // SIMULATION HISTORIQUE STRICTE DU RISQUE & DU CAPITAL
  // On ne lit pas l'état du journal présent : on reconstruit le capital,
  // l'exposition cumulée et les positions ouvertes au fil de l'eau pour chaque pas historique.
  const Risque = require('../risk/risque');
  const cfgRisque = reglages.configurationRisque ?? Risque.configuration();
  const capitalDepart = Number(reglages.initialCapital ?? opts.capital ?? cfgRisque.capital);
  if (!Number.isFinite(capitalDepart) || capitalDepart <= 0) throw new Error('Capital initial invalide');
  let capitalHistorique = capitalDepart;
  const risquePct = Math.min(Number(reglages.riskPct ?? opts.risquePct ?? cfgRisque.risquePct),cfgRisque.maxRisqueTradePct);
  if (!Number.isFinite(risquePct) || risquePct <= 0) throw new Error('Risque de simulation invalide');
  const plafondRisquePct = Number(reglages.plafondRisquePct ?? cfgRisque.maxRisqueTotalPct);
  const maxPositionsSimultanees = Number(reglages.maxPositions ?? cfgRisque.maxSimultanes);

  let positionsActives = []; // { id, symbol, sens, risquePct, montantRisque, clotureAt, evalue }
  let expositionMaxPct = 0;
  let positionsMaxSimultanees = 0;
  let peakCapital = capitalDepart;
  let maxDrawdownPct = 0;

  while (i < serie.length - 1 && n < maxEtapes) {
    n++;
    const tempsActuel = serie[i].t;

    // Dénouement au fil de l'eau des positions arrivées à terme avant ou à tempsActuel
    const encoreOuvertes = [];
    for (const pos of positionsActives) {
      if (pos.clotureAt !== null && pos.clotureAt <= tempsActuel) {
        const pnlMontant = (Number(pos.evalue.r) || 0) * pos.montantRisque;
        capitalHistorique = Math.max(0, +(capitalHistorique + pnlMontant).toFixed(2));
        if (capitalHistorique > peakCapital) peakCapital = capitalHistorique;
        const dd = peakCapital > 0 ? ((peakCapital - capitalHistorique) / peakCapital) * 100 : 0;
        if (dd > maxDrawdownPct) maxDrawdownPct = +dd.toFixed(2);
      } else {
        encoreOuvertes.push(pos);
      }
    }
    positionsActives = encoreOuvertes;

    // Calcul de l'exposition cumulée en cours
    const risqueCumuleOuvert = positionsActives.reduce((s, p) => s + p.risquePct, 0);
    if (risqueCumuleOuvert > expositionMaxPct) expositionMaxPct = +risqueCumuleOuvert.toFixed(2);
    if (positionsActives.length > positionsMaxSimultanees) positionsMaxSimultanees = positionsActives.length;

    const fen = serie.slice(Math.max(0, i - fenetre + 1), i + 1);

    // Vérificateur de risque dynamique recalculé sur l'état HISTORIQUE exact à l'instant t
    const optionsPas = {...optionsGlobales};
    if(reglages.compatibiliteStricte===true&&profils.length){
      const Monitoring=require('../strategy-engine/monitoring-profile');
      const classe=require('../market-intelligence/instrument-classifier').classifier(meta.symbol,meta).classe;
      const regime=require('../market-intelligence/regime-detector').detecter(fen,{classe}).regime;
      const evaluations=profils.map(p=>({p,eligibility:Monitoring.compatible(p,{classe,symbol:meta.symbol,provider:meta.provider,timeframe:meta.timeframe,regime})}));
      optionsPas.profils=evaluations.filter(e=>e.eligibility.ok).map(e=>e.p);
      if(!optionsPas.profils.length){etapes.push({at:tempsActuel,decision:'NO_TRADE',signaux:0,motif:evaluations.map(e=>e.eligibility.reason).join(' ; ')});skipsSampling+=Math.max(0,Math.min(pas-1,serie.length-2-i));i+=pas;continue;}
    }
    if (!optionsPas.verificateurRisque && !optionsPas.sansRisqueCompte) {
      optionsPas.verificateurRisque = (contrat) => {
        const montantRisqueTrade = (capitalHistorique * risquePct) / 100;
        const e = Number(contrat.entree), s = Number(contrat.stop);
        const dist = Math.abs(e - s);
        if (!Number.isFinite(dist) || dist <= 0) {
          return { ok: false, refus: ['distance stop loss invalide ou nulle'] };
        }
        if (capitalHistorique <= 0) {
          return { ok: false, refus: ['capital historique épuisé (drawdown maximal)'] };
        }
        if (positionsActives.length >= maxPositionsSimultanees) {
          return { ok: false, refus: [`nombre maximal de positions simultanées atteint (${maxPositionsSimultanees})`] };
        }
        if ((risqueCumuleOuvert + risquePct) > plafondRisquePct) {
          return { ok: false, refus: [`plafond d'exposition du portefeuille dépassé (${(risqueCumuleOuvert + risquePct).toFixed(1)}% > ${plafondRisquePct}%)`] };
        }
        // Pas de cumul non maîtrisé sur le même marché
        const memeMarche = positionsActives.filter(p => p.symbol === meta.symbol);
        if (memeMarche.length > 0) {
          return { ok: false, refus: [`position déjà active sur ${meta.symbol} : cumul non autorisé`] };
        }
        return { ok: true, taille: +(montantRisqueTrade / dist).toFixed(2), montant: montantRisqueTrade };
      };
    }

    let verdict = null;
    let erreur = null;
    try {
      let decisionAt=tempsActuel;
      if(typeof reglages.confluenceHistorique==='function'){
        const duration=require('../strategy-engine/orchestrateur-tf').minutes(meta.timeframe)*60000;
        if(!Number.isFinite(duration)||duration<=0)throw Error('Unité historique invalide');
        decisionAt=tempsActuel+duration;
        const mtf=reglages.confluenceHistorique(fen,decisionAt,optionsPas.profils||[]);
        if(!mtf?.confluencesStrategie||mtf.manquantes?.length){
          const details=Object.values(mtf?.confluencesStrategie||{}).flatMap(v=>(v.detail||[]).filter(t=>t.erreur).map(t=>t.tf+' ('+t.role+') : '+String(t.erreur).slice(0,160)));
          throw Error('Preuves MTF historiques indisponibles : '+(details.length?details.join(' ; '):(mtf?.manquantes||[]).join(', ')));
        }
        if(mtf.qualityBlocks?.length){
          // The same guard forbids an entry; the historical candle was read
          // correctly, so record a deterministic risk rejection, not an error.
          // Only the strict research adapter emits this category.
          const reasons=mtf.qualityBlocks.map(x=>x.unit+' — '+x.reason).join(' ; ');
          qualityBlocked++;blockedReasons[reasons]=(blockedReasons[reasons]||0)+1;
          etapes.push({at:tempsActuel,decision:'NO_TRADE',signaux:0,motif:'Filtre volatilité : '+reasons,qualityBlocked:true});
          skipsSampling+=Math.max(0,Math.min(pas-1,serie.length-2-i));i+=pas;continue;
        }
        optionsPas.confluencesStrategie=mtf.confluencesStrategie;
        optionsPas.profils=(optionsPas.profils||[]).map(p=>SignalPolicy.executionProfile(p,mtf.confluencesStrategie));
        optionsPas.exigerAlignement=true;
      }
      const metaPas = Object.assign({}, meta, { at: decisionAt, date: decisionAt, time: decisionAt });
      verdict = DecisionEngine.decider(fen, metaPas, Object.assign({}, optionsPas, { date: decisionAt }));
      // A detector can return an explicit error instead of throwing. Do not
      // convert that failure into a harmless NO_TRADE in a strict replay.
      const ids=new Set((optionsPas.profils||[]).map(p=>'strat:'+p.id));
      const failed=(verdict?.signaux||[]).filter(s=>s.status==='erreur'&&ids.has(s.id));
      if(optionsPas.strategieStricte&&failed.length)throw Error('Évaluation stratégique incomplète : '+failed.map(s=>s.id+(s.raison?' : '+String(s.raison).slice(0,160):'')).join(', '));
    } catch (e) { erreur = e.message; verdict=null; }

    etapes.push({
      at: serie[i].t,
      decision: verdict ? verdict.decision : null,
      signaux: verdict && verdict.signaux ? verdict.signaux.length : 0,
      ...(reglages.traceMtf===true && optionsPas.confluencesStrategie && etapes.length<100
        ?{parcoursMtf:Object.fromEntries(Object.entries(optionsPas.confluencesStrategie).map(([id,path])=>[id,traceMtf(path)]))}:{}),
      erreur
    });

    // P0 : Vérification stricte d'exécutabilité et de risque sur le rejeu fidèle.
    // Un verdict ACHAT ou VENTE ne doit être rejoué QUE si le signal porte executable === true
    // ET que le risque a été formellement validé (ou simulation avec garde-fou simulé).
    const s = verdict && verdict.signal;
    const estExecutable = s && (s.executable === true || (verdict.signauxRetenus || []).some(x => x.id === s.id && x.executable === true));
    const risqueValide = verdict && verdict.risque && verdict.risque.ok === true;
    const modeSansRisque = optionsPas.sansRisqueCompte === true;
    const autorise = estExecutable && (risqueValide || modeSansRisque);

    if (verdict && s && (verdict.decision === 'ACHAT' || verdict.decision === 'VENTE') && autorise) {
      const entryPrice = s.levels ? s.levels.entry : s.entree;
      const nextBar = serie[i + 1];
      if ((optionsPas.exigerToucheEntree === true || reglages.exigerToucheEntree === true) &&
          (!nextBar || !Number.isFinite(entryPrice) || nextBar.l > entryPrice || nextBar.h < entryPrice)) {
        skipsPosition++;
        i += pas;
        n++;
        continue;
      }
      const sig = {
        cle: `rejeu:${meta.symbol}:${serie[i].t}`,
        id: `rejeu:${serie[i].t}`,
        symbol: meta.symbol,
        timeframe: meta.timeframe,
        sens: s.sens === 'long' ? 'long' : (s.sens === 'short' ? 'short' : null),
        entree: s.levels ? s.levels.entry : s.entree,
        stop: s.levels ? s.levels.stop : s.stop,
        objectifs: (s.levels && (s.levels.objectifs || s.levels.targets)) || s.objectifs || [],
        at: serie[i].t,
        statut: 'confirme'
      };
      // La sortie est évaluée par la MÊME fonction que le suivi réel : pas de
      // second simulateur, donc pas de seconde vérité.
      const evalue = JournalSignaux.evaluer(sig, serie,{frais:optionsGlobales.frais});
      const bougiesSuivies = Math.max(1, Number(evalue.bougiesSuivies) || 1);
      const idxCloture = Math.min(serie.length - 1, i + bougiesSuivies);
      const clotureAt = evalue.resultat !== 'ouvert' && Number.isFinite(evalue.leveLe) ? evalue.leveLe : null;
      const montantRisqueTrade = (capitalHistorique * risquePct) / 100;

      positionsActives.push({
        id: sig.id,
        symbol: meta.symbol,
        sens: sig.sens,
        risquePct,
        montantRisque: montantRisqueTrade,
        clotureAt,
        evalue
      });

      expositionMaxPct = Math.max(expositionMaxPct,risqueCumuleOuvert + risquePct);
      positionsMaxSimultanees = Math.max(positionsMaxSimultanees,positionsActives.length);
      trades.push({
        at: sig.at,
        clotureAt,
        sens: sig.sens,
        entree: sig.entree,
        stop: sig.stop,
        objectifs: sig.objectifs,
        resultat: evalue.resultat,
        rBrut: evalue.rBrut,
        rNet: evalue.r,
        coutR: evalue.cout ? evalue.cout.enR : 0,
        fraisConnus:require('../core/frais').coutEnR(meta.symbol,sig.entree,Math.abs(sig.entree-sig.stop),optionsGlobales.frais).connu===true,
        bougiesSuivies: evalue.bougiesSuivies || 0,
        ...(optionsPas.confluencesStrategie?.[s.id]?{parcoursMtf:traceMtf(optionsPas.confluencesStrategie[s.id])}:{}),
        // Fidélité : ce trade vient du moteur, pas d'un détecteur parallèle.
        source: 'DecisionEngine.decider'
      });

      // On avance après la sortie : le direct ne cumule pas deux positions sur
      // le même marché. Sans ce saut, un même mouvement produisait 10 trades.
      const saut=Math.max(pas,Number(evalue.bougiesSuivies)||pas);
      const ignorees=Math.max(0,Math.min(saut-1,serie.length-2-i));
      skipsPosition+=Math.min(ignorees,Math.max(0,(Number(evalue.bougiesSuivies)||1)-1));
      skipsSampling+=ignorees-Math.min(ignorees,Math.max(0,(Number(evalue.bougiesSuivies)||1)-1));
      i += saut;
      continue;
    }
    skipsSampling+=Math.max(0,Math.min(pas-1,serie.length-2-i));
    i += pas;
  }

  // Book each closed position exactly once; unresolved positions remain open.
  for (const pos of positionsActives) {
    if (pos.clotureAt === null) continue;
    const pnlMontant = (Number(pos.evalue.r) || 0) * pos.montantRisque;
    capitalHistorique = Math.max(0, +(capitalHistorique + pnlMontant).toFixed(2));
    peakCapital = Math.max(peakCapital,capitalHistorique);
    maxDrawdownPct = Math.max(maxDrawdownPct,peakCapital > 0 ? +((peakCapital-capitalHistorique)/peakCapital*100).toFixed(2) : 0);
  }

  const baseStats = statistiques(trades);
  const statsFinales = Object.assign(baseStats, {
    capitalInitial: capitalDepart,
    capitalFinal: capitalHistorique,
    maxDrawdownPct,
    expositionMaxPct,
    positionsMaxSimultanees,
    positionsNonCloturees:positionsActives.filter(p=>p.clotureAt === null).length
  });

  const eligible=Math.max(0,serie.length-fenetre);
  const coverage={eligible,evaluated:n,skipsPosition,skipsSampling,unprocessed:Math.max(0,eligible-n-skipsPosition-skipsSampling),pas,warmup:Math.min(serie.length,fenetre-1)};
  return { trades, etapes, stats: statsFinales, strategieExecutee,coverage,...(qualityBlocked?{diagnostic:{evaluated:n,qualityBlocked,byReason:blockedReasons}}:{}) };
}

function statistiques(trades) {
  const avecR = trades.filter(t => t.resultat !== 'ouvert' && Number.isFinite(t.rNet));
  const brut = trades.filter(t => t.resultat !== 'ouvert' && Number.isFinite(t.rBrut));
  const somme = (l, k) => +l.reduce((a, b) => a + Number(b[k] || 0), 0).toFixed(2);
  const gagnants = avecR.filter(t => t.rNet > 0).length;
  return {
    n: trades.length,
    avecR: avecR.length,
    gagnants,
    nbGagnants: gagnants,
    nbPerdants: avecR.length - gagnants,
    tauxReussite: avecR.length ? +(100 * gagnants / avecR.length).toFixed(1) : null,
    rBrut: brut.length ? somme(brut, 'rBrut') : null,
    rNet: avecR.length ? somme(avecR, 'rNet') : null,
    rTotal: avecR.length ? somme(avecR, 'rNet') : null,
    esperance: avecR.length ? +(somme(avecR, 'rNet') / avecR.length).toFixed(3) : null,
    esperanceBrute: brut.length ? +(somme(brut, 'rBrut') / brut.length).toFixed(3) : null,
    esperanceNette: avecR.length ? +(somme(avecR, 'rNet') / avecR.length).toFixed(3) : null,
    coutTotalR: somme(avecR, 'coutR'),
    fraisRenseignes: avecR.filter(t => Number(t.coutR) > 0).length
  };
}

module.exports = { rejouer, statistiques };
