/**
 * Performance — métriques honnêtes et séparation entraînement / validation.
 *
 * Un backtest qui ne rend que « +12 R » ne dit rien : il faut le profit factor,
 * l'espérance par trade, le drawdown maximal, et surtout la tenue HORS échantillon.
 * Ce module ne calcule que sur des trades réellement tranchés (r numérique), refuse
 * de conclure sur un échantillon trop petit, et n'annonce jamais une probabilité.
 */

/** Trades utilisables : résultat numérique et horodatage. */
const rValide = v => (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')) && Number.isFinite(Number(v));
const instant = v => typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() ? Date.parse(v) : NaN;

function exploitables(trades) {
  return (trades || [])
    .filter(t => t && rValide(t.r))
    .map(t => ({ ...t, r: Number(t.r), at: t.at ?? t.closAt ?? t.emissionAt ?? null }))
    // Un trade sans date n'est pas « le 1er janvier 1970 » : il n'a pas de place
    // dans l'ordre. On le met en fin de liste, sans inventer d'horodatage.
    .sort((a, b) => {
      const ta = instant(a.at);
      const tb = instant(b.at);
      const va = Number.isFinite(ta), vb = Number.isFinite(tb);
      if (!va && !vb) return 0;
      if (!va) return 1;
      if (!vb) return -1;
      return ta - tb;
    });
}

/**
 * @param {Array<{r:number, at?:string}>} trades
 * @returns {{n, gagnants, perdants, neutres, winRate, profitFactor, expectancyR,
 *            gainMoyen, perteMoyenne, maxDrawdownR, rTotal}}
 */
function ordreRealise(t) {
  const datesClotureConnues=t.length>0&&t.every(x=>Number.isFinite(instant(x.closAt))&&(!Number.isFinite(instant(x.at))||instant(x.closAt)>=instant(x.at)));
  return {ordre:datesClotureConnues?t.slice().sort((a,b)=>instant(a.closAt)-instant(b.closAt)):t,drawdownBasis:datesClotureConnues?'realized_close':'estimated_entry_order'};
}

function metriques(trades) {
  const t = exploitables(trades);
  const n = t.length;
  if (!n) {
    return { n: 0, gagnants: 0, perdants: 0, neutres: 0, winRate: null, profitFactor: null,
      expectancyR: null, gainMoyen: null, perteMoyenne: null, maxDrawdownR: 0, rTotal: 0 };
  }

  let gains = 0, pertes = 0, gagnants = 0, perdants = 0, neutres = 0, rTotal = 0;
  for (const x of t) {
    rTotal += x.r;
    if (x.r > 0) { gains += x.r; gagnants++; }
    else if (x.r < 0) { pertes += Math.abs(x.r); perdants++; }
    else neutres++;
  }

  // Drawdown en R : écart maximal sous le plus haut cumulé.
  let cumul = 0, sommet = 0, maxDD = 0;
  // Realized equity follows closing times, not entry times. If closing
  // timestamps are missing, retain the legacy ordering and label the estimate.
  const {ordre,drawdownBasis}=ordreRealise(t);
  for (const x of ordre) {
    cumul += x.r;
    if (cumul > sommet) sommet = cumul;
    const dd = sommet - cumul;
    if (dd > maxDD) maxDD = dd;
  }

  const tranches = gagnants + perdants;
  return {
    n,
    gagnants, perdants, neutres,
    winRate: tranches ? Math.round((gagnants / tranches) * 1000) / 10 : null,
    // Profit factor : gains bruts / pertes brutes. Un type à trois formes
    // (nombre, 'infini', null) obligeait chaque appelant à gérer la chaîne — et
    // `pf * capital` cassait. Le cas « aucune perte » devient un drapeau séparé.
    profitFactor: pertes > 0 ? Math.round((gains / pertes) * 100) / 100 : null,
    sansPerte: pertes === 0 && gains > 0,
    expectancyR: Math.round((rTotal / n) * 1000) / 1000,
    gainMoyen: gagnants ? Math.round((gains / gagnants) * 1000) / 1000 : null,
    perteMoyenne: perdants ? Math.round((pertes / perdants) * 1000) / 1000 : null,
    maxDrawdownR: Math.round(maxDD * 100) / 100,
    drawdownBasis,
    rTotal: Math.round(rTotal * 100) / 100
  };
}

/**
 * Découpe chronologique : les N premiers trades entraînent, les derniers valident.
 * Jamais de mélange — sinon la validation voit le futur de l'entraînement.
 * @param {Array} trades
 * @param {{fractionValidation?:number, minimumEntrainement?:number}} [options]
 */
function decouper(trades, options = {}) {
  const t = exploitables(trades);
  const fraction = Number.isFinite(options.fractionValidation) ? options.fractionValidation : 0.3;
  const mini = Number.isFinite(options.minimumEntrainement) ? options.minimumEntrainement : 20;
  const coupe = Math.floor(t.length * (1 - Math.max(0.1, Math.min(0.8, fraction))));
  if (t.length < mini + 10 || coupe < mini || t.length - coupe < 10 || t.some(x => !Number.isFinite(instant(x.at)))) {
    return { entrainement: t, validation: [], motif: `seulement ${t.length} trade(s) : pas de découpe honnête possible` };
  }
  return {
    entrainement: t.slice(0, coupe),
    validation: t.slice(coupe),
    coupe: t[coupe] ? t[coupe].at : null
  };
}

/**
 * Verdict de fiabilité. Ne dit jamais « rentable » : dit si la performance se
 * reproduit hors échantillon et sur un échantillon suffisant.
 */
/**
 * Juge une performance à partir de métriques DÉJÀ calculées sur deux périodes.
 * Utilisé par la calibration, qui a sa propre découpe : sans cette fonction, le
 * verdict recalculait sa propre découpe et contredisait les chiffres affichés.
 */
function verdictDepuisMetriques(mIS, mOOS, options = {}) {
  const miniValidation = Number.isFinite(options.minimumValidation) ? options.minimumValidation : 30;
  const raisons = [];
  if (!mIS || !mIS.n) raisons.push('aucun trade tranché en entraînement');
  if (!mOOS || !mOOS.n) raisons.push('aucune validation hors échantillon : performance non confirmée');
  else if (mOOS.n < miniValidation) {
    raisons.push(`validation de ${mOOS.n} trade(s) : sous le minimum de ${miniValidation}, rien n'est démontré`);
  } else if (mOOS.expectancyR <= 0) {
    raisons.push(`espérance hors échantillon ${mOOS.expectancyR} R : la performance ne se reproduit pas`);
  }
  // Un entraînement nul ou négatif ne devient pas un avantage parce que la
  // validation est positive : c'est le signe d'une période chanceuse, pas d'une
  // règle. Et une validation très supérieure à l'entraînement est instable.
  if (mIS && mIS.n && mIS.expectancyR <= 0) {
    raisons.push(`entraînement à espérance ${mIS.expectancyR} R : il n'y a rien à valider`);
  } else if (mIS && mOOS && mOOS.expectancyR > 0 && mIS.expectancyR > 0
    && mOOS.expectancyR > mIS.expectancyR * 2.5) {
    raisons.push(`validation (${mOOS.expectancyR} R) très supérieure à l'entraînement (${mIS.expectancyR} R) : instabilité, avantage non établi`);
  }
  return {
    fiable: raisons.length === 0 && mIS.n >= 20 && mOOS.n >= miniValidation && mOOS.expectancyR > 0,
    raisons, entrainement: mIS, validation: mOOS
  };
}

function verdict(trades, options = {}) {
  const miniValidation = Number.isFinite(options.minimumValidation) ? options.minimumValidation : 30;
  const { entrainement, validation, motif } = decouper(trades, options);
  const mIS = metriques(entrainement);
  const mOOS = metriques(validation);
  const base = verdictDepuisMetriques(mIS, mOOS, options);
  // Le motif de découpe (échantillon trop court) s'ajoute aux raisons, il ne les
  // remplace pas : un refus doit lister TOUT ce qui bloque, pas la première cause.
  const raisons = motif ? [motif, ...base.raisons] : base.raisons;
  return { fiable: base.fiable && !motif, raisons, entrainement: mIS, validation: mOOS };
}

/**
 * Groupes par dimension (stratégie, symbole, unité de temps).
 * Un groupe sous 10 trades est marqué « trop faible », pas masqué.
 */
function parDimension(trades, cle, options = {}) {
  const mini = Number.isFinite(options.minimum) ? options.minimum : 10;
  const groupes = new Map();
  for (const t of exploitables(trades)) {
    const k = t[cle] === undefined || t[cle] === null || t[cle] === '' ? 'inconnu' : String(t[cle]);
    if (!groupes.has(k)) groupes.set(k, []);
    groupes.get(k).push(t);
  }
  return [...groupes.entries()]
    .map(([valeur, liste]) => ({ [cle]: valeur, ...metriques(liste), fiable: liste.length >= mini }))
    .sort((a, b) => b.rTotal - a.rTotal);
}

/**
 * Contrôle anti look-ahead minimal et vérifiable : un trade ne peut pas être
 * évalué avant d'exister, ni clos avant d'être ouvert.
 */
function verifierChronologie(trades) {
  const anomalies = [];
  for (const t of (trades || [])) {
    const ouverture = instant(t.at);
    const cloture = instant(t.closAt);
    if (Number.isFinite(ouverture) && Number.isFinite(cloture) && cloture < ouverture) {
      anomalies.push({ id: t.id || null, raison: 'clôture antérieure à l\'ouverture' });
    }
  }
  return { ok: anomalies.length === 0, anomalies };
}

/**
 * Retire un coût déclaré (en R) à chaque trade.
 *
 * Le backtest ne connaît pas le spread réel de l'instrument : quand le courtier
 * ne l'a pas fourni, `fraisActifs` vaut false et le R reste BRUT. Cette fonction
 * permet de mesurer avec un coût explicite, plutôt que de laisser croire que les
 * frais n'existent pas.
 */
function appliquerCout(trades, coutR) {
  const cout = Number(coutR);
  if (!Number.isFinite(cout) || cout <= 0) return (trades || []).slice();
  // Un trade peut DÉJÀ porter son R brut (journal-signaux). Réécrire `rBrut`
  // avec `t.r` — qui est net — puis soustraire encore le coût appliquait les
  // frais deux fois. Le brut existant est conservé, et le net repart de lui.
  return (trades || []).map(t => {
    const brut = rValide(t.rBrut) ? Number(t.rBrut) : rValide(t.r) ? Number(t.r) : NaN;
    return { ...t, rBrut: brut, r: Number.isFinite(brut) ? +(brut - cout).toFixed(4) : t.r };
  });
}

module.exports = { ordreRealise, rValide, instant, metriques, decouper, verdict, verdictDepuisMetriques, appliquerCout, parDimension, verifierChronologie, exploitables };
