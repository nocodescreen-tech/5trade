/**
 * Chat CRUD — Commandes STRATEGIES.
 * Verbes : MONTRE (lister), ACTIVE / DÉSACTIVE, SUPPRIME.
 *
 * Défaut corrigé : ce module appelait `Registry.lister/creer/activer/
 * desactiver`, qui n'existent pas — `strategy-engine/registry.js` ne gère que
 * les VERSIONS (enregistrer, derniere, comparerVersions…). Résultat mesuré :
 * « montre les stratégies » répondait « Registry.lister is not a function ».
 *
 * Les fiches vivent dans `core/db.js` (listStrategies / saveStrategyRecord /
 * removeStrategyRecord). Le champ `actif` n'existait pas : il est créé ici, et
 * `strategy-engine/selector.js` le LIT — sinon désactiver ne désactiverait rien.
 */

const crypto = require('node:crypto');
const DB = require('../../core/db');
const {monitoringEnabled}=require('../../strategy-engine/library-state');
const { AdaptiveCompiler } = require('../../engine/adaptive-compiler');
const UniversalWF = require('../../engine/universal-walk-forward');
const { normaliserMarchesDeclares } = require('../../core/knowledge-description');
const Frais = require('../../core/frais');

/**
 * Les fiches réelles portent `id` = `man_…` / `srch_…` et un `title` lisible.
 * L'ancienne extraction ne connaissait que `strategy_…` puis « dernier mot du
 * sujet » : « active ca =OB 5 étoiles SMC : Entrée sur déséquilibre
 * institutionnel » cherchait donc une stratégie nommée « institutionnel ».
 */
const ID_PATTERN = /((?:strategy|man|srch)_[A-Za-z0-9_-]+)/i;
const norm = s => String(s || '')
  .toLowerCase()
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, ' ')
  .trim();

/**
 * Résout une fiche : identifiant explicite, sinon titre (exact, puis inclusion
 * unique). Rend `null` si ambigu — deux titres qui se ressemblent ne doivent pas
 * être départagés au hasard.
 */
function resoudre(sujet, toutes) {
  const direct = (String(sujet || '').match(ID_PATTERN) || [])[1];
  if (direct) {
    const parId = toutes.find(s => s.id === direct);
    if (parId) return parId;
  }
  const cible = norm(sujet);
  if (!cible) return null;
  const exact = toutes.filter(s => norm(s.title) === cible || norm(s.id) === cible);
  if (exact.length === 1) return exact[0];
  const contenus = toutes.filter(s => {
    const t = norm(s.title);
    return t && (cible.includes(t) || t.includes(cible));
  });
  return contenus.length === 1 ? contenus[0] : null;
}

async function lister(sujet) {
  const toutes = await DB.listStrategies();
  const actives = toutes.filter(monitoringEnabled);
  const inactives = toutes.filter(s => s.type==='strategy'&&!monitoringEnabled(s));
  const seulementActives = /actives?/i.test(sujet) && !/inactives?|toutes/i.test(sujet);
  return {
    actives: (seulementActives ? actives : toutes).slice(0, 40).map(s => ({
      id: s.id, titre: s.title || s.titre || s.id, actif: monitoringEnabled(s),
      regles: (s.moteur && s.moteur.regles) || s.regles || [],
      marches: s.marches || []
    })),
    total: toutes.length,
    nbActives: actives.length,
    nbInactives: inactives.length
  };
}

/** Bascule le drapeau et vérifie qu'il est bien écrit. */
async function basculer(sujet, actif) {
  const toutes = await DB.listStrategies();
  const fiche = resoudre(sujet, toutes);
  if (!fiche) {
    return {
      erreur: `stratégie introuvable pour « ${String(sujet).slice(0, 60)} »`,
      raison: 'donne son titre exact ou son identifiant (man_… / srch_…)',
      disponibles: toutes.slice(0, 10).map(s => s.title || s.id)
    };
  }
  const id = fiche.id;
  if (fiche.type!=='strategy')return {erreur:'Ce document n’est pas une stratégie'};
  if (fiche.actif === actif && fiche.activationManuelle===true) {
    return { ok: true, id, titre: fiche.title, inchange: true, raison: `déjà ${actif ? 'active' : 'inactive'}` };
  }
  await DB.saveStrategyRecord({ ...fiche, actif, activationManuelle:true });
  return { ok: true, id, titre: fiche.title, actif, raison: `${actif ? 'activée' : 'désactivée'} — le sélecteur en tient compte` };
}

const activer = sujet => basculer(sujet, true);
const desactiver = sujet => basculer(sujet, false);

async function supprimer(sujet, ctx = {}) {
  const toutes = await DB.listStrategies();
  const fiche = resoudre(sujet, toutes);
  if (!fiche) return { erreur: `stratégie introuvable pour « ${String(sujet).slice(0, 60)} »` };
  const id = fiche.id;
  if (ctx.confirmed && typeof DB.removeStrategyRecord === 'function') {
    await DB.removeStrategyRecord(id);
    return {
      ok: true, id, titre: fiche.title, supprimee: true,
      raison: `stratégie « ${fiche.title || id} » supprimée de la base`
    };
  }
  await DB.saveStrategyRecord({ ...fiche, actif: false, activationManuelle:true });
  return {
    ok: true, id, titre: fiche.title, actif: false,
    raison: 'désactivée plutôt que supprimée : l’historique reste utilisable pour l’apprentissage.'
  };
}

function extraireCibleMarche(sujet = '') {
  const s = String(sujet || '');
  const symMatch = s.match(/\b(R_10|R_25|R_50|R_75|R_100|1HZ\d+V|XAUUSD|EURUSD|GBPUSD|USDJPY|BTCUSDT)\b/i);
  const symbol = symMatch ? symMatch[1].toUpperCase() : 'R_75';
  const provider = /XAU|EUR|GBP|JPY/i.test(symbol) ? 'deriv' : /BTC/i.test(symbol) ? 'binance' : 'deriv';
  const tfMatch = s.match(/\b(1m|5m|15m|30m|1h|4h|M1|M5|M15|M30|H1|H4)\b/i);
  const rawTf = tfMatch ? tfMatch[1].toLowerCase() : '5m';
  const tf = /^([mhd])(\d+)$/.test(rawTf) ? rawTf.replace(/^([mhd])(\d+)$/, '$2$1') : rawTf;
  return { symbol, provider, tf };
}

function construireFicheModele(sujet, { symbol, provider, tf }) {
  const titreNet = String(sujet || 'Stratégie QuantLab').replace(/^(?:strat[ée]gie|la\s+strat[ée]gie)\s+/i, '').trim().slice(0, 80) || 'Stratégie QuantLab';
  const marchesTexte = provider === 'deriv'
    ? `Indices synthétiques Deriv : R_10, R_25, R_50, R_75, R_100.`
    : `${symbol} (${provider}).`;
  const hasConcept = /(supply|demand|bos|choch|fvg|ifvg|order\s*block|\bob\b|ema|rsi|macd|bollinger|vwap|crt|turtle\s*soup|sweep|retest|support|r[ée]sistance|s\/r)/i.test(sujet);
  const regleBase = hasConcept ? sujet.trim() : `${sujet.trim()} avec structure de marché (HH/HL, LH/LL), BOS et retest de zone`;
  return [
    `# ${titreNet}`,
    '',
    '## Marchés compatibles',
    marchesTexte,
    '',
    '## Architecture Multi-Timeframe',
    `- Contexte H4 : structure de marché (HH/HL ou LH/LL) et identification des zones principales.`,
    `- Structure H1 : confirmation du biais directionnel par BOS (Break of Structure).`,
    `- Zone M15 : attente du retour du prix dans la zone avec rejet ou CHoCH.`,
    `- Déclenchement ${tf.toUpperCase()} : entrée sur BOS et retest confirmé (${regleBase}).`,
    '',
    '## Conditions d\'achat',
    `1. Structure H4 haussière et biais H1 haussier (BOS).`,
    `2. Retour en zone M15 avec rejet ou CHoCH haussier.`,
    `3. Déclenchement ${tf.toUpperCase()} sur retest confirmé.`,
    '',
    '## Conditions de vente',
    `1. Structure H4 baissière et biais H1 baissier (BOS).`,
    `2. Retour en zone M15 avec rejet ou CHoCH baissier.`,
    `3. Déclenchement ${tf.toUpperCase()} sur retest confirmé.`,
    '',
    '## Invalidation',
    'Stop Loss placé au-delà de l’extremum de la zone avec un tampon de 0.2 ATR.',
    '',
    '## Take Profit',
    'TP1 à 1.5R (prise partielle) et TP2 à 2.5R (objectif principal).'
  ].join('\n');
}

async function redigerContenuStrategie(sujet, cible, ctx) {
  if (typeof ctx?.ia !== 'function') return construireFicheModele(sujet, cible);
  const prompt = [
    'Tu rédiges une fiche de stratégie de trading COMPLÈTE, déterministe et directement backtestable dans 5Trade QuantLab.',
    'Règles strictes :',
    '- Utilise uniquement les sections Markdown : # Titre, ## Marchés compatibles, ## Architecture Multi-Timeframe, ## Conditions d\'achat, ## Conditions de vente, ## Invalidation, ## Take Profit.',
    '- Déclare explicitement les marchés compatibles (ex: Indices synthétiques Deriv : R_10, R_25, R_50, R_75, R_100).',
    `- Déclare explicitement les unités MTF supportées (H4 contexte, H1 structure, M15 zone, et Déclenchement ${cible.tf}).`,
    '- Utilise des concepts reconnus : Supply / Demand, BOS, CHoCH, MSS, HH/HL, LH/LL, FVG, IFVG, Order Block, Turtle Soup, Liquidity Sweep, EMA 9/21, RSI, MACD, Bollinger Bands, VWAP, ATR, Retest.',
    '- N\'ajoute AUCUNE condition vague, subjective ou non modélisable (pas de carnet d\'ordres, pas de session floue, pas d\'incertitude).',
    '- Chiffre Stop Loss (ex: 0.2 ATR au-delà de la zone) et Take Profit (ex: TP1 1.5R, TP2 2.5R).',
    '- Réponds UNIQUEMENT avec le texte Markdown de la fiche, sans commentaire autour.'
  ].join('\n');
  try {
    const rep = await ctx.ia([
      { role: 'system', content: prompt },
      { role: 'user', content: `Crée la fiche complète pour : ${sujet} (marché cible ${cible.symbol} ${cible.provider} ${cible.tf})` }
    ], { maxTokens: 1600, route: 'chat' });
    const txt = String(rep || '').trim();
    if (txt && txt.includes('##')) return txt;
  } catch { /* repli déterministe si IA indisponible */ }
  return construireFicheModele(sujet, cible);
}

/** Crée une stratégie complète, validée pour QuantLab Walk-Forward, et l'enregistre en base. */
async function creer(sujet, ctx = {}) {
  const brut = String(sujet || '').trim();
  if (!brut) return { erreur: 'Décris la stratégie à créer (ex. « crée une stratégie Supply and Demand sur R_75 5m »).' };
  const cible = extraireCibleMarche(brut);
  const content = await redigerContenuStrategie(brut, cible, ctx);
  const titreMatch = content.match(/^#\s+([^\r\n]+)/m);
  const title = (titreMatch ? titreMatch[1] : brut).trim().slice(0, 90);
  const marches = cible.provider === 'deriv'
    ? normaliserMarchesDeclares(['synthetique:deriv'])
    : normaliserMarchesDeclares([`symbol:${cible.symbol.toLowerCase()}`]);

  const doc = {
    id: 'man_' + crypto.randomUUID().slice(0, 8),
    title,
    type: 'strategy',
    actif: true,
    activationManuelle: true,
    source: 'chat-crud',
    marches: marches.length ? marches : ['synthetique:deriv'],
    content,
    knowledgeReview: { statut: 'valide', blocages: [], autoValide: true }
  };

  const compiled = new AdaptiveCompiler().compile(doc, { provider: cible.provider });
  const desc = UniversalWF.decrire(doc, cible);
  if (!compiled.researchExecutable || !desc?.eligible) {
    return {
      erreur: desc?.motif || 'La fiche générée n’est pas encore admissible au Walk-Forward.',
      blocages: desc?.blocages || compiled.plan?.contractErrors || []
    };
  }

  await DB.saveStrategyRecord(doc);
  return {
    ok: true,
    id: doc.id,
    titre: doc.title,
    actif: true,
    quantLabEligible: true,
    cible,
    requiredUnits: desc.requiredUnits,
    operateurs: compiled.plan.stages.map(s => `${s.operatorId}:${s.timeframe}`),
    raison: `Stratégie « ${doc.title} » créée, activée et prête pour le backtest QuantLab (${cible.symbol} ${cible.provider} ${cible.tf}).`
  };
}

/** Modifie une stratégie existante et revalide sa compilation QuantLab. */
async function modifier(sujet, ctx = {}) {
  const toutes = await DB.listStrategies();
  const fiche = resoudre(sujet, toutes);
  if (!fiche) {
    return {
      erreur: `stratégie introuvable pour « ${String(sujet).slice(0, 60)} »`,
      disponibles: toutes.slice(0, 10).map(s => s.title || s.id)
    };
  }
  const cible = extraireCibleMarche(sujet);
  const titreBase = String(fiche.title || 'Stratégie QuantLab').replace(/\s+sur\s+\S+(?:\s+\d+[mhdw])?$/i, '').trim();
  const sujetNet = `${titreBase} (${cible.symbol} ${cible.tf})`.trim();
  const content = await redigerContenuStrategie(sujetNet, cible, ctx);
  const titreMatch = content.match(/^#\s+([^\r\n]+)/m);
  const maj = {
    ...fiche,
    title: titreMatch ? titreMatch[1].trim().slice(0, 90) : fiche.title,
    content,
    actif: true,
    activationManuelle: true,
    knowledgeReview: { statut: 'valide', blocages: [], autoValide: true }
  };
  const compiled = new AdaptiveCompiler().compile(maj, { provider: cible.provider });
  const desc = UniversalWF.decrire(maj, cible);
  if (!compiled.researchExecutable || !desc?.eligible) {
    return {
      erreur: desc?.motif || 'La modification bloque la compilation QuantLab.',
      blocages: desc?.blocages || compiled.plan?.contractErrors || []
    };
  }
  await DB.saveStrategyRecord(maj);
  return {
    ok: true,
    id: maj.id,
    titre: maj.title,
    quantLabEligible: true,
    requiredUnits: desc.requiredUnits,
    raison: `Stratégie « ${maj.title} » mise à jour et admissible dans QuantLab (${cible.symbol} ${cible.tf}).`
  };
}

/** Vérifie ou exécute un backtest Walk-Forward universel QuantLab depuis le chat. */
async function backtester(sujet) {
  const toutes = await DB.listStrategies();
  const fiche = resoudre(sujet, toutes);
  if (!fiche) {
    return {
      erreur: `stratégie introuvable pour « ${String(sujet).slice(0, 60)} »`,
      disponibles: toutes.slice(0, 10).map(s => s.title || s.id)
    };
  }
  const cible = extraireCibleMarche(sujet);
  const desc = UniversalWF.decrire(fiche, cible);
  if (!desc || !desc.eligible) {
    return {
      erreur: desc?.motif || 'Stratégie non admissible au Walk-Forward sur ce marché.',
      blocages: desc?.blocages || []
    };
  }
  try {
    const ProviderCandles = require('../../data-engine/provider-candles');
    const candles = await ProviderCandles.repository(cible.symbol, cible.tf, 1200, cible.provider);
    if (!Array.isArray(candles) || candles.length < 300) {
      return {
        ok: true, id: fiche.id, titre: fiche.title, quantLabEligible: true, cible,
        requiredUnits: desc.requiredUnits,
        raison: `Stratégie « ${fiche.title} » admissible dans QuantLab (${cible.symbol} ${cible.tf}), mais historique local insuffisant (${candles?.length || 0} bougies) — lance le rejeu depuis QuantLab.`
      };
    }
    const fees = Frais.configuration();
    const report = await UniversalWF.executer({
      doc: fiche, symbol: cible.symbol, provider: cible.provider, tf: cible.tf,
      candles, fees, train: 300, test: 150
    });
    const m = report.metrics || report.oos || {};
    return {
      ok: true, id: fiche.id, titre: fiche.title, cible,
      trades: m.trades ?? report.trades?.length ?? 0,
      netR: m.netR ?? null,
      profitFactor: m.profitFactor ?? null,
      winRate: m.winRate ?? null,
      drawdownR: m.maxDrawdownR ?? m.drawdownR ?? null,
      raison: `Backtest Walk-Forward QuantLab exécuté sur ${cible.symbol} ${cible.tf} (recherche, aucun ordre réel).`
    };
  } catch (e) {
    return {
      ok: true, id: fiche.id, titre: fiche.title, quantLabEligible: true, cible,
      requiredUnits: desc.requiredUnits,
      raison: `Stratégie « ${fiche.title} » admissible dans QuantLab (${cible.symbol} ${cible.tf}). Rejeu direct indisponible hors serveur (${e.message}).`
    };
  }
}

module.exports = { lister, creer, modifier, activer, desactiver, supprimer, backtester, resoudre };
