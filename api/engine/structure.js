/**
 * 5trade — analyse de structure sur données EXACTES (OHLCV).
 *
 * Le problème résolu : quand un modèle lit un graphique sur une capture, il
 * approxime les niveaux. Ici tout est calculé depuis les bougies réelles —
 * swings, BOS/CHoCH, FVG, order blocks, liquidité, premium/discount, ATR.
 * Le modèle ne devine plus les prix : il reçoit des nombres et rédige le plan.
 *
 * Toutes les fonctions sont pures (entrée : bougies ; sortie : données
 * chiffrées), donc vérifiables sans réseau.
 */

/** Bougie attendue : { t, o, h, l, c, v }. */
const isCandle = c => c && Number.isFinite(c.h) && Number.isFinite(c.l) && Number.isFinite(c.c);

const Killzones = require('../gestion/killzones');

/**
 * Vrai ATR de Wilder — sert à dimensionner SL/TP.
 *
 * Le calcul précédent était une MOYENNE SIMPLE des TR sur `period` bougies. Wilder
 * lisse : la première valeur est la moyenne des `period` premiers TR, puis chaque
 * valeur suivante vaut `(précédent × (period − 1) + TR) / period`. La différence
 * n'est pas cosmétique : après un mouvement fort, la moyenne simple « oublie » la
 * secousse d'un coup, alors que le lissage la garde plusieurs bougies. Un stop
 * dimensionné sur une volatilité sous-estimée est trop serré — il se fait balayer
 * par le bruit normal du marché.
 */
function atr(candles, period = 14) {
  // Un ATR(14) se calcule sur 14 VRAIS intervalles, donc au moins 15 bougies.
  // L'ancienne version rabotait la période (`Math.min(period, trs.length)`) :
  // avec 3 bougies elle rendait un « ATR 14 » qui était en réalité un ATR de 2
  // intervalles, sans le dire. Les stops se retrouvaient dimensionnés sur deux
  // bougies, et le régime comparé à une référence qui n'existait pas.
  // Mieux vaut ne rien rendre : les appelants ont tous un chemin de repli.
  if (!Array.isArray(candles) || candles.length < period + 1) return null;
  const trs = [];
  for (let i = 1; i < candles.length; i++) {
    const p = candles[i - 1], c = candles[i];
    trs.push(Math.max(c.h - c.l, Math.abs(c.h - p.c), Math.abs(c.l - p.c)));
  }
  const n = period;
  // Amorce : moyenne simple des n premiers TR (c'est ainsi que Wilder démarre).
  let valeur = trs.slice(0, n).reduce((a, x) => a + x, 0) / n;
  // Puis lissage exponentiel de Wilder sur le reste.
  for (let i = n; i < trs.length; i++) valeur = (valeur * (n - 1) + trs[i]) / n;
  return +valeur.toFixed(6);
}

/**
 * Swings (fractals) : un sommet est plus haut que `w` bougies de chaque côté.
 * @returns {Array<{i:number, price:number, type:'high'|'low', t:number}>}
 */
function swings(candles, w = 2) {
  const out = [];
  for (let i = w; i < candles.length - w; i++) {
    const c = candles[i];
    let isHigh = true, isLow = true;
    for (let j = i - w; j <= i + w; j++) {
      if (j === i) continue;
      if (candles[j].h >= c.h) isHigh = false;
      if (candles[j].l <= c.l) isLow = false;
    }
    if (isHigh) out.push({ i, price: c.h, type: 'high', t: c.t });
    if (isLow) out.push({ i, price: c.l, type: 'low', t: c.t });
  }
  return out;
}

/**
 * Structure de marché : tendance, dernier BOS / CHoCH, et les
 * derniers points de repère (HH/HL/LH/LL).
 */
function marketStructure(candles, w = 2) {
  const sw = swings(candles, w);
  const highs = sw.filter(s => s.type === 'high');
  const lows = sw.filter(s => s.type === 'low');

  // Un HH se compare à un SOMMET précédent, un HL à un CREUX précédent.
  // L'ancienne version passait la liste mélangée des sommets et des creux :
  // `prev` pouvait être un creux, donc « cur.price > prev.price » était presque
  // toujours vrai pour un sommet — tout était étiqueté HH, et la lecture de la
  // structure ne valait rien. On étiquette chaque famille séparément.
  const label = (arr) => {
    const seq = [];
    for (let i = 1; i < arr.length; i++) {
      const prev = arr[i - 1], cur = arr[i];
      seq.push({ ...cur, label: cur.price > prev.price
        ? (cur.type === 'high' ? 'HH' : 'HL')
        : (cur.type === 'high' ? 'LH' : 'LL') });
    }
    return seq;
  };
  const labelled = [
    ...label(highs.slice().sort((a, b) => a.i - b.i)),
    ...label(lows.slice().sort((a, b) => a.i - b.i))
  ].sort((a, b) => a.i - b.i);
  const last = candles[candles.length - 1];

  // Tendance : on regarde les 2 derniers sommets et les 2 derniers creux.
  const lastH = highs.slice(-2), lastL = lows.slice(-2);
  let trend = 'range';
  if (lastH.length === 2 && lastL.length === 2) {
    const highUp = lastH[1].price > lastH[0].price;
    const lowUp = lastL[1].price > lastL[0].price;
    if (highUp && lowUp) trend = 'bullish';
    else if (lastH[1].price < lastH[0].price && lastL[1].price < lastL[0].price) trend = 'bearish';
  }

  // BOS / CHoCH : cassure de clôture au-delà du dernier swing, dans le sens
  // ou contre la tendance en place.
  // IMPORTANT : on n'utilise que les bougies CLÔTURÉES. La dernière bougie
  // est en cours de formation et peut encore repasser — un BOS dessus est faux.
  let event = null;
  const refHigh = lastH[lastH.length - 1];
  const refLow = lastL[lastL.length - 1];
  const lastIndex=candles.length-1;
  const prev=candles[lastIndex-1];
  const priorHighs=highs.filter(x=>x.i+w<lastIndex);
  const priorLows=lows.filter(x=>x.i+w<lastIndex);
  const h=priorHighs.at(-1),l=priorLows.at(-1);
  const ph=priorHighs.at(-2),pl=priorLows.at(-2);
  const priorTrend=h&&l&&ph&&pl
    ? h.price>ph.price&&l.price>pl.price?'bullish':h.price<ph.price&&l.price<pl.price?'bearish':'range'
    : 'range';
  if(last&&prev&&last.closed!==false&&prev.closed!==false){
    if(h&&prev.c<=h.price&&last.c>h.price){
      event={type:priorTrend==='bullish'?'BOS':priorTrend==='bearish'?'CHoCH':'BOS',direction:'bullish',level:h.price,at:h.i,pivotAt:h.t,confirmedAt:last.t};
    }else if(l&&prev.c>=l.price&&last.c<l.price){
      event={type:priorTrend==='bearish'?'BOS':priorTrend==='bullish'?'CHoCH':'BOS',direction:'bearish',level:l.price,at:l.i,pivotAt:l.t,confirmedAt:last.t};
    }
  }

  return {
    trend,
    lastSwingHigh: refHigh ? { price: refHigh.price, t: refHigh.t } : null,
    lastSwingLow: refLow ? { price: refLow.price, t: refLow.t } : null,
    event,
    recent: labelled.slice(-6).map(s => ({ label: s.label, price: s.price, t: s.t })),
    counts: { highs: highs.length, lows: lows.length }
  };
}

/** Fair Value Gaps (imbalances sur 3 bougies) encore non comblés. */
function fvgs(candles) {
  const out = [];
  for (let i = 2; i < candles.length; i++) {
    const a = candles[i - 2], c = candles[i];
    if (a.h < c.l) {                          // gap haussier
      const zone = { type: 'bullish', low: a.h, high: c.l, i: i - 1, t: candles[i - 1].t };
      // Deux états différents, longtemps confondus :
      //   • `mitigated` — le prix est ENTRÉ dans la zone (l'écart a été travaillé) ;
      //   • `filled`    — le prix a TRAVERSÉ la zone de part en part.
      // L'ancienne version ne testait que `x.l <= zone.low` et appelait cela
      // « comblé » : un gap à moitié rempli restait annoncé « ouvert, non
      // comblé », donc traité comme une zone vierge par les stratégies.
      const apres = candles.slice(i + 1);
      const filled = apres.some(x => x.l <= zone.low);
      const mitigated = apres.some(x => x.l <= zone.high);
      if (!filled) out.push({ ...zone, mitigated });
    } else if (a.l > c.h) {                    // gap baissier
      const zone = { type: 'bearish', low: c.h, high: a.l, i: i - 1, t: candles[i - 1].t };
      const apres = candles.slice(i + 1);
      const filled = apres.some(x => x.h >= zone.high);
      const mitigated = apres.some(x => x.h >= zone.low);
      if (!filled) out.push({ ...zone, mitigated });
    }
  }
  return out.slice(-6);
}

/**
 * Order blocks : la dernière bougie de sens opposé avant une impulsion
 * (mouvement qui dépasse le haut/bas des `impulse` bougies précédentes).
 */
function orderBlocks(candles, impulse = 3, forceMinAtr = 0.3) {
  const out = [];
  // Une « impulsion » qui dépasse le niveau précédent de 0,01 % est du bruit, pas
  // une impulsion : elle produisait des order blocks dans tous les sens. On exige
  // que le dépassement vaille une fraction d'ATR (0,3 par défaut) — la volatilité
  // de référence, donc un seuil qui s'adapte au marché au lieu d'être un
  // pourcentage fixe arbitraire.
  const a = atr(candles, 14);
  const marge = a ? a * forceMinAtr : 0;
  for (let i = impulse; i < candles.length - 1; i++) {
    const c = candles[i], nxt = candles[i + 1];
    const priorHigh = Math.max(...candles.slice(i - impulse, i).map(x => x.h));
    const priorLow = Math.min(...candles.slice(i - impulse, i).map(x => x.l));
    if (c.c < c.o && nxt.c > priorHigh + marge) {       // OB haussier
      const zone = { type: 'bullish', low: c.l, high: c.h, i, t: c.t };
      const broken = candles.slice(i + 2).some(x => x.c < zone.low);
      if (!broken) out.push(zone);
    } else if (c.c > c.o && nxt.c < priorLow - marge) { // OB baissier
      const zone = { type: 'bearish', low: c.l, high: c.h, i, t: c.t };
      const broken = candles.slice(i + 2).some(x => x.c > zone.high);
      if (!broken) out.push(zone);
    }
  }
  return out.slice(-5);
}

/**
 * Liquidité : sommets (ou creux) quasi égaux → les stops s'y accumulent.
 * Égalité = écart relatif < tol (0,0008 = 0,08 %).
 */
function liquidityPools(candles, tol = 0.0008, w = 2) {
  const sw = swings(candles, w);
  const pools = [];
  // Deux corrections ici :
  //  • le `break` après la première correspondance ignorait le 3e sommet égal :
  //    un amas à trois touches était annoncé « 2 touches » ;
  //  • la division se protégeait mal d'un prix nul (Infinity → amas fantôme).
  // On regroupe donc TOUS les swings équivalents, et on compte les touches.
  const equivalent = (a, b) =>
    Math.abs(a.price - b.price) / Math.max(Math.abs(a.price), 1e-9) <= tol;
  for (const type of ['high', 'low']) {
    const arr = sw.filter(s => s.type === type);
    const vus = new Set();
    for (let i = 0; i < arr.length; i++) {
      if (vus.has(i)) continue;
      const groupe = [i];
      for (let j = i + 1; j < arr.length; j++) {
        if (vus.has(j)) continue;
        if (equivalent(arr[i], arr[j])) groupe.push(j);
      }
      if (groupe.length >= 2) {
        for (const k of groupe) vus.add(k);
        const prix = groupe.reduce((t, k) => t + arr[k].price, 0) / groupe.length;
        pools.push({
          type: type === 'high' ? 'EQH' : 'EQL',
          price: +prix.toFixed(6),
          touches: groupe.length,
          t: arr[groupe[groupe.length - 1]].t
        });
      }
    }
  }
  return pools.slice(-4);
}

/** Premium / discount sur le dernier range significatif. */
function premiumDiscount(candles, w = 2) {
  const sw = swings(candles, w);
  const hi = sw.filter(s => s.type === 'high').slice(-1)[0];
  const lo = sw.filter(s => s.type === 'low').slice(-1)[0];
  if (!hi || !lo) return null;
  const high = Math.max(hi.price, lo.price), low = Math.min(hi.price, lo.price);
  const mid = (high + low) / 2;
  const last = candles[candles.length - 1].c;
  return {
    high: +high.toFixed(6), low: +low.toFixed(6), equilibrium: +mid.toFixed(6),
    position: last > mid ? 'premium' : 'discount',
    // 0,618 / 0,5 / 0,382 : niveaux d'entrée classiques du range
    ote: {
      deep: +(low + (high - low) * 0.618).toFixed(6),
      mid: +mid.toFixed(6),
      shallow: +(low + (high - low) * 0.382).toFixed(6)
    }
  };
}

/** État de la dernière bougie (utile pour dire « le marché vient de… »). */
function lastCandleInfo(candles) {
  const c = candles[candles.length - 1], p = candles[candles.length - 2];
  if (!c) return null;
  const body = Math.abs(c.c - c.o);
  const range = c.h - c.l;
  const upperWick = c.h - Math.max(c.o, c.c);
  const lowerWick = Math.min(c.o, c.c) - c.l;
  return {
    t: c.t, o: c.o, h: c.h, l: c.l, c: c.c,
    direction: c.c > c.o ? 'bullish' : c.c < c.o ? 'bearish' : 'flat',
    bodyRatio: range ? +(body / range).toFixed(3) : 0,
    wick: {
      upper: range ? +(upperWick / range).toFixed(3) : 0,
      lower: range ? +(lowerWick / range).toFixed(3) : 0
    },
    changePct: p && p.c ? +(((c.c - p.c) / p.c) * 100).toFixed(4) : null
  };
}

/**
 * Balayages de liquidité : une mèche dépasse un sommet (ou creux) puis la
 * bougie clôture de l'autre côté. C'est le « raid » : on est venu chercher les
 * stops, pas continuer. Différent d'une simple cassure.
 */
function sweeps(candles, w = 2) {
  const sw = swings(candles, w);
  const out = [];
  for (const s of sw) {
    // Un prix de swing nul rendrait la profondeur infinie : on l'écarte plutôt
    // que de publier « profondeur : Infinity % ».
    const ref = Math.max(Math.abs(s.price), 1e-9);
    for (let i = s.i + w + 1; i < candles.length; i++) {
      const c = candles[i];
      if (s.type === 'high' && c.h > s.price && c.c < s.price) {
        out.push({ type: 'balayage haut', level: +s.price.toFixed(6), extreme: +c.h.toFixed(6),
          at: c.t, reclaimed: true, depth: +(((c.h - s.price) / ref) * 100).toFixed(3) });
        break;
      }
      if (s.type === 'low' && c.l < s.price && c.c > s.price) {
        out.push({ type: 'balayage bas', level: +s.price.toFixed(6), extreme: +c.l.toFixed(6),
          at: c.t, reclaimed: true, depth: +(((s.price - c.l) / ref) * 100).toFixed(3) });
        break;
      }
    }
  }
  return out.sort((a,b)=>a.at-b.at).slice(-4);
}

/**
 * Breakers : un order block qui a été cassé par la clôture. Il change de camp —
 * une zone de demande cassée devient une zone d'offre, et inversement. C'est la
 * « Breaker ∩ FVG » de la stratégie Unicorn.
 */
function breakers(candles, impulse = 3, forceMinAtr = 0.3) {
  const out = [];
  // Même exigence que pour les order blocks : un « breaker » n'a de sens que si
  // l'impulsion qui l'a créé était réelle. Sans ce filtre, un dépassement de
  // 0,01 % suffisait à fabriquer une zone — et la stratégie Unicorn (Breaker ∩ FVG)
  // s'appuyait dessus.
  const a = atr(candles, 14);
  const marge = a ? a * forceMinAtr : 0;
  for (let i = impulse; i < candles.length - 1; i++) {
    const c = candles[i], nxt = candles[i + 1];
    const priorHigh = Math.max(...candles.slice(i - impulse, i).map(x => x.h));
    const priorLow = Math.min(...candles.slice(i - impulse, i).map(x => x.l));
    if (c.c < c.o && nxt.c > priorHigh + marge) {
      const k = candles.slice(i + 2).findIndex(x => x.c < c.l);
      if (k >= 0) out.push({ type: 'breaker baissier', low: +c.l.toFixed(6), high: +c.h.toFixed(6),
        i, t: c.t, brokenAt: candles[i + 2 + k].t });
    } else if (c.c > c.o && nxt.c < priorLow - marge) {
      const k = candles.slice(i + 2).findIndex(x => x.c > c.h);
      if (k >= 0) out.push({ type: 'breaker haussier', low: +c.l.toFixed(6), high: +c.h.toFixed(6),
        i, t: c.t, brokenAt: candles[i + 2 + k].t });
    }
  }
  return out.slice(-4);
}

/**
 * Déplacement : bougie dont le corps dépasse k × ATR. C'est la signature d'une
 * entrée institutionnelle — sans déplacement, une cassure est suspecte.
 */
function displacements(candles, k = 1.5, periode = 14) {
  if (!Array.isArray(candles) || candles.length < periode + 2) return [];
  // L'ATR est celui du MOMENT de la bougie, pas celui d'aujourd'hui. Comparer
  // une bougie d'il y a deux jours à l'ATR actuel faisait rater les déplacements
  // d'une période calme devenue volatile (et inventer des déplacements
  // ordinaires quand la volatilité a chuté). On lisse donc au fil de la série.
  const trs = [];
  for (let i = 1; i < candles.length; i++) {
    const p = candles[i - 1], c = candles[i];
    trs.push(Math.max(c.h - c.l, Math.abs(c.h - p.c), Math.abs(c.l - p.c)));
  }
  let courant = trs.slice(0, periode).reduce((a, x) => a + x, 0) / periode;
  const out = [];
  for (let i = 1; i < candles.length; i++) {
    if (i > periode) courant = (courant * (periode - 1) + trs[i - 1]) / periode;
    if (i < periode || !(courant > 0)) continue;   // pas d'ATR fiable avant
    const c = candles[i];
    const body = Math.abs(c.c - c.o);
    if (body >= courant * k) {
      out.push({ at: c.t, direction: c.c > c.o ? 'haussier' : 'baissier',
        from: c.o, to: c.c, multiple: +(body / courant).toFixed(2) });
    }
  }
  return out.slice(-5);
}

/** Plus haut / plus bas du jour et de la semaine PRÉCÉDENTS (PDH/PDL/PWH/PWL). */
function previousLevels(candles) {
  const day = 86400e3;
  const lastT = candles[candles.length - 1].t;
  const todayStart = Math.floor(lastT / day) * day;
  const before = candles.filter(c => c.t < todayStart);
  if (!before.length) return null;                       // historique trop court
  const prevDayStart = Math.floor(before[before.length - 1].t / day) * day;
  // Borne HAUTE explicite : sans elle, un historique contenant plusieurs jours
  // avant `todayStart` faisait calculer PDH/PDL sur plusieurs sessions.
  const prevDay = before.filter(c => c.t >= prevDayStart && c.t < prevDayStart + day);
  if (!prevDay.length) return null;
  const r = {
    PDH: +Math.max(...prevDay.map(c => c.h)).toFixed(6),
    PDL: +Math.min(...prevDay.map(c => c.l)).toFixed(6)
  };
  const weekStart = todayStart - 7 * day;
  const lastWeek = candles.filter(c => c.t >= weekStart && c.t < todayStart);
  if (lastWeek.length) {
    r.PWH = +Math.max(...lastWeek.map(c => c.h)).toFixed(6);
    r.PWL = +Math.min(...lastWeek.map(c => c.l)).toFixed(6);
  }
  return r;
}

/** Fibonacci du dernier swing : les niveaux de retracement, OTE compris. */
function fibLevels(candles, w = 2) {
  const sw = swings(candles, w);
  const hi = sw.filter(s => s.type === 'high').slice(-1)[0];
  const lo = sw.filter(s => s.type === 'low').slice(-1)[0];
  if (!hi || !lo) return null;
  const top = Math.max(hi.price, lo.price), bot = Math.min(hi.price, lo.price);
  const d = top - bot;
  if (!d) return null;
  // Le sens du swing décide du SENS de lecture du retracement.
  // L'ancienne version faisait toujours `top − d × ratio` : sur un swing
  // baissier (sommet puis creux), les niveaux étaient donc placés du mauvais
  // côté du marché, et un retracement de 0,618 se retrouvait sous le creux.
  const haussier = hi.i > lo.i;   // dernier point = sommet → swing montant
  const niveau = r => (haussier ? top - d * r : bot + d * r);
  const levels = {};
  // Ratios standards uniquement. « 0,705 » n'existe pas dans la suite de
  // Fibonacci : c'était une valeur inventée, intercalée entre 0,618 et 0,786.
  // Les clés sont en notation pointée (« 0.618 ») : « 0,618 » se lisait comme
  // une chaîne à deux éléments pour tout appelant qui découpait sur la virgule.
  for (const [k, ratio] of [['0.236', 0.236], ['0.382', 0.382], ['0.5', 0.5],
    ['0.618', 0.618], ['0.786', 0.786]]) {
    levels[k] = +niveau(ratio).toFixed(6);
  }
  // Zone OTE (61,8 % – 78,6 % du retracement), toujours du côté d'où vient le
  // mouvement : sous le sommet pour un swing haussier, au-dessus du creux sinon.
  const ote = haussier
    ? [+(top - d * 0.786).toFixed(6), +(top - d * 0.618).toFixed(6)]
    : [+(bot + d * 0.618).toFixed(6), +(bot + d * 0.786).toFixed(6)];
  return {
    from: +bot.toFixed(6), to: +top.toFixed(6),
    sens: haussier ? 'haussier (dernier point bas → dernier point haut)' : 'baissier (dernier point haut → dernier point bas)',
    levels,
    ote
  };
}

/** Sessions (heures UTC) : où la liquidité se prend réellement. */
const SESSIONS = [
  { id: 'asie', label: 'Asie (Tokyo)', from: 0, to: 8 },
  { id: 'londres', label: 'Londres', from: 7, to: 16 },
  { id: 'newyork', label: 'New York', from: 12, to: 21 },
  { id: 'overlap', label: 'Chevauchement Londres–New York', from: 12, to: 16 }
];

function sessions(candles) {
  const counts = {};
  for (const s of SESSIONS) counts[s.id] = 0;
  for (const c of candles) {
    const h = new Date(c.t).getUTCHours();
    for (const s of SESSIONS) {
      const inRange = s.from <= s.to ? (h >= s.from && h < s.to) : (h >= s.from || h < s.to);
      if (inRange) counts[s.id]++;
    }
  }
  const now = new Date(candles[candles.length - 1].t).getUTCHours();
  const actives = SESSIONS.filter(s => (s.from <= s.to ? now >= s.from && now < s.to : now >= s.from || now < s.to));
  // La killzone vient de `gestion/killzones` : une seule définition dans le
  // dépôt. Deux fenêtres différentes (7-10 ici, 8-11 dans le rejeu) faisaient
  // apprendre le système sur des heures qu'il ne trade pas.
  const kz = Killzones.pour(candles[candles.length - 1].t);
  return {
    sessionCourante: actives.map(s => s.label).join(' + ') || 'hors séance',
    killZone: kz ? Killzones.libelle(kz) : 'aucune en ce moment',
    killZoneId: kz,
    compteParSession: counts
  };
}

/**
 * Inventaire : TOUT ce que le moteur a identifié, rangé par famille, avec son
 * état. C'est la matière première de l'analyse — rien n'est omis en silence.
 */
function inventory(r) {
  const items = [];
  const add = (famille, label, prix, etat, extra = {}) =>
    items.push({ famille, label, prix: Number.isFinite(prix) ? +(+prix).toFixed(6) : null, etat, ...extra });

  for (const s of (r.structure.recent || [])) add('Structure', s.label, s.price, 'point de repère');
  if (r.structure.event) add('Structure', `${r.structure.event.type} ${r.structure.event.direction}`,
    r.structure.event.level, 'cassure confirmée par la clôture');

  for (const f of r.fvgs) add('Imbalance', `FVG ${f.type === 'bullish' ? 'haussier' : 'baissier'}`,
    (f.low + f.high) / 2,
    f.mitigated ? 'ouvert, déjà partiellement comblé' : 'ouvert (non comblé)',
    { zone: [f.low, f.high], mitigated: !!f.mitigated });
  for (const o of r.orderBlocks) add('Order block', `OB ${o.type === 'bullish' ? 'haussier' : 'baissier'}`,
    (o.low + o.high) / 2, 'valide', { zone: [o.low, o.high] });
  for (const b of r.breakers) add('Breaker', b.type, (b.low + b.high) / 2, 'cassé — a changé de camp', { zone: [b.low, b.high] });
  for (const p of r.liquidity) add('Liquidité', p.type, p.price, 'stops accumulés', { touches: p.touches });
  for (const s of r.sweeps) add('Balayage', s.type, s.level, `balayé puis repris (${s.depth} %)`, { extreme: s.extreme });
  for (const d of r.displacements) add('Déplacement', d.direction, d.to, `corps ${d.multiple} × ATR`);

  if (r.premiumDiscount) {
    add('Range', 'Équilibre (50 %)', r.premiumDiscount.equilibrium, `prix en ${r.premiumDiscount.position}`);
    add('Range', 'OTE 0,618', r.premiumDiscount.ote.deep, 'zone d\'entrée privilégiée');
  }
  if (r.fibLevels) {
    for (const [k, v] of Object.entries(r.fibLevels.levels)) add('Fibonacci', `Retracement ${k.replace('.', ',')}`, v, 'du dernier swing');
  }
  if (r.previousLevels) {
    for (const [k, v] of Object.entries(r.previousLevels)) {
      add('Période précédente', k, v, k.startsWith('P') && k.endsWith('H') ? 'plus haut de référence' : 'plus bas de référence');
    }
  }
  const families = {};
  for (const it of items) families[it.famille] = (families[it.famille] || 0) + 1;
  return { items, total: items.length, parFamille: families };
}

/**
 * Rapport complet, chiffré, prêt à être donné au modèle.
 * @param {Array} candles bougies OHLCV (ordre chronologique)
 * @param {{symbol?:string, timeframe?:string}} meta
 */
function analyze(candles, meta = {}, options = {}) {
  // On ne raisonne que sur des bougies CLÔTURÉES.
  // La dernière bougie d'une source est celle EN COURS de formation : un « BOS »
  // ou un balayage détecté dessus est faux, puisque la clôture peut encore
  // changer avant la fin de l'unité de temps. Ce filtre vit ICI, dans le module,
  // et non chez l'appelant : quatre appelants le faisaient à la main, et le
  // cinquième aurait oublié. (`closed !== false` laisse passer les séries de test,
  // qui ne portent pas ce champ.)
  const closes = (candles || []).filter(c => c && c.closed !== false && isCandle(c));
  const clean = closes;
  if (clean.length < 20) throw new Error('Pas assez de bougies pour analyser (20 minimum)');
  // Vérification de l'ordre chronologique : des bougies désordonnées produisent
  // des swings, FVG, OB, etc. complètement faux.
  for (let i = 1; i < clean.length; i++) {
    if (clean[i].t <= clean[i - 1].t) {
      throw new Error('Bougies non triées par ordre chronologique');
    }
  }
  const last = clean[clean.length - 1];

  // Réglages du moteur : ils changent RÉELLEMENT le calcul, pas seulement le
  // texte affiché. C'est ce qui permet à une stratégie de fonctionner à sa façon.
  const w = Number.isFinite(options.swingsWindow) ? Math.round(options.swingsWindow) : 2;
  const tol = Number.isFinite(options.toleranceLiquidite) ? options.toleranceLiquidite : 0.0008;
  const imp = Number.isFinite(options.impulsion) ? Math.round(options.impulsion) : 3;

  const r = {
    symbol: meta.symbol || null,
    timeframe: meta.timeframe || null,
    candles: clean.length,
    from: clean[0].t, to: last.t,
    lastPrice: last.c,
    atr14: atr(clean, 14),
    parametresUtilises: { swingsWindow: w, toleranceLiquidite: tol, impulsion: imp },
    structure: marketStructure(clean, w),
    fvgs: fvgs(clean),
    orderBlocks: orderBlocks(clean, imp),
    breakers: breakers(clean, imp),
    liquidity: liquidityPools(clean, tol, w),
    sweeps: sweeps(clean, w),
    displacements: displacements(clean),
    previousLevels: previousLevels(clean),
    fibLevels: fibLevels(clean, w),
    sessions: sessions(clean),
    premiumDiscount: premiumDiscount(clean, w),
    lastCandle: lastCandleInfo(clean),
    range20: {
      high: +Math.max(...clean.slice(-20).map(c => c.h)).toFixed(6),
      low: +Math.min(...clean.slice(-20).map(c => c.l)).toFixed(6)
    },
    // Order Flow & Volume Profile intégrés au rapport de structure :
    // Delta cumulé, imbalances bid/ask, absorptions, POC et Value Area (VAH/VAL)
    orderFlow: (() => {
      try {
        const OF = require('./orderFlow');
        return OF.analyserOrderFlow(clean);
      } catch { return null; }
    })(),
    volumeProfile: (() => {
      try {
        const VP = require('./volumeProfile');
        return VP.volumeProfile(clean);
      } catch { return null; }
    })()
  };

  // Niveaux exploitables : ce que le plan doit utiliser comme SL/TP
  const levels = [];
  if (r.volumeProfile && r.volumeProfile.poc) {
    levels.push({ kind: 'POC (Point of Control)', price: r.volumeProfile.poc, side: 'volume' });
    if (r.volumeProfile.vah) levels.push({ kind: 'VAH (Value Area High)', price: r.volumeProfile.vah, side: 'resistance' });
    if (r.volumeProfile.val) levels.push({ kind: 'VAL (Value Area Low)', price: r.volumeProfile.val, side: 'support' });
  }
  if (r.structure.event) levels.push({ kind: r.structure.event.type, price: r.structure.event.level, side: r.structure.event.direction });
  if (r.structure.lastSwingHigh) levels.push({ kind: 'swing high', price: r.structure.lastSwingHigh.price, side: 'resistance' });
  if (r.structure.lastSwingLow) levels.push({ kind: 'swing low', price: r.structure.lastSwingLow.price, side: 'support' });
  for (const f of r.fvgs.slice(-3)) levels.push({ kind: `FVG ${f.type}`, price: +((f.low + f.high) / 2).toFixed(6), zone: [f.low, f.high], side: f.type === 'bullish' ? 'support' : 'resistance' });
  for (const o of r.orderBlocks.slice(-3)) levels.push({ kind: `OB ${o.type}`, price: +((o.low + o.high) / 2).toFixed(6), zone: [o.low, o.high], side: o.type === 'bullish' ? 'support' : 'resistance' });
  for (const b of r.breakers.slice(-2)) levels.push({ kind: b.type, price: +((b.low + b.high) / 2).toFixed(6), zone: [b.low, b.high], side: b.type.includes('haussier') ? 'support' : 'resistance' });
  for (const p of r.liquidity) levels.push({ kind: p.type, price: p.price, side: 'liquidité' });
  for (const s of r.sweeps.slice(-2)) levels.push({ kind: s.type, price: s.level, side: 'liquidité' });
  if (r.previousLevels) {
    for (const [k, v] of Object.entries(r.previousLevels)) levels.push({ kind: k, price: v, side: k.endsWith('H') ? 'resistance' : 'support' });
  }
  if (r.premiumDiscount) {
    levels.push({ kind: 'OTE 0,618', price: r.premiumDiscount.ote.deep, side: 'entrée' });
    levels.push({ kind: 'équilibre', price: r.premiumDiscount.equilibrium, side: 'pivot' });
  }
  r.levels = levels;

  // Inventaire complet : tout ce qui a été identifié, par famille.
  r.inventory = inventory(r);

  // Résumé lisible : c'est ce texte (chiffré) qui part au modèle
  const s = r.structure;
  r.summary = [
    `${r.symbol || 'Actif'} ${r.timeframe || ''} — dernier prix ${r.lastPrice}`,
    `Tendance : ${s.trend}${s.event ? ` · ${s.event.type} ${s.event.direction} à ${s.event.level}` : ''}`,
    s.lastSwingHigh ? `Dernier sommet ${s.lastSwingHigh.price} / dernier creux ${s.lastSwingLow?.price}` : '',
    r.premiumDiscount ? `Range ${r.premiumDiscount.low}–${r.premiumDiscount.high}, équilibre ${r.premiumDiscount.equilibrium} → prix en ${r.premiumDiscount.position}` : '',
    `ATR(14) = ${r.atr14}`,
    r.fvgs.length ? `FVG ouverts : ${r.fvgs.map(f => `${f.type} ${f.low}–${f.high}`).join(' | ')}` : 'Aucun FVG ouvert',
    r.orderBlocks.length ? `Order blocks : ${r.orderBlocks.map(o => `${o.type} ${o.low}–${o.high}`).join(' | ')}` : 'Aucun order block valide',
    r.breakers.length ? `Breakers : ${r.breakers.map(b => `${b.type} ${b.low}–${b.high}`).join(' | ')}` : '',
    r.liquidity.length ? `Liquidité : ${r.liquidity.map(p => `${p.type} ${p.price}`).join(' | ')}` : 'Pas de pool de liquidité évident',
    r.sweeps.length ? `Balayages : ${r.sweeps.map(x => `${x.type} à ${x.level}`).join(' | ')}` : '',
    r.displacements.length ? `Déplacements : ${r.displacements.map(d => `${d.direction} ${d.multiple}×ATR`).join(' | ')}` : '',
    r.previousLevels ? `Période précédente : ${Object.entries(r.previousLevels).map(([k, v]) => `${k} ${v}`).join(' | ')}` : '',
    r.fibLevels ? `Fibonacci du dernier swing (${r.fibLevels.sens}) : ${Object.entries(r.fibLevels.levels).map(([k, v]) => `${k.replace('.', ',')} ${v}`).join(' | ')}` : '',
    r.sessions ? `Session en cours : ${r.sessions.sessionCourante} · kill zone ${r.sessions.killZone}` : '',
    `Dernière bougie : ${r.lastCandle.direction}, mèche haute ${r.lastCandle.wick.upper} / basse ${r.lastCandle.wick.lower}`,
    `Inventaire : ${r.inventory.total} éléments identifiés (${Object.entries(r.inventory.parFamille).map(([k, v]) => `${k} ${v}`).join(', ')})`
  ].filter(Boolean).join('\n');

  return r;
}

/**
 * Évaluation du vocabulaire : pour chaque terme, ce que CE graphique montre
 * réellement, avec sa valeur. Le moteur nomme ainsi chaque brique de son
 * raisonnement avant de conclure — on peut vérifier le verdict au lieu de le
 * croire sur parole, et un terme absent se voit tout de suite.
 */
function vocabulaire(r) {
  const st = r.structure || {}, pd = r.premiumDiscount || {}, se = r.sessions || {};
  const pl = r.previousLevels || {}, fib = r.fibLevels || {};
  const fvgs = r.fvgs || [], obs = r.orderBlocks || [], pools = r.liquidity || [];
  const sw = r.sweeps || [], brk = r.breakers || [], disp = r.displacements || [];
  const ev = st.event || null;
  const f2 = x => (x === null || x === undefined ? null : Number(x).toFixed(2));
  const haussier = d => /buy|bull/i.test(String(d || ''));
  const sens = d => (haussier(d) ? 'haussier' : 'baissier');
  const compte = (arr, t) => arr.filter(z => !t || z.type === t || z.kind === t).length;
  const zone = z => (z.price !== undefined ? f2(z.price) : `${f2(z.low)}–${f2(z.high)}`);

  return [
    { sigle: 'BOS', famille: 'Structure', present: !!ev && ev.type === 'BOS',
      valeur: ev && ev.type === 'BOS' ? `${sens(ev.direction)} à ${f2(ev.level)}` : null,
      lecture: `tendance ${st.trend || 'indéfinie'} · ${compte([ev].filter(Boolean)) ? 'cassure dans le sens de la tendance' : 'aucune cassure de continuation'}` },
    { sigle: 'CHoCH', famille: 'Structure', present: !!ev && ev.type === 'CHoCH',
      valeur: ev && ev.type === 'CHoCH' ? `${sens(ev.direction)} à ${f2(ev.level)}` : null,
      lecture: 'première cassure contre la tendance en place' },
    { sigle: 'MSS', famille: 'Structure', present: !!ev && ev.type === 'CHoCH' && sw.length > 0,
      valeur: ev && ev.type === 'CHoCH' && sw.length ? `décalage après ${sw.length} balayage(s)` : null,
      lecture: 'changement de structure confirmé par une prise de liquidité' },
    { sigle: 'HH/HL', famille: 'Structure', present: st.trend === 'bullish',
      valeur: st.trend === 'bullish' ? 'séquence de sommets et creux ascendants' : null,
      lecture: 'définition d\'une tendance haussière' },
    { sigle: 'LH/LL', famille: 'Structure', present: st.trend === 'bearish',
      valeur: st.trend === 'bearish' ? 'séquence de sommets et creux descendants' : null,
      lecture: 'définition d\'une tendance baissière' },
    { sigle: 'Swing', famille: 'Structure', present: !!(st.lastSwingHigh || st.lastSwingLow),
      valeur: [st.lastSwingHigh && `sommet ${f2(st.lastSwingHigh.price)}`,
        st.lastSwingLow && `creux ${f2(st.lastSwingLow.price)}`].filter(Boolean).join(' · ') || null,
      lecture: 'points de référence de la structure' },
    { sigle: 'OB', famille: 'Zones', present: obs.length > 0,
      valeur: obs.length ? `${obs.length} bloc(s) : ${compte(obs, 'bullish')} haussier(s), ${compte(obs, 'bearish')} baissier(s)` : null,
      lecture: 'dernières bougies opposées avant impulsion' },
    { sigle: 'FVG', famille: 'Zones', present: fvgs.length > 0,
      valeur: fvgs.length ? `${fvgs.length} déséquilibre(s) : ${compte(fvgs, 'bullish')} haussier(s), ${compte(fvgs, 'bearish')} baissier(s)` : null,
      lecture: 'écarts laissés par un déplacement rapide' },
    { sigle: 'Breaker', famille: 'Zones', present: brk.length > 0,
      valeur: brk.length ? `${brk.length} zone(s) retournée(s)` : null,
      lecture: 'order block cassé, devenu zone opposée' },
    { sigle: 'EQH / EQL', famille: 'Zones', present: pools.some(p => /^(EQL|EQH)$/i.test(String(p.type || ''))),
      valeur: pools.filter(p => /^(EQL|EQH)$/i.test(String(p.type || '')))
        .map(p => `${p.type} ${f2(p.price)} (${p.touches} touche(s))`).join(' · ') || null,
      lecture: 'sommets ou creux au même niveau' },
    { sigle: 'Liquidity', famille: 'Zones', present: pools.length > 0,
      valeur: pools.length ? `${pools.length} amas de stops` : null,
      lecture: 'niveaux où la liquidité est accumulée' },
    { sigle: 'Premium', famille: 'Prix', present: pd.position === 'premium',
      valeur: pd.equilibrium ? `prix ${f2(r.lastPrice)} · équilibre ${f2(pd.equilibrium)} · range ${f2(pd.low)}–${f2(pd.high)}` : null,
      lecture: 'moitié haute du range : vente privilégiée' },
    { sigle: 'Discount', famille: 'Prix', present: pd.position === 'discount',
      valeur: pd.equilibrium ? `prix ${f2(r.lastPrice)} · équilibre ${f2(pd.equilibrium)} · range ${f2(pd.low)}–${f2(pd.high)}` : null,
      lecture: 'moitié basse du range : achat privilégié' },
    { sigle: 'OTE', famille: 'Prix', present: !!(pd.ote && pd.ote.deep),
      valeur: pd.ote ? `${f2(pd.ote.deep)}–${f2(pd.ote.shallow)} (retracement 0,618–0,786)` : null,
      lecture: 'zone d\'entrée optimale du dernier mouvement' },
    { sigle: 'PDH / PDL', famille: 'Prix', present: Number.isFinite(pl.PDH) || Number.isFinite(pl.PDL),
      valeur: Number.isFinite(pl.PDH) ? `veille ${f2(pl.PDL)}–${f2(pl.PDH)}` : null,
      lecture: 'repères de la séance précédente' },
    { sigle: 'PWH / PWL', famille: 'Prix', present: Number.isFinite(pl.PWH) || Number.isFinite(pl.PWL),
      valeur: Number.isFinite(pl.PWH) ? `semaine ${f2(pl.PWL)}–${f2(pl.PWH)}` : null,
      lecture: 'repères du contexte large' },
    { sigle: 'Sweep', famille: 'Flux', present: sw.length > 0,
      valeur: sw.length ? `${sw.length} balayage(s) : ${sw.slice(0, 3).map(x => `${x.type} à ${f2(x.level || x.price)}${x.reclaimed ? ' (niveau repris)' : ''}`).join(' · ')}` : null,
      lecture: 'stops pris au-delà d\'un niveau puis retour' },
    { sigle: 'Displacement', famille: 'Flux', present: disp.length > 0,
      valeur: disp.length ? `${disp.length} bougie(s) de déplacement (≥ 1,5 × ATR)` : null,
      lecture: 'signature d\'une entrée institutionnelle' },
    { sigle: 'Kill zone', famille: 'Flux', present: !!se.killZone && se.killZone !== 'aucune en ce moment',
      valeur: `${se.sessionCourante || '—'} · ${se.killZone || 'aucune en ce moment'}`,
      lecture: 'créneaux où la liquidité est prise' },
    { sigle: 'ATR', famille: 'Risque', present: Number.isFinite(r.atr14),
      valeur: Number.isFinite(r.atr14) ? `${f2(r.atr14)} (moyenne 14 bougies)` : null,
      lecture: 'amplitude qui dimensionne le stop et les objectifs' }
  ];
}

module.exports = {
  analyze, vocabulaire, atr, swings, marketStructure, fvgs, orderBlocks, liquidityPools,
  premiumDiscount, lastCandleInfo, sweeps, breakers, displacements,
  previousLevels, fibLevels, sessions, inventory
};
