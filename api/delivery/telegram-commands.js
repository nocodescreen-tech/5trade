'use strict';
/**
 * 5TRADE PRO V2.0 — Suite complète de commandes Telegram (lecture seule & consultatif).
 *
 * Règles strictes de sécurité et de vérité :
 * - Aucune commande ne modifie le compte, le journal ou les stratégies.
 * - Aucun ordre réel courtier (Deriv reste verrouillé 403).
 * - Aucune donnée de prix, signal ou performance inventée : indisponibilité signalée explicitement.
 * - Toute sortie dynamique est échappée en HTML avant envoi.
 */

const { rankOpportunities } = require('../engine/market-radar');
const { evaluateMacroPolicy, formatKinshasaTime } = require('../market-intelligence/macro-policy');
const { computeQuantMetrics } = require('../engine/quant-metrics');
const { detectOvertrading, computePlanAdherence, partitionByLedger } = require('../services/journal-analytics');
const { createCanonicalSignal, validateLevels } = require('../engine/signal-lifecycle');
const { detectStructure, detectLiquidity, detectOrderBlocks, detectFVG, computePremiumDiscount } = require('../engine/smc-zones');
const InstrumentsActifs = require('../core/instruments-actifs');
const Risque = require('../risk/risque');
const JournalSignaux = require('../engine/journal-signaux');
const Sessions = require('../temporal/sessions');

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, ch => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}[ch]));

const TELEGRAM_COMMAND_MANIFEST = Object.freeze([
  { command: 'start', description: 'Accueil, briefing du jour et menu rapide' },
  { command: 'help', description: 'Liste complète de toutes les commandes 5TRADE' },
  { command: 'recap', description: 'Briefing matinal et récapitulatif complet' },
  { command: 'prix', description: 'Cotation réelle (ex: /prix XAUUSD)' },
  { command: 'radar', description: 'Market Radar multi-marchés et scores' },
  { command: 'scan', description: 'Dernier scan multi-marchés enregistré' },
  { command: 'signaux', description: 'Signaux récents et historique canonique' },
  { command: 'smc', description: 'Analyse SMC/ICT (ex: /smc XAUUSD 5m)' },
  { command: 'decision', description: 'Décision moteur 6 niveaux (ex: /decision XAUUSD 5m)' },
  { command: 'eval', description: 'Évaluer un plan (ex: /eval BUY 3640 3630 3660)' },
  { command: 'macro', description: 'Politique macro Kinshasa (ex: /macro XAUUSD)' },
  { command: 'news', description: 'Prochains événements économiques vérifiables' },
  { command: 'sessions', description: 'Heure Kinshasa et sessions de marché actives' },
  { command: 'risque', description: 'État Risk Guard, plafonds et sécurité Deriv' },
  { command: 'taille', description: 'Calculateur taille (ex: /taille 10000 1 3640 3630)' },
  { command: 'positions', description: 'Positions ouvertes dans le journal' },
  { command: 'journal', description: 'Derniers trades et bilan du journal' },
  { command: 'quant', description: 'Métriques Quant Lab, discipline et registres' },
  { command: 'strategies', description: 'Stratégies chargées dans la base' },
  { command: 'marches', description: 'Instruments actifs autorisés (liste blanche)' },
  { command: 'alertes', description: 'Diagnostic du moteur d\'alertes et canaux' },
  { command: 'systeme', description: 'Santé API, latence, modèles IA et file de tâches' }
]);

const MAIN_INLINE_KEYBOARD = [
  [
    { text: '💰 Prix XAUUSD', callback_data: 'cmd:prix' },
    { text: '🧭 Market Radar', callback_data: 'cmd:radar' },
    { text: '🌍 Macro Kinshasa', callback_data: 'cmd:macro' }
  ],
  [
    { text: '🛡️ Risk Guard', callback_data: 'cmd:risque' },
    { text: '🧪 Quant Lab', callback_data: 'cmd:quant' },
    { text: '💼 Positions', callback_data: 'cmd:positions' }
  ],
  [
    { text: '🔄 Actualiser Récap', callback_data: 'recap:refresh' },
    { text: '⚙️ Système V2', callback_data: 'cmd:systeme' },
    { text: '❓ Aide (22 cmds)', callback_data: 'cmd:help' }
  ]
];

const ALIASES = Object.freeze({
  aide: 'help',
  commands: 'help',
  menu: 'help',
  briefing: 'recap',
  matin: 'recap',
  resume: 'recap',
  price: 'prix',
  quote: 'prix',
  xau: 'prix',
  signals: 'signaux',
  horaire: 'sessions',
  kinshasa: 'sessions',
  risk: 'risque',
  size: 'taille',
  lot: 'taille',
  open: 'positions',
  stats: 'quant',
  perf: 'quant',
  strat: 'strategies',
  instruments: 'marches',
  actifs: 'marches',
  alerts: 'alertes',
  diag: 'alertes',
  status: 'systeme',
  statut: 'systeme',
  health: 'systeme',
  sante: 'systeme',
  metrics: 'systeme'
});

function parseTelegramCommand(text) {
  const raw = String(text || '').trim();
  const match = raw.match(/^\/([a-z0-9_]+)(?:@[a-z0-9_]+)?(?:\s+([\s\S]*))?$/i);
  if (!match) return null;
  const rawCmd = match[1].toLowerCase();
  const canonical = ALIASES[rawCmd] || rawCmd;
  const argStr = (match[2] || '').trim();
  const args = argStr ? argStr.split(/\s+/).filter(Boolean) : [];
  return { raw: rawCmd, command: canonical, args, argStr };
}

function normalizeMarketSymbol(input) {
  const raw = String(input || 'XAUUSD').trim();
  if (!raw) return 'frxXAUUSD';
  const upper = raw.toUpperCase();
  if (upper === 'XAUUSD' || upper === 'GOLD' || upper === 'OR') return 'frxXAUUSD';
  if (/^(EURUSD|GBPUSD|USDJPY|AUDUSD|USDCAD|USDCHF|NZDUSD|EURGBP|EURJPY|GBPJPY)$/.test(upper)) {
    return `frx${upper}`;
  }
  return raw;
}

function displaySymbol(sym) {
  return String(sym || 'XAUUSD').replace(/^frx/i, '').toUpperCase();
}

function normalizeTimeframe(tf) {
  const clean = String(tf || '5m').trim().toLowerCase();
  return ['1m', '5m', '15m', '30m', '1h', '4h', '1d'].includes(clean) ? clean : '5m';
}

function kinshasaNowStr() {
  return formatKinshasaTime(Date.now()) || new Date().toISOString();
}

function renderHelp() {
  return {
    texte:
      `📘 <b>5TRADE PRO V2.0 — Commandes Telegram (${TELEGRAM_COMMAND_MANIFEST.length})</b>\n`
      + `🕒 <i>${escapeHtml(kinshasaNowStr())}</i>\n\n`
      + `<b>📡 Marchés &amp; Cotations</b>\n`
      + `• /prix <code>[SYM]</code> — Cotation réelle (défaut XAUUSD)\n`
      + `• /radar — Market Radar multi-marchés &amp; scores\n`
      + `• /scan — Dernier scan multi-marchés\n`
      + `• /marches — Instruments actifs autorisés\n\n`
      + `<b>⚡ Signaux, SMC &amp; Moteur</b>\n`
      + `• /signaux — Signaux récents &amp; historique\n`
      + `• /smc <code>[SYM] [TF]</code> — Structure, OB, FVG, Premium/Discount\n`
      + `• /decision <code>[SYM] [TF]</code> — Décision moteur 6 niveaux\n`
      + `• /eval <code>BUY|SELL ENTRY SL TP1 [SYM]</code> — Évaluation fail-closed\n\n`
      + `<b>🌍 Macro &amp; Sessions</b>\n`
      + `• /macro <code>[SYM]</code> — Politique macro Kinshasa\n`
      + `• /news — Calendrier économique vérifiable\n`
      + `• /sessions — Horloge Kinshasa &amp; sessions actives\n\n`
      + `<b>🛡️ Risque, Journal &amp; Quant Lab</b>\n`
      + `• /recap — Briefing matinal complet\n`
      + `• /risque — Plafonds Risk Guard &amp; verrou Deriv\n`
      + `• /taille <code>CAPITAL RISQUE% ENTRY SL</code> — Calculateur position\n`
      + `• /positions — Positions ouvertes du journal\n`
      + `• /journal — Derniers trades &amp; bilan récent\n`
      + `• /quant — Win Rate, PF, Expectancy, Drawdown, registres\n`
      + `• /strategies — Stratégies chargées\n\n`
      + `<b>⚙️ Système &amp; Alertes</b>\n`
      + `• /alertes — Diagnostic du moteur d'alertes\n`
      + `• /systeme — Santé API, latence, modèles IA &amp; file\n\n`
      + `<i>Mode strictement lecture seule : aucune modification ni ordre courtier n'est exécuté depuis Telegram.</i>`,
    inline_keyboard: MAIN_INLINE_KEYBOARD
  };
}

async function cmdPrix(args, ctx) {
  const sym = normalizeMarketSymbol(args[0]);
  const tf = normalizeTimeframe(args[1] || '5m');
  const market = ctx.Market;
  if (!market || typeof market.getCandles !== 'function') {
    return { texte: `⚠️ <b>Cotation indisponible</b> — module marché non initialisé.`, inline_keyboard: MAIN_INLINE_KEYBOARD };
  }
  try {
    const res = await market.getCandles(sym, tf, 30);
    const candles = Array.isArray(res?.candles) ? res.candles : [];
    if (!candles.length) {
      return { texte: `⚠️ Aucune bougie disponible pour <code>${escapeHtml(displaySymbol(sym))}</code> (${escapeHtml(tf)}).`, inline_keyboard: MAIN_INLINE_KEYBOARD };
    }
    const last = candles[candles.length - 1];
    const prev = candles.length > 1 ? candles[candles.length - 2] : last;
    const price = Number(last.c ?? last.close);
    const prevClose = Number(prev.c ?? prev.close);
    const delta = Number.isFinite(price) && Number.isFinite(prevClose) ? price - prevClose : 0;
    const deltaPct = prevClose ? (delta / prevClose) * 100 : 0;
    const arrow = delta >= 0 ? '🟢 ▲' : '🔴 ▼';
    const high = Number(last.h ?? last.high);
    const low = Number(last.l ?? last.low);
    const source = res.source || res.provider || (res.offline ? 'cache hors ligne' : 'flux');
    return {
      texte:
        `💰 <b>${escapeHtml(displaySymbol(sym))}</b> (<code>${escapeHtml(tf)}</code>)\n`
        + `${arrow} <b>${escapeHtml(Number.isFinite(price) ? price.toFixed(2) : '—')}</b> (${delta >= 0 ? '+' : ''}${delta.toFixed(2)} / ${deltaPct >= 0 ? '+' : ''}${deltaPct.toFixed(2)}%)\n`
        + `• Haut / Bas bougie : <code>${escapeHtml(Number.isFinite(high) ? high.toFixed(2) : '—')}</code> / <code>${escapeHtml(Number.isFinite(low) ? low.toFixed(2) : '—')}</code>\n`
        + `• Source : <i>${escapeHtml(source)}</i>\n`
        + `🕒 <i>${escapeHtml(kinshasaNowStr())}</i>`,
      inline_keyboard: MAIN_INLINE_KEYBOARD
    };
  } catch (err) {
    return {
      texte: `⚠️ <b>Cotation indisponible</b> pour <code>${escapeHtml(displaySymbol(sym))}</code> : ${escapeHtml(err.message)}`,
      inline_keyboard: MAIN_INLINE_KEYBOARD
    };
  }
}

async function cmdRadar(ctx) {
  const actifs = (() => {
    try { return InstrumentsActifs.obtenirActifs() || []; } catch { return []; }
  })();
  const allowedInstruments = actifs.map(a => displaySymbol(a.symbol || a)).filter(Boolean);
  const scanData = ctx.Scan && typeof ctx.Scan.dernierScan === 'function' ? ctx.Scan.dernierScan() : null;
  const rawSignals = Array.isArray(scanData?.signaux) ? scanData.signaux : [];
  const candidates = rawSignals.map(s => {
    const etat = String(s.statut || s.etat || '').toUpperCase();
    return {
      instrument: displaySymbol(s.symbole || s.symbol || s.instrument),
      timeframe: String(s.timeframe || scanData?.tf || '15m').toLowerCase(),
      strategyId: s.strategieId || s.strategie || null,
      regime: s.direction || s.biais || 'UNKNOWN',
      mtfAligned: Boolean(s.mtfAligned || s.mtfOk || etat === 'VALID'),
      nearZone: Boolean(s.nearZone || s.dansZone || s.zone),
      liquiditySwept: Boolean(s.liquiditySwept || s.sweep),
      regimeCompatible: etat !== 'BLOCKED' && etat !== 'INVALID',
      timestamp: Number.isFinite(Number(s.at)) ? Number(s.at) : (Number(scanData?.at) || Date.now())
    };
  });
  const ranked = rankOpportunities({
    candidates,
    allowedInstruments: allowedInstruments.length ? allowedInstruments : ['XAUUSD'],
    allowedTimeframes: ['5m', '15m', '30m', '1h', '4h']
  });
  const header = `🧭 <b>Market Radar V2</b>\n`
    + `• Instruments actifs : <code>${escapeHtml(allowedInstruments.join(', ') || 'Aucun')}</code>\n`
    + `• Dernier scan : <i>${escapeHtml(scanData?.at ? formatKinshasaTime(scanData.at) : 'Aucun scan récent')}</i>\n\n`;
  if (!ranked.length) {
    return {
      texte: header + `Aucune opportunité fraîche classée actuellement.\n<i>Le score radar n'est jamais inventé et ne constitue pas un ordre.</i>`,
      inline_keyboard: MAIN_INLINE_KEYBOARD
    };
  }
  const lines = ranked.slice(0, 8).map((r, i) =>
    `${i + 1}. <b>${escapeHtml(r.instrument)}</b> (${escapeHtml(r.timeframe)}) — Score <b>${escapeHtml(r.score)}</b> · ${escapeHtml(r.regime)}${r.isStale ? ' ⚠️ périmé' : ''}\n`
    + `   <i>${escapeHtml((r.breakdown || []).join(' · ') || 'Aucun critère validé')}</i>`
  );
  return { texte: header + lines.join('\n'), inline_keyboard: MAIN_INLINE_KEYBOARD };
}

async function cmdScan(ctx) {
  const scanData = ctx.Scan && typeof ctx.Scan.dernierScan === 'function' ? ctx.Scan.dernierScan() : null;
  if (!scanData) {
    return { texte: `📡 <b>Scan Marchés</b>\nAucun scan multi-marchés enregistré depuis le démarrage.`, inline_keyboard: MAIN_INLINE_KEYBOARD };
  }
  const sigs = Array.isArray(scanData.signaux) ? scanData.signaux : [];
  const errs = Array.isArray(scanData.erreurs) ? scanData.erreurs : [];
  const body = sigs.length
    ? sigs.slice(0, 10).map(s => `• <code>${escapeHtml(displaySymbol(s.symbole || s.symbol))}</code> (${escapeHtml(s.timeframe || scanData.tf || '—')}) : <b>${escapeHtml(s.statut || s.etat || '—')}</b> · ${escapeHtml(s.direction || '—')}`).join('\n')
    : '• Aucun signal détecté sur le dernier scan.';
  return {
    texte:
      `📡 <b>Dernier Scan Multi-Marchés</b>\n`
      + `• Horodatage : <i>${escapeHtml(scanData.at ? formatKinshasaTime(scanData.at) : '—')}</i>\n`
      + `• UT : <code>${escapeHtml(scanData.tf || '—')}</code> · Marchés : <b>${escapeHtml(scanData.marches ?? sigs.length)}</b>\n\n`
      + body
      + (errs.length ? `\n\n⚠️ <i>${escapeHtml(errs.slice(0, 3).join(' · '))}</i>` : ''),
    inline_keyboard: MAIN_INLINE_KEYBOARD
  };
}

async function cmdSignaux(ctx) {
  const scanData = ctx.Scan && typeof ctx.Scan.dernierScan === 'function' ? ctx.Scan.dernierScan() : null;
  const sigs = Array.isArray(scanData?.signaux) ? scanData.signaux : [];
  let recent = [];
  try {
    if (typeof JournalSignaux.lister === 'function') recent = JournalSignaux.lister(5) || [];
    else if (typeof JournalSignaux.recent === 'function') recent = JournalSignaux.recent(5) || [];
  } catch {}
  const lines = [];
  lines.push(`⚡ <b>Centre des Signaux</b>`);
  lines.push(`• Signaux dernier scan : <b>${sigs.length}</b>`);
  for (const s of sigs.slice(0, 5)) {
    lines.push(`  – <code>${escapeHtml(displaySymbol(s.symbole || s.symbol))}</code> (${escapeHtml(s.timeframe || '—')}) : <b>${escapeHtml(s.statut || s.etat || '—')}</b> ${escapeHtml(s.direction || '')}`);
  }
  if (recent.length) {
    lines.push(`\n📜 <b>Historique récent (${recent.length})</b>`);
    for (const r of recent.slice(0, 5)) {
      lines.push(`  – <code>${escapeHtml(displaySymbol(r.symbole || r.symbol))}</code> · ${escapeHtml(r.direction || r.decision || '—')} · ${escapeHtml(r.statut || '—')}`);
    }
  }
  lines.push(`\n<i>Astuce : utilisez /eval BUY 3640 3630 3660 pour tester un plan fail-closed.</i>`);
  return { texte: lines.join('\n'), inline_keyboard: MAIN_INLINE_KEYBOARD };
}

async function cmdSmc(args, ctx) {
  const sym = normalizeMarketSymbol(args[0]);
  const tf = normalizeTimeframe(args[1] || '5m');
  const market = ctx.Market;
  if (!market || typeof market.getCandles !== 'function') {
    return { texte: `⚠️ Module marché indisponible pour l'analyse SMC.`, inline_keyboard: MAIN_INLINE_KEYBOARD };
  }
  try {
    const res = await market.getCandles(sym, tf, 150);
    const candles = Array.isArray(res?.candles) ? res.candles : [];
    if (candles.length < 15) {
      return { texte: `⚠️ Bougies insuffisantes (${candles.length}) pour calculer SMC sur <code>${escapeHtml(displaySymbol(sym))}</code>.`, inline_keyboard: MAIN_INLINE_KEYBOARD };
    }
    const opts = { instrument: displaySymbol(sym), timeframe: tf };
    const structure = detectStructure(candles, opts);
    const liquidity = detectLiquidity(candles, opts);
    const obs = detectOrderBlocks(candles, opts);
    const fvgs = detectFVG(candles, opts);
    const pd = computePremiumDiscount(candles, opts);
    const obList = Array.isArray(obs) ? obs : (obs?.orderBlocks || []);
    const fvgList = Array.isArray(fvgs) ? fvgs : (fvgs?.fvgs || []);
    const sweepList = Array.isArray(liquidity?.sweeps) ? liquidity.sweeps : [];
    const zoneLabel = pd?.zone || pd?.label || 'UNKNOWN';
    return {
      texte:
        `🧱 <b>Analyse SMC / ICT — ${escapeHtml(displaySymbol(sym))} (${escapeHtml(tf)})</b>\n`
        + `• Biais structurel : <b>${escapeHtml(structure?.bias || structure?.trend || 'NEUTRAL')}</b>\n`
        + `• Zone Premium/Discount : <b>${escapeHtml(zoneLabel)}</b>${Number.isFinite(pd?.positionPct) ? ` (${pd.positionPct.toFixed(1)}%)` : ''}\n`
        + `• Order Blocks détectés : <b>${escapeHtml(obList.length)}</b>\n`
        + `• Fair Value Gaps (FVG) : <b>${escapeHtml(fvgList.length)}</b>\n`
        + `• Sweeps de liquidité : <b>${escapeHtml(sweepList.length)}</b>\n`
        + `• Bougies analysées : <code>${candles.length}</code> (zéro look-ahead)\n`
        + `🕒 <i>${escapeHtml(kinshasaNowStr())}</i>`,
      inline_keyboard: MAIN_INLINE_KEYBOARD
    };
  } catch (err) {
    return { texte: `⚠️ Analyse SMC indisponible : ${escapeHtml(err.message)}`, inline_keyboard: MAIN_INLINE_KEYBOARD };
  }
}

async function cmdDecision(args, ctx) {
  const sym = normalizeMarketSymbol(args[0]);
  const tf = normalizeTimeframe(args[1] || '5m');
  const market = ctx.Market;
  const engine = ctx.DecisionEngine;
  if (!market || !engine || typeof engine.decider !== 'function') {
    return { texte: `⚠️ Moteur de décision indisponible.`, inline_keyboard: MAIN_INLINE_KEYBOARD };
  }
  try {
    const res = await market.getCandles(sym, tf, 150);
    const candles = Array.isArray(res?.candles) ? res.candles : [];
    if (candles.length < 30) {
      return { texte: `⚠️ Bougies insuffisantes (${candles.length}) pour exécuter DecisionEngine.`, inline_keyboard: MAIN_INLINE_KEYBOARD };
    }
    const d = engine.decider(candles, {
      symbol: sym,
      timeframe: tf,
      provider: res?.provider || 'deriv'
    });
    const canon = d?.canonicalSignal || {};
    const blocks = Array.isArray(canon.blocks) ? canon.blocks : [];
    return {
      texte:
        `🧠 <b>Décision Moteur 6 Niveaux — ${escapeHtml(displaySymbol(sym))} (${escapeHtml(tf)})</b>\n`
        + `• Décision : <b>${escapeHtml(d?.decision || 'NO_TRADE')}</b>\n`
        + `• État canonique V2 : <b>${escapeHtml(canon.state || 'BLOCKED')}</b>\n`
        + `• Permission exécution : <b>${canon.executionPermission ? 'OUI' : 'NON (fail-closed)'}</b>\n`
        + `• Zone SMC : <code>${escapeHtml(d?.smcZones?.premiumDiscount?.zone || '—')}</code> · FVG <b>${escapeHtml(d?.smcZones?.fvg?.length ?? 0)}</b> · OB <b>${escapeHtml(d?.smcZones?.orderBlocks?.length ?? 0)}</b>\n`
        + (blocks.length ? `• Motifs de blocage : <i>${escapeHtml(blocks.slice(0, 3).join(' · '))}</i>\n` : '')
        + `<i>Analyse consultative uniquement — aucun ordre courtier.</i>`,
      inline_keyboard: MAIN_INLINE_KEYBOARD
    };
  } catch (err) {
    return { texte: `⚠️ Décision moteur indisponible : ${escapeHtml(err.message)}`, inline_keyboard: MAIN_INLINE_KEYBOARD };
  }
}

async function cmdEval(args, ctx) {
  if (args.length < 4) {
    return {
      texte: `ℹ️ Usage : <code>/eval BUY 3640 3630 3660 [XAUUSD]</code>\nValide la géométrie Entry / SL / TP1 et le statut fail-closed côté serveur.`,
      inline_keyboard: MAIN_INLINE_KEYBOARD
    };
  }
  const direction = String(args[0]).toUpperCase();
  const entry = Number(args[1]);
  const stopLoss = Number(args[2]);
  const tp1 = Number(args[3]);
  const instrument = displaySymbol(args[4] || 'XAUUSD');

  const events = ctx.News && typeof ctx.News.calendrier === 'function' ? ctx.News.calendrier() : null;
  const macro = evaluateMacroPolicy({ events: Array.isArray(events) ? events : null, instrument });
  const levelCheck = validateLevels({ direction, entry, stopLoss, tp1, minRR: 1.5 });
  const sig = createCanonicalSignal({
    instrument,
    direction,
    bias: direction,
    entry,
    stopLoss,
    tp1,
    macroBlocked: macro.blocked,
    dataQualityOk: false,
    riskDecision: { allowed: false, blocks: ['Évaluation consultative Telegram : validation serveur marché et Risk Engine requise'] }
  });
  return {
    texte:
      `🎯 <b>Évaluation Signal Canonique — ${escapeHtml(instrument)} (${escapeHtml(direction)})</b>\n`
      + `• Entry / SL / TP1 : <code>${escapeHtml(entry)}</code> / <code>${escapeHtml(stopLoss)}</code> / <code>${escapeHtml(tp1)}</code>\n`
      + `• Validation géométrique : <b>${levelCheck.ok ? `OK (R:R théorique ${levelCheck.rr})` : `INVALIDE — ${escapeHtml(levelCheck.reason)}`}</b>\n`
      + `• État serveur : <b>${escapeHtml(sig.state)}</b> · Exécution : <b>NON (fail-closed)</b>\n`
      + `• Motifs : <i>${escapeHtml((sig.blocks || []).join(' · '))}</i>`,
    inline_keyboard: MAIN_INLINE_KEYBOARD
  };
}

async function cmdMacro(args, ctx) {
  const instrument = displaySymbol(args[0] || 'XAUUSD');
  const events = ctx.News && typeof ctx.News.calendrier === 'function' ? ctx.News.calendrier() : null;
  const policy = evaluateMacroPolicy({ events: Array.isArray(events) ? events : null, instrument });
  const statut = !policy.dataAvailable
    ? '⚠️ CALENDRIER INDISPONIBLE'
    : policy.blocked
      ? '🔴 RESTRICTION MACRO ACTIVE'
      : '🟢 FENÊTRE MACRO LIBRE';
  const upcoming = (policy.upcomingEvents || []).slice(0, 5).map(ev =>
    `• <code>${escapeHtml(ev.kinshasaTime || ev.scheduled_at)}</code> — <b>${escapeHtml(ev.title)}</b> (${escapeHtml(ev.currency || '—')}, ${escapeHtml(ev.impact || '—')})`
  );
  return {
    texte:
      `🌍 <b>Macro Center (Kinshasa) — ${escapeHtml(instrument)}</b>\n`
      + `🕒 <i>${escapeHtml(kinshasaNowStr())}</i>\n`
      + `• Statut : <b>${statut}</b>\n`
      + (policy.reason ? `• Détail : <i>${escapeHtml(policy.reason)}</i>\n` : '')
      + (upcoming.length ? `\n<b>Prochains événements vérifiables :</b>\n${upcoming.join('\n')}` : `\n<i>Aucun événement vérifiable à afficher.</i>`),
    inline_keyboard: MAIN_INLINE_KEYBOARD
  };
}

async function cmdNews(ctx) {
  const events = ctx.News && typeof ctx.News.calendrier === 'function' ? ctx.News.calendrier() : null;
  if (!Array.isArray(events) || !events.length) {
    return {
      texte: `📰 <b>Calendrier Économique</b>\n⚠️ Aucun événement vérifiable disponible actuellement.\n🕒 <i>${escapeHtml(kinshasaNowStr())}</i>`,
      inline_keyboard: MAIN_INLINE_KEYBOARD
    };
  }
  const now = Date.now();
  const next = events
    .filter(e => e && e.scheduled_at && new Date(e.scheduled_at).getTime() >= now - 3600_000)
    .slice(0, 8);
  const rows = (next.length ? next : events.slice(0, 6)).map(e =>
    `• <code>${escapeHtml(formatKinshasaTime(e.scheduled_at) || e.scheduled_at)}</code> · <b>${escapeHtml(e.currency || '—')}</b> · ${escapeHtml(e.title || '—')} (${escapeHtml(e.impact || '—')})`
  );
  return {
    texte: `📰 <b>Calendrier Économique (Heure Kinshasa)</b>\n\n${rows.join('\n')}`,
    inline_keyboard: MAIN_INLINE_KEYBOARD
  };
}

function cmdSessions(args) {
  const sym = normalizeMarketSymbol(args[0] || 'XAUUSD');
  let st = null;
  try {
    if (Sessions && typeof Sessions.statutMarche === 'function') st = Sessions.statutMarche(sym, Date.now());
  } catch {}
  return {
    texte:
      `🕒 <b>Horloge &amp; Sessions de Marché</b>\n`
      + `• Heure Kinshasa : <b>${escapeHtml(kinshasaNowStr())}</b>\n`
      + `• Heure UTC : <code>${escapeHtml(new Date().toISOString().replace('T', ' ').slice(0, 19))} UTC</code>\n`
      + `• Marché <code>${escapeHtml(displaySymbol(sym))}</code> : <b>${escapeHtml(st?.ouvert ? 'OUVERT' : st?.etat || 'Fermé / Hors session')}</b>\n`
      + (st?.session ? `• Session active : <b>${escapeHtml(st.session)}</b>\n` : '')
      + (st?.detail || st?.raison ? `• Détail : <i>${escapeHtml(st.detail || st.raison)}</i>` : ''),
    inline_keyboard: MAIN_INLINE_KEYBOARD
  };
}

function cmdRisque() {
  const cfg = Risque.configuration ? Risque.configuration() : {};
  const capital = Number(cfg.capital || 1000);
  const risquePct = Number(cfg.risquePct || 1);
  return {
    texte:
      `🛡️ <b>Risk Center &amp; Garde-fous</b>\n`
      + `• Ordres réels Deriv : <b>DÉSACTIVÉS (HTTP 403 — Observation &amp; Recherche)</b>\n`
      + `• Capital de référence : <b>$${escapeHtml(capital.toLocaleString('fr-FR'))}</b>\n`
      + `• Risque max / trade : <b>${escapeHtml(risquePct)}%</b> ($${((capital * risquePct) / 100).toFixed(2)})\n`
      + (cfg.perteJourMaxPct !== undefined ? `• Plafond perte jour : <b>${escapeHtml(cfg.perteJourMaxPct)}%</b>\n` : '')
      + (cfg.perteSemaineMaxPct !== undefined ? `• Plafond perte semaine : <b>${escapeHtml(cfg.perteSemaineMaxPct)}%</b>\n` : '')
      + `\n<i>Astuce : utilisez /taille 10000 1 3640 3630 pour calculer une taille théorique.</i>`,
    inline_keyboard: MAIN_INLINE_KEYBOARD
  };
}

function cmdTaille(args) {
  if (args.length < 4) {
    return {
      texte: `ℹ️ Usage : <code>/taille CAPITAL RISQUE_% ENTRY SL</code>\nExemple : <code>/taille 10000 1 3640 3630</code>`,
      inline_keyboard: MAIN_INLINE_KEYBOARD
    };
  }
  const capital = Number(args[0]);
  const riskPct = Number(args[1]);
  const entry = Number(args[2]);
  const sl = Number(args[3]);
  const dist = Math.abs(entry - sl);
  if (!Number.isFinite(capital) || !Number.isFinite(riskPct) || !Number.isFinite(entry) || !Number.isFinite(sl) || capital <= 0 || riskPct <= 0 || dist <= 0) {
    return { texte: `⚠️ Paramètres invalides : vérifiez que Capital > 0, Risque% > 0 et Entry ≠ SL.`, inline_keyboard: MAIN_INLINE_KEYBOARD };
  }
  const riskUsd = (capital * riskPct) / 100;
  const units = riskUsd / dist;
  return {
    texte:
      `📐 <b>Calculateur Déterministe de Position</b>\n`
      + `• Capital : <code>$${escapeHtml(capital)}</code> · Risque : <code>${escapeHtml(riskPct)}%</code>\n`
      + `• Risque maximal : <b>$${riskUsd.toFixed(2)}</b>\n`
      + `• Distance SL (|${escapeHtml(entry)} - ${escapeHtml(sl)}|) : <code>${dist.toFixed(4)}</code>\n`
      + `• Taille théorique max : <b>${units.toFixed(4)} unités</b>\n`
      + `<i>Calcul local indicatif uniquement — aucun ordre courtier transmis.</i>`,
    inline_keyboard: MAIN_INLINE_KEYBOARD
  };
}

async function cmdPositions(ctx) {
  let openTrades = [];
  try {
    if (ctx.DB && typeof ctx.DB.listTrades === 'function') {
      const list = await ctx.DB.listTrades();
      openTrades = (list || []).filter(t => t.status === 'open');
    }
  } catch {}
  if (!openTrades.length) {
    return {
      texte: `💼 <b>Positions Ouvertes (Journal)</b>\nAucune position ouverte actuellement dans le journal.`,
      inline_keyboard: MAIN_INLINE_KEYBOARD
    };
  }
  const rows = openTrades.slice(0, 10).map(t =>
    `• <code>${escapeHtml(t.pair || t.symbol || '—')}</code> (<b>${escapeHtml(t.direction || '—')}</b>) — Entry: ${escapeHtml(t.entry ?? '—')} | SL: ${escapeHtml(t.sl ?? '—')} | TP: ${escapeHtml(t.tp ?? '—')}`
  );
  return {
    texte: `💼 <b>Positions Ouvertes (${openTrades.length})</b>\n\n${rows.join('\n')}`,
    inline_keyboard: MAIN_INLINE_KEYBOARD
  };
}

async function cmdJournal(ctx) {
  let trades = [];
  try {
    if (ctx.DB && typeof ctx.DB.listTrades === 'function') trades = (await ctx.DB.listTrades()) || [];
  } catch {}
  let st = null;
  try { st = JournalSignaux.stats(); } catch {}
  const recent = trades.slice(-5).reverse().map(t =>
    `• <code>${escapeHtml(t.pair || t.symbol || '—')}</code> (${escapeHtml(t.direction || '—')}) · ${escapeHtml(t.status || '—')} · PnL: ${escapeHtml(t.pnl ?? '—')}`
  );
  return {
    texte:
      `📒 <b>Journal de Trading</b>\n`
      + `• Total enregistré : <b>${trades.length}</b> trade(s)\n`
      + (st ? `• Signaux clôturés : <b>${escapeHtml(st.clos ?? st.total ?? 0)}</b> (✅ ${escapeHtml(st.nbGagnants ?? st.gagnants ?? 0)} / ❌ ${escapeHtml(st.nbPerdants ?? 0)})\n` : '')
      + (recent.length ? `\n<b>5 derniers enregistrements :</b>\n${recent.join('\n')}` : `\n<i>Aucun trade enregistré dans le journal.</i>`),
    inline_keyboard: MAIN_INLINE_KEYBOARD
  };
}

async function cmdQuant(ctx) {
  let trades = [];
  try {
    if (ctx.DB && typeof ctx.DB.listTrades === 'function') trades = (await ctx.DB.listTrades()) || [];
  } catch {}
  const m = computeQuantMetrics(trades);
  const adherence = computePlanAdherence(trades);
  const over = detectOvertrading(trades);
  const ledgers = partitionByLedger(trades);
  const fmt = (v, s = '') => (v === null || v === undefined ? '— (insuffisant)' : `${v}${s}`);
  const ledgerSummary = Object.entries(ledgers).map(([k, v]) => `${k}:${v.length}`).join(' · ');
  return {
    texte:
      `🧪 <b>Quant Lab V2 — Métriques Mesurées</b>\n`
      + `• Trades clôturés : <b>${escapeHtml(m.tradeCount)}</b>\n`
      + `• Win Rate : <b>${escapeHtml(fmt(m.winRate, '%'))}</b> · Profit Factor : <b>${escapeHtml(fmt(m.profitFactor))}</b>\n`
      + `• Expectancy : <b>${escapeHtml(fmt(m.expectancy))}</b> · R moyen : <b>${escapeHtml(fmt(m.averageR, ' R'))}</b>\n`
      + `• Max Drawdown : <b>${escapeHtml(fmt(m.maxDrawdownPct, '%'))}</b> · Sharpe : <b>${escapeHtml(fmt(m.sharpeRatio))}</b>\n`
      + `• Respect du plan : <b>${escapeHtml(adherence.adherencePct !== null ? `${adherence.adherencePct}% (${adherence.evaluated})` : 'Non évalué')}</b>\n`
      + `• Surtrading : <b>${over.overtradingDetected ? `⚠️ Détecté (${over.warnings.length})` : '✅ Aucun'}</b>\n`
      + `• Registres : <code>${escapeHtml(ledgerSummary)}</code>`,
    inline_keyboard: MAIN_INLINE_KEYBOARD
  };
}

async function cmdStrategies(ctx) {
  let list = [];
  try {
    if (typeof ctx.loadAllStrategies === 'function') list = (await ctx.loadAllStrategies()) || [];
    else if (ctx.DB && typeof ctx.DB.listStrategies === 'function') list = (await ctx.DB.listStrategies()) || [];
  } catch {}
  if (!list.length) {
    return { texte: `📚 <b>Stratégies</b>\nAucune stratégie enregistrée actuellement dans la base.`, inline_keyboard: MAIN_INLINE_KEYBOARD };
  }
  const actifs = list.filter(s => s.actif !== false);
  const rows = list.slice(0, 12).map(s =>
    `• ${s.actif === false ? '⏸️' : '✅'} <b>${escapeHtml(s.title || s.titre || s.id)}</b>`
  );
  return {
    texte: `📚 <b>Base de Stratégies (${actifs.length} actives / ${list.length} total)</b>\n\n${rows.join('\n')}`,
    inline_keyboard: MAIN_INLINE_KEYBOARD
  };
}

function cmdMarches() {
  let actifs = [];
  try { actifs = InstrumentsActifs.obtenirActifs() || []; } catch {}
  if (!actifs.length) {
    return { texte: `🎯 <b>Instruments Actifs</b>\nAucun instrument actif configuré.`, inline_keyboard: MAIN_INLINE_KEYBOARD };
  }
  const rows = actifs.map(a =>
    `• <code>${escapeHtml(displaySymbol(a.symbol || a))}</code> (${escapeHtml(a.provider || 'deriv')} · UT ${escapeHtml(a.tf || '5m')})`
  );
  return {
    texte: `🎯 <b>Instruments Actifs Autorisés (${actifs.length})</b>\n\n${rows.join('\n')}`,
    inline_keyboard: MAIN_INLINE_KEYBOARD
  };
}

function cmdAlertes(ctx) {
  const c = ctx.Alerts && typeof ctx.Alerts.get === 'function' ? ctx.Alerts.get() : {};
  const diag = ctx.Alerts && typeof ctx.Alerts.diagnostic === 'function' ? ctx.Alerts.diagnostic() : {};
  const manques = Array.isArray(diag.manques) ? diag.manques : [];
  return {
    texte:
      `🔔 <b>Diagnostic Alertes</b>\n`
      + `• Surveillance : <b>${c.actif ? 'ACTIVE' : 'EN PAUSE'}</b>\n`
      + `• Intervalle : <code>${escapeHtml(Math.round((c.intervalleMs || 60000) / 1000))} s</code>\n`
      + `• Telegram : <b>${c.telegramToken && c.telegramChat ? 'Configuré' : 'Incomplet'}</b> · Email : <b>${c.email ? 'Configuré' : 'Absent'}</b>\n`
      + (manques.length ? `\n⚠️ <b>Points d'attention :</b>\n${manques.slice(0, 5).map(m => `• ${escapeHtml(m)}`).join('\n')}` : `\n✅ Aucun blocage détecté sur la configuration d'alertes.`),
    inline_keyboard: MAIN_INLINE_KEYBOARD
  };
}

function cmdSysteme(ctx) {
  const uptimeSec = Math.round(process.uptime());
  const lat = ctx.apiLatencyTracker && typeof ctx.apiLatencyTracker.snapshot === 'function'
    ? ctx.apiLatencyTracker.snapshot()
    : null;
  const models = ctx.aiModelRegistry && typeof ctx.aiModelRegistry.status === 'function'
    ? ctx.aiModelRegistry.status()
    : null;
  const modelCount = Array.isArray(models) ? models.length : (models && typeof models === 'object' ? Object.keys(models).length : 0);
  return {
    texte:
      `⚙️ <b>Système &amp; Télémétrie V2</b>\n`
      + `• Uptime API : <b>${escapeHtml(uptimeSec)} s</b>\n`
      + `• Latence HTTP : ${lat ? `P50 <code>${escapeHtml(lat.p50Ms ?? '—')} ms</code> · P95 <code>${escapeHtml(lat.p95Ms ?? '—')} ms</code> (${escapeHtml(lat.count ?? 0)} req)` : '<i>Non mesurée</i>'}\n`
      + `• AI Model Registry : <b>${escapeHtml(modelCount)}</b> modèle(s) suivi(s)\n`
      + `• Ordres réels Deriv : <b>DÉSACTIVÉS (403)</b>\n`
      + `🕒 <i>${escapeHtml(kinshasaNowStr())}</i>`,
    inline_keyboard: MAIN_INLINE_KEYBOARD
  };
}

async function executeTelegramCommand(text, ctx = {}) {
  const parsed = parseTelegramCommand(text);
  if (!parsed) {
    return {
      ok: false,
      command: null,
      texte: `Commande non reconnue. Tapez /help pour voir les ${TELEGRAM_COMMAND_MANIFEST.length} commandes disponibles.\n<i>Les modifications de compte et de journal passent par le terminal authentifié.</i>`,
      inline_keyboard: MAIN_INLINE_KEYBOARD
    };
  }

  const { command, args } = parsed;
  switch (command) {
    case 'start':
    case 'recap': {
      const briefing = typeof ctx.genererBriefing === 'function'
        ? await ctx.genererBriefing()
        : { texte: '☀️ <b>Briefing 5trade</b>', inline_keyboard: MAIN_INLINE_KEYBOARD };
      return { ok: true, command, texte: briefing.texte, inline_keyboard: MAIN_INLINE_KEYBOARD };
    }
    case 'help':
      return { ok: true, command, ...renderHelp() };
    case 'prix':
      return { ok: true, command, ...(await cmdPrix(args, ctx)) };
    case 'radar':
      return { ok: true, command, ...(await cmdRadar(ctx)) };
    case 'scan':
      return { ok: true, command, ...(await cmdScan(ctx)) };
    case 'signaux':
      return { ok: true, command, ...(await cmdSignaux(ctx)) };
    case 'smc':
      return { ok: true, command, ...(await cmdSmc(args, ctx)) };
    case 'decision':
      return { ok: true, command, ...(await cmdDecision(args, ctx)) };
    case 'eval':
      return { ok: true, command, ...(await cmdEval(args, ctx)) };
    case 'macro':
      return { ok: true, command, ...(await cmdMacro(args, ctx)) };
    case 'news':
      return { ok: true, command, ...(await cmdNews(ctx)) };
    case 'sessions':
      return { ok: true, command, ...cmdSessions(args) };
    case 'risque':
      return { ok: true, command, ...cmdRisque() };
    case 'taille':
      return { ok: true, command, ...cmdTaille(args) };
    case 'positions':
      return { ok: true, command, ...(await cmdPositions(ctx)) };
    case 'journal':
      return { ok: true, command, ...(await cmdJournal(ctx)) };
    case 'quant':
      return { ok: true, command, ...(await cmdQuant(ctx)) };
    case 'strategies':
      return { ok: true, command, ...(await cmdStrategies(ctx)) };
    case 'marches':
      return { ok: true, command, ...cmdMarches() };
    case 'alertes':
      return { ok: true, command, ...cmdAlertes(ctx) };
    case 'systeme':
      return { ok: true, command, ...cmdSysteme(ctx) };
    default:
      return {
        ok: false,
        command,
        texte: `Commande <code>/${escapeHtml(command)}</code> inconnue. Tapez /help pour voir les ${TELEGRAM_COMMAND_MANIFEST.length} commandes disponibles.`,
        inline_keyboard: MAIN_INLINE_KEYBOARD
      };
  }
}

async function executeTelegramCallback(data, ctx = {}) {
  const key = String(data || '').trim();
  if (key === 'recap:refresh' || key === 'account:status') {
    const res = await executeTelegramCommand('/recap', ctx);
    return { handled: true, toast: 'Récapitulatif transmis', texte: res.texte, inline_keyboard: res.inline_keyboard };
  }
  const cbMap = {
    'cmd:help': ['/help', 'Menu d\'aide affiché'],
    'cmd:prix': ['/prix XAUUSD', 'Cotation XAUUSD transmise'],
    'cmd:radar': ['/radar', 'Market Radar transmis'],
    'cmd:macro': ['/macro XAUUSD', 'Macro Kinshasa transmis'],
    'cmd:risque': ['/risque', 'État Risk Guard transmis'],
    'cmd:quant': ['/quant', 'Métriques Quant Lab transmises'],
    'cmd:positions': ['/positions', 'Positions ouvertes transmises'],
    'cmd:systeme': ['/systeme', 'Télémétrie V2 transmise']
  };
  if (Object.hasOwn(cbMap, key)) {
    const [cmd, toast] = cbMap[key];
    const res = await executeTelegramCommand(cmd, ctx);
    return { handled: true, toast, texte: res.texte, inline_keyboard: res.inline_keyboard };
  }
  return {
    handled: false,
    toast: 'Action indisponible. Le journal et les ordres restent distincts.',
    texte: null,
    inline_keyboard: null
  };
}

module.exports = {
  TELEGRAM_COMMAND_MANIFEST,
  MAIN_INLINE_KEYBOARD,
  parseTelegramCommand,
  executeTelegramCommand,
  executeTelegramCallback,
  escapeHtml
};
