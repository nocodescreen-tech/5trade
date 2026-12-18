/**
 * Data Quality Engine — la première ligne de défense.
 *
 * Tout ce qui suit (régime, stratégie, signal, risque) hérite des données. Une
 * bougie manquante, un doublon, un prix aberrant ou un flux figé produisent des
 * décisions fausses avec une apparence de rigueur.
 *
 * Ce module ne corrige RIEN : il mesure et il nomme. À l'appelant de refuser.
 */

/** Intervalles attendus, en millisecondes. */
const TF_MS = {
  '1m': 60000, '5m': 300000, '15m': 900000, '30m': 1800000,
  '1h': 3600000, '4h': 14400000, '1d': 86400000
};

const GRAVITE = { critique: 'critique', avertissement: 'avertissement' };

const nombre = v => v !== null && v !== undefined && v !== '' && typeof v !== 'boolean' && Number.isFinite(Number(v));

/**
 * @param {Array<{t,o,h,l,c,v,closed}>} bougies
 * @param {object} [options] { timeframe, maintenant, toleranceRetard=3, maxTrousPct=5,
 *                            rangeAberrant=8, ageDepuisCloture=false }
 * @returns {{ok:boolean, score:number, problemes:Array, critiques:number, mesures:object}}
 */
function analyser(bougies, options = {}) {
  const tf = options.timeframe || null;
  const intervalle = TF_MS[tf] || null;
  const maintenant = options.maintenant ?? Date.now();
  const tolerance = Number.isFinite(options.toleranceRetard)
    ? options.toleranceRetard
    // Le retard acceptable ne peut pas être le même sur toutes les unités : trois
    // bougies valent 45 minutes en M15 et TROIS JOURS en D1. Au-delà de H1 on
    // n'accepte plus qu'une bougie de retard — une séance entière de retard n'est
    // pas une donnée fraîche.
    : (intervalle && intervalle >= 4 * 3600e3 ? 1 : 3);
  const maxTrousPct = Number.isFinite(options.maxTrousPct) ? options.maxTrousPct : 5;
  const rangeAberrant = Number.isFinite(options.rangeAberrant) ? options.rangeAberrant : 8;

  const problemes = [];
  const ajouter = (type, detail, gravite = GRAVITE.avertissement) =>
    problemes.push({ type, detail, gravite });

  const liste = (Array.isArray(bougies) ? bougies : []).filter(b => b && typeof b === 'object');
  const mesures = { bougies: liste.length, timeframe: tf, intervalle, trous: 0, anomalies: 0 };

  if (!liste.length) {
    ajouter('vide', 'aucune bougie reçue', GRAVITE.critique);
    return { ok: false, score: 0, problemes, critiques: 1, mesures };
  }

  // 1. Champs numériques utilisables.
  const invalides = liste.filter(b => !nombre(b.o) || !nombre(b.h) || !nombre(b.l) || !nombre(b.c));
  if (invalides.length) {
    ajouter('valeurs', `${invalides.length} bougie(s) avec un prix non numérique`,
      invalides.length > liste.length * 0.1 ? GRAVITE.critique : GRAVITE.avertissement);
  }

  // 2. Cohérence interne : high ≥ low, clôture et ouverture dans l'amplitude.
  // Haut < bas n'est pas une imprécision : c'est une donnée impossible. Une seule
  // suffit à invalider la série. Un prix hors amplitude reste une anomalie
  // proportionnelle (les fournisseurs arrondissent parfois).
  let impossibles = 0, horsAmplitude = 0;
  for (const b of liste) {
    if (!nombre(b.h) || !nombre(b.l) || !nombre(b.o) || !nombre(b.c)) continue;
    if (b.h < b.l) impossibles++;
    else if (b.c > b.h + 1e-12 || b.c < b.l - 1e-12) horsAmplitude++;
    else if (b.o > b.h + 1e-12 || b.o < b.l - 1e-12) horsAmplitude++;
  }
  if (impossibles) {
    mesures.anomalies += impossibles;
    ajouter('incoherence', `${impossibles} bougie(s) avec un haut inférieur au bas`, GRAVITE.critique);
  }
  if (horsAmplitude) {
    mesures.anomalies += horsAmplitude;
    ajouter('amplitude-prix', `${horsAmplitude} bougie(s) dont un prix sort de l'amplitude`,
      horsAmplitude > liste.length * 0.05 ? GRAVITE.critique : GRAVITE.avertissement);
  }

  // 3. Horodatages : présents, croissants, sans doublon.
  const horodatees = liste.filter(b => nombre(b.t));
  if (horodatees.length !== liste.length) {
    ajouter('horodatage', `${liste.length - horodatees.length} bougie(s) sans horodatage exploitable`,
      GRAVITE.critique);
  }
  if (horodatees.length > 1) {
    let desordre = 0, doublons = 0;
    for (let i = 1; i < horodatees.length; i++) {
      const dt = Number(horodatees[i].t) - Number(horodatees[i - 1].t);
      if (dt < 0) desordre++;
      else if (dt === 0) doublons++;
    }
    if (desordre) ajouter('ordre', `${desordre} rupture(s) d'ordre chronologique`, GRAVITE.critique);
    if (doublons) ajouter('doublon', `${doublons} horodatage(s) en double`, GRAVITE.avertissement);
  }

  // 4. Trous : intervalles plus grands que l'unité de temps attendue.
  const estFermetureMarche = (t1, t2) => {
    const dt = t2 - t1;
    if (dt <= 0) return false;
    const d1 = new Date(t1);
    const d2 = new Date(t2);
    const day1 = d1.getUTCDay(), h1 = d1.getUTCHours();
    const day2 = d2.getUTCDay(), h2 = d2.getUTCHours();
    // Week-end forex/métaux : vendredi >= 20h UTC -> dimanche <= 23h UTC (ou lundi 00h UTC)
    const startsWeekend = (day1 === 5 && h1 >= 20) || day1 === 6 || (day1 === 0 && h1 < 23);
    const endsWeekend = day2 === 6 || (day2 === 0 && h2 <= 23) || (day2 === 1 && h2 === 0 && d2.getUTCMinutes() <= 15);
    if (dt <= 54 * 3600e3 && (startsWeekend || endsWeekend) && (day1 === 5 || day1 === 6 || day1 === 0)) {
      return true;
    }
    // Pause quotidienne de rollover (21h-23h UTC) sur métaux / forex
    if (dt <= 2.5 * 3600e3 && ((h1 >= 20 && h1 <= 22) || (h2 >= 21 && h2 <= 23))) {
      return true;
    }
    return false;
  };

  if (intervalle && horodatees.length > 1) {
    let trous = 0, plusGrand = 0, manquantes = 0, fermeturesMarche = 0;
    for (let i = 1; i < horodatees.length; i++) {
      const t1 = Number(horodatees[i - 1].t);
      const t2 = Number(horodatees[i].t);
      const dt = t2 - t1;
      if (dt > intervalle * 1.5) {
        if (options.ignorerFermeturesMarche === true && options.marche247 !== true && estFermetureMarche(t1, t2)) {
          fermeturesMarche++;
          continue;
        }
        trous++;
        // Bougies réellement absentes, pas seulement « un intervalle plus long ».
        manquantes += Math.round(dt / intervalle) - 1;
        if (dt > plusGrand) plusGrand = dt;
      }
    }
    mesures.trous = trous;
    mesures.manquantes = manquantes;
    mesures.fermeturesMarche = fermeturesMarche;
    const pct = Math.round((manquantes / (horodatees.length + manquantes)) * 1000) / 10;
    if (trous) {
      ajouter('trous', `${trous} trou(s) dans l'historique (${pct} % des bougies, plus grand : ${Math.round(plusGrand / 60000)} min)`,
        pct > maxTrousPct ? GRAVITE.critique : GRAVITE.avertissement);
    }
  } else if (!intervalle && options.timeframe) {
    ajouter('timeframe', `unité de temps inconnue « ${options.timeframe} » : les trous ne peuvent pas être mesurés`,
      GRAVITE.avertissement);
  }

  // 5. Fraîcheur : la dernière bougie doit être récente — SAUF pour un historique
  //    stocké, où une série qui s'arrête est normale : on mesure alors sa
  //    couverture, pas sa fraîcheur.
  const derniere = horodatees[horodatees.length - 1];
  if (derniere && intervalle && !options.historique) {
    // Dans une série strictement clôturée, t représente l'ouverture.
    // Une bougie clôturée à l'heure n'a pas déjà une période de retard.
    const referentielCloture = options.ageDepuisCloture !== false && derniere.closed === true;
    const age = maintenant - (Number(derniere.t) + (referentielCloture ? intervalle : 0));
    mesures.ageMin = Math.round(age / 60000);
    if (age > intervalle * tolerance) {
      ajouter('peremption', `dernière bougie vieille de ${mesures.ageMin} min${referentielCloture ? ' depuis la clôture' : ''} (limite ${Math.round(intervalle * tolerance / 60000)} min)`,
        GRAVITE.critique);
    }
  }

  // 6. Bougies aberrantes : amplitude démesurée par rapport à la médiane.
  const amplitudes = liste.filter(b => nombre(b.h) && nombre(b.l)).map(b => Number(b.h) - Number(b.l)).sort((a, b) => a - b);
  if (amplitudes.length >= 10) {
    const mediane = amplitudes[Math.floor(amplitudes.length / 2)];
    if (mediane > 0) {
      const aberrantes = amplitudes.filter(a => a > mediane * rangeAberrant).length;
      if (aberrantes) {
        mesures.anomalies += aberrantes;
        ajouter('amplitude', `${aberrantes} bougie(s) d'amplitude > ${rangeAberrant}× la médiane`,
          aberrantes > amplitudes.length * 0.05 ? GRAVITE.critique : GRAVITE.avertissement);
      }
    }
  }

  // 7. Volume : négatif impossible ; nul partout = fournisseur sans volume.
  if (liste.some(b => nombre(b.v) && Number(b.v) < 0)) {
    ajouter('volume', 'volume négatif détecté', GRAVITE.critique);
  } else if (liste.every(b => nombre(b.v) && Number(b.v) === 0)) {
    ajouter('volume', 'volume à zéro sur toute la série : fournisseur sans volume', GRAVITE.avertissement);
  }

  const critiques = problemes.filter(p => p.gravite === GRAVITE.critique).length;
  const avertissements = problemes.length - critiques;
  // Score : 1 moins la pénalité (un critique bloque, un avertissement entame).
  const score = Math.max(0, Math.min(1,
    1 - Math.min(0.6, critiques * 0.6) - Math.min(0.35, avertissements * 0.08)));

  return {
    ok: critiques === 0,
    score: Math.round(score * 100) / 100,
    critiques,
    avertissements,
    problemes,
    mesures
  };
}

/**
 * Synchronisation temporelle de plusieurs unités de temps : les dernières bougies
 * clôturées doivent décrire le même présent. Un H1 en retard de 3 h sur un M5 ne
 * confirme rien.
 *
 * @param {Array<{timeframe, bougies}>} series
 * @returns {{aligne:boolean, ecarts:Array, raison:string}}
 */
function synchroniser(series, options = {}) {
  const maintenant = options.maintenant || Date.now();
  const ecarts = [];
  const dernieres = [];
  for (const s of (series || [])) {
    const derniere = (s.bougies || []).filter(b => b && b.closed !== false && nombre(b.t)).pop();
    if (!derniere) {
      ecarts.push({ timeframe: s.timeframe, raison: 'aucune bougie clôturée' });
      continue;
    }
    const intervalle = TF_MS[s.timeframe] || null;
    dernieres.push({
      timeframe: s.timeframe,
      t: Number(derniere.t),
      cloture: Math.min(maintenant, Number(derniere.t) + (intervalle || 0)),
      intervalle
    });
  }
  if (dernieres.length < 2) {
    return { aligne: false, ecarts: ecarts.length ? ecarts : [{ raison: 'moins de deux séries' }],
      raison: 'synchronisation invérifiable : moins de deux unités de temps exploitables' };
  }
  const plusRecente = Math.max(...dernieres.map(d => d.cloture));
  for (const d of dernieres) {
    if (!d.intervalle) {
      ecarts.push({ timeframe: d.timeframe, raison: 'unité inconnue' });
      continue;
    }
    const retard = plusRecente - d.cloture;
    if (retard > d.intervalle * 1.25) {
      ecarts.push({ timeframe: d.timeframe,
        raison: `en retard de ${Math.round(retard / 60000)} min sur la série la plus récente` });
    }
    if (maintenant - d.cloture > d.intervalle * 2.5) {
      ecarts.push({ timeframe: d.timeframe,
        raison: `figée depuis ${Math.round((maintenant - d.cloture) / 60000)} min` });
    }
  }
  return {
    aligne: ecarts.length === 0,
    ecarts,
    raison: ecarts.length ? ecarts.map(e => `${e.timeframe || ''} ${e.raison}`.trim()).join(' ; ') : 'séries synchronisées'
  };
}

/**
 * Strict evidence boundary: a closed OHLC candle must be finite, coherent,
 * ordered and actually completed at the supplied decision instant.
 * Legacy descriptive diagnostics retain analyser()'s warning semantics.
 */
function analyserClotures(bougies,options={}) {
  const r=analyser(bougies,{...options,ageDepuisCloture:true});
  const step=Object.hasOwn(TF_MS,options.timeframe)?TF_MS[options.timeframe]:null;
  const at=options.maintenant??Date.now();
  const input=Array.isArray(bougies)?bougies:[];
  const errors=[];
  if(!step||!Number.isFinite(at)||at<0)errors.push('timeframe ou instant de décision invalide');
  let previous=-Infinity;
  for(const b of input){
    if(!b||![b.t,b.o,b.h,b.l,b.c].every(Number.isFinite)||!Number.isSafeInteger(b.t)||b.t<0||b.l<=0||b.h<Math.max(b.o,b.c,b.l)||b.l>Math.min(b.o,b.c)){
      errors.push('OHLC ou horodatage invalide');break;
    }
    if(b.closed!==true||b.t+step>at){errors.push('bougie ouverte ou future');break;}
    if(b.t<=previous){errors.push('horodatage dupliqué ou désordonné');break;}
    previous=b.t;
  }
  if(!Array.isArray(bougies)||input.length!==r.mesures.bougies)errors.push('série invalide');
  if(errors.length){r.ok=false;r.score=0;r.critiques+=errors.length;r.problemes.push(...errors.map(detail=>({type:'preuve-cloture',detail,gravite:GRAVITE.critique})));}
  return r;
}
module.exports = { analyser, analyserClotures, synchroniser, TF_MS, GRAVITE };
