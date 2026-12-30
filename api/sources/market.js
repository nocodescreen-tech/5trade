/**
 * 5trade — moteur de marché temps réel + historique exact.
 *
 * POURQUOI CE MODULE
 * Jusqu'ici l'analyse partait d'une capture d'écran : le modèle devait
 * « lire » des bougies sur une image, ce qui est approximatif par nature.
 * Ici on récupère les bougies OHLCV réelles (REST) et on suit la bougie en
 * cours en direct (WebSocket). L'analyse travaille alors sur des nombres
 * exacts — plus de niveaux devinés.
 *
 * FOURNISSEURS
 *   binance  → par défaut, aucune clé requise. Crypto + proxys utiles :
 *              EURUSDT ≈ EURUSD, PAXGUSDT ≈ or (XAU/USD).
 *   deriv    → indices synthétiques (R_75 = Volatility 75). Prêt, mais l'API
 *              Deriv renvoie actuellement 520 (Cloudflare) depuis ce réseau :
 *              le moteur bascule alors proprement sur binance.
 *   twelvedata → forex/indices, nécessite TWELVEDATA_API_KEY.
 *
 * Dépendance : `ws` (0 sous-dépendance). L'agrégation est déléguée au
 * fournisseur : Binance pousse directement la bougie en cours des klines,
 * donc aucun tick n'est perdu ni mal agrégé.
 */
const WebSocket = require('ws');
const fs = require('fs');
// Memes appels que les alertes et la vision : la connexion est LENTE par
// moments (8,7 s mesurees vers Telegram), et un fetch nu attend indefiniment.
const { fetchAvecReprise } = require('../core/reseau');
const path = require('path');

// Cache disque : permet d'analyser même sans réseau (le buffer mémoire seul
// disparaît à chaque redémarrage du serveur).
const CACHE_FILE = process.env.MARKET_CACHE_FICHIER || path.join(__dirname, '..', '..', 'data', 'market-cache.json');
const CACHE_KEEP = 1500;   // de quoi servir une demande de 1000 bougies

const { TF_MS, TIMEFRAMES, BINANCE_WEEKLY, isNativeGrid, nativeWeeklyCapability } = require('../core/timeframes');

// Native W1 source is kept separate from the generic chart cache and scanner
// until those consumers share the same provider-specific calendar contract.
function parseWeeklyBinanceRows(rows,now,limit){
  if(!Array.isArray(rows)||!Number.isSafeInteger(now)||rows.length>limit)throw Error('Réponse W1 Binance invalide');
  const numeric=x=>((typeof x==='number'||typeof x==='string')&&String(x).trim()!==''&&Number.isFinite(Number(x)))?Number(x):NaN;
  const result=[];
  for(const row of rows){
    if(!Array.isArray(row)||row.length<7)throw Error('Bougie W1 Binance incomplète');
    const [t,o,h,l,c,v,end]=row.slice(0,7).map(numeric);
    if(!isNativeGrid(t,'binance','1w')||t<=0||t>now||end!==t+BINANCE_WEEKLY.step-1||![o,h,l,c,v].every(Number.isFinite)||l<=0||h<Math.max(o,l,c)||l>Math.min(o,c)||v<0||
      (result.length&&t<=result.at(-1).t))throw Error('Horodatage, clôture ou OHLCV W1 Binance invalide');
    result.push({t,o,h,l,c,v,closed:t+BINANCE_WEEKLY.step<=now,provider:'binance'});
  }
  return result;
}

// ─────────────────────────────────────────────────────────────
// Fournisseur : Binance
// ─────────────────────────────────────────────────────────────
const binance = {
  id: 'binance',
  label: 'Binance',
  needsKey: false,
  note: 'Crypto + proxys : EURUSDT ≈ EURUSD, PAXGUSDT ≈ or',
  symbols: [
    { symbol: 'BTCUSDT', tv: 'BINANCE:BTCUSDT', label: 'BTC / USD', kind: 'crypto' },
    { symbol: 'ETHUSDT', tv: 'BINANCE:ETHUSDT', label: 'ETH / USD', kind: 'crypto' },
    { symbol: 'SOLUSDT', tv: 'BINANCE:SOLUSDT', label: 'SOL / USD', kind: 'crypto' },
    { symbol: 'XRPUSDT', tv: 'BINANCE:XRPUSDT', label: 'XRP / USD', kind: 'crypto' },
    { symbol: 'PAXGUSDT', tv: 'BINANCE:PAXGUSDT', label: 'Or tokenisé / USD  (proche XAUUSD)', kind: 'metal' },
    { symbol: 'EURUSDT', tv: 'BINANCE:EURUSDT', label: 'EUR / USD', kind: 'forex' },
    { symbol: 'GBPUSDT', tv: 'BINANCE:GBPUSDT', label: 'GBP / USD', kind: 'forex' }
  ],
  async candles(symbol, tf, count) {
    const now=Date.now(),limit=Math.min(count,1000);
    const url = `https://api.binance.com/api/v3/klines?symbol=${encodeURIComponent(symbol)}` +
      `&interval=${tf}&limit=${limit}`+(tf==='1w'?'&timeZone=0':'');
    const r = await fetchAvecReprise(url);
    if (!r.ok) throw new Error(`Binance REST ${r.status}`);
    const rows = await r.json();
    if(tf==='1w')return parseWeeklyBinanceRows(rows,now,limit);
    return rows.map(k => ({
      t: k[0],                      // epoch ms d'ouverture
      o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5],
      closed: true
    }));
  },
  streamUrl(symbols, tf) {
    const streams = symbols.map(s => `${s.toLowerCase()}@kline_${tf}`).join('/');
    return `wss://stream.binance.com:9443/stream?streams=${streams}`;
  },
  /** Binance envoie {data:{s, k:{t,o,h,l,c,v,x}}} */
  parse(msg) {
    const k = msg && msg.data && msg.data.k;
    if (!k) return null;
    return {
      symbol: msg.data.s,
      candle: { t: k.t, o: +k.o, h: +k.h, l: +k.l, c: +k.c, v: +k.v, closed: !!k.x }
    };
  },

  /**
   * Ticks BRUTS : chaque transaction, telle qu'elle est exécutée.
   * Le flux de bougies n'annonce qu'un OHLC en cours de constitution ; ici on a
   * le prix réel tick par tick (flux « aggTrade » de Binance, gratuit).
   */
  ticks(symbol, onTick) {
    let sock = null, ferme = false;
    const ouvrir = () => {
      if (ferme) return;
      sock = new WebSocket(`wss://stream.binance.com:9443/ws/${symbol.toLowerCase()}@aggTrade`);
      sock.on('message', raw => {
        let d; try { d = JSON.parse(raw); } catch { return; }
        if (d && d.e === 'aggTrade' && d.p) {
          onTick({ t: d.T, prix: +d.p, symbole: symbol, source: 'binance', quantite: +d.q });
        }
      });
      sock.on('error', () => {});
      sock.on('close', () => { if (!ferme) setTimeout(ouvrir, 3000); });
    };
    ouvrir();
    return () => { ferme = true; try { if (sock) sock.close(); } catch {} };
  },
  hasTicks: true
};

// ─────────────────────────────────────────────────────────────
// Fournisseur : Deriv (prêt — indisponible si l'API ne répond pas)
// ─────────────────────────────────────────────────────────────
const deriv = {
  id: 'deriv',
  label: 'Deriv — Volatility, or spot, forex',
  needsKey: false,
  note: 'API v1 (api.derivws.com) — indices synthétiques 24/7, or, forex, crypto. Lecture seule.',
  symbols: [
    // Les codes sont ceux de l'API Deriv ; le ticker TradingView est affiché.
    // Volatility (les plus traités)
    { symbol: 'R_10', tv: 'DERIV:R_10', label: 'Volatility 10', kind: 'synthétique' },
    { symbol: 'R_25', tv: 'DERIV:R_25', label: 'Volatility 25', kind: 'synthétique' },
    { symbol: 'R_50', tv: 'DERIV:R_50', label: 'Volatility 50', kind: 'synthétique' },
    { symbol: 'R_75', tv: 'DERIV:R_75', label: 'Volatility 75', kind: 'synthétique' },
    { symbol: 'R_100', tv: 'DERIV:R_100', label: 'Volatility 100', kind: 'synthétique' },
    { symbol: '1HZ100V', tv: 'DERIV:1HZ100V', label: 'Volatility 100 (1 s)', kind: 'synthétique' },
    // Métaux au comptant — c'est ici que se trouve l'or de TradingView
    { symbol: 'frxXAUUSD', tv: 'DERIV:XAUUSD', label: 'Or / USD — spot', kind: 'métal' },
    { symbol: 'frxXAGUSD', tv: 'DERIV:XAGUSD', label: 'Argent / USD — spot', kind: 'métal' },
    { symbol: 'frxXPTUSD', tv: 'DERIV:XPTUSD', label: 'Platine / USD', kind: 'métal' },
    { symbol: 'frxXPDUSD', tv: 'DERIV:XPDUSD', label: 'Palladium / USD', kind: 'métal' },
    // Forex majeures
    { symbol: 'frxEURUSD', tv: 'DERIV:EURUSD', label: 'EUR / USD', kind: 'forex' },
    { symbol: 'frxGBPUSD', tv: 'DERIV:GBPUSD', label: 'GBP / USD', kind: 'forex' },
    { symbol: 'frxUSDJPY', tv: 'DERIV:USDJPY', label: 'USD / JPY', kind: 'forex' },
    { symbol: 'frxUSDCHF', tv: 'DERIV:USDCHF', label: 'USD / CHF', kind: 'forex' },
    { symbol: 'frxUSDCAD', tv: 'DERIV:USDCAD', label: 'USD / CAD', kind: 'forex' },
    { symbol: 'frxAUDUSD', tv: 'DERIV:AUDUSD', label: 'AUD / USD', kind: 'forex' },
    { symbol: 'frxNZDUSD', tv: 'DERIV:NZDUSD', label: 'NZD / USD', kind: 'forex' },
    // Forex croisées
    { symbol: 'frxEURGBP', tv: 'DERIV:EURGBP', label: 'EUR / GBP', kind: 'forex' },
    { symbol: 'frxEURJPY', tv: 'DERIV:EURJPY', label: 'EUR / JPY', kind: 'forex' },
    { symbol: 'frxGBPJPY', tv: 'DERIV:GBPJPY', label: 'GBP / JPY', kind: 'forex' },
    { symbol: 'frxEURCHF', tv: 'DERIV:EURCHF', label: 'EUR / CHF', kind: 'forex' },
    { symbol: 'frxAUDJPY', tv: 'DERIV:AUDJPY', label: 'AUD / JPY', kind: 'forex' },
    { symbol: 'frxGBPCHF', tv: 'DERIV:GBPCHF', label: 'GBP / CHF', kind: 'forex' },
    // Indices
    { symbol: 'OTC_SPC', tv: 'DERIV:OTC_SPC', label: 'US 500 — OTC Deriv', kind: 'indice' },
    { symbol: 'OTC_NDX', tv: 'DERIV:OTC_NDX', label: 'US Tech 100 — OTC Deriv', kind: 'indice' },
    { symbol: 'OTC_DJI', tv: 'DERIV:OTC_DJI', label: 'Wall Street 30 — OTC Deriv', kind: 'indice' },
    { symbol: 'OTC_FCHI', tv: 'DERIV:OTC_FCHI', label: 'France 40 — OTC Deriv', kind: 'indice' },
    { symbol: 'OTC_GDAXI', tv: 'DERIV:OTC_GDAXI', label: 'Germany 40 — OTC Deriv', kind: 'indice' },
    { symbol: 'OTC_FTSE', tv: 'DERIV:OTC_FTSE', label: 'UK 100 — OTC Deriv', kind: 'indice' },
    { symbol: 'OTC_N225', tv: 'DERIV:OTC_N225', label: 'Japan 225 — OTC Deriv', kind: 'indice' },
    { symbol: 'OTC_HSI', tv: 'DERIV:OTC_HSI', label: 'Hong Kong 50 — OTC Deriv', kind: 'indice' },
    { symbol: 'OTC_SX5E', tv: 'DERIV:OTC_SX5E', label: 'Euro 50 — OTC Deriv', kind: 'indice' },
    // Boom / Crash — très traités chez Deriv
    { symbol: 'BOOM500', tv: 'DERIV:BOOM500', label: 'Boom 500', kind: 'synthétique' },
    { symbol: 'CRASH500', tv: 'DERIV:CRASH500', label: 'Crash 500', kind: 'synthétique' },
    { symbol: 'BOOM1000', tv: 'DERIV:BOOM1000', label: 'Boom 1000', kind: 'synthétique' },
    { symbol: 'CRASH1000', tv: 'DERIV:CRASH1000', label: 'Crash 1000', kind: 'synthétique' },
    // Crypto
    { symbol: 'cryBTCUSD', tv: 'DERIV:BTCUSD', label: 'BTC / USD — flux Deriv (hors spot Binance)', kind: 'crypto' },
    { symbol: 'cryETHUSD', tv: 'DERIV:ETHUSD', label: 'ETH / USD — flux Deriv (hors spot Binance)', kind: 'crypto' }
  ],
  // L'ancien point d'entrée ws.derivws.com/websockets/v3 est obsolète (520).
  // L'API v1 expose un WebSocket public pour les données de marché : aucune
  // clé, aucune authentification. (Le trading, lui, exige un token via OTP.)
  ws: 'wss://api.derivws.com/trading/v1/options/ws/public',
  granularity: tf => {
    if(!Object.hasOwn(TF_MS,tf))throw Error('Unité Deriv non native : '+tf);
    return Math.round(TF_MS[tf] / 1000);
  },
  historicalSession(date,symbol){return require('./deriv-historical-sessions').fetchDay({date,symbol},{timeoutMs:6000});},
  /** Un aller-retour sur le WebSocket public, en attendant `want`. */
  _askOnce(payload, want, ms = 12000) {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(this.ws, { handshakeTimeout: ms });
      let settled = false;
      const req_id = payload.req_id ?? 1;
      const done = (fn, arg) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { if (socket.readyState === WebSocket.CONNECTING) socket.terminate(); else socket.close(); } catch {}
        fn(arg);
      };
      const timer = setTimeout(() => done(reject, new Error('Deriv : délai dépassé')), ms);
      socket.on('open', () => {
        try { socket.send(JSON.stringify({ ...payload, req_id })); }
        catch { done(reject, new Error('Deriv : envoi WebSocket impossible')); }
      });
      socket.on('message', raw => {
        let d; try { d = JSON.parse(raw.toString()); } catch { return; }
        if (d.req_id !== req_id) return;
        if (d.error) return done(reject, new Error('Deriv : ' + d.error.message));
        if (d.msg_type === want) done(resolve, d);
      });
      socket.on('error', e => done(reject, new Error('Deriv : ' + e.message)));
      socket.on('close', () => done(reject, new Error('Deriv : socket fermé avant réponse')));
    });
  },
  /**
   * Deriv ferme parfois la toute première connexion (ECONNRESET observé en
   * pratique). Comme c'est transitoire et sans gravité, on retente une fois
   * plutôt que de faire échouer l'affichage du graphique.
   */
  async _ask(payload, want, ms = 12000, essais = 2) {
    for (let i = 1; i <= essais; i++) {
      try { return await this._askOnce(payload, want, ms); }
      catch (e) {
        const transitoire = /ECONNRESET|ECONNREFUSED|socket hang|socket fermé|délai dépassé|timeout/i.test(e.message);
        if (i === essais || !transitoire) throw e;
        await new Promise(r => setTimeout(r, 800));
      }
    }
  },
  _toCandles(list) {
    return (list || []).map(c => ({
      // Temps d'OUVERTURE de la bougie — le seul repère cohérent avec le flux
      // temps réel, qui envoie « open_time ». Utiliser « epoch » ici produisait
      // des bougies décalées d'une période : le direct arrivait avec un
      // horodatage antérieur au dernier point affiché, le graphique l'ignorait
      // et semblait donc FIGÉ (alors que les données arrivaient bien).
      t: (c.open_time !== undefined ? c.open_time : c.epoch) * 1000,
      o: +c.open, h: +c.high, l: +c.low, c: +c.close, v: 0, closed: true
    }));
  },
  async candles(symbol, tf, count) {
    const d = await this._ask({
      ticks_history: symbol, adjust_start_time: 1, count,
      end: 'latest', style: 'candles', granularity: this.granularity(tf), req_id: 1
    }, 'candles');
    return this._toCandles(d.candles);
  },
  streamUrl() { return this.ws; },
  onOpen(ws, symbols, tf) {
    symbols.forEach((s, i) => ws.send(JSON.stringify({
      ticks_history: s, adjust_start_time: 1, count: 1, end: 'latest',
      style: 'candles', granularity: this.granularity(tf), subscribe: 1, req_id: i + 1
    })));
  },
  /** Le direct arrive en msg_type « ohlc » (la bougie en cours se met à jour). */
  parse(msg) {
    if (msg.msg_type !== 'ohlc' || !msg.ohlc) return null;
    const o = msg.ohlc;
    if (typeof o.symbol !== 'string' || !o.symbol || [o.open_time, o.open, o.high, o.low, o.close].some(v => v == null || v === '' || !Number.isFinite(Number(v)))) return null;
    if (+o.open_time <= 0 || +o.low <= 0 || +o.high < Math.max(+o.open, +o.close, +o.low) || +o.low > Math.min(+o.open, +o.close)) return null;
    // Clôture déduite du temps porteur : si le tick (epoch) est postérieur à
    // la fin de la période de la bougie (open_time + granularity), elle est
    // nécessairement clôturée. Complète la fermeture par roulement
    // (applyStreamCandle) : un dernier update reçu après la borne de clôture
    // porte enfin closed:true, au lieu de false à perpétuité.
    const bougieCloturee =
      Number(o.granularity) > 0 && Number(o.epoch) > 0
      && (Number(o.open_time) + Number(o.granularity)) * 1000 <= Number(o.epoch) * 1000;
    return {
      symbol: o.symbol,
      candle: { t: o.open_time * 1000, o: +o.open, h: +o.high, l: +o.low, c: +o.close, v: 0, closed: bougieCloturee }
    };
  },

  /**
   * Ticks BRUTS de Deriv : l'abonnement « ticks » livre chaque cotation dès
   * qu'elle est publiée, sans passer par une bougie. C'est le temps réel le
   * plus fin que la source expose.
   */
  ticks(symbol, onTick) {
    let sock = null, ferme = false;
    const ouvrir = () => {
      if (ferme) return;
      sock = new WebSocket(this.ws);
      sock.on('open', () => {
        try { sock.send(JSON.stringify({ ticks: symbol, subscribe: 1 })); } catch {}
      });
      sock.on('message', raw => {
        let d; try { d = JSON.parse(raw); } catch { return; }
        if (d && d.msg_type === 'tick' && d.tick && d.tick.symbol === symbol &&
            d.tick.epoch != null && d.tick.quote != null && d.tick.quote !== '' &&
            Number.isFinite(Number(d.tick.epoch)) && Number(d.tick.epoch) > 0 &&
            Number.isFinite(Number(d.tick.quote)) && Number(d.tick.quote) > 0) {
          onTick({ t: d.tick.epoch * 1000, prix: +d.tick.quote, symbole: d.tick.symbol, source: 'deriv' });
        }
      });
      sock.on('error', () => {});
      sock.on('close', () => { if (!ferme) setTimeout(ouvrir, 3000); });
    };
    ouvrir();
    return () => { ferme = true; try { if (sock) sock.close(); } catch {} };
  },
  hasTicks: true
};

// ─────────────────────────────────────────────────────────────
// Fournisseur : Twelve Data (forex / indices, clé requise)
// ─────────────────────────────────────────────────────────────
const twelvedata = {
  id: 'twelvedata',
  label: 'Twelve Data (forex, indices)',
  needsKey: true,
  note: 'Nécessite TWELVEDATA_API_KEY (offre gratuite disponible).',
  symbols: [
    { symbol: 'XAU/USD', label: 'Or / USD', kind: 'metal' },
    { symbol: 'EUR/USD', label: 'EUR / USD', kind: 'forex' },
    { symbol: 'GBP/USD', label: 'GBP / USD', kind: 'forex' },
    { symbol: 'US30', label: 'Dow Jones 30', kind: 'index' },
    { symbol: 'NAS100', label: 'Nasdaq 100', kind: 'index' }
  ],
  async candles(symbol, tf, count) {
    if(tf==='1w')throw Error('W1 Twelve Data non intégré dans le moteur 5Trade');
    const key = process.env.TWELVEDATA_API_KEY;
    if (!key) throw new Error('TWELVEDATA_API_KEY absente');
    // Twelve Data's intraday timestamp defaults depend on the asset class.
    // Request UTC explicitly and use the provider's native interval spelling.
    const interval = tf.endsWith('m') ? tf + 'in' : tf === '1d' ? '1day' : tf;
    const timezone = tf === '1d' ? '' : '&timezone=UTC';
    const url = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(symbol)}` +
      `&interval=${interval}${timezone}&outputsize=${count}&apikey=${key}`;
    const r = await fetchAvecReprise(url);
    const d = await r.json();
    if (d.status === 'error' || !d.values) throw new Error('Twelve Data : ' + (d.message || 'réponse invalide'));
    return d.values.map(v => ({
      t: new Date(v.datetime.replace(' ', 'T') + 'Z').getTime(),
      o: +v.open, h: +v.high, l: +v.low, c: +v.close, v: +(v.volume || 0), closed: true
    })).reverse();
  },
  streamUrl() { return null; },   // le direct passe par le polling REST
  parse() { return null; }
};

const PROVIDERS = { binance, deriv, twelvedata };

const activeProvider = () => {
  const id = (process.env.MARKET_PROVIDER || 'binance').toLowerCase();
  return PROVIDERS[id] || binance;
};

const providerStatus = () => {
  const p = activeProvider();
  return {
    provider: p.id, label: p.label, needsKey: p.needsKey,
    configured: !p.needsKey || !!process.env.TWELVEDATA_API_KEY,
    note: p.note,
    timeframes: TIMEFRAMES,
    weeklyCapability:nativeWeeklyCapability(p.id),
    available: Object.values(PROVIDERS).map(x => ({ id: x.id, label: x.label, needsKey: x.needsKey, ticks: !!x.ticks,weeklyCapability:nativeWeeklyCapability(x.id) }))
  };
};

/**
 * Résolution STRICTE du fournisseur.
 *
 * Avant : `PROVIDERS[id] || activeProvider()`. Un identifiant inconnu — faute de
 * frappe, ancien nom, symbole d'une autre source — était silencieusement servi
 * par le fournisseur actif. On interrogeait donc une source qui ne connaissait
 * pas l'instrument, et le vide ressemblait à « pas de données » au lieu d'être
 * une erreur. Une panne silencieuse coûte plus cher qu'un refus explicite.
 */
function providerById(id) {
  const cle = String(id || '').toLowerCase().trim();
  const p = Object.hasOwn(PROVIDERS, cle) ? PROVIDERS[cle] : null;
  if (!p) {
    const err = new Error(`Fournisseur inconnu : « ${id} » — disponibles : ${Object.keys(PROVIDERS).join(', ')}`);
    err.code = 'FOURNISSEUR_INCONNU';
    throw err;
  }
  return p;
}

/**
 * Un symbole demandé à un fournisseur qui ne le sert pas est une erreur, pas une
 * absence de données. On ne le déduit pas d'une liste qu'on suppose complète :
 * on le prouve quand le symbole figure chez un AUTRE fournisseur.
 */
/**
 * Fournisseur à utiliser quand l'appelant n'en impose pas : celui qui liste
 * réellement le symbole. On ne remplace jamais un instrument par un autre — on
 * évite de le demander à une source qui ne le connaît pas.
 */
function fournisseurPour(symbol) {
  const actif = activeProvider();
  const sert = p => Array.isArray(p.symbols)
    && p.symbols.some(s => String(s.symbol || s).toUpperCase() === String(symbol).toUpperCase());
  if (sert(actif)) return actif;
  const autre = Object.values(PROVIDERS).find(sert);
  if (autre) return autre;
  throw new Error(`Symbole « ${symbol} » absent de tous les fournisseurs configurés`);
}

function verifierSymbole(p, symbol) {
  const nom = s => String((s && s.symbol) || s || '').toUpperCase();
  const cible = nom(symbol);
  const chez = Object.entries(PROVIDERS)
    .filter(([k, v]) => k !== p.id && Array.isArray(v.symbols) && v.symbols.some(s => nom(s) === cible))
    .map(([k]) => k);
  if (chez.length && !(Array.isArray(p.symbols) && p.symbols.some(s => nom(s) === cible))) {
    const err = new Error(`Symbole « ${symbol} » servi par ${chez.join(', ')}, pas par « ${p.id} »`);
    err.code = 'SYMBOLE_HORS_FOURNISSEUR';
    throw err;
  }
  return true;
}

/**
 * Tous les symboles de TOUS les fournisseurs, chacun étiqueté de sa source :
 * un même écran peut ainsi suivre R_75 (Deriv) et BTCUSDT (Binance).
 */
const listSymbols = () => Object.values(PROVIDERS).flatMap(p =>
  p.symbols
    .filter(s => !(p.needsKey && !process.env.TWELVEDATA_API_KEY))
    .map(s => ({ ...s, provider: p.id, providerLabel: p.label }))
);

// ─────────────────────────────────────────────────────────────
// Cache de bougies + flux temps réel
// ─────────────────────────────────────────────────────────────
const buffers = new Map();          // "provider|symbol|tf" -> candles[]
// Date de derniere mise a jour de chaque buffer. Un buffer trop vieux ne doit
// plus etre servi : sinon une lecture repete la meme bougie morte.
const bufferMaj = new Map();
// Au-dela de ce delai, on redemande la source plutot que de servir le buffer.
const FRAICHEUR_MS = 3000;
const subscribers = new Set();      // {provider, symbol, tf, onCandle}
const streams = new Map(); // fournisseur + timeframe => connexion indépendante
// Reconnexion du flux : on compte les tentatives CONSECUTIVES pour espacer les
// essais (3 s, 6 s, 9 s… plafonnees a 30 s) et abandonner au-dela. Sans borne, un
// fournisseur durablement injoignable etait martele toutes les 3 s, indefiniment.
const MAX_ESSAIS_FLUX = 8;


const keyOf = (p, s, tf) => `${p}|${s}|${tf}`;

// ─── Cache disque (mode hors ligne) ───
function loadCache() {
  try {
    if (!fs.existsSync(CACHE_FILE)) return 0;
    const data = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
    let n = 0;
    for (const [k, v] of Object.entries(data)) {
      if (Array.isArray(v) && v.length && !buffers.has(k)) {
        buffers.set(k, v);
        bufferMaj.set(k, 0); // disk history is never a fresh live quote
        n++;
      }
    }
    return n;
  } catch { return 0; }
}

let cacheTimer = null;
/** Écriture différée : on ne touche pas au disque à chaque tick. */
function saveCacheSoon() {
  if (cacheTimer) return;
  cacheTimer = setTimeout(() => {
    cacheTimer = null;
    try {
      fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
      const out = {};
      for (const [k, v] of buffers) out[k] = v.slice(-CACHE_KEEP);
      fs.writeFileSync(CACHE_FILE, JSON.stringify(out));
    } catch { /* disque indisponible : ce n'est qu'un cache */ }
  }, 5000);
}

/** Nombre de séries disponibles hors ligne (pour l'interface). */
function cacheInfo() {
  // Auto-suffisant : si rien n'est en mémoire (serveur fraîchement démarré),
  // on lit le disque d'abord — sinon l'interface annoncerait « 0 série »
  // alors que le cache existe.
  if (!buffers.size) loadCache();
  const series = [];
  for (const [k, v] of buffers) {
    const [provider, symbol, tf] = k.split('|');
    if (v.length) series.push({ provider, symbol, tf, candles: v.length, last: v[v.length - 1].t });
  }
  return { cached: series.length, series: series.sort((a, b) => b.last - a.last).slice(0, 20) };
}

/**
 * Bougies exactes (REST pour l'historique, buffer live si disponible).
 * Si le réseau échoue, on sert le cache : l'analyse reste possible hors ligne.
 * @returns {Promise<{candles:Array, provider:string, source:string, offline?:boolean}>}
 */
/**
 * La DERNIÈRE bougie d'une série historique est en cours de formation, pas
 * clôturée. Les sources renvoient pourtant « closed: true » partout, et le front
 * en conclut que la série est complète — le graphique restait alors immobile
 * pendant que le prix, lui, bougeait. On corrige une fois pour tous les
 * fournisseurs plutôt que dans chacun.
 */
function marquerEnCours(liste, tf, now = Date.now()) {
  const step = TF_MS[tf];
  if (!step || !Array.isArray(liste)) throw new Error('Série temporelle invalide');
  return liste.map(b => ({ ...b, closed: b.closed === true && Number.isFinite(b.t) && b.t + step <= now }));
}

/**
 * ORDRE ET CONTINUITÉ des bougies — ce que tout le moteur suppose sans le vérifier.
 *
 * `swings`, `fvgs`, `orderBlocks`, `liquidityPools`, `sweeps`, `breakers`,
 * `displacements`, `premiumDiscount`, `fibLevels`, `previousLevels`, `sessions`,
 * `lastCandleInfo` et l'ATR parcourent la liste en supposant qu'elle est
 * CHRONOLOGIQUE et SANS TROU. Aucun tri explicite n'existait : Binance et Deriv
 * renvoient du trié, mais rien ne le garantissait, et deux bougies de même
 * horodatage faussaient les pivots en silence.
 *
 * On trie, on dédoublonne (la plus récente gagne), et on COMPTE les trous — un
 * swing détecté de part et d'autre d'un trou n'est pas un swing. Ce qui manque
 * est exposé, jamais masqué : l'analyse reste possible, mais elle le dit.
 */
function assainirBougies(liste, tf) {
  const tri = [...(liste || [])].sort((a, b) => a.t - b.t);
  const bougies = [];
  for (const c of tri) {
    if (bougies.length && c.t === bougies[bougies.length - 1].t) bougies[bougies.length - 1] = c;
    else bougies.push(c);
  }
  const pas = TF_MS[tf];
  const trous = [];
  if (pas) {
    for (let i = 1; i < bougies.length; i++) {
      const d = bougies[i].t - bougies[i - 1].t;
      if (d > pas * 1.5) {
        trous.push({ apres: bougies[i - 1].t, avant: bougies[i].t, manquantes: Math.round(d / pas) - 1 });
      }
    }
  }
  return { bougies, trous, doublons: tri.length - bougies.length };
}

const requetesHistorique = new Map();
// Quantitative research reads native closed history rather than relying on
// the bounded chart cache. The public provider is still exactly the selected one.
// Internal W1 source read. Deliberately not wired into getCandles, the chart
// route, scanner, or research replay until their provider-anchored causal
// contract is implemented. No cache and no provider substitution.
async function getNativeWeeklyCandles(symbol,count,provider,{closedOnly=false}={}){
  if(!Number.isInteger(count)||count<1||count>10000)throw Error('Portée historique W1 invalide');
  if(provider!=='binance')throw Error(nativeWeeklyCapability(provider).reason);
  const p=providerById(provider);verifierSymbole(p,symbol);
  const candles=closedOnly?await require('./historique').telechargerBinance(symbol,'1w',count):await p.candles(symbol,'1w',count);
  if(!candles.length)throw Error('Historique W1 Binance vide');
  const trous=[];
  for(let i=1;i<candles.length;i++){
    const d=candles[i].t-candles[i-1].t;
    if(d>BINANCE_WEEKLY.step)trous.push({apres:candles[i-1].t,avant:candles[i].t,manquantes:d/BINANCE_WEEKLY.step-1});
  }
  return {candles,provider:p.id,source:closedOnly?'provider':'rest',trous,fournies:candles.length,demandees:count,engineSupported:false};
}
async function getResearchCandles(symbol,tf,count,provider){
  if(tf==='1w')throw Error('W1 non intégré au rejeu générique : '+nativeWeeklyCapability(provider).reason);
  if(!Number.isInteger(count)||count<1||count>10000||!Object.hasOwn(TF_MS,tf))throw Error('Portée historique invalide');
  const p=providerById(provider);verifierSymbole(p,symbol);
  if(provider==='deriv'||provider==='binance'){
    const H=require('./historique');
    const candles=await (provider==='deriv'?H.telechargerDeriv:H.telechargerBinance)(symbol,tf,count);
    return {candles,provider,source:'provider'};
  }
  return getCandles(symbol,tf,count,provider);
}
async function getCandles(symbol, tf, count = 300, providerId) {
  if (!Number.isInteger(count) || count < 1 || count > 10000) throw new Error('Nombre de bougies invalide');
  const p = providerId ? providerById(providerId) : fournisseurPour(symbol);
  if(tf==='1w')throw Error('W1 non intégré au graphique générique : '+nativeWeeklyCapability(p.id).reason);
  const key = JSON.stringify([p.id,symbol,tf,count]);
  let task = requetesHistorique.get(key);
  if (!task) {
    task = chargerBougies(symbol,tf,count,p.id);
    requetesHistorique.set(key,task);
  }
  try {
    const result = await task;
    // Consumers cannot mutate each other's OHLC or the shared buffer.
    return {...result,candles:result.candles.map(c=>({...c})),trous:(result.trous || []).map(t=>({...t}))};
  } finally {
    if (requetesHistorique.get(key) === task) requetesHistorique.delete(key);
  }
}
async function chargerBougies(symbol, tf, count, providerId) {
  if (!TF_MS[tf]) throw new Error(`Timeframe inconnu : ${tf} (attendu ${TIMEFRAMES.join(', ')})`);
  // Sans fournisseur explicite, on choisit celui qui SERT réellement le symbole.
  // Avant, on prenait le fournisseur actif puis on vérifiait : R_75 demandé sans
  // fournisseur levait « servi par deriv, pas par binance », donc aucune bougie,
  // donc aucun signal — l'écran restait sur « analyse en cours » indéfiniment.
  const p = providerId ? providerById(providerId) : fournisseurPour(symbol);
  verifierSymbole(p, symbol);
  const k = keyOf(p.id, symbol, tf);
  const buf = buffers.get(k);

  // Le buffer n'est utilisable que s'il est FRAIS. Sans cette péremption, il
  // n'était alimenté que par le flux temps réel : flux mort = buffer figé pour
  // toujours, et toutes les lectures suivantes servaient la même bougie morte.
  const maj = bufferMaj.get(k) || 0;
  // Le buffer n'est servi que s'il couvre la demande ENTIÈRE.
  // L'ancienne condition était `buf.length >= Math.min(count, 500)` : le plafond
  // de 500 faisait passer un buffer de 500 bougies pour suffisant alors qu'on en
  // demandait 1000 — il en manquait la moitié, et la réponse annonçait quand même
  // `source: 'live'`, sans dire quoi que ce soit. L'analyse raisonne alors sur un
  // historique tronqué sans le savoir (PDH/PDL, ATR, pivots en dépendent).
  if (buf && buf.length >= count && (Date.now() - maj) < FRAICHEUR_MS) {
    const a = assainirBougies(buf.slice(-count), tf);
    return { candles: a.bougies, provider: p.id, source: 'live',
      fournies: a.bougies.length, demandees: count, trous: a.trous };
  }
  try {
    const a = assainirBougies(marquerEnCours(await p.candles(symbol, tf, count), tf), tf);
    if (!a.bougies.length) throw new Error('Historique vide');
    const latest = buffers.get(k) || [];
    const last = latest[latest.length - 1];
    // A slow REST response must not overwrite a more recent live candle.
    const firstRest = a.bougies[0].t;
    const lastRest = a.bougies[a.bougies.length-1].t;
    const oldPrefix = last && last.t >= firstRest - TF_MS[tf] ? latest.filter(c=>c.t < firstRest) : [];
    const liveSuffix = (bufferMaj.get(k) || 0) > maj && last ? latest.filter(c=>c.t >= lastRest) : [];
    const merged = assainirBougies([...oldPrefix,...a.bougies,...liveSuffix],tf);
    buffers.set(k, merged.bougies.slice(-3000));
    bufferMaj.set(k, Date.now());
    saveCacheSoon();
    const result = assainirBougies(merged.bougies.slice(-count),tf);
    return { candles: result.bougies, provider: p.id, source: 'rest', trous: result.trous };
  } catch (e) {
    // HORS LIGNE : on sert ce qu'on a en mémoire, sinon sur disque.
    if (!buf || !buf.length) loadCache();
    const fallback = buffers.get(k);
    if (fallback && fallback.length) {
      const a = assainirBougies(fallback.slice(-count), tf);
      return {
        candles: a.bougies, provider: p.id, source: 'cache',
        offline: true, error: e.message, trous: a.trous
      };
    }
    throw e;   // rien en cache : l'erreur est légitime
  }
}

/** Applique une bougie live au buffer (remplace la dernière si même ouverture). */
function applyCandle(providerId, symbol, tf, candle) {
  const k = keyOf(providerId, symbol, tf);
  const buf2 = buffers.get(k);
  if (!candle || !Object.hasOwn(TF_MS,tf) || ![candle.t,candle.o,candle.h,candle.l,candle.c].every(Number.isFinite) || candle.t <= 0 || candle.t > Date.now() || candle.l <= 0 || candle.h < Math.max(candle.o,candle.c,candle.l) || candle.l > Math.min(candle.o,candle.c) || (candle.closed === true && candle.t + TF_MS[tf] > Date.now())) return false;
  const buf = buf2;
  const last = buf?.[buf.length - 1];
  if (last && (candle.t < last.t || (candle.t === last.t && last.closed && !candle.closed))) return false;
  bufferMaj.set(k, Date.now());
  if (!buf || !buf.length) { buffers.set(k, [candle]); saveCacheSoon(); return true; }
  if (last.t === candle.t) buf[buf.length - 1] = candle;
  else {
    if (buf.length >= 3000) buf.shift();
    buf.push(candle);
    saveCacheSoon();
  }
  return true;
}

/**
 * Ouvre (ou réutilise) le flux temps réel et notifie à chaque bougie.
 * @returns {function} arrêt de l'abonnement de cet appelant
 */
function watch(symbol, tf, onCandle, providerId) {
  const p = providerId ? providerById(providerId) : fournisseurPour(symbol);
  if (!TF_MS[tf]) throw new Error(`Timeframe inconnu : ${tf}`);
  verifierSymbole(p, symbol);
  const sub = { provider: p.id, symbol, tf, onCandle };
  subscribers.add(sub);

  // Certaines sources n'ont pas de WebSocket public (Yahoo) : on retombe alors
  // sur un relevé périodique. La vérification doit porter sur la présence de la
  // méthode, pas seulement sur son résultat.
  const hasWs = typeof p.streamUrl === 'function' && p.streamUrl([symbol], tf);
  if (hasWs) ensureStream(p, tf);
  else startPolling(sub);

  return () => {
    subscribers.delete(sub);
    if (sub._poll) clearInterval(sub._poll);
    // Plus aucun abonné : on libère la connexion temps réel au lieu de la
    // laisser ouverte indéfiniment (une seule suffit, mais pas zéro abonné).
    if (hasWs) ensureStream(p, tf);
  };
}

/**
 * Flux de TICKS réels : le prix transaction par transaction, distinct du flux
 * de bougies (qui n'annonce qu'un OHLC en cours de constitution).
 * Toutes les sources ne l'exposent pas — on le dit au lieu de faire semblant.
 * @returns {function} arrêt du flux
 */
function watchTicks(symbol, onTick, providerId) {
  const p = providerId ? providerById(providerId) : fournisseurPour(symbol);
  verifierSymbole(p,symbol);
  if (typeof p.ticks !== 'function') {
    throw new Error(`${p.label} n'expose pas de flux de ticks — utilisez le graphique en bougies.`);
  }
  return p.ticks(symbol, onTick);
}

function streamKey(p, tf) { return p.id + ':' + tf; }

function disposeStream(state) {
  if (!state) return;
  state.disposed = true;
  clearTimeout(state.retry);
  clearInterval(state.ping);
  const socket = state.socket;
  state.socket = null;
  if (socket) {
    try { if (socket.readyState === WebSocket.CONNECTING) socket.terminate(); else socket.close(); } catch {}
  }
}

function ensureStream(p, tf) {
  const key = streamKey(p, tf);
  const symbols = [...new Set([...subscribers].filter(s => s.provider === p.id && s.tf === tf).map(s => s.symbol))].sort();
  const old = streams.get(key);
  if (!symbols.length) {
    streams.delete(key);
    disposeStream(old);
    return;
  }
  if (old && old.symbols.join(',') === symbols.join(',')) return;
  disposeStream(old);
  const state = { key, p, tf, symbols, socket: null, ping: null, retry: null, attempts: 0, disposed: false };
  streams.set(key, state);
  openStream(state);
}

function applyStreamCandle(providerId, symbol, tf, candle) {
  const k = keyOf(providerId, symbol, tf);
  const prev = buffers.get(k)?.at(-1);
  if (!applyCandle(providerId, symbol, tf, candle)) return [];
  const emitted = [];
  const step = TF_MS[tf];
  if (prev && prev.closed !== true && Number.isFinite(step) && candle.t > prev.t &&
      candle.t >= prev.t + step && prev.t + step <= Date.now()) {
    const buf = buffers.get(k);
    const closedPrev = { ...prev, closed: true };
    if (buf && buf.length >= 2 && buf[buf.length - 2]?.t === prev.t) {
      buf[buf.length - 2] = closedPrev;
      saveCacheSoon();
    }
    emitted.push(closedPrev);
  }
  emitted.push(candle);
  return emitted;
}

function openStream(state) {
  if (state.disposed || streams.get(state.key) !== state) return;
  const { p, symbols, tf } = state;
  const retry = () => {
    if (state.disposed || streams.get(state.key) !== state || state.retry) return;
    state.attempts++;
    const delay = state.attempts > MAX_ESSAIS_FLUX ? 60000 : Math.min(3000 * state.attempts, 30000);
    state.retry = setTimeout(() => {
      state.retry = null;
      openStream(state);
    }, delay);
  };
  let socket;
  try { socket = new WebSocket(p.streamUrl(symbols, tf), { handshakeTimeout: 12000 }); }
  catch (e) { console.error('Marché : flux indisponible', p.id, tf, e.message); retry(); return; }
  state.socket = socket;
  const current = () => !state.disposed && streams.get(state.key) === state && state.socket === socket;
  let alive = true;
  socket.on('pong', () => { alive = true; });
  socket.on('open', () => {
    if (!current()) return;
    try { if (p.onOpen) p.onOpen(socket, symbols, tf); }
    catch (e) { console.error('Marché : abonnement impossible', p.id, tf, e.message); socket.terminate(); return; }
    state.ping = setInterval(() => {
      if (!current()) return;
      if (!alive) { socket.terminate(); return; }
      alive = false;
      try { socket.ping(); } catch { socket.terminate(); }
    }, 30000);
  });
  socket.on('message', raw => {
    if (!current()) return;
    let msg; try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (msg.error) { console.error('Marché : erreur fournisseur', p.id, tf, msg.error.code || 'inconnue'); return; }
    let parsed; try { parsed = p.parse(msg); } catch { return; }
    if (!parsed || !symbols.includes(parsed.symbol)) return;
    state.attempts = 0;
    const emitted = applyStreamCandle(p.id, parsed.symbol, tf, parsed.candle);
    if (!emitted.length) return;
    for (const c of emitted) {
      for (const s of subscribers) {
        if (s.provider === p.id && s.tf === tf && s.symbol === parsed.symbol) {
          try { s.onCandle(c); } catch {}
        }
      }
    }
  });
  socket.on('error', e => console.error('Marché : flux', p.id, tf, e.message));
  socket.on('close', () => {
    if (!current()) return;
    clearInterval(state.ping);
    state.ping = null;
    state.socket = null;
    retry();
  });
}

function closeStream() {
  for (const state of streams.values()) disposeStream(state);
  streams.clear();
}

/** Fournisseur sans WebSocket : on rafraîchit par polling REST. */
function startPolling(sub) {
  if (sub._poll) return;
  // Le fournisseur de CET abonnement, pas celui par défaut : sinon suivre un
  // symbole COMEX alors que Binance est actif interrogerait la mauvaise source.
  const p = sub.provider ? providerById(sub.provider) : activeProvider();
  const every = p.poll || Math.max(15000, TF_MS[sub.tf] / 6);
  let busy = false;
  sub._poll = setInterval(async () => {
    if (busy || !subscribers.has(sub)) return;
    busy = true;
    try {
      const result = await getCandles(sub.symbol,sub.tf,2,p.id);
      if (result.offline || !subscribers.has(sub)) return;
      const last = result.candles[result.candles.length - 1];
      if (last && applyCandle(p.id,sub.symbol,sub.tf,last)) sub.onCandle({...last});
    } catch {} finally { busy = false; }
  }, every);
  sub._poll.unref?.();
}

/**
 * Test de disponibilité d'un fournisseur — utilisé au démarrage et par l'UI.
 */
async function probe(id) {
  const p = PROVIDERS[id] || binance;
  if (p.needsKey && !process.env.TWELVEDATA_API_KEY) {
    return { id: p.id, ok: false, detail: 'clé API manquante' };
  }
  const s = p.symbols[0];
  const t0 = Date.now();
  try {
    const c = await p.candles(s.symbol, '1m', 3);
    return { id: p.id, ok: c.length > 0, detail: `${c.length} bougies`, ms: Date.now() - t0 };
  } catch (e) {
    return { id: p.id, ok: false, detail: e.message, ms: Date.now() - t0 };
  }
}

/**
 * Adaptateur unifié V2 (Lot 03 — provider-interface.js).
 * Expose les bougies de market.js avec provenance stricte (isRealtime / isCached / isStale / latencyMs).
 */
function createMarketProviderAdapter(providerId) {
  const { createProviderAdapter } = require('../data-engine/provider-interface');
  const id = providerId || activeProvider().id;
  return createProviderAdapter({
    id,
    fetchCandles: async ({ symbol, timeframe }) => {
      const res = await getCandles(symbol, timeframe, 120, id);
      if (!res || res.offline || !Array.isArray(res.candles)) {
        throw new Error(res?.error || `Fournisseur ${id} indisponible`);
      }
      return res.candles;
    }
  });
}

module.exports = {
  TIMEFRAMES, TF_MS, getResearchCandles, getNativeWeeklyCandles,
  listSymbols, getCandles, watch, watchTicks, probe, providerStatus,
  // Exposés pour les tests et pour l'écran : la résolution d'un fournisseur et
  // la vérification d'appartenance d'un symbole doivent être vérifiables.
  providerById, verifierSymbole,
  activeProvider: () => activeProvider().id,
  providerFor: symbol => fournisseurPour(symbol).id,
  createMarketProviderAdapter,
  closeStream,
  loadCache, cacheInfo,
  // Exposé pour le canonique : l'ordre et la continuité des bougies sont ce que
  // tout le moteur suppose, ils doivent être testables.
  assainirBougies, marquerEnCours, applyStreamCandle
};
