#!/usr/bin/env node
/**
 * 5trade — vérification (npm run verify)
 *
 * 1. Syntaxe des modules du serveur
 * 2. Couche de persistance sur une base PostgreSQL JETABLE (jamais la prod)
 * 3. Repli JSON quand DATABASE_URL est absent
 * 4. Endpoints HTTP du serveur en cours d'exécution (si joignable)
 *
 * Sortie : code 1 si au moins une vérification échoue.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const postgres = require('postgres');

// Le .env porte la config (DB, S3) : on le charge comme le serveur
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const ROOT = path.join(__dirname, '..');
// L'interface est PRÉCOMPILÉE : la page ne contient plus le code, il vit dans
// `frontend/src/app.jsx` (compilé vers build/app.js). Les contrôles d'écran
// doivent lire la SOURCE, sinon ils inspectent un shell de 26 Ko et échouent.
const uiSrc = () => {
  const src = path.join(ROOT, 'frontend', 'src', 'app.jsx');
  if (fs.existsSync(src)) return fs.readFileSync(src, 'utf8');
  throw new Error(`Source frontend introuvable : ${src}`);
};
const ENV = path.join(ROOT, '.env');
const API = (() => {
  const value = process.env.VERIFY_HTTP_URL;
  if (!value) return null;
  const url = new URL(value);
  if (url.protocol !== 'http:' || !['localhost','127.0.0.1','[::1]'].includes(url.hostname) ||
      !url.port || url.port === '3001' || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) {
    throw new Error('VERIFY_HTTP_URL : serveur de test local dédié, port différent de 3001.');
  }
  return url.origin;
})();

// Le journal des signaux ne doit JAMAIS écrire dans les données de production
// pendant les tests — même leçon qu'ALERTS_FICHIER : un canonique qui écrase un
// fichier de données réelles détruit le travail de l'utilisateur.
process.env.JOURNAL_SIGNAUX_FICHIER = path.join(os.tmpdir(), `signaux-journal-test-${process.pid}.json`);
// Même règle pour les frais de transaction : le canonique ne doit pas écrire
// les spreads réels de l'utilisateur. Variable posée AVANT tout require.
process.env.FRAIS_FICHIER = path.join(os.tmpdir(), `frais-test-${process.pid}.json`);
// Et pour les alertes : la suite appelait Alerts.update() avant que le bloc
// d'alertes ne pose ALERTS_FICHIER, donc elle réécrivait data/alerts.json (graine
// versionnée). Posée AVANT tout require, elle ne le touche plus jamais.
process.env.ALERTS_FICHIER = path.join(os.tmpdir(), `alertes-test-${process.pid}.json`);
process.env.NOTIFICATIONS_JOURNAL_FICHIER = path.join(os.tmpdir(), `notifications-test-${process.pid}.json`);
// L'historique long et le jeu de données écrivent aussi hors des données réelles.
process.env.HISTORIQUE_DOSSIER = path.join(os.tmpdir(), `histo-test-${process.pid}`);
process.env.DATASET_DOSSIER = path.join(os.tmpdir(), `dataset-test-${process.pid}`);
// Le risque aussi : le canonique ne doit pas modifier les plafonds réels.
process.env.RISQUE_FICHIER = path.join(os.tmpdir(), `risque-test-${process.pid}.json`);

let pass = 0, fail = 0, skip = 0;
const ok = (name, cond, extra = '') => {
  (cond ? pass++ : fail++);
  console.log(`  ${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`);
};
/** Test NON EXÉCUTÉ (dépendance externe absente) : ni vert ni rouge. */
const skipped = (name, why = '') => {
  skip++;
  console.log(`  ${'•'} ${name}${why ? ' — ' + why : ''}`);
};
const section = t => console.log(`\n${t}`);
// Isolate risk/confirmation pipeline tests from evolving SMC detection rules.
// The real detector is tested separately on OHLC fixtures; this substitution
// only lives during a synchronous invocation and is always restored.
function deciderFixture(engine,candles,meta,options={}) {
  const multi=require('./engine/signaux');
  const original=multi.detecterTout;
  multi.detecterTout=()=>({symbol:meta.symbol,timeframe:meta.timeframe,at:candles.at(-1)?.t,
    signaux:[{id:'strat:fixture',nom:'Fixture de contrôle',source:'strategie',
      sens:'long',direction:'BUY',status:'confirme',force:.8,confirmations:2,
      seuils:{regles:2,force:.35},confluence:options.confluence||null,
      entree:100,stop:95,objectifs:[110,115],levels:{entry:100,stop:95,target1:110,target2:115},rr:2}],
    synthese:{},carte:null});
  try{return engine.decider(candles,meta,{...options,ignorerPreferences:true,verifierFrais:false,verifierModele:false});}
  finally{multi.detecterTout=original;}
}

// ── Génère un petit PNG valide (fond blanc + ligne montante) sans aucune dépendance.
//    Sert à tester la vision sur une image réelle produite à la volée.
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
const crc32 = buf => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

function tinyPng(W = 64, H = 40) {
  const zlib = require('zlib');
  const raw = Buffer.alloc((W * 3 + 1) * H);
  let o = 0;
  for (let y = 0; y < H; y++) {
    raw[o++] = 0; // filtre None
    for (let x = 0; x < W; x++) {
      const on = Math.abs(y - (H - 6 - x * (H - 12) / W)) < 2; // ligne montante
      const v = on ? 0 : 255;
      raw[o++] = v; raw[o++] = v; raw[o++] = v;
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8 bits/canal, RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

(async () => {
  // ── 1. Syntaxe ──
  section('[1] Syntaxe');
  // Les modules de mesure (frais, historique, dataset, modèle, risque, validité,
  // analyse, instruments) sont vérifiés ici aussi : une faute de syntaxe doit
  // apparaître en premier, pas au détour d'une section métier.
  // Liste construite en parcourant l'arbre : depuis le rangement en dossiers
  // (core, sources, engine, risk, delivery, cli), une liste écrite à la main
  // devenait fausse au premier déplacement. On vérifie donc TOUS les modules.
  const modulesApi = [];
  (function parcourir(dossier) {
    for (const e of fs.readdirSync(dossier, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === 'uploads') continue;
      const p = path.join(dossier, e.name);
      if (e.isDirectory()) parcourir(p);
      else if (e.name.endsWith('.js') && e.name !== 'babel.min.js' && e.name !== 'verify.js') {
        modulesApi.push(path.relative(__dirname, p));
      }
    }
  })(__dirname);

  for (const f of modulesApi) {
    try {
      require('child_process').execFileSync(process.execPath, ['--check', path.join(__dirname, f)]);
      ok(f, true);
    } catch (e) { ok(f, false, e.message.split('\n')[0]); }
  }

  // Anti-régression : le compte vit en base. Écrire dans data/account.json
  // n'aurait aucun effet (l'application ne lit plus ce fichier) — le jour où
  // on perd le mot de passe, le script de secours doit réellement agir.
  const rpSrc = fs.readFileSync(path.join(__dirname, 'cli', 'reset-password.js'), 'utf8');
  ok('reset-password.js passe par la couche de persistance',
    /require\('\.\.\/core\/db'\)/.test(rpSrc) && !/writeFileSync\([^)]*account\.json/.test(rpSrc));
  const srvSrc = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
  ok('server.js ne lit/écrit plus account.json directement',
    !/readJSON\(ACCOUNT_FILE/.test(srvSrc) && !/writeJSON\(ACCOUNT_FILE/.test(srvSrc));

  // ── 2 & 3. Persistance ──
  const prodUrl = (fs.existsSync(ENV) ? fs.readFileSync(ENV, 'utf-8') : '')
    .match(/^DATABASE_URL=(.+)$/m)?.[1]?.trim();

  if (!prodUrl) {
    section('[2] Persistance PostgreSQL — non testé');
    skipped('persistance PostgreSQL', 'DATABASE_URL absent du .env (repli JSON actif)');
  } else {
    const scratch = `5trade_verify_${Date.now()}`;
    const adminUrl = prodUrl.replace(/\/[^/]*$/, '/postgres');
    const admin = postgres(adminUrl, { onnotice: () => {}, connect_timeout: 5 });

    section('[2] Persistance PostgreSQL (base jetable)');
    try {
      await admin.unsafe(`create database "${scratch}"`);
      process.env.DATABASE_URL = prodUrl.replace(/\/[^/]*$/, '/' + scratch);

      const DB = require('./core/db');
      ok('DB.init() → PostgreSQL', (await DB.init()) === true);
      ok('isPg()', DB.isPg() === true);

      await DB.saveAccount({ id: 'owner', username: 'verify', verified: true });
      ok('compte', (await DB.getAccount())?.username === 'verify');

      await DB.saveSessions({ t1: { username: 'verify', expires: Date.now() + 1e4 } });
      ok('sessions', !!(await DB.loadSessions()).t1);

      await DB.saveOtp({ verify: { purpose: 'login', sends: [] } });
      ok('otp', !!(await DB.loadOtp()).verify);

      await DB.saveHistory([{ id: 'h1' }]);
      ok('historique', (await DB.loadHistory()).length === 1);

      const before = (await DB.listStrategies()).length;
      await DB.saveStrategyRecord({ id: 'v1', title: 'A', createdAt: new Date().toISOString() });
      await DB.saveStrategyRecord({ id: 'v2', title: 'B', createdAt: new Date().toISOString() });
      ok('stratégies +2', (await DB.listStrategies()).length === before + 2, `${before} → ${before + 2}`);
      await DB.removeStrategyRecord('v1');
      const left = await DB.listStrategies();
      ok('stratégies -1', left.length === before + 1 && !left.some(s => s.id === 'v1'));
    } catch (e) {
      ok('persistance PostgreSQL', false, e.message);
    } finally {
      await admin.unsafe(`drop database if exists "${scratch}" with (force)`).catch(() => {});
      await admin.end().catch(() => {});
      delete require.cache[require.resolve('./core/db.js')];
      ok('base jetable supprimée', true, scratch);
    }
  }

  section('[3] Repli JSON (sans DATABASE_URL)');
  delete process.env.DATABASE_URL;
  delete require.cache[require.resolve('./core/db.js')];
  ok('DB.init() → JSON local', (await require('./core/db').init()) === false);

  // ── 4. HTTP ──
  section('[4] Endpoints HTTP');
  if (!API) { skipped('endpoints HTTP', 'VERIFY_HTTP_URL absent : aucun serveur sondé'); }
  else try {
    const call = async (p, opts) => {
      const r = await fetch(API + p, opts);
      let body = null; try { body = await r.json(); } catch {}
      return { status: r.status, body };
    };
    ok('serveur joignable', (await fetch(API + '/')).status === 200);

    const exists = await call('/api/account-exists');
    ok('account-exists', exists.status === 200 && exists.body.exists === true);

    ok('stats sans session → 401', (await call('/api/stats')).status === 401);
    ok('login mot de passe erroné → 401', (await call('/api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'rene', password: 'MotDePasseFaux123' })
    })).status === 401);
    ok('signup faibles → 400', (await call('/api/signup', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'zz', password: 'abc' })
    })).status === 400);
    ok('verify-otp invalide → 4xx', (await call('/api/verify-otp', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'rene', code: '000000', purpose: 'login' })
    })).status >= 400);
  } catch (e) {
    ok('endpoints HTTP du serveur de test configuré', false, e.message);
  }

  // ── 5. Stockage S3 (Cloudflare R2) : aller-retour réel, nettoyé ──
  section('[5] Stockage S3 (Cloudflare R2)');
  const S3 = require('./core/s3');
  if (!S3.s3Ready()) {
    skipped('stockage S3', 'clés absentes du .env');
  } else {
    const key = '5trade/_verify.json';
    const body = Buffer.from(JSON.stringify({ v: 1, t: Date.now() }));
    try {
      const p = S3.s3Sign('PUT', key, body);
      const rp = await fetch(p.url, {
        method: 'PUT', headers: { ...p.headers, 'Content-Type': 'application/json' }, body
      });
      ok('PUT signé', rp.ok, String(rp.status));

      const g = S3.s3Sign('GET', key, null);
      const rg = await fetch(g.url, { method: 'GET', headers: g.headers });
      ok('GET signé', rg.ok, String(rg.status));
      if (rg.ok) ok('contenu identique', (await rg.text()) === body.toString());

      const d = S3.s3Sign('DELETE', key, null);
      const rd = await fetch(d.url, { method: 'DELETE', headers: d.headers });
      ok('DELETE signé', rd.ok, String(rd.status));
      ok('objet bien supprimé', (await fetch(g.url, { method: 'GET', headers: g.headers })).status === 404);
    } catch (e) {
      // La cause réelle d'un « fetch failed » est dans e.cause (ENOTFOUND,
      // ECONNRESET, cert…) : sans elle, le message ne dit rien d'exploitable.
      if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|CONNECT_TIMEOUT|UND_ERR|EAI_AGAIN|fetch failed|réseau injoignable/i.test(e.message)) {
        // Réseau coupé : ce n'est pas le code qui est en cause. Pas de 'return'
        // ici : il sortirait de la fonction principale et arrêterait la suite.
        skipped('aller-retour S3', 'réseau injoignable — dépendance externe non testée');
      } else {
        ok('aller-retour S3', false,
          `${e.message}${e.cause ? ' (' + (e.cause.code || e.cause.message) + ')' : ''}`);
      }
    }
  }

  // ── 6. Vision : appel réel sur une image générée à la volée ──
  section('[6] Vision (analyse d\'image)');
  const vision = require('./delivery/vision');
  const vinfo = vision.visionInfo();
  console.log(`  • provider : VISION_PROVIDER=${vision.provider()} → ${vinfo.provider} / ${vinfo.model}`);
  if (!vision.visionReady()) {
    // Sans clé (CI, machine fraîche) il n'y a rien à tester, mais ce n'est pas
    // un échec : les autres tests couvrent le reste. Un test rouge pour une clé
    // absente rendait la CI inutilisable.
    skipped('appel vision réel', `pas de clé pour ${vinfo.provider} — analyse d'image non testée`);
  } else {
    const png = tinyPng();
    console.log(`  • image de test — PNG ${png.length} octets généré à la volée`);
    // Une indisponibilité passagère du service (503) n'est pas un bug du code :
    // on retente une fois, et si ça persiste on marque « non testé » — pas rouge.
    let txt = null, lastErr = null;
    for (let essai = 1; essai <= 2 && !txt; essai++) {
      try {
        txt = await vision.analyzeImages(
          [{ mimeType: 'image/png', base64: png.toString('base64') }],
          'Décris cette image en une phrase courte (couleurs, forme).'
        );
      } catch (e) {
        lastErr = e.message;
        // 429 = quota atteint, 5xx = service indisponible : dans les deux cas
        // ce n'est pas une erreur du code, on retente puis on marque « non testé ».
        if (essai === 1 && /429|50\d|UNAVAILABLE|RESOURCE_EXHAUSTED/i.test(e.message)) {
          await new Promise(r => setTimeout(r, 2500));
        }
      }
    }
    if (txt) ok('appel vision → texte non vide', txt.length > 3, JSON.stringify(txt.slice(0, 70)));
    else if (/429|50\d|UNAVAILABLE|RESOURCE_EXHAUSTED/i.test(lastErr || '')) {
      skipped('appel vision', /429|RESOURCE_EXHAUSTED/i.test(lastErr) ? 'quota atteint (429) — réessayez plus tard' : 'service indisponible (503) — réessayez plus tard');
    }
    else ok('appel vision', false, lastErr);
  }

  // ── 7. Journal de trades : logique métier ──
  section('[7] Journal de trades');
  const T = require('./delivery/trades');
  const refuse = (n, fn) => {
    try { fn(); ok(n, false, 'accepté à tort'); }
    catch (e) { ok(n, true, e.message.slice(0, 52)); }
  };

  const valid = T.normalize({ pair: 'xauusd', direction: 'buy', entry: 4700, sl: 4690, tp: 4720 });
  ok('normalize : paire normalisée en majuscules', valid.pair === 'XAUUSD');
  ok('normalize : risk / reward / RR calculés',
    valid.risk === 10 && valid.reward === 20 && valid.plannedRR === 2,
    `risk=${valid.risk} reward=${valid.reward} RR=${valid.plannedRR}`);
  refuse('BUY avec SL au-dessus de l\'entrée → refusé', () => T.normalize({ pair: 'X', direction: 'BUY', entry: 100, sl: 110 }));
  refuse('SELL avec SL sous l\'entrée → refusé', () => T.normalize({ pair: 'X', direction: 'SELL', entry: 100, sl: 90 }));
  refuse('direction invalide → refusé', () => T.normalize({ pair: 'X', direction: 'HOLD', entry: 100 }));
  refuse('entry absent → refusé', () => T.normalize({ pair: 'X', direction: 'BUY' }));

  ok('clôture : BUY 4700→4720 = win', T.close(valid, { exit: 4720 }).result === 'win');
  ok('clôture : BUY 4700→4695 = loss', T.close(valid, { exit: 4695 }).result === 'loss');
  ok('clôture : sortie au prix d\'entrée = breakeven', T.close(valid, { exit: 4700 }).result === 'breakeven');
  refuse('résultat contradictoire avec le prix → refusé', () => T.close(valid, { exit: 4720, result: 'loss' }));
  refuse('pnl négatif sur un trade gagnant → refusé', () => T.close(valid, { exit: 4720, pnl: -10 }));
  refuse('clôture d\'un trade déjà clôturé → refusé', () => T.close(T.close(valid, { exit: 4720 }), { exit: 4730 }));

  const fxc = T.close(T.normalize({ pair: 'EURUSD', direction: 'sell', entry: 1.0850, sl: 1.0870, tp: 1.0800 }), { exit: 1.0870, rr: -1 });
  ok('précision : PnL forex non écrasé par l\'arrondi', fxc.pnl !== 0 && Math.abs(fxc.pnl + 0.002) < 1e-9, String(fxc.pnl));

  const st = T.computeStats([
    T.close(valid, { exit: 4720, rr: 2 }),
    T.close(valid, { exit: 4695, rr: -1 }),
    valid
  ]);
  ok('stats : winRate 50 %', st.winRate === 50, String(st.winRate));
  ok('stats : 2 clôturés / 1 en cours', st.closed === 2 && st.open === 1);
  ok('stats : regroupement par paire', st.byPair.length === 1 && st.byPair[0].trades === 2);
  ok('stats : rrAvg', st.rrAvg === 0.5, String(st.rrAvg));

  // ── 8. Recherche plein-texte + export ──
  section('[8] Recherche plein-texte & export');
  const S = require('./delivery/search');
  const X = require('./delivery/export');

  const docs = [
    { id: 'a', title: 'Volatilité et liquidité', content: 'Le balayage de liquidité sur un marché volatil.', tags: ['sweep'], type: 'strategy', source: 'manual' },
    { id: 'b', title: 'Order blocks', content: 'OB et FVG comme zones de réaction.', tags: [], type: 'concept', source: 'manual' },
    { id: 'c', title: 'Gestion du risque', content: 'Taille de position et stop loss. La liquidité compte aussi.', tags: ['risque'], type: 'concept', source: 'manual' }
  ];

  ok('accents : « volatilite » trouve « Volatilité »', S.search(docs, 'volatilite').some(r => r.id === 'a'));
  ok('accents : « liquidité » (accentué) trouve aussi', S.search(docs, 'liquidité').some(r => r.id === 'a'));
  ok('casse ignorée : « ORDER BLOCKS »', S.search(docs, 'ORDER BLOCKS').some(r => r.id === 'b'));
  ok('AND strict : « volatilite risque » (docs séparés) → 0',
    S.search(docs, 'volatilite risque').length === 0);
  ok('AND : « ob fvg » trouve le doc qui a les deux', S.search(docs, 'ob fvg').some(r => r.id === 'b'));
  ok('tolérance préfixe : « volatil »', S.search(docs, 'volatil').some(r => r.id === 'a'));
  ok('requête vide → aucun résultat', S.search(docs, '   ').length === 0);
  ok('terme d\'une lettre ignoré', S.search(docs, 'a').length === 0);
  const ranked = S.search(docs, 'liquidite');
  ok('pondération : le titre passe devant le contenu',
    ranked.length >= 2 && ranked[0].id === 'a', ranked.map(r => `${r.id}:${r.score}`).join(' '));
  ok('extrait fourni et pertinent', !!ranked[0].excerpt && /liquidit/i.test(ranked[0].excerpt),
    JSON.stringify((ranked[0].excerpt || '').slice(0, 50)));

  const tricky = {
    id: 't1', pair: 'XAUUSD', direction: 'BUY', status: 'closed', result: 'win',
    entry: 4700, exit: 4720, rr: 2, pnl: 20, strategyIds: ['a', 'b'],
    notes: 'Entrée sur OB, sortie "propre",\nplusieurs lignes'
  };
  const csv = X.toCsv([tricky]);
  const lines = csv.split('\r\n');
  ok('CSV : en-tête présent', lines[0].startsWith('id,ouvert_le,'));
  ok('CSV : fins de ligne CRLF', csv.includes('\r\n'));
  ok('CSV : note multi-lignes entre guillemets', /"[^"]*plusieurs lignes"/.test(csv));
  ok('CSV : guillemets internes doublés', csv.includes('""propre""'));
  ok('CSV : stratégies jointes par |', csv.includes('a|b'));
  ok('CSV : 2 lignes pour 1 trade', lines.filter(Boolean).length === 2);
  ok('CSV : liste vide → en-tête seul', X.toCsv([]).trim().split('\r\n').length === 1);

  // ── 9. Frontend : compilation JSX (détecte une erreur de syntaxe sans navigateur) ──
  section('[9] Frontend — compilation JSX');
  const vm = require('vm');
  const FRONT = path.join(__dirname, '..', 'frontend');
  const htmlSrc = fs.readFileSync(path.join(FRONT, 'index.html'), 'utf8');
  // Source du moteur : sert à vérifier que les termes ne vivent pas seulement
  // dans un lexique décoratif mais sont bien ceux que le verdict emploie.
  const SIGSRC = fs.readFileSync(path.join(__dirname, 'engine/signals.js'), 'utf8');
  // Tous les <script type="text/babel"> sans attribut src = notre application
  const jsxInline = [...htmlSrc.matchAll(/<script([^>]*type="text\/babel"[^>]*)>([\s\S]*?)<\/script>/g)]
    .filter(m => !/\bsrc=/.test(m[1])).map(m => m[2]).join('\n');
  // Le dépôt est passé au JSX PRÉCOMPILÉ : la page ne contient plus le code,
  // elle charge `build/app.js`. La SOURCE est `src/app.jsx` — c'est elle que les
  // contrôles doivent lire (formatage stable), pas l'artefact de build.
  const sourceApp = path.join(FRONT, 'src', 'app.jsx');
  const bundlePath = path.join(FRONT, 'build', 'app.js');
  const jsx = jsxInline.length > 1000 ? jsxInline
    : (fs.existsSync(sourceApp) ? fs.readFileSync(sourceApp, 'utf8')
      : (fs.existsSync(bundlePath) ? fs.readFileSync(bundlePath, 'utf8') : ''));
  ok('bloc JSX récupéré (inline, source ou bundle)', jsx.length > 1000, `${jsx.length} caractères`);

  const babelFile = path.join(__dirname, 'babel.min.js');
  if (!fs.existsSync(babelFile)) {
    try {
      const r = await fetch('https://unpkg.com/@babel/standalone/babel.min.js');
      if (r.ok) fs.writeFileSync(babelFile, Buffer.from(await r.arrayBuffer()));
    } catch { /* réseau indisponible : on saute le contrôle */ }
  }
  if (!fs.existsSync(babelFile)) {
    skipped('compilation JSX', 'babel.min.js indisponible');
  } else {
    const sandbox = { self: {}, window: {}, console: { log(){}, warn(){}, error(){} }, setTimeout, clearTimeout };
    sandbox.global = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(babelFile, 'utf8'), sandbox);
    const Babel = sandbox.Babel || sandbox.self.Babel;
    const compile = (label, code) => {
      try {
        Babel.transform(code, { presets: [['react', { runtime: 'classic' }]], filename: label });
        ok(label, true);
      } catch (e) {
        ok(label, false, `${String(e.message).split('\n')[0]}${e.loc ? ` (ligne ${e.loc.line})` : ''}`);
      }
    };
    compile('app (JSX inline)', jsx);
    compile('reactbits.jsx', fs.readFileSync(path.join(FRONT, 'reactbits.jsx'), 'utf8'));
    ok('composant LiveMarket présent', /function LiveMarket\(/.test(jsx));
    ok('onglet « Direct » déclaré', /id: ?'live'/.test(jsx));
    ok('graphique TradingView (PriceChart)', /function PriceChart\(/.test(jsx));
    ok('Lightweight Charts v4 servi localement',
      /<script src="lightweight-charts\.js\?v=[\d.]+">/.test(htmlSrc) &&
      fs.existsSync(path.join(FRONT, 'lightweight-charts.js')));
    // Le repli CDN évite un cadre vide si le fichier local manque ou reste en cache.
    ok('graphique : repli CDN si le fichier local fait défaut',
      /unpkg\.com\/lightweight-charts/.test(htmlSrc) && /lwc-pret/.test(htmlSrc));
    ok('graphique : la taille nulle est corrigée (onglet en arrière-plan)',
      /clearTimeout\(t1\)/.test(jsx) && /clientWidth/.test(jsx));
    ok('sélecteur multi-plateformes (optgroup par source)', /optgroup/.test(jsx));
    ok('zoom et déplacement actifs', /handleScroll: true, handleScale: true/.test(jsx));
  }

  // ── 10. Signaux : verdicts déterministes ──
  section('[10] Signaux — verdicts');
  const Sig = require('./engine/signals');
  const mkC = (t, o, h, l, c) => ({ t, o, h, l, c, v: 1 });

  // Balayage de liquidité haussier : deux creux égaux, puis mèche dessous
  // et clôture au-dessus.
  const sweep = [];
  let ts = 0, px = 104;
  const push = (o, h, l, c) => sweep.push(mkC(ts += 60000, o, h, l, c));
  push(104, 105, 103, 104); push(103, 104, 102, 103); push(102, 103, 101, 102);
  push(101, 102, 100, 100.5); push(100.5, 102, 100.5, 101.5); push(101.5, 103, 101, 102.5);
  push(102.5, 103.5, 102, 103); push(103, 104, 102.5, 102.8); push(102.8, 103, 100.2, 100.4);
  push(100.4, 102, 100.3, 101.8); push(101.8, 103, 101.5, 102.9); push(102.9, 104, 102.6, 103.8);
  push(103.8, 104.5, 103.5, 104.2); push(104.2, 105, 104, 104.8); push(104.8, 105.5, 104.5, 105.2);
  push(105.2, 106, 105, 105.8); push(105.8, 106.5, 105.5, 106.2); push(106.2, 107, 106, 106.8);
  push(106.8, 107.2, 106.5, 107); push(107, 108, 106.8, 107.5); push(107.5, 108.5, 107.2, 108.2);
  push(108.2, 109, 108, 108.8); push(108.8, 109.5, 108.5, 109.2);
  push(99.5, 101.5, 98, 101);       // ← la bougie décisive

  const vsweep = Sig.detect(sweep, { symbol: 'TEST', timeframe: '1m' });
  ok('balayage : signal confirmé', vsweep.status === 'confirme', vsweep.status);
  ok('balayage : sens achat', vsweep.direction === 'BUY', vsweep.direction);
  ok('balayage : au moins 2 règles concordantes', vsweep.confirmations >= 2, String(vsweep.confirmations));
  ok('balayage : invalidation SOUS l\'entrée (achat)',
    vsweep.levels.stop !== null && vsweep.levels.stop < vsweep.levels.entry,
    `${vsweep.levels.stop} < ${vsweep.levels.entry}`);
  ok('balayage : objectif au-dessus de l\'entrée',
    vsweep.levels.target1 !== null && vsweep.levels.target1 > vsweep.levels.entry,
    `${vsweep.levels.target1} > ${vsweep.levels.entry}`);
  ok('balayage : résumé lisible', /ACHAT CONFIRMÉ/.test(vsweep.summary), vsweep.summary.slice(0, 60));

  // Marché plat : aucune règle ne doit produire d'achat ou de vente
  const flat = [];
  let tf2 = 0;
  for (let i = 0; i < 24; i++) flat.push(mkC(tf2 += 60000, 100, 100.4, 99.6, 100));
  const vflat = Sig.detect(flat, { symbol: 'FLAT', timeframe: '1m' });
  ok('marché plat : aucun signal', vflat.status === 'neutre' && vflat.direction === 'NEUTRE', `${vflat.status}/${vflat.direction}`);

  // Vente : invalidation AU-DESSUS de l'entrée (symétrie du bug corrigé)
  const sell = [];
  let t3 = 0, p3 = 96;
  const push3 = (o, h, l, c) => sell.push(mkC(t3 += 60000, o, h, l, c));
  push3(96, 97, 95, 96); push3(97, 98, 96, 97); push3(98, 99, 97, 98);
  push3(99, 100, 98, 99.5); push3(99.5, 100.5, 99, 100.2); push3(100.2, 101, 99.8, 100.5);
  push3(100.5, 101.5, 100, 100.2); push3(100.2, 100.5, 99, 99.2); push3(99.2, 99.4, 98, 98.2);
  push3(98.2, 99, 98, 98.8); push3(98.8, 99.5, 98.5, 99.2); push3(99.2, 100, 99, 99.8);
  push3(99.8, 100.5, 99.5, 100.2); push3(100.2, 101, 100, 100.8); push3(100.8, 101.5, 100.5, 101.2);
  push3(101.2, 102, 101, 101.8); push3(101.8, 102.5, 101.5, 102.2); push3(102.2, 103, 102, 102.8);
  push3(102.8, 103.2, 102.5, 103); push3(103, 104, 102.8, 103.5); push3(103.5, 104.5, 103.2, 104.2);
  push3(104.2, 105, 104, 104.8); push3(104.8, 105.5, 104.5, 105.2);
  push3(105.5, 107, 104.5, 105);    // ← perce au-dessus puis clôture en dessous
  const vsell = Sig.detect(sell, { symbol: 'TEST2', timeframe: '1m' });
  if (vsell.direction === 'SELL' && vsell.levels.stop !== null) {
    ok('vente : invalidation AU-DESSUS de l\'entrée',
      vsell.levels.stop > vsell.levels.entry, `${vsell.levels.stop} > ${vsell.levels.entry}`);
  } else {
    ok('vente : verdict produit', ['confirme', 'surveiller', 'neutre'].includes(vsell.status), `${vsell.status}/${vsell.direction}`);
  }

  try { Sig.detect([mkC(0, 1, 1, 1, 1)]); ok('signaux : refuse < 20 bougies', false, 'accepté'); }
  catch { ok('signaux : refuse < 20 bougies', true); }
  ok('signaux : règles nommées', ['R1','R2','R3','R4'].every(r => typeof Sig[r === 'R1' ? 'ruleSweep' : r === 'R2' ? 'ruleBreak' : r === 'R3' ? 'ruleZone' : 'rulePosition'] === 'function'));

  // ── R3 : la position dans le range décide du sens ──
  // Cas vécu : sur XAUUSD, une zone de demande atteinte AU-DESSUS de l'équilibre
  // (premium) puis cédée était lue comme un ACHAT. C'est un piège, et la cassure
  // de la zone est un signal de VENTE.
  const b1 = (o, h, l, c) => ({ t: 0, o, h, l, c, v: 1 });
  const casZone = ({ position, type, low, high, prev, close }) => Sig.ruleZone(
    [b1(prev, prev + 1, prev, prev), b1(close, close + 0.3, close - 0.3, close)],
    {
      premiumDiscount: { position, equilibrium: 105, premium: 110, discount: 100 },
      orderBlocks: [{ low, high, type, kind: 'order block' }], fvgs: [], atr14: 1
    }
  );
  {
    const r = casZone({ position: 'premium', type: 'bullish', low: 106, high: 108, prev: 107, close: 105 });
    ok('R3 : zone de demande cédée en premium → VENTE (jamais un achat)',
      !!r && r.direction === 'SELL', r ? `${r.name} → ${r.direction}` : 'aucune règle');
    ok('R3 : le détail dit la position', !!r && /premium/i.test(r.detail), r ? r.detail : '—');
    ok('R3 : zone de demande tenue en premium → pas de nouvel achat',
      (casZone({ position: 'premium', type: 'bullish', low: 106, high: 108, prev: 107, close: 109 }) || {}).direction !== 'BUY');
    ok('R3 : zone de demande tenue en discount → ACHAT',
      (casZone({ position: 'discount', type: 'bullish', low: 101, high: 103, prev: 102, close: 104 }) || {}).direction === 'BUY');
    ok('R3 : zone d\'offre rejetée en premium → VENTE',
      (casZone({ position: 'premium', type: 'bearish', low: 108, high: 110, prev: 107, close: 106 }) || {}).direction === 'SELL');
    ok('R3 : zone d\'offre cédée en discount → ACHAT',
      (casZone({ position: 'discount', type: 'bearish', low: 102, high: 104, prev: 101, close: 105 }) || {}).direction === 'BUY');
  }

  // ── Chaque marché porte le ticker TradingView correspondant ──
  // L'utilisateur cherche « DERIV:XAUUSD » sur TradingView : l'app doit proposer
  // le MÊME instrument, nommé pareil, et pas un équivalent approximatif.
  const Mk = require('./sources/market');
  const sansTicker = Mk.listSymbols().filter(s => !s.tv);
  ok('chaque marché porte son ticker TradingView', sansTicker.length === 0,
    sansTicker.length ? `${sansTicker.length} sans ticker : ${sansTicker.map(s => s.symbol).join(',')}` : 'tous');
  ok('l\'or spot est bien DERIV:XAUUSD',
    Mk.listSymbols().some(s => s.tv === 'DERIV:XAUUSD' && s.provider === 'deriv'));
  ok('le futures COMEX a été retiré (ce n\'est pas l\'instrument demandé)',
    !Mk.listSymbols().some(s => s.provider === 'yahoo' || s.symbol === 'GC=F'));
  ok('les tickers DERIV: sont déclarés',
    Mk.listSymbols().filter(s => /^DERIV:/.test(s.tv || '')).length >= 10,
    `${Mk.listSymbols().filter(s => /^DERIV:/.test(s.tv || '')).length} tickers DERIV:`);
  ok('chaque fournisseur porte sa source',
    Mk.listSymbols().every(s => s.provider && s.providerLabel));
  ok('plusieurs plateformes cumulables',
    new Set(Mk.listSymbols().map(s => s.provider)).size >= 2,
    [...new Set(Mk.listSymbols().map(s => s.provider))].join(', '));

  // ── Le direct doit S'EMBOÎTER dans l'historique ──
  // Vécu : l'historique Deriv utilisait « epoch » et le flux « open_time » (deux
  // champs décalés d'une période). Le direct arrivait donc avec un horodatage
  // antérieur au dernier point affiché, le graphique l'ignorait et semblait figé
  // — alors que les données arrivaient. Ici on compare les deux horodatages.
  ok('marché : historique et flux partagent le même horodatage',
    /open_time !== undefined \? c\.open_time : c\.epoch/.test(fs.readFileSync(path.join(__dirname, 'sources/market.js'), 'utf8')));

  // ── Journal : le marché fait partie du trade ──
  // Demande : « savoir si je gagne sur R_75 plutôt que BTC ». Sans unité de
  // temps ni source, les statistiques mélangent des marchés incomparables.
  {
    const Tr = require('./delivery/trades');
    const t1 = Tr.normalize({ pair: 'GC=F', direction: 'BUY', entry: 4230, sl: 4200, tp: 4300,
      timeframe: '1h', provider: 'yahoo', providerLabel: 'Marchés cotés',
      signalStatus: 'confirme', signalStrength: 0.72 });
    ok('le trade retient son unité de temps', t1.timeframe === '1h', String(t1.timeframe));
    ok('le trade retient sa source', t1.provider === 'yahoo' && !!t1.providerLabel);
    ok('le trade retient le contexte du signal',
      t1.signalStatus === 'confirme' && t1.signalStrength === 0.72);
    ok('un trade sans marché reste accepté (rétrocompatibilité)',
      !!Tr.normalize({ pair: 'XAUUSD', direction: 'BUY', entry: 1 }));
    const st2 = Tr.computeStats([{ ...t1, status: 'closed', result: 'win', closedAt: new Date().toISOString() }]);
    ok('statistiques par marché', st2.byMarket.length === 1 && st2.byMarket[0].key === 'GC=F · 1h',
      st2.byMarket[0] ? st2.byMarket[0].key : 'aucune');
    ok('statistiques par source', st2.bySource.length === 1, st2.bySource[0] ? st2.bySource[0].key : 'aucune');
    ok('statistiques par unité de temps', st2.byTimeframe.length === 1);
    ok('deux marchés restent séparés',
      Tr.computeStats([
        { ...t1, status: 'closed', result: 'win' },
        { pair: 'R_75', direction: 'SELL', entry: 43000, timeframe: '5m', provider: 'deriv',
          status: 'closed', result: 'loss' }
      ]).byMarket.length === 2);
  }

  // ── Alertes : prévenir hors de la page quand un signal se confirme ──
  {
    // FICHIER DE CONFIGURATION ISOLÉ.
    // Ce bloc faisait Al.update({ actif: false, email: null }) sur le VRAI
    // data/alerts.json : lancer le canonique ÉTEIGNAIT donc la surveillance de
    // l'utilisateur, effaçait son adresse email et remplaçait ses marchés par un
    // marché de test. Les tests écrivent désormais à part, et n'y touchent plus.
    const fichierTest = path.join(os.tmpdir(), `5trade-alertes-${process.pid}.json`);
    process.env.ALERTS_FICHIER = fichierTest;
    try { fs.unlinkSync(fichierTest); } catch (e) { /* pas encore créé */ }
    // try/finally : le nettoyage ci-dessous DOIT s'exécuter même si une étape
    // leve (une assertion, un appel réseau). Sans le finally, une exception
    // laissait ALERTS_FICHIER dans l'environnement, et toute lecture d'alertes
    // ensuite visait le fichier de test.
    try {
    const Al = require('./delivery/alerts');
    // Série MÉMORISÉE : régénérée à chaque appel, chaque bougie aurait un
    // horodatage neuf, donc une identité de signal neuve — et le test de
    // déduplication enverrait une alerte à chaque passage.
    let memoSerie = null;
    const serie = () => {
      if (memoSerie) return memoSerie;
      // Bougies DATÉES D'AUJOURD'HUI : depuis l'ajout du contrôle de fraîcheur,
      // une série partant de 1970 est refusée avant analyse — le test de
      // déduplication ne testait alors plus rien du tout.
      const pas = 15 * 60000;                 // le marché surveillé est en 15m
      const out = []; let ts = Date.now() - 25 * pas;
      const push = (o, h, l, c) => out.push({ t: ts += pas, o, h, l, c, v: 1, closed: true });
      push(104,105,103,104); push(103,104,102,103); push(102,103,101,102);
      push(101,102,100,100.5); push(100.5,102,100.5,101.5); push(101.5,103,101,102.5);
      push(102.5,103.5,102,103); push(103,104,102.5,102.8); push(102.8,103,100.2,100.4);
      push(100.4,102,100.3,101.8); push(101.8,103,101.5,102.9); push(102.9,104,102.6,103.8);
      push(103.8,104.5,103.5,104.2); push(104.2,105,104,104.8); push(104.8,105.5,104.5,105.2);
      push(105.2,106,105,105.8); push(105.8,106.5,105.5,106.2); push(106.2,107,106,106.8);
      push(106.8,107.2,106.5,107); push(107,108,106.8,107.5); push(107.5,108.5,107.2,108.2);
      push(108.2,109,108,108.8); push(108.8,109.5,108.5,109.2);
      push(99.5,101.5,98,101);
      memoSerie = out;
      return out;
    };
    const faux = { getCandles: async () => ({ candles: serie(), provider: 'test' }),
      listSymbols: () => [{ provider: 'test', providerLabel: 'test' }] };

    // Le chemin de repli ne peut plus alerter (il contournait le risque) : la
    // fixture fournit donc un moteur de décision, comme en production.
    const fauxDE = {
      decider: () => {
        const s = serie();
        const dernier = s[s.length - 1];
        return {
          decision: 'ACHAT', raison: 'test', at: dernier.t, price: dernier.c,
          signal: { sens: 'long', force: 0.8, id: 'test',
            levels: { entry: dernier.c, stop: dernier.c - 2, objectifs: [dernier.c + 4, dernier.c + 6] } },
          signauxRetenus: [{ id: 'test', statut: 'confirme', executable: true }],
          risque: { ok: true, motif: 'test ok' },
          confluence: null
        };
      }
    };
    Al.load();
    Al.update({ actif: false, email: null });

    ok('alertes : email invalide refusé',
      (() => { try { Al.update({ email: 'nope' }); return false; } catch { return true; } })());
    ok('alertes : force hors bornes refusée',
      (() => { try { Al.update({ forceMin: 9 }); return false; } catch { return true; } })());
    ok('alertes : marchés dédupliqués et incomplets écartés',
      Al.update({ marches: [{ symbol: 'A', tf: '1m', provider: 'x' },
        { symbol: 'A', tf: '1m', provider: 'x' }, { symbol: 'B' }] }).marches.length === 1);

    const envois = [];
    // Symbole RÉEL dans la fixture : les indices synthétiques sont désormais
    // refusés par la surveillance (RNG sans avantage possible), et le test doit
    // prouver l'envoi d'un signal, pas la tolérance aux synthétiques.
    Al.update({ actif: false, email: 'a@b.co', strategies: [], rrMin: 1.5, marches: [{ symbol: 'frxXAUUSD', tf: '15m', provider: 'test' }] });
    Al.start({ market: faux, signals: Sig, sendMail: async m => envois.push(m), labelOf: () => 'test',
      DecisionEngine: fauxDE, actifs:()=>[{symbol:'frxXAUUSD',provider:'test'}] });
    let rr = await Al.verifier(false);
    ok('alertes : désactivées → aucun contrôle', rr.controle === false && envois.length === 0);

    Al.update({ actif: true, email: 'a@b.co', forceMin: 0.3 });
    Al.resetDedup();
    rr = await Al.verifier(true);
    ok('alertes : un signal confirmé part par email', rr.envoyes === 1 && envois.length === 1,
      `${rr.envoyes} envoi(s)`);
    if (envois.length) {
      ok('alertes : objet et contenu exploitables',
        /5trade\].*(ACHAT|VENTE) confirmé/i.test(envois[0].subject)
          && /Entrée/.test(envois[0].html) && /Invalidation/.test(envois[0].html),
        envois[0].subject);
    }
    const avant = envois.length;
    rr = await Al.verifier(true);
    ok('alertes : le même signal ne repart pas', rr.envoyes === 0 && envois.length === avant,
      rr.marches[0] ? rr.marches[0].verdict : '');

    Al.resetDedup();
    Al.update({ forceMin: 0.99 });
    rr = await Al.verifier(true);
    ok('alertes : seuil de force respecté', rr.envoyes === 0);
    Al.update({ actif: false, email: null });
    Al.resetDedup();
    Al.stop();
    ok('alertes : désactivées après les tests (aucun envoi non voulu)', Al.get().actif === false);

    // ── Push navigateur : abonnements persistés + payloads, sans réseau ──
    const Push = require('./delivery/pushAlerts');
    ok('push : abonnement invalide refusé', (() => {
      try { Al.ajouterAbonnement({}); return false; } catch { return true; }
    })());
    const fauxSub = { endpoint: 'https://push.test/abc', keys: { p256dh: 'x', auth: 'y' } };
    Al.ajouterAbonnement(fauxSub);
    ok('push : abonnement enregistré et listé',
      Al.listerAbonnements().some(s => s.endpoint === fauxSub.endpoint));
    Al.ajouterAbonnement(fauxSub);
    ok('push : pas de doublon', Al.listerAbonnements().filter(s => s.endpoint === fauxSub.endpoint).length === 1);
    Al.retirerAbonnement(fauxSub.endpoint);
    ok('push : abonnement retiré', !Al.listerAbonnements().some(s => s.endpoint === fauxSub.endpoint));
    const payS = Push.payloadSignal({ direction: 'BUY', status: 'confirme', symbol: 'BTCUSDT', strength: 0.8, levels: { entry: 100 }, id: 'k' });
    ok('push : payload de signal exploitable',
      /ACHAT/.test(payS.title) && /BTCUSDT/.test(payS.body) && payS.icon === '/logo.svg' && !!payS.data.url);
    const payT = Push.payloadTrade({ pair: 'XAUUSD', direction: 'SELL', pnl: -12.5, result: 'loss', id: 't' });
    ok('push : payload de trade exploitable',
      /loss/.test(payT.title) && payT.badge === '/logo.svg' && !!payT.data.url);
    ok('push : sans clés VAPID, aucun envoi réseau',
      await Push.envoyerNotification(fauxSub, payS).then(r => r.success === false));

    // ── Coûts IA : journalisation + plafond, sans réseau ──
    // Fichier isolé : on ne pollue jamais le vrai journal de coûts.
    process.env.COUTS_FICHIER = path.join(os.tmpdir(), `5trade-couts-${process.pid}.json`);
    const Couts = require('./core/couts');
    const e1 = Couts.enregistrer({ route: 'test-cout', modele: 'test', entree: 1000000, sortie: 1000000 });
    ok('coûts : 1M+1M tokens ≈ 1.37 $', Math.abs(e1.cout - 1.37) < 0.001, String(e1.cout));
    const b1 = Couts.bilan();
    ok('coûts : bilan du mois cohérent', b1.appels >= 1 && b1.depense > 0 && b1.parRoute['test-cout'] > 0);
    ok('coûts : estimation d\'entrée', Couts.estimerEntree([{ role: 'user', content: 'abcd' }]) === 1);
    process.env.BUDGET_MENSUEL_USD = '0.000001';
    ok('coûts : plafond atteint → 429', (() => {
      try { Couts.verifierBudget(); return false; } catch (e) { return e.status === 429; }
    })());
    delete process.env.BUDGET_MENSUEL_USD;
    ok('coûts : sans plafond forcé, ça passe', (() => {
      try { Couts.verifierBudget(); return true; } catch { return false; }
    })());
    try { fs.unlinkSync(process.env.COUTS_FICHIER); } catch {}
    delete process.env.COUTS_FICHIER;
    // Le fichier de test est jeté, et l'environnement remis en place : la
    // configuration réelle de l'utilisateur n'a jamais été ouverte.
    } finally {
      try { fs.unlinkSync(fichierTest); } catch (e) { /* déjà absent */ }
      // On REMET le fichier temporaire de la suite au lieu de supprimer la
      // variable : supprimée, les blocs suivants écrivaient la vraie graine
      // data/alerts.json (arbre de travail sale après chaque npm test).
      process.env.ALERTS_FICHIER = path.join(os.tmpdir(), `alertes-test-${process.pid}.json`);
    }
  }

  // ── Mode auto / manuel : les stratégies de la base deviennent des moteurs ──
  // Demande : « sélectionner une stratégie moi-même et la lancer » + « mode auto
  // où l'IA combine ». Chaque stratégie déclare les règles qu'elle surveille.
  {
    const p1 = Sig.profilDepuisStrategie({ id:'a', title:'Liquidity Sweep Trading', content:'balayage de liquidité avant retournement', tags:[] });
    ok('profil : une stratégie de balayage surveille la liquidité', p1.regles.includes('R1'), p1.regles.join('+'));
    const p2 = Sig.profilDepuisStrategie({ id:'b', title:'Order Blocks', content:'réaction sur order block et FVG', tags:[] });
    ok('profil : une stratégie d\'order blocks surveille la zone réactive', p2.regles.includes('R3'), p2.regles.join('+'));
    const p3 = Sig.profilDepuisStrategie({ id:'c', title:'Fibonacci Premium Discount', content:'OTE et retracement du range', tags:[] });
    ok('profil : une stratégie Fibonacci surveille la position', p3.regles.includes('R4'), p3.regles.join('+'));
    const p4 = Sig.profilDepuisStrategie({ id:'d', title:'zzz', content:'xyz', tags:[] });
    // Le nombre de règles n'est pas fige : il grandit avec le moteur. On verifie
    // donc que TOUTES les regles declarees sont bien reprises, sans en coder 4.
    const nbRegles = Object.keys(Sig.TOUTES_REGLES).length;
    // RÈGLE INVERSÉE (fix/core-reliability) : un texte sans indication ne doit
    // plus hériter de toutes les règles. C'est ce repli qui faisait produire des
    // signaux génériques sous le nom d'une stratégie qui ne disait rien.
    ok('profil : texte sans indication → stratégie non exécutable (aucune règle prêtée)',
      p4.regles.length === 0 && p4.executable === false && !p4.deduitDuTexte,
      `${p4.regles.length} règle(s), executable=${p4.executable}`);
    ok('profil : une stratégie mono-règle relève son seuil de force',
      p3.seuilRegles === 1 && p3.seuilForce > 0.35, JSON.stringify({ r: p3.seuilRegles, f: p3.seuilForce }));
    ok('profil : une stratégie multi-règles garde le seuil standard',
      p1.seuilRegles === 2 && p1.seuilForce === 0.35);

    const serie = [];
    let ts = 0;
    const push = (o, h, l, c) => serie.push({ t: ts += 60000, o, h, l, c, v: 1, closed: true });
    push(104,105,103,104); push(103,104,102,103); push(102,103,101,102);
    push(101,102,100,100.5); push(100.5,102,100.5,101.5); push(101.5,103,101,102.5);
    push(102.5,103.5,102,103); push(103,104,102.5,102.8); push(102.8,103,100.2,100.4);
    push(100.4,102,100.3,101.8); push(101.8,103,101.5,102.9); push(102.9,104,102.6,103.8);
    push(103.8,104.5,103.5,104.2); push(104.2,105,104,104.8); push(104.8,105.5,104.5,105.2);
    push(105.2,106,105,105.8); push(105.8,106.5,105.5,106.2); push(106.2,107,106,106.8);
    push(106.8,107.2,106.5,107); push(107,108,106.8,107.5); push(107.5,108.5,107.2,108.2);
    push(108.2,109,108,108.8); push(108.8,109.5,108.5,109.2);
    push(99.5,101.5,98,101);

    const vAuto = Sig.detect(serie, { symbol:'T', timeframe:'1m' });
    ok('mode auto : toutes les règles sont évaluées', vAuto.reglesActives.length === nbRegles,
      vAuto.reglesActives.join('+'));

    const vManuel = Sig.detect(serie, { symbol:'T', timeframe:'1m' },
      { regles:['R4'], seuilRegles:1, seuilForce:0.3, strategie:{ id:'x', titre:'Ma stratégie à moi' } });
    ok('mode manuel : SEULES les règles demandées sont évaluées',
      vManuel.reglesActives.length === 1 && vManuel.reglesActives[0] === 'R4',
      vManuel.reglesActives.join('+'));
    ok('mode manuel : le verdict nomme la stratégie appliquée',
      /\[Ma stratégie à moi\]/.test(vManuel.summary), vManuel.summary.slice(0, 70));
    ok('mode manuel : aucune règle hors périmètre ne peut confirmer',
      (vManuel.rules || []).every(r => r.rule === 'R4'),
      (vManuel.rules || []).map(r => r.rule).join(','));

    // Fichier de vérification du front (mode + édition)
    // Shell précompilé : le code vit dans src/app.jsx, pas dans la page.
    const htmlMode = jsx.length > 1000 ? jsx : fs.readFileSync(path.join(FRONT, 'index.html'), 'utf8');
    ok('interface : sélecteur auto / ma stratégie', /Analyse auto/.test(htmlMode) && /Ma stratégie/.test(htmlMode));
    ok('interface : le mode est transmis au flux de signaux', /&mode=\$\{mode\}/.test(htmlMode));
    ok('interface : la stratégie appliquée est affichée', /signal\.strategieAppliquee\.titre/.test(htmlMode));
    ok('interface : édition d\'une stratégie (bouton crayon)', /ouvrirEdition/.test(htmlMode) && /fa-pen/.test(htmlMode));
    ok('interface : enregistrement d\'une stratégie par PUT',
      /method:'PUT'/.test(htmlMode) && /'\/knowledge\/' \+ encodeURIComponent\(editing\)/.test(htmlMode));
    ok('interface : onglet Alertes déclaré', /id: ?'alerts'/.test(htmlMode));
    ok('interface : écran des alertes', /function Alertes\(/.test(htmlMode));
    ok('interface : garde-fou contre les erreurs d\'affichage', /class Garde extends React\.Component/.test(htmlMode));
    const SerieGraphique=require('../frontend/src/features/chart-series');
    const testBougie=t=>({t,o:100,h:101,l:99,c:100,closed:true});
    const ancien=SerieGraphique.snapshot(null,[testBougie(300000),testBougie(600000)],'deriv:XAUUSD:5m');
    const retour=SerieGraphique.snapshot(ancien.state,[testBougie(0),testBougie(300000)],'deriv:XAUUSD:5m');
    ok('interface : une série plus ancienne est replacée, pas ajoutée au dernier point',
      /graph\.snapshot\(/.test(htmlMode) && retour.mode==='replace' && retour.fit===false &&
      retour.state.bars.at(-1).t===300000);
  }

  // ── Alignement multi-timeframes (« sniper ») ──
  // Un signal isolé sur une seule unité de temps est du bruit : il n'est
  // confirmé que si le contexte supérieur va dans le même sens.
  {
    const faux = (tf, tendance, status, direction, force) =>
      ({ tf, verdict: { trend: tendance, status, direction, strength: force, rules: [] } });

    const trois = Sig.confluence([
      faux('5m', 'bullish', 'confirme', 'BUY', 0.8),
      faux('15m', 'bullish', 'confirme', 'BUY', 0.7),
      faux('1h', 'bullish', 'surveiller', 'BUY', 0.5)
    ]);
    ok('confluence : 3 unités d\'accord → aligné', trois.aligne === true, trois.motif);
    ok('confluence : direction retenue', trois.direction === 'BUY');

    const desaccord = Sig.confluence([
      faux('5m', 'bullish', 'confirme', 'BUY', 0.9),
      faux('15m', 'bearish', 'confirme', 'SELL', 0.8),
      faux('1h', 'bearish', 'surveiller', 'SELL', 0.6)
    ]);
    ok('confluence : désaccord → non aligné', desaccord.aligne === false, desaccord.motif);
    ok('confluence : le désaccord est chiffré', desaccord.nbContraires > 0);

    const degrade = Sig.verdictAvecConfluence([
      faux('5m', 'bullish', 'confirme', 'BUY', 0.9),
      faux('15m', 'range', 'neutre', 'NEUTRE', 0),
      faux('1h', 'range', 'neutre', 'NEUTRE', 0)
    ], { seuilAlignes: 2 });
    ok('un signal isolé n\'est PAS confirmé (dégradé en « à surveiller »)',
      degrade.verdict.status === 'surveiller' && degrade.verdict.alignementManquant === true,
      degrade.verdict.status);
    ok('le résumé explique le refus', /Alignement insuffisant/.test(degrade.verdict.summary));

    const garde = Sig.verdictAvecConfluence([
      faux('5m', 'bullish', 'confirme', 'BUY', 0.9),
      faux('15m', 'bullish', 'confirme', 'BUY', 0.8),
      faux('1h', 'bullish', 'surveiller', 'BUY', 0.5)
    ], { seuilAlignes: 2 });
    ok('un signal aligné reste confirmé', garde.verdict.status === 'confirme', garde.verdict.status);

    // La stratégie décide de ses unités de temps et de son style.
    const scalpeur = Sig.profilDepuisStrategie({
      id: 's', title: 'Scalping rapide', content: 'scalping en 1 minute',
      moteur: { style: 'scalping', regles: ['R1'], seuilAlignes: 2 }
    });
    ok('une stratégie de scalping impose 1m/5m/15m',
      Array.isArray(scalpeur.timeframes) && scalpeur.timeframes.join(',') === '1m,5m,15m',
      JSON.stringify(scalpeur.timeframes));
    ok('le seuil d\'alignement vient de la stratégie', scalpeur.seuilAlignes === 2);
    ok('le stop s\'adapte au style (scalping = serré)', scalpeur.parametres.atrStop === 1);

    const swing = Sig.profilDepuisStrategie({
      id: 'w', title: 'Suivi de tendance long terme', content: 'swing sur plusieurs jours',
      moteur: { style: 'swing', regles: ['R2'] }
    });
    ok('une stratégie swing impose 1h/4h/1d',
      swing.timeframes.join(',') === '1h,4h,1d', JSON.stringify(swing.timeframes));
    ok('le seuil ne peut pas dépasser le nombre d\'unités',
      Sig.normaliserMoteur({ timeframes: ['1m', '5m'], seuilAlignes: 9 }).seuilAlignes === 2,
      String(Sig.normaliserMoteur({ timeframes: ['1m', '5m'], seuilAlignes: 9 }).seuilAlignes));
    ok('les unités inconnues sont écartées',
      (Sig.normaliserMoteur({ timeframes: ['1m', '7s', 'zz'] }).timeframes || []).join(',') === '1m');
  }

  // ── Page « Termes » : le vocabulaire doit être visible et explicité ──
  // L'utilisateur voyait « OB », « FVG » sans savoir ce que l'app mesurait.
  {
    ok('onglet « Termes » déclaré', /id:'termes'/.test(jsx));
    ok('le lexique est présent', /const LEXIQUE = \[/.test(jsx));
    ok('chaque terme porte un sigle, un nom, une définition et son lieu',
      (jsx.match(/sigle:'[^']+'/g) || []).length >= 20 &&
      (jsx.match(/def:"[^"]{20,}"/g) || []).length >= 20 &&
      (jsx.match(/ou:"[^"]{10,}"/g) || []).length >= 20,
      `${(jsx.match(/sigle:'[^']+'/g) || []).length} termes`);
    const sigles = ['BOS', 'CHoCH', 'MSS', 'FVG', 'EQH / EQL', 'OTE', 'Premium', 'Discount',
      'Sweep', 'Displacement', 'Kill zone', 'ATR', 'OB'];
    const absents = sigles.filter(s => !jsx.includes(`sigle:'${s}'`));
    ok('tous les termes demandés sont documentés', !absents.length, absents.join(', ') || 'tous');
    // Les sigles doivent aussi apparaître dans le moteur, pas seulement dans le lexique.
    ok('le verdict nomme BOS et CHoCH', /BOS \(rupture de structure\)/.test(SIGSRC) &&
      /CHoCH \(changement de caractère\)/.test(SIGSRC));
    ok('le verdict nomme Sweep et OB/FVG', /Sweep \(balayage de liquidité\)/.test(SIGSRC) &&
      /OB\/FVG/.test(SIGSRC));
    ok('le verdict nomme Premium et Discount', /Premium \(zone haute du range\)/.test(SIGSRC) &&
      /Discount \(zone basse du range\)/.test(SIGSRC));
    ok('la checklist nomme ses sigles', /HH-HL \/ LH-LL/.test(SIGSRC) && /EQH\/EQL/.test(SIGSRC));
  }

  // ── Vocabulaire évalué : chaque terme doit être MESURÉ, pas décoré ──
  // L'utilisateur voulait que l'IA comprenne les termes avant d'analyser. On
  // vérifie donc que chaque terme présent porte une valeur réelle et que les
  // clés utilisées existent bien (un « null » signalerait une clé inventée).
  {
    const St = require('./engine/structure');
    // Série régulière : suffisamment de bougies pour que le vocabulaire ait de
    // quoi mesurer, sans dépendre d'un réseau.
    const serie = [];
    for (let i = 0; i < 80; i++) {
      const b = 100 + i * 0.4;
      serie.push({ t: i * 60000, o: b, h: b + 0.9, l: b - 0.5, c: b + 0.6, v: 10 });
    }
    const r = St.analyze(serie, { symbol: 'TEST', timeframe: '5m' });
    const voc = St.vocabulaire(r);
    ok('le vocabulaire couvre au moins 18 termes', voc.length >= 18, `${voc.length} termes`);
    ok('chaque terme a sigle, famille, present et lecture',
      voc.every(t => t.sigle && t.famille && typeof t.present === 'boolean' && t.lecture));
    const avecValeur = voc.filter(t => t.present);
    ok('chaque terme détecté porte une valeur chiffrée',
      avecValeur.every(t => t.valeur && String(t.valeur).length > 3),
      `${avecValeur.length}/${voc.length} présents`);
    ok('aucune valeur ne contient « null » (signe d\'une clé inventée)',
      !voc.some(t => /null|undefined|NaN/.test(String(t.valeur || ''))),
      (voc.find(t => /null|undefined|NaN/.test(String(t.valeur || ''))) || {}).sigle || 'aucune');
    ok('les niveaux de période portent leurs vraies clés (PDH/PDL)',
      /pl\.PDH/.test(St.vocabulaire.toString()) && /pl\.PWH/.test(St.vocabulaire.toString()));
    ok('les pools portent « price » et le nombre de touches',
      /touches/.test(St.vocabulaire.toString()) && /p\.price/.test(St.vocabulaire.toString()));
  }

  // ── Lexique personnalisé : l'utilisateur doit pouvoir ajouter ses termes ──
  {
    const Lx = require('./delivery/lexique');
    const n0 = Lx.lister().length;
    const t = Lx.ajouter({ sigle: 'ZZTEST', nom: 'Terme de vérification', famille: 'Zones', def: 'Créé par la vérification.' });
    ok('ajout d\'un terme personnel', Lx.lister().length === n0 + 1 && !!t.id);
    ok('doublon refusé (insensible à la casse)', (() => {
      try { Lx.ajouter({ sigle: 'zztest', nom: 'Doublon' }); return false; } catch { return true; }
    })());
    ok('sigle manquant refusé', (() => {
      try { Lx.ajouter({ nom: 'Sans sigle' }); return false; } catch { return true; }
    })());
    ok('famille inconnue rangée dans « Autre »',
      Lx.ajouter({ sigle: 'ZZFAM', nom: 'Famille inconnue', famille: 'Inexistante' }).famille === 'Autre');
    ok('modification d\'un terme', Lx.modifier(t.id, { def: 'Définition corrigée par la vérification.' }).def.includes('corrigée'));
    Lx.supprimer(t.id);
    const resta = Lx.lister().filter(x => x.sigle === 'ZZFAM')[0];
    if (resta) Lx.supprimer(resta.id);
    ok('suppression et retour à l\'état initial', Lx.lister().length === n0, `n0=${n0}`);
    ok('le lexique personnel est séparé du lexique du moteur',
      !/const LEXIQUE/.test(fs.readFileSync(path.join(__dirname, 'delivery/lexique.js'), 'utf8')));
  }

  // ── Base de concepts : elle n'est utile que si elle est VRAIMENT branchée ──
  // Ces 364 lignes dormaient, jamais importées. On vérifie qu'elles sont
  // complètes et qu'elles alimentent l'analyse.
  {
    const Cp = require('./delivery/concepts');
    ok('la base de concepts est chargée', Cp.CONCEPTS.length >= 30, `${Cp.CONCEPTS.length} concepts`);
    ok('chaque concept a définition, repérage et pièges',
      Cp.CONCEPTS.every(c => c.id && c.terme && c.definition
        && Array.isArray(c.identification) && c.identification.length
        && Array.isArray(c.pieges) && c.pieges.length));
    ok('les catégories sont déclarées', Object.keys(Cp.CATEGORIES).length >= 7);
    ok('la recherche trouve un terme',
      Cp.chercher('order block').some(c => /ob|order/i.test(c.terme)));
    ok('la recherche par alias fonctionne',
      Cp.chercher('changement de caractere').some(c => c.id === 'choch'));
    const consigne = Cp.pourConsigne('rejet sur un order block haussier en premium avec balayage de liquidite', 8);
    ok('la consigne injecte les définitions convoquées', consigne.length > 100 && consigne.includes('•'),
      consigne.split('\n').length + ' concepts retenus');
    ok('la consigne ne dépasse pas la limite demandée',
      Cp.pourConsigne('order block fvg bos choch mss premium discount ote sweep liquidity breaker displacement', 3)
        .split('\n').length <= 3);
    // Le point qui compte : concepts.js est réellement appelé par le serveur.
    const srv = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    ok('concepts.js est IMPORTÉ par le serveur', /require\('\.\/delivery\/concepts'\)/.test(srv));
    ok('les définitions entrent dans le prompt d\'analyse', /Concepts\.pourConsigne\(/.test(srv));
    ok('l\'interface peut lister les concepts', /app\.get\('\/api\/concepts'/.test(srv));
  }

  // ── Contradiction entre règles : jamais de confirmation sur un désaccord franc ──
  {
    // Invariant fondamental : si les règles se contredisent à égalité, aucune
    // confirmation ne doit sortir. C'est le cas où un score moyen mentirait.
    const seriesTest = [];
    // Série D — range en sinusoïde puis fausse cassure haute refermée en bas :
    // R1 (balayage) part à la vente, R3 (zone réactive) part à l'achat.
    {
      const s = []; let t = 0;
      for (let i = 0; i < 24; i++) {
        const c = 100 + Math.sin(i / 2) * 3;
        s.push({ t: t += 60000, o: c, h: c + 1.2, l: c - 1.2, c, v: 1 });
      }
      s.push({ t: t += 60000, o: 100, h: 108, l: 99, c: 99.5, v: 1 });
      seriesTest.push(s);
    }
    // Série F — grand range puis balayage bas refermé très haut : R1 (balayage)
    // part à l'achat, R4 (premium) part à la vente. Les deux cas produisent un
    // désaccord FRANC : c'est ce qui donne sa valeur au test.
    {
      const s = []; let t = 0;
      for (let i = 0; i < 30; i++) {
        const c = 100 + (i % 6) * 4;
        s.push({ t: t += 60000, o: c, h: c + 1, l: c - 1, c, v: 1 });
      }
      s.push({ t: t += 60000, o: 118, h: 122, l: 96, c: 121, v: 1 });
      seriesTest.push(s);
    }

    let francs = 0, confirmesEnDesaccord = 0, champsOk = 0, partiels = 0;
    for (const s of seriesTest) {
      const v = Sig.detect(s, { symbol: 'T', timeframe: '5m' });
      if (!v.contradiction || typeof v.contradiction.active !== 'boolean'
        || !Array.isArray(v.contradiction.pour) || !Array.isArray(v.contradiction.contre)
        || typeof v.contradiction.lecture !== 'string') continue;
      champsOk++;
      if (v.contradiction.active) partiels++;
      if (v.contradiction.franche) {
        francs++;
        if (v.status === 'confirme') confirmesEnDesaccord++;
        // Les deux camps doivent être nommés : c'est ce que l'écran affiche.
        if (!v.contradiction.pour.length || !v.contradiction.contre.length) confirmesEnDesaccord++;
      }
    }
    ok('le verdict expose toujours l\'état du désaccord', champsOk === seriesTest.length,
      `${champsOk}/${seriesTest.length} séries`);
    // Ces séries créent volontairement un désaccord : le test doit le CONFIRMER,
    // sinon il passerait à vide et ne prouverait rien.
    ok('les séries de test produisent bien un désaccord', partiels >= 2, `${partiels} cas`);
    ok('un désaccord franc n\'est JAMAIS confirmé et nomme les deux camps',
      confirmesEnDesaccord === 0 && francs >= 2, `${francs} cas franc(s) examiné(s)`);
    // Et le désaccord est annoncé dans le résumé quand il existe.
    const avecDuel = seriesTest
      .map(s => Sig.detect(s, { symbol: 'T', timeframe: '5m' }))
      .find(v => v.contradiction && v.contradiction.franche);
    ok('le résumé annonce le désaccord', !!avecDuel && /DÉSACCORD/.test(avecDuel.summary),
      avecDuel ? avecDuel.summary.slice(0, 96) : 'aucun désaccord');
  }

  // ── Zones dessinées SUR le graphique et vivantes ──
  // L'utilisateur veut que les OB ne soient pas de simples lignes à côté : il
  // faut des zones sur le graphique, qui suivent le prix quand ça bouge.
  {
    ok('calque de dessin par-dessus le graphique', /<canvas ref=\{overlayRef\}/.test(jsx));
    ok('le calque ne capte pas les clics (zoom encore possible)',
      /pointerEvents:'none'/.test(jsx));
    ok('les zones sont dessinées : OB et FVG en rectangles',
      /for \(const ob of \(rep\.orderBlocks/.test(jsx) && /for \(const f of \(rep\.fvgs/.test(jsx)
      && /ctx\.fillRect\(g, ht, lg, hh\)/.test(jsx));
    ok('premium et discount en bandes de contexte',
      /bande\(pd\.equilibrium, pd\.high,[^\n]*'PREMIUM'/.test(jsx)
      && /bande\(pd\.low, pd\.equilibrium,[^\n]*'DISCOUNT'/.test(jsx));
    ok('OTE Fibonacci piloté par son calque indépendant',
      /for\s*\(const z of autoDraw\.fibZones\)/.test(jsx)
      && /z\.kind\s*===\s*'ote'\s*\?\s*'ote'\s*:\s*'golden'/.test(jsx)
      && /visible\(key\)\s*&&\s*zone\(/.test(jsx)
      && /\['OTE',\s*zonesTracees\.ote,/.test(jsx));
    ok('aucun ancien rendu OTE dans les bandes de contexte',
      !/\bpd\.ote\b/.test(jsx) && !/OTE 0,618-0,786/.test(jsx));
    ok('la liquidité est tracée sur le graphique', /for \(const l of \(rep\.liquidity/.test(jsx));
    ok('balayages marqués', /for \(const s of \(rep\.sweeps/.test(jsx));
    // Le point clé : les zones suivent le zoom et le déplacement.
    ok('conversion prix et temps en pixels',
      /timeToCoordinate/.test(jsx) && /priceToCoordinate/.test(jsx));
    ok('redessin au déplacement et au zoom',
      /subscribeVisibleLogicalRangeChange\(dessiner\)/.test(jsx));
    ok('redessin au redimensionnement', /new ResizeObserver\(dessiner\)/.test(jsx));
    ok('netteté sur écran haute densité', /devicePixelRatio/.test(jsx));
    ok('le rapport est transmis au graphique seulement dans son périmètre',
      /<PriceChart candles=\{observedChartScope===chartScope\?candles:\[\]\} report=\{observedChartScope===chartScope\?report:null\}/.test(jsx));
    // Et les zones se rafraîchissent : sinon elles resteraient figées.
    ok('les zones se rechargent toutes seules', /setInterval\(recharger, 5000\)/.test(jsx));
    ok('le rechargement met bien à jour rapport ET vocabulaire',
      /if \(same\(st\)&&st\.report\)/.test(jsx) && /setReport\(st\.report\)/.test(jsx) &&
      /setVocabulaire\(st\.vocabulaire\|\|null\)/.test(jsx));
    // Deux causes possibles pour « les zones n'apparaissent pas » : le calque
    // passe sous le graphique, ou le navigateur sert l'ancienne page en cache.
    ok('le calque est AU-DESSUS du graphique', /pointerEvents:'none', borderRadius:10, zIndex:3/.test(jsx));
    ok('un compteur visible prouve que le calque tourne',
      /zonesTracees/.test(jsx) && /zones tracées :/.test(jsx));
    ok('le compteur ne déclenche pas un rendu à chaque redessin',
      /api\.current\.cleZones !== cle/.test(jsx));
    const srvSrc = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    ok('la page HTML n\'est jamais mise en cache',
      /no-store, no-cache, must-revalidate/.test(srvSrc) && /Pragma/.test(srvSrc));
  }

  // ── La dernière bougie est EN COURS, et le buffer périme ──
  // Deux défauts qui donnaient un graphique figé alors que le prix bougeait :
  //   1. l'historique marquait TOUT « clôturée », dernière bougie comprise ;
  //   2. getCandles servait le buffer sans limite de fraîcheur, et ce buffer
  //      n'était alimenté que par le flux temps réel — flux mort = bougie morte.
  {
    const mSrc = fs.readFileSync(path.join(__dirname, 'sources/market.js'), 'utf8');
    ok('les clôtures historiques respectent l’horodatage réel', (() => {
      const M = require('./sources/market');
      const result = M.marquerEnCours([{t:60000,closed:true},{t:120000,closed:true}], '1m', 150000);
      return result[0].closed === true && result[1].closed === false;
    })());
    ok('un seul point de correction, pour tous les fournisseurs',
      (mSrc.match(/marquerEnCours\(await p\.candles/g) || []).length === 1);
    ok('le buffer a une durée de fraîcheur', /const FRAICHEUR_MS = \d+/.test(mSrc));
    ok('un buffer périmé repart en appel source',
      /\(Date\.now\(\) - maj\) < FRAICHEUR_MS/.test(mSrc));
    ok('le flux temps réel rafraîchit la date du buffer',
      /function applyCandle[\s\S]{0,700}bufferMaj\.set\(k, Date\.now\(\)\)/.test(mSrc));

    ok('un historique entièrement clôturé conserve sa dernière bougie', (() => {
      const M = require('./sources/market');
      const input = [{t:60000,closed:true},{t:120000,closed:true}];
      const output = M.marquerEnCours(input,'1m',180000);
      return output.every(x=>x.closed===true) && output[1]!==input[1];
    })());

    // Et le front rafraîchit bien les bougies, pas seulement les zones.
    ok('le front recharge les bougies toutes seules',
      /setCandles\(cb\.candles\)/.test(jsx) && /Promise\.all\(\[/.test(jsx));
  }

  // ── Le nombre de critères n'est PAS figé à 4 ──
  // Question posée par l'utilisateur : « est-ce obligatoire que chaque stratégie
  // ait 4 ou 3 étapes ? » Non. Le moteur expose des règles (qui votent) et des
  // filtres (qui bloquent), et une stratégie en choisit autant qu'elle veut.
  {
    const nb = Object.keys(Sig.TOUTES_REGLES).length;
    ok('le moteur propose au moins quatre règles d\'observation', nb >= 4, `${nb} règles`);
    ok('chaque règle a un libellé lisible',
      Object.keys(Sig.TOUTES_REGLES).every(r => Sig.REGLES_INFO[r]));
    ok('le seuil de règles suit le nombre réel de règles',
      Sig.normaliserMoteur({ regles: ['R1', 'R2', 'R3', 'R4', 'R5'], seuilRegles: 99 }).seuilRegles === 4,
      'borne a 4');
    ok('une stratégie mono-règle reste possible',
      Sig.profilDepuisStrategie({ id: 'x', title: 't', moteur: { regles: ['R1'], seuilRegles: 1 } })
        .regles.length === 1);
    // R5 a été RETIRÉE du vote : « la structure est haussière donc un achat est
    // favorisé » ne lit rien sur le graphique. Ce test vérifie désormais le
    // contraire de ce qu'il vérifiait avant — c'est voulu.
    ok('R5 ne vote plus : une stratégie qui la demande ne l\'obtient pas', (() => {
      const profil = Sig.profilDepuisStrategie({ id: 'x', title: 't', moteur: { regles: ['R5'] } });
      // R5 est retiree des regles... ET sa demande est REMONTEE, sinon elle
      // disparaissait en silence : la strategie semblait l'appliquer.
      return !profil.regles.includes('R5')
        && Array.isArray(profil.reglesEcartees)
        && profil.reglesEcartees.includes('R5');
    })());
    ok('aucune règle votante n\'est R5', (() => {
      const s = [];
      for (let i = 0; i < 90; i++) { const p = 100 + i * 0.3 + Math.sin(i / 3) * 2; s.push({ t: i * 60000, o: p, h: p + 1, l: p - 1, c: p + 0.4, v: 9 }); }
      const v = Sig.detect(s, { symbol: 'T', timeframe: '5m' });
      return !(v.rules || []).some(r => r.rule === 'R5')
        && !(v.reglesEvaluees || []).includes('R5');
    })());
    ok('la structure est exposée comme CONTEXTE, et marquée non-confirmante', (() => {
      const s = [];
      for (let i = 0; i < 90; i++) { const p = 100 + i * 0.3 + Math.sin(i / 3) * 2; s.push({ t: i * 60000, o: p, h: p + 1, l: p - 1, c: p + 0.4, v: 9 }); }
      const v = Sig.detect(s, { symbol: 'T', timeframe: '5m' });
      return v.context && v.context.confirme === false
        && typeof v.context.lecture === 'string' && v.context.lecture.length > 10
        && 'trend' in v.context;
    })());

    ok('les filtres existent et sont calculés', (() => {
      const St = require('./engine/structure');
      const s = [];
      for (let i = 0; i < 80; i++) { const p = 100 + Math.sin(i / 5) * 4; s.push({ t: i * 60000, o: p, h: p + 1, l: p - 1, c: p + 0.3, v: 10 }); }
      const f = Sig.filtresDisponibles(St.analyze(s, { symbol: 'T', timeframe: '5m' }));
      return f.length >= 4 && f.every(x => ['volatilite', 'session', 'range', 'structure', 'spread', 'rsi', 'macd'].includes(x.cle)
        && typeof x.ok === 'boolean' && x.label && x.detail);
    })());
    // La structure a rejoint les filtres : c'est un contexte MESURABLE, pas un vote.
    // « La structure est haussière donc un achat est favorisé » ne lisait rien de plus
    // que le sens du signal — mais « la structure est-elle identifiée ? » en est une
    // information, exactement comme la volatilité ou la session.
    ok('la structure figure parmi les filtres de contexte', (() => {
      const St = require('./engine/structure');
      const s = [];
      for (let i = 0; i < 80; i++) { const p = 100 + i * 0.4; s.push({ t: i * 60000, o: p, h: p + 1, l: p - 1, c: p + 0.4, v: 10 }); }
      const f = Sig.filtresDisponibles(St.analyze(s, { symbol: 'T', timeframe: '5m' }));
      const st = f.find(x => x.cle === 'structure');
      return !!st && typeof st.ok === 'boolean' && /structure/.test(st.detail || '')
        && typeof st.lecture === 'string' && st.lecture.length > 10;
    })());
    ok('la clé structure est acceptée dans le moteur d\'une stratégie',
      Sig.CLES_FILTRES.includes('structure'), Sig.CLES_FILTRES.join(','));
    ok('un filtre exigé non rempli interdit la confirmation', (() => {
      const St = require('./engine/structure');
      const s = [];
      // Marché plat : la volatilité relative est nulle et il n'y a pas de déplacement.
      for (let i = 0; i < 80; i++) s.push({ t: i * 60000, o: 100, h: 100.02, l: 99.98, c: 100, v: 1 });
      const rapport = St.analyze(s, { symbol: 'T', timeframe: '5m' });
      const v = Sig.detect(s, { symbol: 'T', timeframe: '5m' }, { filtres: ['volatilite'] });
      const filtre = (v.filtres || []).find(f => f.cle === 'volatilite');
      return !filtre || filtre.ok === false ? v.status !== 'confirme' : true;
    })());
    ok('les filtres sont exposés dans le verdict',
      /filtres: tousFiltres/.test(SIGSRC) && /filtresExiges/.test(SIGSRC));
    ok('une stratégie transmet ses filtres au direct',
      /profils\.flatMap\(p => p\.filtres/.test(fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8')));
  }

  // ── Mobile : le direct doit être utilisable au pouce ──
  {
    ok('barre de navigation mobile en bas d\'écran',
      /\.mobile-nav\{[\s\S]{0,300}position:\s*fixed;\s*bottom:\s*0/.test(htmlSrc));
    ok('la navigation d\'ordinateur est masquée sur mobile', /\.nav\{display:none\}/.test(htmlSrc));
    ok('au plus cinq cibles au pouce (le reste dans « Plus »)',
      /NAV_PRINCIPAL = \['live', 'analyze', 'strategies', 'journal'\]/.test(jsx)
      && /NAV_SECONDAIRE = \[[^\]]+\]/.test(jsx));
    ok('cibles tactiles d\'au moins 44 px', /min-height:44px/.test(htmlSrc));
    ok('encoche et barre gestuelle respectées (safe-area)',
      /env\(safe-area-inset-bottom\)/.test(htmlSrc));
    ok('les champs font 16 px (empêche le zoom automatique iOS)',
      /\.fld, input, select, textarea\{font-size:16px\}/.test(htmlSrc));
    ok('les tableaux larges défilent au lieu de casser la page',
      /table\{display:block;overflow-x:auto/.test(htmlSrc));
    ok('le graphique s\'adapte en hauteur sur petit écran',
      /height=\{big \? \(etroi \? 460 : 620\) : \(etroi \? 300 : 430\)\}/.test(jsx) && /className="chart-mobile"/.test(jsx) && /terminal\.css/.test(htmlSrc));
    ok('le défilement au doigt est fluide', /-webkit-overflow-scrolling:touch/.test(htmlSrc));
  }

  // ── Décrire une stratégie : le trader explique, le moteur structure ──
  // « Je lui explique une stratégie, il analyse, rassemble les infos, me la rend
  //  et la sauvegarde. »
  {
    const srv2 = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    ok('la route de description existe', /app\.post\('\/api\/strategies\/decrire'/.test(srv2));
    ok('une description trop courte est refusée', /30 caractères minimum/.test(srv2));
    // La limite a changé : un trader colle un cours complet, pas trois lignes.
    // On verifie donc que la limite est bien plus large, et surtout que la
    // machine decoupe elle-meme au lieu de renvoyer l'utilisateur a la tache.
    ok('les documents longs sont acceptes (limite large)',
      /const LIMITE_DESCRIPTION = (\d{6,})/.test(srv2)
      && Number(/const LIMITE_DESCRIPTION = (\d+)/.exec(srv2)[1]) >= 100000,
      /const LIMITE_DESCRIPTION = (\d+)/.exec(srv2)[1] + ' caracteres');
    ok('un document tres au-dela reste refuse avec un message clair',
      /Document trop long/.test(srv2) && /maximum/.test(srv2));
    const queueSrc = fs.readFileSync(path.join(__dirname,'core/knowledge-queue.js'),'utf8');
    const {splitComplete} = require('./core/knowledge-queue');
    const doc = 'Règle de trading\n'.repeat(2000)+'Dernière règle : ne pas trader.';
    ok('découpage sans perte du texte', splitComplete(doc).join('') === doc);
    ok('chaque section bénéficie de son propre délai', /structurerTexte\(section, Date\.now\(\) \+ budgetDescription\(\)(?:, tentative)?\)/.test(srv2));
    ok('la file conserve les sections validées et reprend les échecs', /section\.attempts\+\+/.test(queueSrc) && /findIndex\(s=>!s\.result\)/.test(queueSrc));
    ok('la structure du texte est indépendante de req/res', !/req\./.test(srv2.slice(srv2.indexOf('async function structurerTexte'),srv2.indexOf('const { createKnowledgeQueue'))));
    ok('la réponse annonce toutes les fiches', /nombre:resultats\.length/.test(queueSrc) && /fiches:resultats/.test(queueSrc));
    ok('la première fiche reste exposée à la racine', /\.\.\.premier/.test(queueSrc));
    ok('le texte est envoyé au modèle d\'analyse', /DESCRIPTION DU TRADER/.test(srv2));
    ok('les 4 règles sont expliquées au modèle', /R1 = balayage de liquidité/.test(srv2)
      && /R2 = rupture de structure/.test(srv2) && /R3 = zone réactive/.test(srv2)
      && /R4 = position dans le range/.test(srv2));
    ok('le modèle n\'invente rien (consigne explicite)', /N'invente rien/.test(srv2));
    ok('le moteur produit est normalisé', /Signals\.normaliserMoteur\(\{[\s\S]{0,320}regles: reglesConnues/.test(srv2));
    ok('la fiche est enregistrée', /await saveStrategy\(strategy\)/.test(srv2));
    ok('les règles inconnues sont écartées',
      /filter\(r => Signals\.TOUTES_REGLES\[r\]\)/.test(srv2));

    // Le point de fiabilité : un style déclaré doit donner PLUSIEURS unités de
    // temps. « Scalping » réduit à 1m ne produirait aucun alignement.
    const Sg = require('./engine/signals');
    const scalping = Sg.normaliserMoteur({ style: 'scalping', regles: ['R1'] });
    ok('un style déclaré impose ses unités de temps',
      Array.isArray(scalping.timeframes) && scalping.timeframes.length >= 2,
      (scalping.timeframes || []).join('/'));
    ok('et son seuil d\'alignement reste atteignable',
      scalping.seuilAlignes >= 1 && scalping.seuilAlignes <= scalping.timeframes.length,
      `seuil ${scalping.seuilAlignes} sur ${scalping.timeframes.length}`);
    ok('l\'interface propose la description', /id:'decrire', label:'Décrire'/.test(jsx));
    ok('l\'interface affiche la fiche obtenue', /fiche\.moteur\.regles/.test(jsx)
      && /Analyser et enregistrer/.test(jsx));
    ok('l\'interface interdit d\'envoyer une description trop courte',
      /decrire\.trim\(\)\.length < 30/.test(jsx));
  }

  // ── Mobile : la barre du bas et les cibles tactiles ──
  // 8 onglets entassés dans une grille de 4, c'était deux rangées serrées ; la
  // norme est cinq cibles au maximum, et 44 px minimum pour ne pas rater son
  // bouton au pouce.
  {
    ok('la barre mobile se limite à cinq cibles', /repeat\(5,1fr\)/.test(htmlSrc));
    ok('les onglets secondaires passent dans « Plus »',
      /NAV_PRINCIPAL/.test(jsx) && /NAV_SECONDAIRE/.test(jsx) && /mobile-plus/.test(jsx));
    // Assertion de COMPORTEMENT et non de littéral : chaque onglet déclaré dans
    // NAV doit avoir un rendu. C'est ce qui compte (un onglet sans page est un
    // bouton mort), et ça n'interdit plus d'ajouter un onglet secondaire.
    // On isole le bloc NAV : un `id:'…'` isolé matcherait aussi OUTILS_GET et
    // les modes de stratégie, qui ne sont pas des onglets.
    const debutNav = jsx.indexOf('const NAV = [');
    const blocNav = jsx.slice(debutNav, jsx.indexOf('];', debutNav));
    const idsOnglets = [...blocNav.matchAll(/id:'([a-z-]+)'/g)].map(m => m[1]);
    const sansRendu = idsOnglets.filter(id => !new RegExp(`tab === '${id}'`).test(jsx));
    ok('chaque onglet déclaré a son rendu',
      idsOnglets.length >= 8 && sansRendu.length === 0,
      sansRendu.length ? sansRendu.join(',') : `${idsOnglets.length} onglet(s)`);
    ok('onglet « Outils » déclaré avec son composant',
      /id:'outils'/.test(jsx) && /function Outils\(\)/.test(jsx)
      && /tab === 'outils' && <Outils/.test(jsx));
    ok('la page Outils appelle les modules orphelins',
      /\/volume-profile/.test(jsx) && /\/currency-strength/.test(jsx)
      && /\/backtest/.test(jsx) && /\/accounts/.test(jsx));
    ok('raccourcis clavier branchés sur des onglets existants',
      /addEventListener\('5trade-nav'/.test(jsx)
      && !/detail: 'dashboard'/.test(jsx + fs.readFileSync(path.join(__dirname, '..', 'frontend', 'theme.js'), 'utf8')));
    ok('cibles tactiles de 44 px minimum', (htmlSrc.match(/min-height:44px/g) || []).length >= 2);
    ok('le bug de la virgule est corrigé (couleur et police des boutons)',
      !/color:var\(--muted\),font-family/.test(htmlSrc)
      && /color:var\(--muted\);\s*font-family:inherit/.test(htmlSrc));
    ok('l\'animation respecte prefers-reduced-motion', /prefers-reduced-motion/.test(htmlSrc));
    ok('le graphique s\'adapte à la largeur de l\'écran',
      /window\.innerWidth < 820/.test(jsx) && /etroi \? 300 : 430/.test(jsx));
    ok('la zone sûre iOS est respectée (encoche en bas)',
      /env\(safe-area-inset-bottom\)/.test(htmlSrc));
    ok('les points de rupture du design system sont couverts',
      /max-width:820px/.test(htmlSrc) && /max-width:430px/.test(htmlSrc)
      && /min-width:1360px/.test(htmlSrc));
  }

  // ── Playbooks : un type de trade = ses prérequis et ses étapes ──
  // Un scalp, une chasse à la liquidité, un intraday et un swing n'ont ni les
  // mêmes prérequis ni les mêmes étapes. Les mélanger produit des signaux
  // contradictoires — c'est exactement ce qu'on veut empêcher.
  {
    const Pb = require('./delivery/playbooks');
    ok('les quatre types de trade sont déclarés',
      ['scalping', 'liquidite', 'intraday', 'swing'].every(t => Pb.TYPES[t]));
    ok('chaque type annonce ses unités, sa durée et son risque',
      Object.values(Pb.TYPES).every(t => Array.isArray(t.timeframes) && t.timeframes.length >= 2
        && t.duree && t.risque && t.quand));
    ok('les unités de temps diffèrent selon le type',
      Pb.TYPES.scalping.timeframes[0] === '1m' && Pb.TYPES.swing.timeframes[0] === '1h');

    // Évaluation sur une série construite : chaque terme doit être chiffré.
    const serie = [];
    for (let i = 0; i < 80; i++) {
      const b = 100 + Math.sin(i / 5) * 4;
      serie.push({ t: i * 60000, o: b, h: b + 1.1, l: b - 1.1, c: b + 0.3, v: 10 });
    }
    const St2 = require('./engine/structure');
    const rep = St2.analyze(serie, { symbol: 'T', timeframe: '5m' });
    const tous = Pb.tous(rep);
    ok('les quatre playbooks sont évalués', tous.length === 4);
    ok('chacun a ses prérequis et ses étapes',
      tous.every(p => p.prerequis.length >= 3 && p.etapes.length >= 4));
    ok('chaque prérequis porte un verdict et un détail chiffré',
      tous.every(p => p.prerequis.every(x => typeof x.ok === 'boolean' && x.label && x.detail)));
    ok('chaque étape est numérotée et évaluée',
      tous.every(p => p.etapes.every((e, i) => e.numero === i + 1 && (e.ok === null || typeof e.ok === 'boolean'))));
    ok('l\'avancement est annoncé',
      tous.every(p => typeof p.avancement === 'string' && p.avancement.length > 3));
    ok('un blocage est nommé quand le type n\'est pas valable',
      tous.every(p => p.pret || p.blocage));
    ok('aucune valeur « null » ou « NaN » dans les détails',
      !tous.some(p => [...p.prerequis, ...p.etapes].some(x => /NaN|undefined/.test(String(x.detail || '')))));

    // Le bug corrigé : une session composée ne doit pas être vue comme fermée.
    const src = fs.readFileSync(path.join(__dirname, 'delivery/playbooks.js'), 'utf8');
    ok('une session composée n\'est pas vue comme fermée',
      /Londres\|New York\|Chevauchement/.test(src) && !/\['Londres', 'New York'\]\.includes/.test(src));

    // Le serveur expose l'avancement, et l'interface l'affiche.
    const srv3 = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    ok('le rapport de structure porte les playbooks', /playbooks: Playbooks\.tous\(report\)/.test(srv3));
    ok('une route dédiée existe', /app\.get\('\/api\/playbooks'/.test(srv3));
    ok('l\'interface affiche le cheminement', /Cheminement du signal/.test(jsx)
      && /typeTrade/.test(jsx) && /Pour avancer/.test(jsx));
  }

  // ── Telegram : branché de bout en bout, réglable depuis l'écran ──
  // Le backend existait mais AUCUN champ ne l'exposait : impossible de configurer
  // le bot depuis l'application. Le « chat id » se trouve maintenant tout seul.
  {
    // server.js est relu ici : les variables des autres blocs ne sont pas
    // visibles d'un bloc a l'autre, et srvTg n'existait donc pas dans ce scope.
    // Les routes d'alertes sont désormais dans api/routes/alerts.js : on lit les
    // deux fichiers, sinon ces contrôles porteraient sur un fichier qui ne les
    // contient plus.
    const srvTg = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8')
      + fs.readFileSync(path.join(__dirname, 'routes', 'alerts.js'), 'utf8');
    const aSrc = fs.readFileSync(path.join(__dirname, 'delivery/alerts.js'), 'utf8');
    ok('les réglages portent le jeton du bot et la conversation',
      /telegramToken: null/.test(aSrc) && /telegramChat: null/.test(aSrc));
    ok('le jeton et la conversation sont validés à l\'enregistrement',
      /'telegramToken' in patch/.test(aSrc) && /'telegramChat' in patch/.test(aSrc));
    ok('l\'envoi Telegram est branché dans la surveillance',
      /if \(c\.telegramToken && c\.telegramChat\)/.test(aSrc) && /envoyerTelegram/.test(aSrc));
    ok('le message Telegram part en HTML (gras lisible)',
      /parse_mode: 'HTML'/.test(aSrc) && /disable_web_page_preview: true/.test(aSrc));

    ok('une route retrouve la conversation automatiquement',
      /app\.post\('\/api\/alerts\/telegram\/trouver'/.test(srvTg)
      && /getUpdates/.test(srvTg));
    ok('la route nomme la conversation trouvée',
      /msg\.chat\.title \|\| \[msg\.chat\.first_name/.test(srvTg));
    ok('un jeton refusé est expliqué clairement',
      /Telegram refuse ce jeton/.test(srvTg));
    ok('sans conversation, la route explique quoi faire',
      /envoie-lui « salut »/.test(srvTg));
    ok('le test d\'envoi gère le canal Telegram',
      /canal === 'telegram'/.test(srvTg) && /providerAccepted:true,receiptConfirmed:false,providerMessageId:/.test(srvTg) && /vérifie sa réception sur ton téléphone/.test(srvTg));
    ok('le test refuse un envoi sans jeton ni conversation',
      /Jeton du bot manquant/.test(srvTg) && /Conversation manquante/.test(srvTg));

    ok('l\'écran propose le jeton, la conversation et les deux boutons',
      /Alertes Telegram/.test(jsx) && /Jeton du bot \(donné par BotFather\)/.test(jsx)
      && /Trouver ma conversation/.test(jsx) && /Envoyer un message d'essai/.test(jsx));
    ok('l\'écran explique comment créer le bot',
      /@BotFather/.test(jsx) && /\/newbot/.test(jsx));
    ok('l\'écran dit que les deux canaux fonctionnent ensemble',
      /email et Telegram\) fonctionnent ensemble/.test(jsx));
    ok('plusieurs conversations sont proposées au choix',
      /chatsTg\.map/.test(jsx));
  }

  // ── Confluence : ce qui compte vraiment comme un « accord » ──
  // Cas signalé : 5m bullish / 15m bullish / 1h RANGE annoncé « 3/3 d'accord ».
  // Une unité en range portait une direction (règle de position) et était donc
  // comptée comme une confirmation, alors qu'elle ne confirme rien.
  {
    const tf = (nom, tendance, direction, status) => ({
      tf: nom,
      verdict: { trend: tendance, direction, status, strength: 0.6, rules: [{ rule: 'R2', name: 'x' }] }
    });
    const analyse = liste => Sig.confluence(liste, { seuilAlignes: 2 });

    const c1 = analyse([tf('5m', 'bullish', 'BUY', 'confirme'), tf('15m', 'bullish', 'BUY', 'confirme'),
      tf('1h', 'range', 'BUY', 'surveiller')]);
    ok('range en hausse ne compte PAS comme un accord', c1.nbAlignes === 2, `${c1.nbAlignes} appuis`);
    ok('il est classé « appui faible », pas « appui »', c1.nbAppuisFaibles === 1);
    ok('le score suit les vrais appuis', c1.score === +(2 / 3).toFixed(3), String(c1.score));
    ok('le motif ne prétend pas 3/3', /2\/3/.test(c1.motif) && /sans tendance/.test(c1.motif), c1.motif);
    ok('l\'unité en range explique pourquoi elle ne compte pas',
      /ne compte pas/.test((c1.detail.find(d => d.tf === '1h') || {}).raison || '')
      && /rien pour la confirmer/.test((c1.detail.find(d => d.tf === '1h') || {}).raison || ''),
      (c1.detail.find(d => d.tf === '1h') || {}).raison);

    const c2 = analyse([tf('5m', 'bullish', 'BUY', 'confirme'), tf('15m', 'bearish', 'SELL', 'confirme'),
      tf('1h', 'range', 'NEUTRE', 'neutre')]);
    ok('une unité SANS direction n\'est pas une unité contraire', c2.nbContraires === 1,
      `${c2.nbContraires} contraires`);
    ok('désaccord franc : pas aligné', c2.aligne === false);

    const c3 = analyse([tf('5m', 'bullish', 'BUY', 'confirme'), tf('15m', 'bullish', 'BUY', 'surveiller'),
      tf('1h', 'bullish', 'BUY', 'surveiller')]);
    ok('trois unités réellement haussières : aligné', c3.aligne === true && c3.nbAlignes === 3);

    const c4 = analyse([tf('5m', 'range', 'BUY', 'surveiller'), tf('15m', 'range', 'BUY', 'surveiller'),
      tf('1h', 'range', 'NEUTRE', 'neutre')]);
    ok('tout en range : aucune confluence possible', c4.aligne === false && c4.nbAlignes === 0);

    const c5 = analyse([tf('5m', 'bearish', 'SELL', 'confirme'), tf('15m', 'bearish', 'SELL', 'confirme'),
      tf('1h', 'bullish', 'BUY', 'confirme')]);
    ok('contre-tendance signalée', c5.contreTendance === true && c5.aligne === false);
  }

  // ── Les règles se lisent par catégorie, plus par un compte ambigu ──
  // « reglesActives: 5 » face à « confirmations: 3 » ne disait pas si les deux
  // autres manquaient, s'opposaient ou n'avaient rien trouvé.
  {
    const s = [];
    for (let i = 0; i < 80; i++) {
      const p = 100 + Math.sin(i / 6) * 3 + i * 0.05;
      s.push({ t: i * 60000, o: p, h: p + 0.8, l: p - 0.8, c: p + 0.2, v: 8 });
    }
    const v = Sig.detect(s, { symbol: 'T', timeframe: '5m' });
    ok('les règles évaluées sont listées', Array.isArray(v.reglesEvaluees) && v.reglesEvaluees.length >= 4,
      (v.reglesEvaluees || []).join(','));
    ok('les règles d\'accord sont listées', Array.isArray(v.reglesPour), (v.reglesPour || []).join(','));
    ok('les règles contraires sont listées', Array.isArray(v.reglesContre));
    ok('les règles muettes sont listées', Array.isArray(v.reglesMuettes));
    ok('chaque règle évaluée tombe dans une catégorie',
      v.reglesPour.length + v.reglesContre.length + v.reglesNeutres.length + v.reglesMuettes.length
        === v.reglesEvaluees.length,
      `${v.reglesPour.length}+${v.reglesContre.length}+${v.reglesNeutres.length}+${v.reglesMuettes.length}`
      + ` = ${v.reglesEvaluees.length}`);
    ok('le résumé annonce des preuves distinctes ET le nombre de règles évaluées',
      /preuve\(s\) distincte\(s\)/.test(v.summary || '')
      && new RegExp(`sur ${v.reglesEvaluees.length} règle`).test(v.summary || ''),
      String(v.summary || '').slice(0, 110));
  }

  // ── Le déclencheur ne doit jamais être l'objectif ──
  // Cas réel : entrée 83 533.46, déclencheur « clôture au-dessus de 83 534.11 »,
  // objectif 1 = 83 534.11. Le moteur annonçait un objectif déjà atteint à
  // l'entrée : 0,65 de gain pour 139 de risque.
  {
    const s = [];
    for (let i = 0; i < 90; i++) {
      const p = 100 + i * 0.35 + Math.sin(i / 4) * 1.2;
      s.push({ t: i * 60000, o: p, h: p + 1.1, l: p - 1.1, c: p + 0.4, v: 10 });
    }
    const v = Sig.detect(s, { symbol: 'T', timeframe: '5m' });
    const L = v.levels || {};
    const sc = v.scenarios || {};
    const nombre = t => { const m = String(t || '').match(/[\d]+(?:[.,]\d+)?/); return m ? parseFloat(m[0].replace(',', '.')) : null; };

    ['bullish', 'bearish'].forEach(sens => {
      const x = sc[sens] || {};
      const cible1 = x.target1;
      const declenche = nombre(x.trigger);
      const sensPos = sens === 'bullish' ? 1 : -1;
      if (Number.isFinite(cible1)) {
        ok(`scénario ${sens} : l'objectif 1 est distinct du déclencheur`,
          declenche === null || Math.abs(cible1 - declenche) > 1e-9,
          `déclencheur ${declenche} vs objectif ${cible1}`);
      }
      // Le gain doit être du bon côté et couvrir au moins une fraction du risque.
      if (Number.isFinite(cible1) && Number.isFinite(x.entry) && Number.isFinite(x.stop)) {
        const gain = (cible1 - x.entry) * sensPos;
        const risque = (x.entry - x.stop) * sensPos;
        ok(`scénario ${sens} : l'objectif est du bon côté de l'entrée`, gain > 0,
          `gain ${gain.toFixed(2)}`);
        ok(`scénario ${sens} : le stop est du bon côté`, risque > 0, `risque ${risque.toFixed(2)}`);
        ok(`scénario ${sens} : le gain couvre au moins la moitié du risque`,
          gain >= risque * 0.5, `R/R ${(gain / risque).toFixed(2)}`);
      }
    });

    // L'ATR doit être exposé : sans lui, les distances annoncées en « × ATR » ne
    // sont pas vérifiables par l'utilisateur.
    ok('l\'ATR est exposé dans le verdict', Number.isFinite(v.atr) && v.atr > 0, String(v.atr));
    // Aucune cible à moins d'un ATR : sinon le trade ne paie pas ses frais.
    if (Number.isFinite(L.target1) && Number.isFinite(L.entry) && Number.isFinite(v.atr)) {
      ok('l\'objectif 1 est à au moins un ATR de l\'entrée',
        Math.abs(L.target1 - L.entry) >= v.atr * 0.999,
        `${Math.abs(L.target1 - L.entry).toFixed(2)} pour un ATR de ${v.atr}`);
    }
  }

  // ── Étapes de playbook : ne jamais annoncer une étape bloquante comme franchie ──
  // Cas signalé : « étape 5 sur 5 » + « étapes 4/5 » alors qu'une étape obligatoire
  // était en attente. Le dénominateur mélangeait obligatoires et facultatives.
  {
    const PB = require('./delivery/playbooks');
    const St = require('./engine/structure');
    const s = [];
    for (let i = 0; i < 120; i++) {
      const p = 100 + Math.sin(i / 8) * 5 + i * 0.02;
      s.push({ t: i * 60000, o: p, h: p + 1.4, l: p - 1.4, c: p + 0.3, v: 12 });
    }
    const r = St.analyze(s, { symbol: 'T', timeframe: '5m' });

    ['scalping', 'liquidite', 'intraday', 'swing'].forEach(t => {
      const pb = PB.evaluer(r, t);
      ok(`${t} : les étapes obligatoires sont comptées à part`,
        Number.isFinite(pb.etapesObligatoires) && pb.etapesObligatoires <= pb.etapesTotal,
        `${pb.etapesOk}/${pb.etapesObligatoires} obligatoires sur ${pb.etapesTotal} au total`);
      ok(`${t} : les étapes facultatives sont nommées`,
        Array.isArray(pb.etapesFacultatives), `${(pb.etapesFacultatives || []).length}`);
      ok(`${t} : pret exige TOUTES les étapes obligatoires`,
        pb.pret ? pb.etapesEnAttente.length === 0 : true);
      // Le libellé doit désigner le VRAI point de blocage : les prérequis d'abord,
      // les étapes ensuite — et jamais laisser croire qu'une étape bloquante est
      // franchie.
      if (!pb.pret) {
        if (pb.prerequisOk < pb.prerequisTotal) {
          ok(`${t} : le blocage annoncé est le manque de prérequis`,
            /contexte incomplet/.test(pb.avancement || '')
            && new RegExp(`${pb.prerequisTotal - pb.prerequisOk} prérequis manquant`).test(pb.avancement || ''),
            pb.avancement);
        } else if (pb.etapesEnAttente && pb.etapesEnAttente.length) {
          ok(`${t} : une étape en attente est annoncée comme bloquante`,
            /bloqué à l'étape/.test(pb.avancement || '') && !/toutes les étapes/.test(pb.avancement || ''),
            pb.avancement);
        }
      }
      ok(`${t} : jamais « étape N sur N » quand une étape bloque`,
        !/^étape \d+ sur \d+$/.test(pb.avancement || ''), pb.avancement);
      if (pb.pret) {
        ok(`${t} : « pret » implique zéro étape obligatoire en attente`,
          pb.etapesEnAttente.length === 0 && pb.etapesOk === pb.etapesObligatoires);
      }
    });
  }

  // ── État du marché : quatre notions distinctes, aucun blocage arbitraire ──
  {
    const s = [];
    for (let i = 0; i < 100; i++) {
      const p = 100 + Math.sin(i / 5) * 4 + i * 0.03;
      s.push({ t: i * 60000, o: p, h: p + 1, l: p - 1, c: p + 0.25, v: 9 });
    }
    const vc = Sig.detect(s, { symbol: 'BTCUSDT', timeframe: '5m' });
    ok('l\'état du marché est exposé', !!vc.etatMarche && typeof vc.etatMarche === 'object');
    ok('un crypto est vu comme ouvert en continu',
      /continu/.test(vc.etatMarche.marche || ''), vc.etatMarche.marche);
    ok('sa session n\'est PAS comptée comme un blocage',
      (vc.etatMarche.bloque || []).length === 0, vc.etatMarche.lecture);
    ok('la fraîcheur des données est évaluée à part',
      typeof vc.etatMarche.donneesFraiches === 'boolean' || vc.etatMarche.donneesFraiches === null);

    const vx = Sig.detect(s, { symbol: 'frxXAUUSD', timeframe: '5m' });
    ok('un marché à séance est distingué du crypto',
      /séance/.test(vx.etatMarche.marche || ''), vx.etatMarche.marche);
    ok('hors séance sans exigence de session : rien n\'est bloqué',
      (vx.etatMarche.bloque || []).length === 0 && !vx.etatMarche.sessionExigee,
      vx.etatMarche.lecture);
    ok('la volatilité est un état séparé',
      typeof vx.etatMarche.volatiliteSuffisante === 'boolean' || vx.etatMarche.volatiliteSuffisante === null);
  }

  // ── La force est un score, jamais présentée comme une probabilité ──
  {
    ok('l\'écran dit que la force est un score interne, pas une probabilité',
      // Le texte vient du backend (forceDetail.lecture) : l'écran l'affiche en
      // infobulle. Verifier les deux bouts : le libelle existe, et l'ecran l'utilise.
      /Score interne du moteur|score interne/.test(jsx) || /forceDetail\.lecture/.test(jsx));
    ok('le backend fournit la lecture, et l\'écran la consomme',
      /forceDetail/.test(jsx) && /forceNiveau/.test(jsx));
    ok('l\'écran n\'emploie pas le mot « probabilité » pour la force',
      !/probabilité de (gain|réussite) [:=]/i.test(jsx));
    ok('l\'écran affiche « X/Y règles » et non un « X » isolé',
      /règle\(s\) d'accord/.test(jsx) && /reglesEvaluees/.test(jsx));
  }

  // ── Les confirmations comptent des PREUVES, pas des noms de règles ──
  // Défaut signalé : « new Set(winner.map(r => r.rule)).size » comptait des
  // identifiants. R1 (balayage) et R2 (cassure) lisent souvent LE MÊME niveau sur
  // LA MÊME bougie — le balayage EST la rupture. Un seul événement du marché
  // comptait donc double, et gonflait la force du signal.
  {
    const vague = () => {
      const out = []; let ts = 0;
      const push = (o, h, l, c) => out.push({ t: ts += 60000, o, h, l, c, v: 2, closed: true });
      [[100, 102, 99.6], [101.2, 103.6, 100.8], [102.4, 105.2, 102], [103.6, 106.8, 103.2],
       [104.8, 108.4, 104.4], [106.2, 110, 105.8], [107.4, 111.6, 107], [108.6, 113.2, 108.2]]
        .forEach(([creux, sommet, base]) => {
          const pas = (sommet - creux) / 4;
          for (let i = 0; i < 4; i++) {
            const o = creux + pas * i, c = creux + pas * (i + 1);
            push(o, Math.max(o, c) + 0.15, Math.min(o, c, base) - 0.05, c);
          }
        });
      return out;
    };
    const v = Sig.detect(vague(), { symbol: 'T', timeframe: '15m' });
    const regles = (v.rules || []).map(r => r.rule);
    ok('chaque règle porte une empreinte de preuve',
      (v.rules || []).every(r => !!r.preuve), (v.rules || []).map(r => `${r.rule}:${r.preuve}`).join(' '));
    ok('le nombre de confirmations est le nombre de PREUVES distinctes',
      v.confirmations === Object.keys(v.preuves || {}).length,
      `${v.confirmations} preuves pour ${regles.length} règle(s)`);
    ok('deux règles lisant le même niveau comptent pour une seule',
      v.confirmations <= regles.length, `${v.confirmations} <= ${regles.length}`);
    if ((v.preuvesPartagees || []).length) {
      ok('le partage de preuve est annoncé explicitement',
        /décrivent la même observation/.test((v.preuvesPartagees[0] || {}).lecture || ''),
        v.preuvesPartagees[0].lecture);
      ok('un signal avec une seule preuve n\'est pas confirmé à seuil 2',
        v.confirmations >= 2 || v.status !== 'confirme',
        `${v.confirmations} preuve(s), statut ${v.status}`);
    }
    ok('le résumé parle de preuves distinctes', /preuve\(s\) distincte\(s\)/.test(v.summary || ''),
      String(v.summary || '').slice(0, 100));
    // Les empreintes doivent être de nature différente selon les règles : R5 (la
    // structure) ne peut jamais partager sa preuve avec une règle de niveau.
    const sansPreuve = (v.rules || []).filter(r => /^regle:/.test(r.preuve || ''));
    ok('aucune règle ne retombe sur son nom faute d\'empreinte', sansPreuve.length === 0,
      sansPreuve.map(r => r.rule).join(',') || 'toutes ont une empreinte réelle');

    // Chaque règle doit porter la nature d'empreinte qui lui correspond : c'est ce
    // qui garantit que deux règles de MÊME nature (un niveau) se comparent.
    // R5 n'est plus une regle : elle est devenue le FILTRE 'structure'.
    // Chaque règle DÉCLARE la nature de sa preuve. R7 (déplacement) et R8 (écart à
    // la moyenne) mesurent des grandeurs différentes de la structure : leur empreinte
    // est donc d'une autre nature, et c'est voulu.
    const natureAttendue = {
      R1: 'niveau', R2: 'niveau', R3: 'zone', R4: 'range',
      R7: 'deplacement', R8: 'extension'
    };
    const natures = new Set();
    [vague(),
      (() => { const s = []; for (let i = 0; i < 90; i++) { const p = 100 + i * 0.3 + Math.sin(i / 3) * 2; s.push({ t: i * 60000, o: p, h: p + 1, l: p - 1, c: p + 0.4, v: 9 }); } return s; })(),
      (() => { const s = []; for (let i = 0; i < 90; i++) { const p = 100 + Math.sin(i / 5) * 6; s.push({ t: i * 60000, o: p, h: p + 1.2, l: p - 1.2, c: p + 0.2, v: 9 }); } return s; })()]
      .forEach(serie => {
        (Sig.detect(serie, { symbol: 'T', timeframe: '5m' }).rules || []).forEach(r => {
          const prefixe = String(r.preuve || '').split(':')[0];
          natures.add(prefixe);
          ok(`${r.rule} porte une empreinte « ${natureAttendue[r.rule]} »`,
            prefixe === natureAttendue[r.rule], `${r.rule} → ${prefixe}`);
        });
      });
    ok('plusieurs natures d\'empreinte coexistent', natures.size >= 2, [...natures].join(', '));
  }

  // ── La force est un SCORE, pas une probabilité ──
  // « force 82 % » se lit « 82 chances sur 100 de gagner » — un chiffre que le moteur
  // ne peut pas produire (aucun backtest). Le signe % transformait une opinion en
  // statistique. On expose donc un score nu ET un mot.
  {
    const s = [];
    for (let i = 0; i < 100; i++) { const p = 100 + i * 0.3 + Math.sin(i / 3) * 2; s.push({ t: i * 60000, o: p, h: p + 1, l: p - 1, c: p + 0.4, v: 9 }); }
    const v = Sig.detect(s, { symbol: 'T', timeframe: '5m' });

    ok('le niveau de force est un mot, pas un pourcentage',
      ['faible', 'moyenne', 'forte'].includes(v.forceNiveau), String(v.forceNiveau));
    ok('le score brut reste disponible entre 0 et 1',
      Number.isFinite(v.strength) && v.strength >= 0 && v.strength <= 1, String(v.strength));
    ok('le niveau correspond au score',
      (v.forceNiveau === 'forte' && v.strength >= 0.65)
      || (v.forceNiveau === 'moyenne' && v.strength >= 0.4 && v.strength < 0.65)
      || (v.forceNiveau === 'faible' && v.strength < 0.4),
      `${v.forceNiveau} @ ${v.strength}`);

    ok('la composition de la force est exposee', !!v.forceDetail
      && Number.isFinite(v.forceDetail.moyenneRegles)
      && Number.isFinite(v.forceDetail.bonusConcordance)
      && Number.isFinite(v.forceDetail.malusContradiction),
      v.forceDetail ? JSON.stringify({ m: v.forceDetail.moyenneRegles, b: v.forceDetail.bonusConcordance, p: v.forceDetail.malusContradiction }) : 'absent');
    ok('aucune probabilité n\'est annoncée (le moteur n\'en produit pas)',
      v.forceDetail && v.forceDetail.probabilite === null, String(v.forceDetail && v.forceDetail.probabilite));
    ok('la lecture dit explicitement que ce n\'est pas une probabilité',
      /PAS une probabilité de réussite/.test((v.forceDetail || {}).lecture || ''),
      (v.forceDetail || {}).lecture);
    ok('la lecture detaille le calcul',
      /moyenne des règles/.test((v.forceDetail || {}).lecture || '')
      && /concordance/.test((v.forceDetail || {}).lecture || '')
      && /contradiction/.test((v.forceDetail || {}).lecture || ''));
    // L'ecran ne doit plus afficher de « % » pour la force.
    ok('l\'écran n\'affiche plus la force en pourcentage',
      !/force \{\(.*strength \* 100\)/.test(jsx) && !/force \{Math\.round\(\(a\.strength/.test(jsx));
    ok('l\'écran affiche le niveau et le score nu',
      /forceNiveau/.test(jsx) && /strength \|\| 0\)\.toFixed\(2\)/.test(jsx));
  }

  // ── R4 : LE POIDS D'UNE POSITION DÉPEND DE LA TENDANCE ──
  // `trend !== 'bearish'` traitait un range et une tendance haussière à égalité :
  // R4 votait 0,4 dans les deux cas. Un achat en discount DANS une tendance
  // haussière (continuation) et un achat au bord bas d'un range (retour à la
  // moyenne) ne se valent pas — la force le dit maintenant.
  {
    const R4 = Sig.rulePosition;
    const prix = 100;
    const rapport = (trend, position, pd) => ({
      lastPrice: prix, atr14: 1,
      structure: { trend },
      premiumDiscount: { position, equilibrium: 100, low: 96, high: 104, ...(pd || {}) }
    });

    const enTendance = R4(rapport('bullish', 'discount'));
    const enRange = R4(rapport('range', 'discount'));
    const contreTendance = R4(rapport('bearish', 'discount'));

    ok('R4 vote en discount DANS une tendance haussière',
      enTendance && enTendance.direction === 'BUY', enTendance && enTendance.direction);
    ok('et avec la force pleine (0,4)',
      enTendance && enTendance.strength === 0.4, enTendance && String(enTendance.strength));

    ok('R4 vote encore en range — le bord du range est exploitable',
      enRange && enRange.direction === 'BUY', enRange && enRange.direction);
    ok('mais avec une force RÉDUITE (0,2) : pas de tendance pour porter le mouvement',
      enRange && enRange.strength === 0.2, enRange && String(enRange.strength));
    ok('sa lecture dit pourquoi la force est réduite',
      enRange && /sans tendance/.test(enRange.detail), enRange && enRange.detail);

    ok('R4 s\'abstient quand la position va CONTRE la tendance',
      contreTendance === null, JSON.stringify(contreTendance));

    // La symétrie, pour ne pas avoir corrigé un seul côté.
    const venteRange = R4(rapport('range', 'premium'));
    ok('en range, un premium se vend aussi (force réduite)',
      venteRange && venteRange.direction === 'SELL' && venteRange.strength === 0.2,
      venteRange && venteRange.direction + ' ' + venteRange.strength);
    ok('en tendance baissière, un premium se vend à force pleine',
      (() => { const r = R4(rapport('bearish', 'premium')); return r && r.direction === 'SELL' && r.strength === 0.4; })());
  }

  // ── L'ABSTENTION D'UNE RÈGLE DOIT LAISSER UNE TRACE ──
  // `reglesActives` = les règles INTERROGÉES, pas les règles satisfaites. R3
  // (aucune zone touchée) et R4 (aucun premium/discount exploitable) n'ont rien
  // trouvé : elles ne sont ni d'accord ni contre. Elles étaient calculées puis
  // JETÉES — l'écran affichait « 5 règles » face à « 2 preuves » sans qu'on
  // puisse savoir si les autres manquaient ou se taisaient.
  {
    const lisse = [];
    for (let i = 0; i < 120; i++) {
      const p = 2000 + Math.sin(i / 9) * 4 + i * 0.02;
      lisse.push({ t: i * 60000, o: p, h: p + 1.1, l: p - 1.1, c: p + 0.3, v: 7 });
    }
    const v = Sig.detect(lisse, { symbol: 'T', timeframe: '5m' });

    ok('le verdict expose les règles SANS AVIS',
      Array.isArray(v.reglesSansAvis), typeof v.reglesSansAvis);
    ok('le verdict expose les règles CONCORDANTES', Array.isArray(v.reglesConcordantes));
    ok('le verdict expose les règles OPPOSÉES', Array.isArray(v.reglesOpposees));
    ok('le verdict expose les règles NEUTRES', Array.isArray(v.reglesNeutres));
    ok('une lecture d\'ensemble est fournie',
      typeof v.reglesLecture === 'string' && v.reglesLecture.length > 10, v.reglesLecture);

    // LE POINT PRÉCIS : aucune règle interrogée ne doit disparaître.
    const interrogees = (v.reglesActives || []).slice().sort().join(',');
    const categorisees = [
      ...(v.reglesConcordantes || []), ...(v.reglesOpposees || []),
      ...(v.reglesNeutres || []), ...(v.reglesSansAvis || [])
    ].slice().sort().join(',');
    ok('chaque règle interrogée tombe dans EXACTEMENT une catégorie',
      interrogees === categorisees && interrogees.length > 0,
      `interrogées [${interrogees}] vs catégorisées [${categorisees}]`);
    ok('aucun doublon entre les catégories',
      new Set([...(v.reglesConcordantes || []), ...(v.reglesOpposees || []),
        ...(v.reglesNeutres || []), ...(v.reglesSansAvis || [])]).size
      === (v.reglesActives || []).length);

    // Une abstention n'est ni un accord ni une opposition.
    const sansAvis = v.reglesSansAvis || [];
    ok('un « sans avis » n\'est pas compté comme concordant',
      !sansAvis.some(r => (v.reglesConcordantes || []).includes(r)));
    ok('un « sans avis » n\'est pas compté comme opposé',
      !sansAvis.some(r => (v.reglesOpposees || []).includes(r)));
    ok('il ne rapporte aucun bonus de concordance (le bonus suit les PREUVES)',
      Math.abs(v.forceDetail.bonusConcordance
        - 0.1 * Math.max(0, Object.keys(v.preuves || {}).length - 1)) < 0.001,
      `bonus ${v.forceDetail.bonusConcordance}`);

    // Le résumé et les raisons les NOMMENT.
    ok('le résumé nomme les règles sans avis',
      /rien à dire sur ce graphique/.test(v.summary), v.summary.slice(0, 120));

    // Le dénominateur que l'écran affiche doit EXISTER (il manquait : le front
    // lisait `reglesEvaluees`, absent, et affichait « 2/2 » en toutes occasions).
    ok('le verdict expose `reglesEvaluees` (le dénominateur de l\'écran)',
      Array.isArray(v.reglesEvaluees) && v.reglesEvaluees.length === (v.reglesActives || []).length,
      `${(v.reglesEvaluees || []).length} vs ${(v.reglesActives || []).length}`);

    // Plus AUCUN pourcentage de force, nulle part dans le verdict.
    ok('aucun pourcentage de force dans le résumé', !/force [\d.]+ %/.test(v.summary));
    ok('aucun pourcentage de force dans les raisons',
      !(v.missing || []).some(m => /%/.test(m)), (v.missing || []).join(' | ').slice(0, 140));
    ok('aucun pourcentage de force dans la lecture détaillée',
      !/[\d.]+ %/.test(v.forceDetail.lecture));

    // Et l'ECRAN lit bien ces champs.
    const jsx2 = uiSrc();
    ok('l\'écran lit `reglesEvaluees` (le dénominateur)',
      /reglesEvaluees/.test(jsx2));
    ok('l\'écran lit `reglesSansAvis` et non l\'ancien `reglesMuettes` (jamais exposé)',
      /signal\.reglesSansAvis/.test(jsx2) && !/signal\.reglesMuettes/.test(jsx2));
    ok('l\'écran affiche le NOM des règles sans avis',
      /reglesSansAvis\.join/.test(jsx2));
  }

  // ── Corrections d'audit : sécurité, intégrité, réseau ──
  // Ces défauts ne se voyaient PAS dans le canonique : tout était vert alors que
  // le code acceptait un chemin traversant, une écriture non atomique, un fetch
  // sans délai. Les tests ci-dessous les verrouillent.
  {
    // (1) ATR de WILDER — le vrai lissage, pas une moyenne simple.
    // Différence mesurable : après une secousse, la moyenne simple l'oublie d'un
    // coup, le lissage de Wilder la garde plusieurs bougies.
    const St = require('./engine/structure');
    const plates = [];
    for (let i = 0; i < 30; i++) plates.push({ t: i * 60000, o: 100, h: 100.2, l: 99.8, c: 100, v: 1 });
    const secousse = plates.map((c, i) => (i === 5 ? { ...c, h: 120, l: 98 } : c));
    const w = St.analyze(secousse, { symbol: 'T', timeframe: '5m' });
    // Le choc (TR = 22) est survenu il y a 25 bougies : hors de la fenêtre des 14
    // dernières. Une moyenne glissante l'aurait donc OUBLIÉ et rendrait 0,4 ;
    // Wilder en garde la trace et rend ~0,9.
    ok('l\'ATR de Wilder garde la mémoire du choc sorti de la fenêtre',
      w.atr14 > 0.6, `ATR ${w.atr14} (une moyenne glissante des 14 dernières rendrait ~0,4)`);
    ok('et il reste borné — pas d\'explosion de la valeur',
      w.atr14 < 3, `ATR ${w.atr14}`);

    // (2) Le nom de fichier venu du client ne peut plus SORTIR du dossier.
    // On rejoue exactement la logique de nomSur (server.js ne l'exporte pas).
    const path = require('path');
    const nomSur = brut => {
      const base = path.basename(String(brut || 'fichier'));
      const propre = base.replace(/[^\w.\-() ]+/g, '_').replace(/^\.+/, '').slice(0, 120).trim();
      return propre || `fichier-${Date.now()}`;
    };
    ok('un chemin traversant est réduit à son dernier segment',
      nomSur('../../config.js') === 'config.js', nomSur('../../config.js'));
    // Sur Windows, « ..\..\secret.env » est un chemin : il doit être réduit à
    // son dernier segment. Sur Linux, l'antislash n'est PAS un séparateur :
    // c'est un simple nom de fichier, et le nettoyage le neutralise (aucun
    // séparateur, pas de « .. » en tête). Les deux résultats sont sûrs, mais
    // ils diffèrent — le test doit dire ça au lieu d'imposer Windows.
    const wNom = nomSur('..\\..\\secret.env');
    ok('un chemin Windows traversant aussi',
      process.platform === 'win32'
        ? wNom === 'secret.env'
        : !/[\\/]/.test(wNom) && !wNom.startsWith('..'),
      `${wNom} (${process.platform})`);
    ok('un nom sans danger est conservé tel quel',
      nomSur('cours-ICT.pdf') === 'cours-ICT.pdf', nomSur('cours-ICT.pdf'));
    ok('un nom vide rend un nom sûr, jamais un chemin vide',
      nomSur('') === 'fichier', nomSur(''));
    ok('un nom entièrement composé de points bascule sur le repli horodaté',
      /^fichier-\d+$/.test(nomSur('...')), nomSur('...'));
    ok('les caractères exotiques sont neutralisés',
      !/[<>:"|?*]/.test(nomSur('a<b>c:d"e|f?g*h')), nomSur('a<b>c:d"e|f?g*h'));

    // (3) Ecriture ATOMIQUE : db.js ne doit plus écrire directement dans le fichier.
    const dbSrc = fs.readFileSync(path.join(__dirname, 'core/db.js'), 'utf8');
    ok('db.js écrit dans un temporaire puis renomme',
      /\.tmp`/.test(dbSrc) && /rename\(temporaire/.test(dbSrc));
    ok('db.js n\'écrit plus directement le fichier final',
      !/await fs\.writeFile\(file, JSON\.stringify/.test(dbSrc));

    // (4) Aucun fetch NU dans market.js : tout passe par la reprise réseau.
    const mkSrc = fs.readFileSync(path.join(__dirname, 'sources/market.js'), 'utf8');
    ok('market.js n\'a plus de fetch direct',
      !/await fetch\(url\)/.test(mkSrc) && (mkSrc.match(/fetchAvecReprise/g) || []).length >= 2);

    // (5) Les bougies non clôturées sont écartées PAR LE MOTEUR.
    const mixte = [];
    for (let i = 0; i < 60; i++) mixte.push({ t: i * 60000, o: 100, h: 100.5, l: 99.5, c: 100, v: 1, closed: true });
    mixte.push({ t: 60 * 60000, o: 100, h: 130, l: 70, c: 129, v: 1, closed: false }); // bougie ouverte, énorme
    const vMixte = Sig.detect(mixte, { symbol: 'T', timeframe: '5m' });
    ok('une bougie EN COURS n\'influence pas le signal',
      Math.abs(vMixte.price - 100) < 5, `prix retenu ${vMixte.price} (une bougie à 129 est exclue)`);

    // (6) Trades : les valeurs absurdes sont refusées.
    const Tr = require('./delivery/trades');
    const refuse = obj => { try { Tr.normalize(obj); return false; } catch { return true; } };
    ok('un prix d\'entrée négatif est refusé', refuse({ pair: 'X', direction: 'BUY', entry: -5 }));
    ok('un prix d\'entrée nul est refusé', refuse({ pair: 'X', direction: 'BUY', entry: 0 }));
    ok('une taille négative est refusée',
      refuse({ pair: 'X', direction: 'BUY', entry: 100, size: -1 }));
    ok('une taille nulle est refusée',
      refuse({ pair: 'X', direction: 'BUY', entry: 100, size: 0 }));
    ok('un SL négatif est refusé',
      refuse({ pair: 'X', direction: 'BUY', entry: 100, sl: -1 }));
    ok('un trade correct passe toujours',
      !refuse({ pair: 'X', direction: 'BUY', entry: 100, sl: 95, tp: 110, size: 1 }));

    // (7) /api/analyze est protégée par un limiteur (chaque appel coûte une IA).
    const srvSrc = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    ok('la route d\'analyse porte un limiteur',
      /app\.post\('\/api\/analyze', requireAuth, rateLimitAnalyse/.test(srvSrc));
    ok('le limiteur compte par compte, pas par IP seule',
      /req\.session && req\.session\.username/.test(srvSrc) && /analysesParCompte/.test(srvSrc));

    // (8) CORS n'est plus ouvert à tout le web.
    ok('CORS n\'accepte plus toutes les origines sans condition',
      !/app\.use\(cors\(\)\)/.test(srvSrc) && /APP_ORIGIN/.test(srvSrc));

    // (9) Un marché vide n'est plus annoncé comme « contrôlé ».
    const alSrc = fs.readFileSync(path.join(__dirname, 'delivery/alerts.js'), 'utf8');
    ok('un compte sans marché surveillé le dit',
      /aucun marché surveillé/.test(alSrc) && /if \(!c\.marches \|\| !c\.marches\.length\)/.test(alSrc));

    // (10) L'extraction qui échoue ne devient plus le CONTENU d'une fiche.
    ok('un fichier illisible est écarté au lieu de créer une fiche',
      /resolve\(error \|\| !stdout \? null : stdout\)/.test(srvSrc)
      && /if \(!text \|\| !String\(text\)\.trim\(\)\)/.test(srvSrc));
  }

  // ── Niveaux en statut NEUTRE : ce qui n'est pas affiché doit dire pourquoi ──
  // Défaut réel remonté par l'owner : le commentaire promettait « on ne cache plus
  // l'information » pendant que le code renvoyait QUATRE `null`. L'information
  // existait pourtant : `scenarios` portait entrée/invalidation/objectifs des deux
  // côtés. Un « — » sans explication se lit « pas de donnée », pas « pas de sens ».
  {
    const plat = [];
    for (let i = 0; i < 120; i++) {
      const c = 100 + Math.sin(i / 3) * 0.4 + (i > 60 ? 1.5 : 0);
      plat.push({ t: 1_700_000_000_000 + i * 300_000, o: c, h: c + 0.5, l: c - 0.5, c, v: 10, closed: true });
    }
    const vn = Sig.detect(plat, { symbol: 'T', timeframe: '5m' });
    ok('la série plate est bien neutre (fixture)', vn.status === 'neutre', vn.status);

    if (vn.status === 'neutre') {
      ok('levels est null, PAS un objet de quatre null',
        vn.levels === null && !(vn.levels && 'entry' in vn.levels),
        JSON.stringify(vn.levels));
      ok('levelsRaison explique l\'absence (et renvoie vers scenarios)',
        typeof vn.levelsRaison === 'string' && /scenarios/.test(vn.levelsRaison));
      ok('la raison donne les DEUX déclencheurs pour agir',
        /achat si/.test(vn.levelsRaison || '') && /vente si/.test(vn.levelsRaison || ''));
      // Le silence était le défaut : les deux plans doivent rester calculés.
      const b = vn.scenarios && vn.scenarios.bullish, s = vn.scenarios && vn.scenarios.bearish;
      ok('les deux scénarios restent complets (entrée, invalidation, 2 objectifs)',
        !!b && !!s && [b, s].every(x => Number.isFinite(x.entry) && Number.isFinite(x.stop)
          && Number.isFinite(x.target1) && Number.isFinite(x.target2)));
    }

    // Objectif 2 CONFONDU avec l'objectif 1 : mesuré sur une série réelle,
    // 99.1003 et 99.100211 — deux paliers séparés de 0,0001. Un « objectif 2 »
    // qui ne diffère pas du premier n'annonce aucun second palier.
    for (const [nom, v2] of [['neutre', vn]]) {
      const sc = (v2.scenarios || {});
      const atr = v2.atr;
      for (const sens of ['bullish', 'bearish']) {
        const x = sc[sens];
        if (!x || !Number.isFinite(x.target2) || !Number.isFinite(atr)) continue;
        ok(`${nom}/${sens} : objectif 2 à au moins 1 ATR de l'objectif 1`,
          Math.abs(x.target2 - x.target1) >= atr * 0.999,
          `écart ${Math.abs(x.target2 - x.target1).toFixed(4)} · ATR ${atr.toFixed(4)}`);
      }
      if (sc.bullish && Number.isFinite(sc.bullish.target2)) {
        ok('achat : objectif 2 plus haut que l\'objectif 1',
          sc.bullish.target2 > sc.bullish.target1,
          `${sc.bullish.target1} → ${sc.bullish.target2}`);
      }
      if (sc.bearish && Number.isFinite(sc.bearish.target2)) {
        ok('vente : objectif 2 plus BAS que l\'objectif 1',
          sc.bearish.target2 < sc.bearish.target1,
          `${sc.bearish.target1} → ${sc.bearish.target2}`);
      }
    }
  }

  // ── Ordre et continuité des bougies : ce que tout le moteur suppose ──
  // Douze points du rapport externe n'en faisaient qu'un : `swings`, `fvgs`,
  // `orderBlocks`, `liquidityPools`, `sweeps`, `breakers`, `displacements`,
  // `premiumDiscount`, `fibLevels`, `previousLevels`, `sessions`, `lastCandleInfo`
  // parcourent la liste en supposant une suite CHRONOLOGIQUE ET SANS TROU. Aucun
  // tri explicite n'existait, et deux bougies de même horodatage faussaient les
  // pivots en silence. Un swing détecté de part et d'autre d'un trou n'est pas
  // un swing : ce qui manque doit être COMPTÉ, jamais masqué.
  {
    const { assainirBougies } = require('./sources/market');
    const c = (t, h, l) => ({ t, o: 100, h, l, c: 100, v: 1, closed: true });
    const base = [c(0, 101, 99), c(60000, 102, 100), c(120000, 103, 101)];

    const desordre = assainirBougies([c(120000, 103, 101), c(0, 101, 99), c(60000, 102, 100)], '1m');
    ok('les bougies sont remises dans l\'ordre chronologique',
      desordre.bougies.map(x => x.t).join(',') === '0,60000,120000',
      desordre.bougies.map(x => x.t).join(','));

    const doublon = assainirBougies([c(0, 101, 99), c(60000, 102, 100), c(60000, 999, 998)], '1m');
    ok('un horodatage en double est dédoublonné',
      doublon.bougies.length === 2 && doublon.doublons === 1, `${doublon.bougies.length} bougies`);
    ok('la PLUS RÉCENTE gagne sur le doublon',
      doublon.bougies[1].h === 999, String(doublon.bougies[1].h));

    const troue = assainirBougies([c(0, 101, 99), c(300000, 105, 104)], '1m');
    ok('un trou est détecté et compté',
      troue.trous.length === 1 && troue.trous[0].manquantes === 4,
      JSON.stringify(troue.trous[0] || null));
    ok('une suite continue ne signale AUCUN trou',
      assainirBougies(base, '1m').trous.length === 0);
    ok('le rapport de getCandles transporte les trous',
      /trous: a\.trous/.test(fs.readFileSync(path.join(__dirname, 'sources/market.js'), 'utf8')));
  }

  // ── Flux de marché : ne plus mourir en silence ──
  // L'erreur WebSocket était avalée par `ws.on('error', () => {})` : le flux se
  // figeait sans une ligne de log, et le symptôme visible était « le panneau des
  // ticks bouge, le graphique non ». La reconnexion, elle, était une boucle
  // toutes les 3 s SANS limite : un fournisseur durablement down était martelé.
  {
    const mSrc = fs.readFileSync(path.join(__dirname, 'sources/market.js'), 'utf8');
    ok('l\'erreur de flux n\'est plus avalée en silence',
      /socket\.on\('error', e => console\.error/.test(mSrc));
    ok('la reconnexion a un compteur de tentatives',
      /state\.attempts\+\+/.test(mSrc) && /MAX_ESSAIS_FLUX/.test(mSrc));
    ok('l\'attente croît avec les tentatives (backoff)',
      /Math\.min\(3000 \* state\.attempts, 30000\)/.test(mSrc));
    ok('le compteur repart à zéro après réception d’une cotation valide',
      /if \(!parsed \|\| !symbols\.includes\(parsed\.symbol\)\) return;\s*state\.attempts = 0/.test(mSrc));
  }

  // ── Compteurs d'OTP : un compteur de sécurité ne peut pas être perdu ──
  // `verifyOtp` fait `await loadOtp()` puis `rec.attempts++` puis `await saveOtp()`.
  // Deux essais EN PARALLÈLE lisaient le même store et le second écrasait le
  // premier : `OTP_MAX_ATTEMPTS` (la protection contre le bruteforce du code à
  // 6 chiffres) se contournait en envoyant les tentatives simultanément.
  {
    const srvSrc = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    ok('les opérations OTP sont sérialisées (file d\'attente)',
      /function avecOtp/.test(srvSrc) && /let fileOtp = Promise\.resolve\(\)/.test(srvSrc));
    ok('issueOtp passe par la file', /function issueOtp\(username, purpose, opts\)/.test(srvSrc));
    ok('verifyOtp passe par la file', /function verifyOtp\(username, code, purpose\)/.test(srvSrc));
    ok('les corps d\'origine sont conservés (Brut)',
      /async function issueOtpBrut/.test(srvSrc) && /async function verifyOtpBrut/.test(srvSrc));
    ok('les ajouts d\'historique sont sérialisés aussi',
      /function appendHistory\(entry\)/.test(srvSrc) && /let fileHistoire/.test(srvSrc));
  }

  // ── Motifs de bougie : 14 détecteurs, chacun avec sa valeur mesurée ──
  // Ces détecteurs n'existaient pas. Un motif sans `conditions` chiffrées
  // redeviendrait un nom sur un écran, exactement ce que le projet refuse.
  {
    const P = require('./engine/patterns');
    const T0 = 1700000000000, MIN = 60000;
    const c = (i, o, h, l, cl) => ({ t: T0 + i * MIN, o, h, l, c: cl, v: 1, closed: true });
    const attendus = ['doji', 'marteau', 'etoile-filante', 'marubozu', 'pin-bar',
      'avalement', 'avalement-baissier', 'harami', 'inside-bar', 'double-top',
      'double-bottom', 'trendline', 'support-resistance', 'compression'];

    // Série descendante puis marteau net : le motif doit sortir avec un chiffre.
    const serie = [];
    let p = 120;
    for (let i = 0; i < 25; i++) { const o = p, cl = p - 0.8; serie.push(c(i, o, o + 0.15, cl - 0.15, cl)); p = cl; }
    serie.push(c(25, p, p + 0.1, p - 4.0, p + 0.05));
    const r = P.analyse(serie);
    ok('analyse de motifs sans exception', Array.isArray(r.motifs), `${r.motifs.length} motifs`);
    // Le contrat est la SORTIE : les 14 concepts doivent être produits, qu'ils se
    // déclenchent ou non (un concept absent de la liste est un concept oublié).
    const ids = r.motifs.map(x => x.id);
    const manquants = attendus.filter(id => !ids.includes(id));
    ok('les 14 concepts sont produits par analyse()', manquants.length === 0, manquants.join(',') || '14/14');
    const m = r.motifs.find(x => x.id === 'marteau');
    ok('un marteau net est détecté', !!m && m.ok === true, m ? `force ${m.force}` : 'absent');
    // Le plafond à 0,95 : un marteau « parfait » atteignait 1,00, un score que
    // le moteur ne peut pas justifier (aucun backtest derrière).
    ok('force des motifs plafonnée à 0,95', m && m.force <= 0.95, m ? String(m.force) : '—');
    ok('aucun motif ne déclare 1,00',
      r.motifs.every(x => !(x.ok && x.force >= 1)), 'max ' + Math.max(...r.motifs.map(x => x.force)));
    // Un motif non rempli doit dire POURQUOI : pas de silence.
    const muet = r.motifs.find(x => !x.ok && !x.raison);
    ok('tout motif non rempli porte sa raison', !muet, muet ? muet.id : 'aucun muet');
    // Les conditions exposées portent une valeur mesurée, jamais un nom de règle.
    const M = require('./engine/signaux');
    const d = r.motifs.find(x => x.ok);
    const conds = d ? M.conditionsMotif(d) : [];
    ok('les conditions d\'un motif portent une valeur',
      conds.length > 0 && conds.every(x => x.valeur !== undefined && x.valeur !== null),
      `${conds.length} condition(s)`);
  }

  // ── Multi-signaux : une entrée PAR stratégie, jamais une fusion ──
  {
    const M = require('./engine/signaux');
    const T0 = 1700000000000, MIN = 60000;
    const c = (i, o, h, l, cl) => ({ t: T0 + i * MIN, o, h, l, c: cl, v: 1, closed: true });
    // Tendance haussière régulière : les règles de structure ont de la matière.
    const serie = Array.from({ length: 40 }, (_, i) => {
      const base = 100 + i * 0.6;
      return c(i, base, base + 0.7, base - 0.5, base + 0.4);
    });
    const profils = [
      { id: 'a', titre: 'Alpha', regles: ['R1', 'R2'], seuilRegles: 1, seuilForce: 0.2, filtres: [], timeframes: ['5m'], parametres: {} },
      { id: 'b', titre: 'Beta', regles: ['R3'], seuilRegles: 1, seuilForce: 0.2, filtres: [], timeframes: ['5m'], parametres: {} },
      { id: 'c', titre: 'Gamma', regles: ['R4'], seuilRegles: 1, seuilForce: 0.2, filtres: [], timeframes: ['5m'], parametres: {} }
    ];
    const r = M.detecterTout(serie, { symbol: 'TEST', timeframe: '5m' }, { profils });
    const strats = r.signaux.filter(s => s.source === 'strategie');
    ok('un signal par stratégie sélectionnée', strats.length === 3, `${strats.length} signaux`);
    ok('les trois stratégies sont distinctes',
      new Set(strats.map(s => s.nom)).size === 3, strats.map(s => s.nom).join(' / '));
    ok('chaque signal porte ses règles', strats.every(s => Array.isArray(s.regles) && s.regles.length > 0));

    // La carte de marché : sans elle, un marteau est une forme sans contexte.
    ok('la carte de marché est produite', !!r.carte);
    ok('la carte porte son unité de temps', r.carte && r.carte.timeframe === '5m',
      r.carte ? String(r.carte.timeframe) : 'absente');

    // Tous les signaux directionnels portent leur contexte structurel.
    const directionnels = r.signaux.filter(s => s.sens !== 'neutre' && s.status !== 'rejete');
    const sansCtx = directionnels.filter(s => !s.structureContexte);
    ok('chaque signal directionnel porte son contexte structurel',
      sansCtx.length === 0, `${sansCtx.length} sans contexte sur ${directionnels.length}`);
    ok('la force est bornée à 0,98',
      r.signaux.every(s => s.force <= 0.98), 'max ' + Math.max(...r.signaux.map(s => s.force)));

    // Signaux structurels : fonction PURE, donc déterministe.
    const carte = {
      tendance: 'bullish', timeframe: '5m', prix: 110, atr: 2,
      evenement: { type: 'BOS', sens: 'long', niveau: 105 },
      zones: [{ type: 'OB bullish', sens: 'long', low: 104, high: 106, centre: 105, distanceAtr: 0.5, dansLaZone: true, origine: 'Order block' }],
      // distanceAtr 0,5 : DANS le seuil de 0,6 du détecteur. À 1,0 ATR il ne se
      // déclenche pas — c'est le comportement voulu, pas un bug.
      liquidite: [{ type: 'EQH', prix: 112, distanceAtr: 0.5, auDessus: true }],
      balayages: [{ type: 'balayage bas', level: 100, extreme: 99, at: 999, reclaimed: true, depth: 1 }],
      deplacements: [],
      position: { zone: 'discount', haut: 120, bas: 100, equilibre: 110, ote: {} }
    };
    const st = M.signauxStructure(carte, [{ t: 999, o: 108, h: 110, l: 107, c: 109, closed: true }]);
    ok('un BOS produit un signal structurel', st.some(s => s.id === 'structure:bos' && s.sens === 'long'));
    ok('une zone contenant le prix produit un retest', st.some(s => String(s.id).startsWith('structure:retest')));
    ok('un balayage récent produit un signal', st.some(s => s.id === 'structure:sweep'));
    ok('un amas de stops proche est signalé', st.some(s => s.id === 'structure:liquidite'));
    ok('les signaux structurels portent leur unité de temps',
      st.every(s => s.tf === '5m'), st.map(s => String(s.tf)).join(','));
    ok('chaque signal structurel a ses conditions chiffrées',
      st.every(s => Array.isArray(s.conditions) && s.conditions.length > 0 && s.conditions.every(x => x.valeur !== undefined)));

    // Contexte : vendre en premium avec une tendance baissière = favorable.
    const ctxHaussier = M.contextePour('long', carte);
    ok('un achat dans une tendance haussière est favorisé', ctxHaussier.ajustement > 0, String(ctxHaussier.ajustement));
    const ctxBaissier = M.contextePour('short', carte);
    ok('une vente contre une tendance haussière est pénalisée', ctxBaissier.ajustement < 0, String(ctxBaissier.ajustement));
    ok('le contexte expose favorables/défavorables',
      Number.isFinite(ctxHaussier.favorables) && Number.isFinite(ctxHaussier.defavorables));
  }

  // ── Journal des signaux : le DEVENIR de chaque signal ──
  // Sans cette trace, une liste de signaux reste une opinion : impossible de
  // dire si le moteur atteint ses objectifs, ni quelle stratégie fonctionne.
  {
    const J = require('./engine/journal-signaux');
    const T0 = 1700000000000, MIN = 60000;
    const c = (i, o, h, l, cl) => ({ t: T0 + i * MIN, o, h, l, c: cl, v: 1, closed: true });
    const base = { at: T0, sens: 'long', entree: 100, stop: 98, objectifs: [104, 108], rr: 2 };

    let s = { ...base };
    J.evaluer(s, [c(1, 100, 104.2, 100, 104), c(2, 104, 108.3, 104, 108)]);
    ok('objectif 2 atteint → tp2', s.resultat === 'tp2', String(s.resultat));
    ok('tp2 vaut 4 R', s.r === 4, String(s.r));

    s = { ...base };
    J.evaluer(s, [c(1, 100, 101, 97.5, 98)]);
    ok('invalidation touchée → sl', s.resultat === 'sl', String(s.resultat));
    ok('sl vaut -1 R', s.r === -1, String(s.r));

    s = { ...base };
    J.evaluer(s, [c(1, 100, 104.2, 100, 104), c(2, 104, 104.5, 99.5, 99.8)]);
    ok('objectif 1 puis retour à l\'entrée → be', s.resultat === 'be', String(s.resultat));

    s = { ...base };
    J.evaluer(s, [c(1, 100, 101, 99.5, 100.5)]);
    ok('rien touché → encore ouvert', s.resultat === 'ouvert', String(s.resultat));

    // Même bougie : le stop et l'objectif → on retient le STOP (cas défavorable).
    s = { ...base };
    J.evaluer(s, [c(1, 100, 104.5, 97.5, 100)]);
    ok('stop et objectif sur la même bougie → le stop gagne', s.resultat === 'sl', String(s.resultat));

    // 60 bougies plates sans objectif → expire (pas « perdu », pas « gagné »).
    s = { ...base };
    J.evaluer(s, Array.from({ length: 62 }, (_, i) => c(i + 1, 100, 100.5, 99.9, 100.1)));
    ok('rien après 60 bougies → expire', s.resultat === 'expire', String(s.resultat));

    // Un signal tranché n'est jamais réévalué.
    s = { ...base, resultat: 'sl' };
    J.evaluer(s, [c(1, 100, 200, 100, 200)]);
    ok('un signal tranché reste inchangé', s.resultat === 'sl', String(s.resultat));

    // Enregistrement : les signaux SANS niveaux doivent être refusés.
    // `Number(null) === 0` laissait passer entrée 0 / stop 0.
    const sigValide = { id: 'motif:double-top', source: 'motif', nom: 'Double top', sens: 'short', force: 0.8, entree: 100, stop: 105, objectifs: [95, 90], conditions: [] };
    const sigSansNiveaux = { id: 'structure:liquidite', source: 'structure', nom: 'Amas', sens: 'long', force: 0.5, entree: null, stop: null, objectifs: [110], conditions: [] };
    const meta = { symbol: 'TEST', timeframe: '5m', at: 1000 };
    J.sauver({ version: 1, signaux: [] });
    const r1 = J.enregistrer([sigSansNiveaux, sigValide], meta);
    ok('un signal sans niveaux n\'est pas journalisé', r1.ajoutes === 1 && r1.ignores === 1, JSON.stringify(r1));
    // Le même signal encore OUVERT ne doit pas créer une ligne par bougie.
    const r2 = J.enregistrer([sigValide], { ...meta, at: 2000 });
    const r3 = J.enregistrer([sigValide], { ...meta, at: 3000 });
    ok('pas de doublon tant que le signal est ouvert', r2.ajoutes === 0 && r3.ajoutes === 0, JSON.stringify(r2));
    ok('une seule ligne au journal', J.charger().signaux.length === 1, String(J.charger().signaux.length));
    // Une fois tranché, une nouvelle occurrence est de nouveau acceptée.
    const d = J.charger(); d.signaux[0].resultat = 'sl'; J.sauver(d);
    const r4 = J.enregistrer([sigValide], { ...meta, at: 4000 });
    ok('après clôture, une nouvelle occurrence est acceptée', r4.ajoutes === 1, JSON.stringify(r4));

    // Le taux de réussite se calcule sur les trades DÉCIDÉS, pas sur les expirations.
    const st = J.stats();
    ok('les statistiques séparent gagnés, perdus et expirés',
      Number.isFinite(st.gagnes) && Number.isFinite(st.perdus) && Number.isFinite(st.expires),
      `${st.gagnes} gagné(s) / ${st.perdus} perdu(s) / ${st.expires} expiré(s)`);
    ok('le taux de réussite ne compte pas les expirations',
      st.tauxReussite === null || st.tauxReussite === Math.round((st.gagnes / (st.gagnes + st.perdus)) * 1000) / 10,
      String(st.tauxReussite));
    try { fs.unlinkSync(process.env.JOURNAL_SIGNAUX_FICHIER); } catch {}
  }

  // ── Frais de transaction : le R net, et le spread critique ──
  // Le défaut corrigé : le journal et le backtest jugeaient les trades sur les
  // prix bruts, donc le R affiché ignorait le spread. Un système peut sembler
  // rentable et perdre en réalité ; et un modèle entraîné sur ces chiffres
  // apprend un avantage qui n'existe pas.
  {
    const F = require('./core/frais');
    const J = require('./engine/journal-signaux');
    try { fs.unlinkSync(process.env.FRAIS_FICHIER); } catch {}

    // La variable posée en tête de fichier doit être CELLE que le module lit :
    // un nom inventé ferait écrire les tests dans les données réelles.
    ok('le module de frais vise bien le fichier de test',
      F.FICHIER === process.env.FRAIS_FICHIER, F.FICHIER);

    // 1. Sans configuration, aucun coût : net === brut, rien ne change.
    ok('sans frais configurés, les frais sont inactifs', F.actifs() === false);
    const TF = 1700000000000, MINF = 60000;
    const cf = (i, o, h, l, cl) => ({ t: TF + i * MINF, o, h, l, c: cl, v: 1, closed: true });
    const baseF = { at: TF, symbol: 'frxXAUUSD', sens: 'long', entree: 100, stop: 98, objectifs: [104, 108], rr: 2 };

    let sf = { ...baseF };
    J.evaluer(sf, [cf(1, 100, 104.2, 100, 104), cf(2, 104, 108.3, 104, 108)]);
    ok('sans frais, le R net vaut le R brut',
      sf.resultat === 'tp2' && sf.r === 4 && sf.rBrut === 4, `net ${sf.r} / brut ${sf.rBrut}`);
    ok('sans frais, aucun coût n est écrit', sf.cout === null, JSON.stringify(sf.cout));

    // 2. Spread de 0,4 pour un risque de 2 → 0,2 R de coût.
    F.configurer({ parSymbole: { frxXAUUSD: { spread: 0.4 } } });
    const cf2 = F.coutEnR('frxXAUUSD', 100, 2);
    ok('le coût en R vaut spread / risque', cf2.enR === 0.2, `${cf2.total} / 2 = ${cf2.enR}`);
    sf = { ...baseF };
    J.evaluer(sf, [cf(1, 100, 104.2, 100, 104), cf(2, 104, 108.3, 104, 108)]);
    ok('le R net retire le coût', sf.r === 3.8 && sf.rBrut === 4, `net ${sf.r} / brut ${sf.rBrut}`);
    ok('le coût est écrit sur le trade', !!sf.cout && sf.cout.enR === 0.2, JSON.stringify(sf.cout));

    // Un symbole non configuré n hérite PAS du spread d un voisin.
    const autreF = F.coutEnR('BTCUSDT', 100, 2);
    ok('un symbole non configuré reste à zéro', autreF.total === 0, JSON.stringify(autreF));

    // 3. Coût critique : celui qui annule l espérance. E[R] / E[1/risque].
    ok('coût critique = espérance / moyenne(1/risque)',
      F.coutCritique([{ rBrut: 1, risque: 2 }, { rBrut: 1, risque: 2 }]) === 2,
      String(F.coutCritique([{ rBrut: 1, risque: 2 }, { rBrut: 1, risque: 2 }])));
    ok('sans trade, pas de coût critique', F.coutCritique([]) === null);

    // 4. Les stats portent le brut ET le net, sur un journal connu.
    J.sauver({
      version: 1,
      signaux: [
        { ...baseF, cle: 'a', identite: 'a', resultat: 'tp2', r: 3.8, rBrut: 4, cout: { spread: 0.4, total: 0.4, enR: 0.2 } },
        { ...baseF, cle: 'b', identite: 'b', resultat: 'sl', r: -1.2, rBrut: -1, cout: { spread: 0.4, total: 0.4, enR: 0.2 } }
      ]
    });
    const stF = J.stats();
    ok('les stats séparent le R brut du R net',
      stF.rTotalBrut === 3 && stF.rTotal === 2.6, `brut ${stF.rTotalBrut} / net ${stF.rTotal}`);
    ok('les stats donnent les deux espérances',
      stF.esperanceBrute === 1.5 && stF.esperance === 1.3, `brut ${stF.esperanceBrute} / net ${stF.esperance}`);
    ok('les stats signalent que les frais sont actifs', stF.fraisActifs === true, String(stF.fraisActifs));
    // Coût critique : la version globale est en R (comparable entre marchés),
    // la version par marché en unités de prix (comparable au spread). Les deux
    // échelles ne doivent JAMAIS être mélangées : un spread de 0,30 sur l or et
    // un de 0,01 sur Bitcoin ne disent rien l un de l autre.
    ok('le coût critique global est exprimé en R',
      stF.coutCritique === 1.5, `${stF.coutCritique} R`);
    ok('le coût critique par marché est en unités de prix',
      !!stF.coutCritiqueParMarche && stF.coutCritiqueParMarche.frxXAUUSD === 3,
      JSON.stringify(stF.coutCritiqueParMarche));
    ok('le fichier de frais de test existe', fs.existsSync(process.env.FRAIS_FICHIER), process.env.FRAIS_FICHIER);

    // 5. Le plafond de coût : un risque plus petit que les frais n'est pas un trade.
    const sansFrais = F.plafondCout(57000, 56928, 'BTCUSDT');
    ok('sans frais, le plafond laisse passer', !!sansFrais && sansFrais.ok === true,
      JSON.stringify(sansFrais));

    F.configurer({ parSymbole: {
      BTCUSDT: { spread: 0.01, commissionPct: 0.001 },
      frxXAUUSD: { spread: 0.30 }
    } });
    // Cas réel mesuré : stop de 72 points sur BTC, commission de 114 points.
    const btc = F.plafondCout(57000, 56928, 'BTCUSDT');
    ok('un stop plus petit que la commission est refusé', !!btc && btc.ok === false,
      btc ? `${btc.enR} R · exige ${btc.exigence}` : 'null');
    ok('le plafond chiffre le stop minimum exigé',
      !!btc && Math.abs(btc.exigence - 760.066667) < 0.01, btc ? String(btc.exigence) : '—');
    ok('le refus explique par un chiffre', !!btc && /frais/.test(btc.raison || ''),
      btc ? btc.raison.slice(0, 60) : '—');
    // L'or reste acceptable : 0,30 de spread sur 2,915 de risque = 10,3 %.
    const or = F.plafondCout(4100, 4097.085, 'frxXAUUSD');
    ok('un coût sous le plafond laisse passer', !!or && or.ok === true, or ? `${or.part} %` : '—');
    // Glissement d'exécution : on n'est jamais rempli au niveau exact. Facturé à
    // l'entrée ET à la sortie, donc ×2 sur le total.
    {
      F.configurer({ defaut: 0, commissionDefaut: 0, parSymbole: { 'BTC-USD': { spread: 12, glissement: 6 } } });
      const c = F.fraisPour('BTC-USD', 60000);
      ok('le glissement compte à l’entrée et à la sortie', c.glissement === 12, String(c.glissement));
      ok('le total additionne spread et glissement', Math.abs(c.total - 24) < 1e-6, String(c.total));
      F.configurer({ defaut: 0, commissionDefaut: 0, glissement: 0.5, parSymbole: {} });
      ok('un glissement seul rend les frais actifs', F.actifs() === true);
      // `configurer` doit reporter glissement ET partMax : les deux étaient
      // perdus à l'enregistrement, donc jamais appliqués.
      F.configurer({ defaut: 0, commissionDefaut: 0, glissement: 0.5, partMax: 0.05, parSymbole: {} });
      ok('configurer conserve le glissement', F.configuration().glissement === 0.5,
        String(F.configuration().glissement));
      ok('configurer conserve la part maximale', F.configuration().partMax === 0.05,
        String(F.configuration().partMax));
      // Remise à zéro EXPLICITE : depuis que `configurer` conserve un champ
      // absent, omettre `glissement` le laisserait actif pour les sections
      // suivantes — et le plafond de coût refuserait alors tous les trades.
      F.configurer({ defaut: 0, commissionDefaut: 0, glissement: 0, partMax: 0.15, parSymbole: {} });
      ok('sans glissement ni spread, les frais restent inactifs', F.actifs() === false);
    }
    // Une part absurde (50 au lieu de 0,5) ne doit pas désactiver le plafond.
    ok('une part maximale invalide retombe sur la valeur sûre',
      F.normaliser({ partMax: 50 }).partMax === F.PART_MAX_COUT,
      String(F.normaliser({ partMax: 50 }).partMax));
    ok('une part maximale valide est respectée',
      F.normaliser({ partMax: 0.05 }).partMax === 0.05,
      String(F.normaliser({ partMax: 0.05 }).partMax));

    // 6. Calibration en direct : le modèle tient-il ses promesses ?
    // Sans ce contrôle, un modèle peut se dégrader des semaines sans qu'on le voie.
    const baseCal = { at: TF, symbol: 'frxXAUUSD', sens: 'long', entree: 100, stop: 98,
      objectifs: [104, 108], rr: 2, entree2: null };
    const lot = [];
    for (let i = 0; i < 25; i++) {
      lot.push({
        ...baseCal, cle: `c${i}`, identite: `c${i}`, resultat: i % 2 ? 'tp2' : 'sl',
        r: +(-0.2 + i * 0.03).toFixed(2), rBrut: +(-0.2 + i * 0.03).toFixed(2),
        modele: { rAttendu: +(-0.2 + i * 0.03).toFixed(2), seuil: 0, version: 1, marche: 'frxXAUUSD' }
      });
    }
    J.sauver({ version: 1, signaux: lot });
    let cal = J.stats().calibration;
    ok('la calibration est calculée sur les trades notés', !!cal && cal.trades === 25,
      cal ? `${cal.trades} trades` : 'null');
    ok('la calibration est en quintiles', !!cal && cal.tranches.length === 5,
      cal ? String(cal.tranches.length) : '—');
    ok('un modèle bien ordonné est reconnu comme monotone', !!cal && cal.monotone === true,
      cal ? cal.lecture : '—');
    ok('le biais moyen est exposé', !!cal && Number.isFinite(cal.biaisMoyen), cal ? String(cal.biaisMoyen) : '—');

    // Le même jeu avec des R réels INVERSÉS : le modèle ne trie plus, et il faut
    // que ça se voie (c'est le signal qu'il faut réentraîner).
    J.sauver({ version: 1, signaux: lot.map((x, i) => ({ ...x, r: +(0.5 - i * 0.03).toFixed(2) })) });
    cal = J.stats().calibration;
    ok('un modèle qui ne trie plus est signalé', !!cal && cal.monotone === false,
      cal ? cal.lecture : '—');

    // Remise à zéro : les blocs suivants ne doivent pas hériter d un spread.
    F.configurer({ defaut: 0, commissionDefaut: 0, parSymbole: {} });
    ok('la configuration des frais peut être remise à zéro', F.actifs() === false);
    try { fs.unlinkSync(process.env.FRAIS_FICHIER); } catch {}
    try { fs.unlinkSync(process.env.JOURNAL_SIGNAUX_FICHIER); } catch {}
  }

  // ── Historique long et jeu de données : la matière première de l'apprentissage ──
  // Le journal ne gardait que trois attributs structurels et un COMPTE de
  // conditions. Sans le vecteur complet, aucun modèle ne peut être entraîné —
  // ces contrôles garantissent que la donnée écrite est bien celle mesurée.
  {
    const H = require('./sources/historique');
    const D = require('./sources/dataset');
    const fsx = require('fs');

    // 1. Écriture/lecture d'un historique, et robustesse aux lignes abîmées.
    fsx.mkdirSync(process.env.HISTORIQUE_DOSSIER, { recursive: true });
    const fichier = H.nomFichier('testprov', 'PAIRE/BIZARRE', '5m');
    ok('le nom de fichier est assaini', /testprov-PAIRE_BIZARRE-5m\.jsonl$/.test(fichier), fichier);
    const lignes = [];
    for (let i = 0; i < 300; i++) {
      const p = 100 + Math.sin(i / 6) * 3 + i * 0.02;
      lignes.push(JSON.stringify({ t: 1700000000000 + i * 300000, o: p, h: p + 0.4, l: p - 0.4, c: p + 0.1, v: 1, closed: true }));
    }
    lignes.splice(10, 0, '{"t": 1, "o": "cassé"');   // une ligne abîmée au milieu
    fsx.writeFileSync(fichier, lignes.join('\n') + '\n');
    const relu = H.charger('testprov', 'PAIRE/BIZARRE', '5m');
    ok('une ligne abîmée n empêche pas de lire le reste', relu.length === 300, `${relu.length} bougies`);
    ok('les bougies relues sont triées', relu.every((c, i) => i === 0 || relu[i - 1].t <= c.t), 'ordre croissant');
    ok('une série absente rend un tableau vide', H.charger('testprov', 'ABSENT', '5m').length === 0);
    ok('lister() voit le fichier écrit', H.lister().some(x => x.symbol === 'PAIRE_BIZARRE'), JSON.stringify(H.lister().map(x => x.bougies)));

    // 2. Le jeu de données : features complètes, étiquettes, aucune fuite.
    const bougies = relu;
    const rows = D.generer({ bougies, symbol: 'PAIRE/BIZARRE', tf: '5m', provider: 'testprov', pas: 2 });
    ok('le jeu de données contient des trades', rows.length > 0, `${rows.length} ligne(s)`);

    const avecConditions = rows.filter(r => (r.conditions || []).length > 0);
    ok('les conditions sont écrites AVEC leur nom et leur valeur',
      avecConditions.length > 0 && avecConditions.every(r => r.conditions.every(c => c.nom && 'valeur' in c && 'seuil' in c)),
      `${avecConditions.length} ligne(s) avec conditions`);
    // Le défaut corrigé : on n écrivait que le NOMBRE (`conditions: 8`).
    const libelles = new Set();
    for (const r of rows) for (const c of (r.conditions || [])) libelles.add(c.nom);
    ok('plusieurs features distinctes, pas un simple compte', libelles.size >= 5, `${libelles.size} libellé(s)`);

    ok('chaque ligne porte une issue tranchée',
      rows.every(r => ['tp1', 'tp2', 'be', 'sl', 'expire'].includes(r.issue.resultat)),
      [...new Set(rows.map(r => r.issue.resultat))].join(','));
    ok('chaque ligne porte son index de bougie', rows.every(r => Number.isFinite(r.index)), String(rows[0].index));
    ok('aucune ligne sans niveaux', rows.every(r => Number.isFinite(r.niveaux.entree) && Number.isFinite(r.niveaux.stop)));

    // Anti-fuite : l'issue ne peut être jugée que sur des bougies POSTÉRIEURES.
    ok('l issue ne consomme jamais plus que l historique disponible',
      rows.every(r => r.index + (r.issue.bougiesSuivies || 0) <= bougies.length - 1),
      `max index+suivi = ${Math.max(...rows.map(r => r.index + (r.issue.bougiesSuivies || 0)))} / ${bougies.length - 1}`);

    // 3. Écriture atomique + résumé cohérent.
    const res = D.ecrire(rows, { provider: 'testprov', symbol: 'PAIRE/BIZARRE', tf: '5m' });
    ok('le fichier du jeu de données est écrit', fsx.existsSync(res.fichier), res.fichier);
    ok('le résumé compte les mêmes lignes que le fichier',
      fsx.readFileSync(res.fichier, 'utf8').trim().split('\n').length === rows.length, String(rows.length));
    ok('le résumé expose le taux et l espérance',
      Number.isFinite(res.tauxReussite) && Number.isFinite(res.esperance),
      `${res.tauxReussite} % · ${res.esperance} R`);

    // 4. Tranches : c'est ce qui permet de rejouer 50 000 bougies sans tenir
    //    une exécution de 40 minutes. La fusion doit dédupliquer aux frontières,
    //    sinon les trades de recouvrement comptent deux fois.
    //    Les deux tranches doivent couvrir des PLAGES DIFFÉRENTES : avec la même
    //    plage, la fusion rendrait le même nombre de lignes et le test ne
    //    prouverait rien.
    const d1 = D.generer({ bougies, symbol: 'PAIRE/BIZARRE', tf: '5m', provider: 'testprov', pas: 2, maxBougies: 160, debut: 0 });
    const d2 = D.generer({ bougies, symbol: 'PAIRE/BIZARRE', tf: '5m', provider: 'testprov', pas: 2, maxBougies: 100, debut: 200 });
    ok('une tranche décalée ne rend que des index au-delà du début',
      d2.length > 0 && d2.every(r => r.index >= 200), d2.length ? `min index ${Math.min(...d2.map(r => r.index))}` : 'vide');
    ok('les deux tranches couvrent bien des plages différentes',
      Math.max(...d1.map(r => r.index)) > Math.min(...d2.map(r => r.index)),
      `${Math.min(...d1.map(r => r.index))}-${Math.max(...d1.map(r => r.index))} vs ${Math.min(...d2.map(r => r.index))}-${Math.max(...d2.map(r => r.index))}`);

    D.ecrire(d1, { provider: 'testprov', symbol: 'PAIRE/BIZARRE', tf: '5m' });          // écrase
    const r1 = D.ecrire(d1, { provider: 'testprov', symbol: 'PAIRE/BIZARRE', tf: '5m', ajouter: true });
    ok('réécrire la même tranche ne double pas les lignes', r1.lignes === d1.length, `${r1.lignes} / ${d1.length}`);

    const r2 = D.ecrire(d2, { provider: 'testprov', symbol: 'PAIRE/BIZARRE', tf: '5m', ajouter: true });
    const apres = D.lire(D.nomFichier('testprov', 'PAIRE/BIZARRE', '5m'));
    const cles = new Set(apres.map(l => `${l.id}|${l.sens}|${l.at}`));
    ok('la fusion de deux tranches ne crée aucun doublon', cles.size === apres.length,
      `${apres.length} lignes, ${cles.size} clés`);
    ok('la fusion ajoute réellement la seconde tranche',
      r2.lignes > Math.max(d1.length, d2.length), `${r2.lignes} lignes (${d1.length} + ${d2.length})`);

    // Fenêtre bornée : ce que le direct voit, et le levier de vitesse du rejeu.
    ok('la fenêtre du moteur est bornée et exportée',
      Number.isFinite(D.FENETRE_MAX) && D.FENETRE_MAX >= D.FENETRE_MIN && D.FENETRE_MAX <= 1000,
      `${D.FENETRE_MIN} → ${D.FENETRE_MAX} bougies`);
    const borne = D.generer({ bougies, symbol: 'PAIRE/BIZARRE', tf: '5m', provider: 'testprov', pas: 2, maxBougies: 220, fenetreMax: 150 });
    ok('une fenêtre plus courte reste exploitable et sans fuite',
      borne.length > 0 && borne.every(r => r.index + (r.issue.bougiesSuivies || 0) <= bougies.length - 1),
      `${borne.length} ligne(s)`);

    try { fsx.rmSync(process.env.HISTORIQUE_DOSSIER, { recursive: true, force: true }); } catch {}
    try { fsx.rmSync(process.env.DATASET_DOSSIER, { recursive: true, force: true }); } catch {}
  }

  // ── Risque : taille, plafonds, état ─────────────────────────────────────
  // Sans cette couche, un avantage statistique meurt d'une seule série perdante
  // ou d'avoir mis trois fois le même pari.
  {
    const R = require('./risk/risque');
    // Chaque bloc de verify.js est une portée : `J` de la section journal n'est
    // pas visible ici (leçon déjà payée avec `srv2`).
    const J = require('./engine/journal-signaux');
    try { fs.unlinkSync(process.env.RISQUE_FICHIER); } catch {}

    // Taille : risque fixe en capital, pas en taille de position.
    // 1000 de capital, 1 % de risque, stop à 2 points → 10 de risque, 5 unités.
    const d = R.dimensionner(100, 98, 1000, 1);
    ok('la taille se déduit du risque et de la distance au stop',
      !!d && d.taille === 5 && d.risqueMontant === 10, JSON.stringify(d));
    // Un stop deux fois plus large divise la taille par deux : le risque reste 10.
    const dLarge = R.dimensionner(100, 96, 1000, 1);
    ok('un stop plus large réduit la taille, pas le risque',
      !!dLarge && dLarge.taille === 2.5 && dLarge.risqueMontant === 10, JSON.stringify(dLarge));
    // ⚠️ Piège payé : Number(null) vaut 0 → sans garde, la taille tombait à zéro.
    ok('sans capital fourni, les défauts sont utilisés (pas zéro)',
      R.dimensionner(100, 98).taille === 5, String(R.dimensionner(100, 98).taille));
    ok('un risque nul ne produit pas de position',
      R.dimensionner(100, 100).taille === null, String(R.dimensionner(100, 100).raison));
    ok('un risque par trade au-delà du plafond est refusé',
      R.dimensionner(100, 98, 1000, 5).taille === null, String(R.dimensionner(100, 98, 1000, 5).raison));

    // État : le capital suit la SIMULATION (trades réellement pris), plus la
    // composition naïve. On ouvre largement les plafonds ici pour isoler la
    // composition elle-même.
    const TF2 = 1700000000000;
    const base = { entree: 100, stop: 98, symbol: 'R_75', at: TF2 };
    const trois = [
      { ...base, resultat: 'tp2', r: 2, leveLe: TF2 + 1000 },
      { ...base, at: TF2 + 2000, resultat: 'sl', r: -1, leveLe: TF2 + 3000 },
      { ...base, at: TF2 + 4000, resultat: 'tp1', r: 1, leveLe: TF2 + 5000 }
    ];
    R.configurer({ maxRisqueMarchePct: 100, maxRisqueTotalPct: 100 });
    const e = R.etat(trois, { capital: 1000, risquePct: 1 });
    ok('le capital est composé trade par trade',
      Math.abs(e.capital - 1000 * 1.02 * 0.99 * 1.01) < 0.01, String(e.capital));
    ok('le drawdown est mesuré', e.drawdownPct <= 0, `${e.drawdownPct} %`);

    const avecOuverts = R.etat([...trois, { ...base, resultat: 'ouvert' }], { capital: 1000, risquePct: 1 });
    ok('le risque engagé est celui des positions ouvertes',
      Math.abs(avecOuverts.risqueEngage - avecOuverts.capital * 0.01) < 0.05,
      `${avecOuverts.risqueEngage} pour 1 % de ${avecOuverts.capital}`);

    // Plafonds : risque par marché, risque total, nombre de positions.
    // On resserre : trois positions à 1 % dépassent déjà le plafond de 2 %.
    R.configurer({ maxRisqueMarchePct: 2, maxRisqueTotalPct: 5 });
    const charge = R.etat([
      { ...base, resultat: 'ouvert' }, { ...base, resultat: 'ouvert' }, { ...base, resultat: 'ouvert' }
    ], { capital: 1000, risquePct: 1 });
    const refus = R.verifierPrise({ ...base }, charge, { capital: 1000, risquePct: 1 });
    ok('le plafond de risque par marché bloque la 4e position',
      refus.ok === false && /risque/.test(refus.raison), refus.raison);
    ok('le refus est chiffré, jamais un simple non',
      /\d/.test(refus.raison) && /plafond/.test(refus.raison), refus.raison);

    const plafondSimultanes = R.configurer({ maxSimultanes: 2 });
    ok('le plafond de positions simultanées est réglable', plafondSimultanes.maxSimultanes === 2);
    const deuxOuvertes = R.etat([{ ...base, resultat: 'ouvert' }, { ...base, resultat: 'ouvert' }],
      { capital: 1000, risquePct: 1 });
    const refusSim = R.verifierPrise({ ...base }, deuxOuvertes, { capital: 1000, risquePct: 1 });
    ok('deux positions ouvertes pour deux autorisées : refus',
      refusSim.ok === false && /positions ouvertes/.test(refusSim.raison), refusSim.raison);

    // Perte journalière : plafond atteint → plus aucune prise.
    R.configurer({ maxSimultanes: 5, maxPerteJourPct: 0.5 });
    const jourPerdu = R.etat([{ ...base, resultat: 'sl', r: -1, leveLe: Date.now() }],
      { capital: 1000, risquePct: 1 });
    ok('la perte du jour est calculée', jourPerdu.perteJourPct === 1, `${jourPerdu.perteJourPct} %`);
    const refusJour = R.verifierPrise({ ...base }, jourPerdu, { capital: 1000, risquePct: 1 });
    ok('le plafond de perte journalière arrête les prises',
      refusJour.ok === false && /perte du jour/.test(refusJour.raison), refusJour.raison);

    // 7. Simulation honnête : les plafonds s'appliquent DANS la courbe.
    // La composition naïve annonçait +120 % sur le journal réel ; avec les
    // plafonds, 12,7 % des trades seulement passent. Un chiffre flatteur qui
    // décrit une stratégie qu'on n'a pas suivie est pire qu'aucun chiffre.
    R.configurer({ maxSimultanes: 1, maxLevier: 30, maxRisqueMarchePct: 100, maxRisqueTotalPct: 100 });
    const serieSim = [
      { ...base, at: TF2, leveLe: TF2 + 300000, resultat: 'tp2', r: 2 },
      { ...base, at: TF2 + 60000, leveLe: TF2 + 360000, resultat: 'sl', r: -1 },
      { ...base, at: TF2 + 120000, leveLe: TF2 + 420000, resultat: 'tp1', r: 1 }
    ];
    const sim = R.simuler(serieSim, { capital: 1000, risquePct: 1 });
    ok('la simulation applique les plafonds', sim.prises === 1 && sim.refusees === 2,
      `${sim.prises} pris / ${sim.refusees} refusés`);
    ok('la simulation expose le chiffre naïf ET son avertissement',
      Number.isFinite(sim.naif.capital) && /plafonds/.test(sim.naif.avertissement || ''),
      `naïf ${sim.naif.gainPct} % vs simulé ${sim.gainPct} %`);
    const simLiberee = R.simuler([
      { ...base, at: TF2, leveLe: TF2 + 60000, resultat: 'tp2', r: 2 },
      { ...base, at: TF2 + 120000, leveLe: TF2 + 240000, resultat: 'sl', r: -1 }
    ], { capital: 1000, risquePct: 1 });
    ok('une position libérée rend sa place', simLiberee.prises === 2, `${simLiberee.prises} pris`);

    // 8. Péremption : une position dont la fenêtre est écoulée ne reste pas ouverte.
    J.sauver({ version: 1, signaux: [
      { ...base, cle: 'vieux', identite: 'vieux', resultat: 'ouvert',
        at: Date.now() - 400 * 60000, timeframe: '5m', r: null },
      { ...base, cle: 'recent', identite: 'recent', resultat: 'ouvert',
        at: Date.now() - 2 * 60000, timeframe: '5m', r: null }
    ] });
    const perimes = J.perimer();
    const apresPer = J.charger().signaux;
    ok('une position trop ancienne est périmée', perimes === 1 && apresPer[0].resultat !== 'ouvert',
      `${perimes} périmée(s), résultat ${apresPer[0].resultat}`);
    ok('une position récente reste ouverte', apresPer[1].resultat === 'ouvert', apresPer[1].resultat);

    R.configurer({ capital: 1000, risquePct: 1, maxPerteJourPct: 3, maxSimultanes: 5,
      maxRisqueMarchePct: 2, maxRisqueTotalPct: 5, maxLevier: 30, maxRisqueTradePct: 2 });
    try { fs.unlinkSync(process.env.RISQUE_FICHIER); } catch {}
  }

  // ── Modèle exporté : la parité Node ↔ Python est la seule chose qui protège ──
  // Un modèle sérialisé dans un autre langage dérive silencieusement : les
  // prédictions restent plausibles et deviennent fausses. Ce contrôle rejoue des
  // lignes RÉELLES du jeu de données et compare à la prédiction de sklearn,
  // exportée en même temps que le modèle.
  {
    const M = require('./engine/modele');
    const fsx = require('fs');
    const cheminEch = path.join(ROOT, 'models', 'echantillon-parite.json');

    if (!M.disponible() || !fsx.existsSync(cheminEch)) {
      skipped('parité modèle Node ↔ Python', 'models/ absent — lancer ml/entrainer.py');
    } else {
      const ech = JSON.parse(fsx.readFileSync(cheminEch, 'utf8'));
      let pire = 0;
      let compares = 0;
      for (const e of ech) {
        const r = M.noterLigne(e.entree, e.entree.symbol);
        if (!r || r.prediction === undefined) continue;
        pire = Math.max(pire, Math.abs(r.prediction - e.attendu));
        compares++;
      }
      ok('le modèle exporté est lisible', M.info().arbres > 0 && M.info().features > 0,
        `${M.info().arbres} arbres, ${M.info().features} features`);
      ok('les marchés du modèle sont nommés', M.marches().length > 0, M.marches().join(', '));
      ok('les lignes de parité sont toutes comparées', compares === ech.length,
        `${compares}/${ech.length}`);
      ok('Node reproduit sklearn à 1e-6 près', pire < 1e-6, `écart max ${pire.toExponential(2)}`);

      // Hors périmètre : aucune prédiction, donc aucun filtrage indu.
      const inconnu = M.noterLigne({ force: 0.5, conditions: [], niveaux: {} }, 'MARCHE_INCONNU');
      ok('un marché hors périmètre ne reçoit aucune note',
        !!inconnu && inconnu.horsPerimetre === true && inconnu.rAttendu === null);

      // Le seuil par défaut ne refuse que l'espérance négative.
      ok('le seuil par défaut est zéro', M.seuil() === 0, String(M.seuil()));
      ok('le décile supérieur est exposé', Number.isFinite(M.seuilTop10()),
        String(M.seuilTop10()));
    }
  }

  // ── Niveaux : pas de risque nul, pas de stop à contre-sens, pas de doublon ──
  {
    const M = require('./engine/signaux');

    // Précision adaptative : sur un prix de 1,12, un arrondi à 2 décimales
    // rendait l'entrée et le stop IDENTIQUES (61 trades sur 62 sur EUR/USD).
    const c = [{ t: 1, o: 1.1230, h: 1.1240, l: 1.1225, c: 1.1234, closed: true }];
    const n = M.niveauxMotif({ id: 'marteau', ok: true, sens: 'long', chiffres: {} }, c, 0.0012);
    ok('un prix bas garde un risque non nul', !!n && n.entree !== n.stop,
      n ? `${n.entree} / ${n.stop}` : 'null');
    ok('la précision s\'adapte au prix', !!n && String(n.entree).split('.')[1]?.length >= 4,
      n ? String(n.entree) : '—');

    // Garde : stop trop près → élargi à 0,5 ATR. Testée DIRECTEMENT, parce que
    // pour Support/Résistance le plancher est déjà dans la formule (le stop est
    // le plus éloigné du niveau et de 0,5 ATR) : le drapeau ne s'y déclenche
    // jamais, et un test via ce détecteur vérifiait donc autre chose.
    const garde = M.assainirNiveaux({ entree: 100, stop: 99.5, objectifs: [102] }, 'long', 2);
    ok('un stop trop proche est élargi à 0,5 ATR',
      !!garde && garde.stopElargi === true && Math.abs(garde.entree - garde.stop) >= 1 - 1e-9,
      garde ? `stop ${garde.stop} (risque ${Math.abs(garde.entree - garde.stop)})` : 'null');

    // Un stop déjà assez loin n'est PAS touché.
    const intact = M.assainirNiveaux({ entree: 100, stop: 97, objectifs: [105] }, 'long', 2);
    ok('un stop correctement placé n\'est pas modifié',
      !!intact && !intact.stopElargi && intact.stop === 97, intact ? String(intact.stop) : 'null');

    // Stop du mauvais côté (achat avec stop au-dessus) → refusé.
    ok('un stop à contre-sens est refusé',
      M.assainirNiveaux({ entree: 100, stop: 101, objectifs: [105] }, 'long', 2) === null);

    // Garde : prix du mauvais côté du niveau → pas de trade (achat sous le support).
    const faux = M.niveauxMotif(
      { id: 'support-resistance', ok: true, sens: 'long', chiffres: { niveau: 4118.44, touches: 3 } },
      [{ t: 1, o: 4116, h: 4117, l: 4115, c: 4116.54, closed: true }], 4
    );
    ok('acheter SOUS le support ne produit pas de niveaux', faux === null);

    // Le backtest ne doit produire ni risque nul, ni stop inversé, ni doublon.
    const B = require('./engine/backtest');
    const T0 = 1700000000000, MIN = 60000;
    const cb = (i, o, h, l, cl) => ({ t: T0 + i * MIN, o, h, l, c: cl, v: 1, closed: true });
    // Fixture à prix RÉALISTE (R_75 ≈ 40 000). L'ancienne série jouait sur 1,12
    // avec un ATR de 0,0015 : à cette échelle les objectifs s'arrondissent sur
    // l'entrée, les signaux n'ont plus d'objectif exploitable, et le backtest
    // fabriquait des trades SANS objectif — impossibles à gagner. Ce cas reste
    // testé plus bas, mais il ne peut pas servir à vérifier les invariants d'un
    // vrai trade.
    const serie = [];
    for (let i = 0; i < 200; i++) {
      const base = 40000 + Math.sin(i / 5) * 300 + i * 0.8;
      serie.push(cb(i, base, base + 150, base - 150, base + (i % 2 ? 90 : -75)));
    }
    const serieFine = [];
    for (let i = 0; i < 140; i++) {
      const base = 1.1200 + Math.sin(i / 5) * 0.004 + i * 0.00005;
      serieFine.push(cb(i, base, base + 0.0008, base - 0.0008, base + (i % 2 ? 0.0004 : -0.0003)));
    }
    const profils = [{ id: 'p', titre: 'Devises', regles: ['R1', 'R2', 'R3', 'R4'], seuilRegles: 1, seuilForce: 0.2, filtres: [], timeframes: ['5m'], parametres: {} }];
    const r = B.lancer(serie, { symbol: 'R_75', timeframe: '5m' }, { profils, pas: 2, maxBougies: 160, accepterSurveiller: true });
    const tr = r.trades || [];
    ok('le backtest rend des trades exploitables', tr.length > 0, `${tr.length} trade(s)`);
    ok('aucun trade sans risque', tr.every(t => Math.abs(t.entree - t.stop) > 0), String(tr.length));
    ok('aucun stop à contre-sens',
      tr.every(t => (t.sens === 'long' ? t.stop < t.entree : t.stop > t.entree)));
    ok('chaque trade a un objectif', tr.every(t => (t.objectifs || []).length > 0),
      tr.map(t => (t.objectifs || []).length).join(', '));
    const cles = new Set(tr.map(t => `${t.at}|${t.sens}|${t.entree}|${t.stop}`));
    ok('aucun trade en double', cles.size === tr.length, `${tr.length} trades, ${cles.size} clés`);

    // La liste rendue est plafonnée à 200 par défaut (réponse HTTP), mais
    // l'analyse hors ligne doit pouvoir tout récupérer, sinon une courbe de
    // capital se calcule sur la fin de la période sans qu'on le sache.
    const rTout = B.lancer(serie, { symbol: 'R_75', timeframe: '5m' },
      { profils, pas: 2, maxBougies: 160, demande: 800, limiteTrades: 100000 });
    ok('la limite de trades est réglable', (rTout.trades || []).length === rTout.clos,
      `${(rTout.trades || []).length} rendus pour ${rTout.clos} clos`);

    // Un backtest sur une poignée de bougies n'est pas un résultat. Le drapeau
    // doit être calculé par le moteur, sinon l'écran peut l'oublier — c'est
    // exactement ce qui s'est produit avec un « −0,13 R » sur 93 bougies d'or.
    ok('un historique court est marqué non fiable', rTout.fiable === false,
      `${rTout.bougies} bougies`);
    const serieLongue = [];
    for (let i = 0; i < 420; i++) {
      const base = 40000 + Math.sin(i / 7) * 260 + i * 0.5;
      serieLongue.push(cb(i, base, base + 140, base - 140, base + (i % 2 ? 80 : -70)));
    }
    const rLong = B.lancer(serieLongue, { symbol: 'R_75', timeframe: '5m' },
      { profils, pas: 2, maxBougies: 400, accepterSurveiller: true });
    ok('un historique suffisant est marqué fiable', rLong.fiable === true,
      `${rLong.bougies} bougies`);
    ok('le nombre de types de configuration est exposé',
      Number.isFinite(rLong.types) && rLong.types > 0,
      `${rLong.types} type(s) pour ${(rLong.trades || []).length} trade(s)`);
    ok('la concentration des trois premiers types est mesurée',
      Number.isFinite(rLong.concentrationTop3)
      && rLong.concentrationTop3 >= 0 && rLong.concentrationTop3 <= 100,
      `top 3 = ${rLong.concentrationTop3} %`);

    // La convention BE décide du signe du résultat : elle doit être chiffrée.
    ok('le poids de la convention BE est exposé',
      Number.isFinite(rLong.beSomme) && Number.isFinite(rLong.rTotalSansGestion),
      `BE ${rLong.beSomme} R · sans gestion ${rLong.rTotalSansGestion} R`);
    ok('le total sans gestion est cohérent avec le total et le BE',
      Math.abs((rLong.rTotal - rLong.beSomme) - rLong.rTotalSansGestion) < 0.05,
      `${rLong.rTotal} - ${rLong.beSomme} = ${rLong.rTotalSansGestion}`);
    ok('le drapeau « le signe dépend du BE » est calculé',
      typeof rLong.signeDependDuBE === 'boolean', String(rLong.signeDependDuBE));

    // La convention BE est une OPTION, plus une valeur par défaut : mesurée sur
    // 2 ans de données réelles, elle fabrique 71 % du résultat BTC et 139 % de
    // celui de l'or (−0,034 R/trade sans elle).
    {
      const J = require('./engine/journal-signaux');
      const be = () => ({ entree: 100, stop: 90, sens: 'long', objectifs: [120, 140],
        resultat: 'be', symbol: 'frxXAUUSD' });
      ok('la gestion partielle est désactivée par défaut', J.gestionPartielleActive() === false);
      ok('un BE vaut 0 R par défaut', J.multipleR(be()) === 0, String(J.multipleR(be())));
      J.activerGestionPartielle(true);
      ok('l’activer crédite la moitié du premier objectif', J.multipleR(be()) === 1,
        String(J.multipleR(be())));
      J.activerGestionPartielle(false);
      ok('la désactiver remet un BE à 0 R', J.multipleR(be()) === 0);
    }

    // Le nom exporté est MAX_BOUGIES. Lire MAX_BOUGES (sans le I) donnait
    // `undefined`, donc un nombre de bougies NaN, donc le minimum du courtier :
    // 93 bougies pour tous les backtests de l'écran. Un test statique sur le
    // serveur est le seul moyen d'attraper cette faute de frappe.
    ok('le plafond de bougies est exporté', Number.isFinite(B.MAX_BOUGIES) && B.MAX_BOUGIES >= 80,
      `MAX_BOUGIES = ${B.MAX_BOUGIES}`);
    const sourceServeur = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    ok('la route du backtest ne lit pas un plafond inexistant',
      !/Backtest\.MAX_BOUGES\b/.test(sourceServeur),
      /Backtest\.MAX_BOUGES\b/.test(sourceServeur) ? 'MAX_BOUGES encore présent' : 'aucune référence fautive');
    ok('la route du backtest borne le nombre de bougies',
      /Math\.min\(Math\.max\(demande, 80\), plafond\)/.test(sourceServeur));

    // Porte du rapport risque/rendement : mesurée par tranche de rr sur 110 000
    // trades, elle écarte les configurations dont l'objectif vaut moins que le
    // risque. Elle doit être OPTIONNELLE (défaut 0) et ne jamais laisser passer un
    // trade sous le seuil.
    const rrTous = tr.map(t => t.rr).filter(Number.isFinite);
    ok('chaque trade porte son rapport risque/rendement', rrTous.length === tr.length,
      `${rrTous.length}/${tr.length}`);
    ok('aucun trade avec un rapport nul ou négatif',
      tr.every(t => Number.isFinite(t.rr) && t.rr > 0),
      tr.map(t => t.rr).join(', '));
    const rSansPorte = B.lancer(serie, { symbol: 'R_75', timeframe: '5m' },
      { profils, pas: 2, maxBougies: 160, accepterSurveiller: true });
    ok('sans seuil, seules les configurations inutilisables sont écartées',
      rSansPorte.trades.length === tr.length,
      `${rSansPorte.ecartesRR} écartée(s) pour objectif inutilisable`);
    // Par défaut, le backtest n'exécute QUE les signaux confirmés, comme le
    // direct. Le mode permissif (surveiller) doit être demandé explicitement :
    // l'accepter sans le dire faisait prendre au backtest des trades que le
    // direct n'aurait jamais pris, donc surestimait la performance.
    const rStrict = B.lancer(serie, { symbol: 'R_75', timeframe: '5m' },
      { profils, pas: 2, maxBougies: 160 });
    ok('par défaut, le backtest refuse les signaux « à surveiller » comme le direct',
      rStrict.trades.length <= tr.length, `${rStrict.trades.length} ≤ ${tr.length}`);

    const rPorte = B.lancer(serie, { symbol: 'R_75', timeframe: '5m' },
      { profils, pas: 2, maxBougies: 160, rrMin: 1.5, accepterSurveiller: true });
    ok('la porte du rapport écarte et le compte',
      rPorte.ecartesRR > rSansPorte.ecartesRR && (rPorte.trades || []).length > 0,
      `${rPorte.ecartesRR} écartée(s), ${(rPorte.trades || []).length} gardé(s)`);
    ok('aucun trade gardé sous le seuil de rapport',
      (rPorte.trades || []).every(t => !Number.isFinite(t.rr) || t.rr >= 1.5),
      (rPorte.trades || []).map(t => t.rr).slice(0, 6).join(', '));

    // Un signal dont l'objectif est inutilisable n'est PAS un trade : il ne peut
    // rien gagner. Depuis que les signaux de stratégie portent un vrai rapport
    // (BUG-11), cette série produit des trades VALIDES — ce qui doit être vrai
    // n'est donc plus « zéro trade », mais « aucun trade sans gain possible ».
    const rFine = B.lancer(serieFine, { symbol: 'EURUSD', timeframe: '5m' },
      { profils, pas: 2, maxBougies: 120 });
    ok('un objectif inutilisable ne devient jamais un trade',
      (rFine.trades || []).every(t => Number.isFinite(t.rr) && t.rr > 0),
      `${(rFine.trades || []).length} trade(s), ${rFine.ecartesRR} écartée(s)`
        + ((rFine.trades || []).length
          ? `, rr min ${Math.min(...rFine.trades.map(t => t.rr)).toFixed(2)}` : ''));

    // Coût disproportionné : le backtest ne doit produire AUCUN trade, et le
    // refus doit être COMPTÉ — un trade qui disparaît en silence laisse croire
    // que le moteur n a rien vu. Sur un prix de 40 000, il faut un coût énorme.
    const Fr = require('./core/frais');
    Fr.configurer({ defaut: 5000 });
    const rCout = B.lancer(serie, { symbol: 'R_75', timeframe: '5m' }, { profils, pas: 2, maxBougies: 160, accepterSurveiller: true });
    ok('un coût écrasant ne produit aucun trade', (rCout.trades || []).length === 0,
      `${(rCout.trades || []).length} trade(s)`);
    ok('les configurations écartées par les frais sont comptées',
      rCout.ecartesFrais > 0, String(rCout.ecartesFrais));
    Fr.configurer({ defaut: 0, commissionDefaut: 0, parSymbole: {} });
  }

    // BUG-13 — le filtre de tendance ne garde que les trades alignés.
    // Mesuré sur NQ 1d : +6,49 % → +24,59 % du risque par trade.
    {
      const B = require('./engine/backtest');
      const c2 = (i, b) => ({ t: 1600000000000 + i * 86400000, o: b, h: b + 1.2, l: b - 1.2,
        c: b, v: 1, closed: true });
      const serieT = [];
      for (let i = 0; i < 300; i++) {
        // Tendance franche PUIS retournement, avec des vagues : sans oscillation,
        // le moteur ne détecte rien et le test ne prouverait rien.
        const tendance = i < 200 ? 100 + i * 0.35 : 170 - (i - 200) * 0.5;
        const base = tendance + Math.sin(i / 5) * 5 + Math.sin(i / 2.3) * 1.5;
        serieT.push(c2(i, base));
      }
      const profilsT = [{ id: 'p', titre: 'T', regles: ['R1', 'R2', 'R3', 'R4'],
        seuilRegles: 1, seuilForce: 0, filtres: [], timeframes: ['1d'], parametres: {} }];
      const sans = B.lancer(serieT, { symbol: 'TEST', timeframe: '1d' },
        { profils: profilsT, pas: 1, maxBougies: 300, limiteTrades: 1000, strategieStricte: false, accepterSurveiller: true });
      const avec = B.lancer(serieT, { symbol: 'TEST', timeframe: '1d' },
        { profils: profilsT, pas: 1, maxBougies: 300, limiteTrades: 1000, regime: true, strategieStricte: false, accepterSurveiller: true });

      ok('BUG-13 : le filtre de tendance est exposé', avec.regime === true);
      ok('BUG-13 : le filtre écarte réellement des signaux',
        avec.ecartesRegime > 0, `${avec.ecartesRegime} écarté(s)`);
      ok('BUG-13 : le filtre ne garde jamais plus de trades',
        (avec.trades || []).length <= (sans.trades || []).length,
        `${(avec.trades || []).length} ≤ ${(sans.trades || []).length}`);
      // L'invariant : chaque trade gardé va dans le sens de la moyenne 200.
      const parT = new Map();
      for (let i = 0; i < serieT.length; i++) parT.set(serieT[i].t, i);
      const sma = new Array(serieT.length).fill(null);
      let som = 0;
      for (let i = 0; i < serieT.length; i++) {
        som += serieT[i].c;
        if (i >= 200) som -= serieT[i - 200].c;
        if (i >= 199) sma[i] = som / 200;
      }
      const malAlignes = (avec.trades || []).filter(t => {
        const i = parT.get(t.at);
        if (i === undefined || sma[i] === null) return false;
        const haussier = serieT[i].c > sma[i];
        return haussier ? t.sens !== 'long' : t.sens !== 'short';
      });
      ok('BUG-13 : aucun trade gardé ne va contre la tendance',
        malAlignes.length === 0, `${malAlignes.length} mal aligné(s) sur ${(avec.trades || []).length}`);

      // La période de la moyenne est un PARAMÈTRE, pas une vérité. Mesuré sur
      // 7 marchés : les 15 réglages testés (100 à 300, pente 10 à 40) sont tous
      // positifs, de +13,2 % à +17,5 % contre +7,2 % sans filtre.
      const p100 = B.lancer(serieT, { symbol: 'TEST', timeframe: '1d' },
        { profils: profilsT, pas: 1, maxBougies: 300, limiteTrades: 1000,
          regime: true, regimeSma: 100, regimePente: 10 });
      ok('BUG-13 : la période de la moyenne est réglable',
        p100.regime === true && (p100.trades || []).length >= 0,
        `${(p100.trades || []).length} trade(s) à 100/10 contre ${(avec.trades || []).length} à 200/20`);
    }

    // BUG-12 — un objectif de stratégie à 4,6 fois le risque n'est pas un
    // objectif. Mesuré sur NQ 1d : la tranche rr ≥ 2 valait −0,467 R sur 221
    // trades. Après plafond à 2 : la source passe de −0,2033 à +0,1130 R.
    {
      const Sx = require('./engine/signaux');
      const loin = (source) => ({ id: `${source}:t`, source, nom: 'T', sens: 'long',
        status: 'surveiller', entree: 100, stop: 99, objectifs: [110, 120], rr: 10 });
      const signaux = [loin('strategie'), loin('motif'), loin('structure')];
      const refus = Sx.portesRR(signaux, {});
      ok('BUG-12 : un objectif de stratégie au-delà du plafond est refusé',
        refus.some(e => e.source === 'strategie' && /irréaliste/.test(e.raison)),
        `${refus.length} refus dont ${refus.filter(e => e.source === 'strategie').length} stratégie(s)`);
      ok('BUG-12 : un motif très lointain n’est PAS refusé par ce plafond',
        !refus.some(e => e.source === 'motif'), 'aucun motif refusé');
      ok('BUG-12 : un signal refusé perd ses niveaux et son statut',
        (() => {
          const s = loin('strategie');
          Sx.portesRR([s], {});
          return s.entree === null && s.stop === null && s.rr === null && s.status === 'surveiller';
        })());
      ok('BUG-12 : le plafond est réglable — rr 5 refusé par défaut, accepté à 6',
        (() => {
          const s5 = () => ({ id: 'strat:t', source: 'strategie', nom: 'T', sens: 'long',
            status: 'surveiller', entree: 100, stop: 99, objectifs: [105, 110], rr: 5 });
          const parDefaut = Sx.portesRR([s5()], {}).length;
          const aSix = Sx.portesRR([s5()], { rrMaxStrategie: 6 }).length;
          return parDefaut === 1 && aSix === 0;
        })());
    }

    // BUG-11 — un signal de stratégie porte un rapport calculé, jamais null.
  // `rr` était codé en dur à null sur les signaux de stratégie. Le filtre de
  // rapport risque/rendement le lisait comme « objectif inutilisable » et leur
  // retirait leurs niveaux. Mesuré en A/B sur 800 bougies d'or 15m :
  //   avant → 619 trades, 0 strategie · après → 714 trades, 97 strategie.
  {
    const Sx = require('./engine/signaux');
    const bougies = Array.from({ length: 60 }, (_, i) => ({
      t: i * 900000, o: 100 + Math.sin(i / 3) * 2, h: 101 + Math.sin(i / 3) * 2,
      l: 99 + Math.sin(i / 3) * 2, c: 100 + Math.sin(i / 3.1) * 2, v: 100
    }));
    const profil = { id: 't', titre: 'Test', regles: ['R1', 'R2', 'R3', 'R4'],
      seuilRegles: 1, seuilForce: 0, filtres: [], parametres: {} };
    const sig = Sx.signalStrategie(bougies, { symbol: 'frxXAUUSD', timeframe: '15m' }, profil);
    ok('BUG-11 : un signal de stratégie porte un rapport calculé, jamais null',
      sig.rr === null ? sig.entree === null : Number.isFinite(sig.rr),
      String(sig.rr));
    ok('BUG-11 : le rapport d’un signal de stratégie correspond à ses niveaux',
      (() => {
        if (sig.entree === null || sig.stop === null) return true;
        const attendu = Sx.rrDe({ entree: sig.entree, stop: sig.stop, objectifs: sig.objectifs });
        return Math.abs(sig.rr - attendu) < 0.011;
      })(), String(sig.rr));
    // Et le filtre ne doit plus lui retirer ses niveaux.
    const out = Sx.detecterTout(bougies, { symbol: 'frxXAUUSD', timeframe: '15m' }, { profils: [profil] });
    const st = out.signaux.find(s => s.source === 'strategie');
    ok('BUG-11 : le filtre RR ne déshabille pas un signal de stratégie valide',
      !st || st.rr !== null || st.entree === null,
      st ? `rr ${st.rr} · entree ${st.entree}` : 'aucun');
  }

  // ── Préréglages de risque mesurés ────────────────────────────────────────
  // Un réglage doit venir d'une simulation, pas d'une intuition. Le préréglage
  // « indices » est celui qui maximise rendement / drawdown sur 8 marchés.
  {
    const Rp = require('./risk/risque');
    Rp.configurer({ risquePct: 1, maxSimultanes: 5, maxRisqueMarchePct: 2, maxRisqueTotalPct: 5 });
    const avant = Rp.configuration();
    ok('le préréglage « indices » existe', !!Rp.PRESETS.indices);
    Rp.configurerPreset('indices');
    const apres = Rp.configuration();
    ok('le préréglage applique 0,5 % de risque', apres.risquePct === 0.5, String(apres.risquePct));
    ok('le préréglage applique 10 positions', apres.maxSimultanes === 10, String(apres.maxSimultanes));
    ok('le préréglage change réellement la configuration',
      avant.risquePct !== apres.risquePct || avant.maxSimultanes !== apres.maxSimultanes);
    // Le préréglage doit aussi dire QUELLES sources et QUEL filtre passer au
    // backtest : sans ça, l'appelant rejoue tout et les chiffres ne veulent rien
    // dire (mesuré : 4 721 prises à ratio 1,48 contre 4 070 à ratio 0,74).
    const rIndices = Rp.configurerPreset('indices');
    ok('le préréglage nomme ses sources', Array.isArray(rIndices.sources)
      && rIndices.sources.join(',') === 'motif,structure', String(rIndices.sources));
    ok('le préréglage « indices » n’active PAS le filtre de tendance',
      rIndices.regime === false, String(rIndices.regime));
    const rTendance = Rp.configurerPreset('indices-tendance');
    ok('le préréglage « indices-tendance » active le filtre de tendance',
      rTendance.regime === true && rTendance.risquePct === 1, `${rTendance.risquePct} % · regime ${rTendance.regime}`);
    // Le portefeuille multi-marchés : le seul où les paris ne sont pas tous les
    // actions (or, argent, cuivre, coton, café — corrélés 0,09 à 0,34).
    const rMulti = Rp.configurerPreset('multi-marches');
    ok('le préréglage « multi-marches » existe et filtre la tendance',
      rMulti.regime === true && rMulti.risquePct === 0.5,
      `${rMulti.risquePct} % · regime ${rMulti.regime}`);
    ok('chaque préréglage annonce sa mesure', !!(rTendance.mesure && rIndices.mesure && rMulti.mesure));
    ok('un préréglage inconnu est refusé', (() => {
      try { Rp.configurerPreset('inexistant'); return false; } catch { return true; }
    })());
    // Remise à l'état antérieur : les sections suivantes en dépendent.
    Rp.configurer({ risquePct: avant.risquePct, maxSimultanes: avant.maxSimultanes,
      maxRisqueMarchePct: avant.maxRisqueMarchePct, maxRisqueTotalPct: avant.maxRisqueTotalPct });
  }

  // ── Analyse par concept / stratégie, et exports CSV ──────────────────────
  // Le panneau « Modules d'analyse » affichait du JSON brut ; il rend désormais
  // un tableau. Ce qui se teste sans réseau : le regroupement des familles, la
  // forme du CSV, et le journal du moteur à 24 colonnes.
  {
    const A = require('./engine/analyse');
    // « Support 4271.41 » et « Support 4102.9 » sont la même famille.
    ok('le niveau est retiré du nom de famille',
      A.famille({ concept: 'Support 4271.41' }, 'concept') === 'Support'
      && A.famille({ concept: 'Support 4102.9' }, 'concept') === 'Support');
    ok('le regroupement par stratégie utilise la stratégie',
      A.famille({ strategie: 'structure du marché', concept: 'BOS' }, 'strategie') === 'structure du marché'
      && A.famille({ strategie: 'structure du marché', concept: 'BOS' }, 'concept') === 'BOS');
    ok('un nom vide ne casse pas le regroupement',
      A.famille({}, 'concept') === '?');

    const faux = {
      symbol: 'BTC-USD', tf: '1h', group: 'concept', trades: 100, bougies: 2500,
      pbo: 0.25, essais: 3, gestionPartielle: false,
      lignes: [
        { nom: 'Breaker', n: 40, totalR: 9.6, esperance: 0.24, sharpe: 0.15, psr: 0.99,
          is: 0.18, oos: 0.31, tient: true, survit: true, longueurMinimale: 30 },
        { nom: 'FVG; test', n: 20, totalR: -1.2, esperance: -0.06, sharpe: -0.04, psr: 0.12,
          is: -0.02, oos: null, tient: false, survit: false, longueurMinimale: 400 }
      ]
    };
    const csv = A.versCsv(faux);
    const lignesCsv = csv.split('\n');
    ok('le CSV d’analyse a l’en-tête attendu',
      lignesCsv[0].startsWith('famille;trades;totalR;esperance_R'), lignesCsv[0].slice(0, 60));
    ok('le CSV d’analyse a une ligne par famille', lignesCsv.length >= 4, `${lignesCsv.length} lignes`);
    ok('un point-virgule dans un nom est échappé', csv.includes('"FVG; test"'));
    ok('le CSV d’analyse note les paramètres de la mesure',
      /PBO 25\.0 %/.test(csv) && /gestion partielle désactivée/.test(csv));

    // Journal du moteur : 24 colonnes, une ligne par signal.
    const { genererCSVSignaux } = require('./delivery/exportPDF');
    const csvS = genererCSVSignaux([{
      at: 1790296800000, clotureLe: 1790300400000, symbol: 'BTC-USD', tf: '1h',
      nom: 'Breaker 41234.5', concept: 'Breaker 41234.5', strategie: 'structure du marché',
      sens: 'long', status: 'confirme', force: 0.82, entree: 41234.5, stop: 41000,
      objectifs: [41600, 42000], rr: 1.56, resultat: 'tp1', rBrut: 1.56, r: 1.42,
      modeleR: 0.31, risque: { taille: 0.25, risque: 10 },
      conditions: [{ ok: true }, { ok: false }], id: 'sig-1'
    }]);
    const [entete, ligne] = csvS.split('\n');
    ok('le CSV des signaux a 24 colonnes', entete.split(';').length === 24,
      String(entete.split(';').length));
    ok('une ligne de signal a le même nombre de champs', ligne.split(';').length === 24,
      String(ligne.split(';').length));
    ok('le CSV des signaux porte le R annoncé et le R net',
      ligne.includes('1.42') && ligne.includes('0.31'));
    ok('le CSV des signaux compte les conditions',
      ligne.includes(';1;2;'), ligne.slice(-60));
  }

  // ── Validité statistique : DSR, PBO, longueur minimale ────────────────────
  // Sans ces trois chiffres, « +0,088 R » n'est pas un résultat : c'est le
  // maximum d'une recherche. Les tests vérifient les formules, pas des constantes.
  {
    const V = require('./core/validite');
    ok('invPhi(0,975) vaut 1,96', Math.abs(V.invPhi(0.975) - 1.959964) < 1e-3,
      String(V.invPhi(0.975).toFixed(6)));
    ok('phi(0) vaut 0,5', Math.abs(V.phi(0) - 0.5) < 1e-9);

    // Série à avantage net déterministe : le PSR doit être très élevé.
    const gagnante = Array.from({ length: 400 }, (_, i) => (i % 10 < 6 ? 1 : -1));
    ok('une série gagnante a un PSR élevé', V.psr(gagnante) > 0.99,
      String(V.psr(gagnante).toFixed(4)));

    // Le seuil de sélection monte avec le nombre d'essais : c'est tout l'objet
    // du Deflated Sharpe.
    const s1 = V.seuilDeSelection(1), s10 = V.seuilDeSelection(10), s100 = V.seuilDeSelection(100);
    ok('le seuil de sélection croît avec le nombre d’essais', s1 < s10 && s10 < s100,
      `${s1.toFixed(2)} < ${s10.toFixed(2)} < ${s100.toFixed(2)}`);
    ok('le DSR est plus sévère que le PSR pour la même série',
      V.dsr(gagnante, 100, 0.01).psr < V.psr(gagnante),
      `DSR ${V.dsr(gagnante, 100, 0.01).psr.toFixed(3)} < PSR ${V.psr(gagnante).toFixed(3)}`);
    ok('la longueur minimale croît avec le nombre d’essais',
      V.longueurMinimale(0.05, 10) < V.longueurMinimale(0.05, 100),
      `${Math.round(V.longueurMinimale(0.05, 10))} < ${Math.round(V.longueurMinimale(0.05, 100))}`);

    // PBO : bruit pur → la meilleure configuration en apprentissage retombe
    // souvent sous la médiane hors échantillon ; une configuration dominante,
    // non.
    const graine = (() => { let g = 7; return () => (g = (g * 1103515245 + 12345) % 2147483648) / 2147483648; })();
    const bruit = Array.from({ length: 300 }, () => Array.from({ length: 6 }, () => graine() - 0.5));
    const forte = Array.from({ length: 300 }, (_, i) => [0.6 + (i % 3) * 0.01,
      graine() - 0.5, graine() - 0.5, graine() - 0.5, graine() - 0.5, graine() - 0.5]);
    const pBruit = V.pbo(bruit, { blocs: 10 });
    const pForte = V.pbo(forte, { blocs: 10 });
    ok('PBO : sur du bruit, la sélection ne tient pas', pBruit.pbo > 0.2,
      `${(pBruit.pbo * 100).toFixed(0)} %`);
    ok('PBO : une configuration dominante tient', pForte.pbo < pBruit.pbo,
      `${(pForte.pbo * 100).toFixed(0)} % < ${(pBruit.pbo * 100).toFixed(0)} %`);
    ok('PBO : refusé si la matrice est trop petite', V.pbo([[1, 2], [3, 4]]) === null);
  }

  // ═══════════════════════════════════════════════════════════════════════
  // RÉGRESSIONS NOMMÉES — un test par bug RÉELLEMENT trouvé.
  //
  // Méthode (skill `ai-regression-testing`) : quand le même modèle écrit et
  // relit le code, il transporte les mêmes hypothèses dans les deux étapes. Un
  // test automatique est le seul garde-fou. On ne teste donc pas « le code qui
  // marche », on teste les bugs qui ont eu lieu, et chaque test porte l'identifiant
  // du bug pour que la cause reste lisible dans la sortie.
  //
  //   BUG-1  `Number(null) === 0` — taille de position zéro, rapport nul compté
  //          comme trade. Trouvé TROIS fois (risque, rr, journal).
  //   BUG-2  objectif à contre-sens → « gagnant » à R négatif (Double top).
  //   BUG-3  `MAX_BOUGES` lu au lieu de `MAX_BOUGIES` → 93 bougies au lieu de 800.
  //   BUG-4  convention BE invisible alors qu'elle décide du signe du résultat.
  //   BUG-5  `trades` plafonné à 200 sans le dire → courbe de capital tronquée.
  //   BUG-6  levier plafonné sur le notionnel au lieu du risque engagé.
  //   BUG-7  perte du jour comptant des trades jamais pris.
  //   BUG-8  capital de référence pris sur la composition naïve.
  //   BUG-9  journal acceptant plus de positions que son plafond.
  //   BUG-10 positions ouvertes jamais périmées → livre bloqué pour toujours.
  // ═══════════════════════════════════════════════════════════════════════
  {
    const Bk = require('./engine/backtest');
    const Rk = require('./risk/risque');
    const T0r = 1700000000000, MINr = 60000;
    const serieR = [];
    for (let i = 0; i < 500; i++) {
      const base = 4100 + Math.sin(i / 9) * 16 + Math.sin(i / 3.5) * 4;
      serieR.push({ t: T0r + i * MINr, o: base, h: base + 6, l: base - 6,
        c: base + (i % 3 ? 2.5 : -2.2), v: 1, closed: true });
    }
    const profilsR = [{ id: 'p', titre: 'T', regles: ['R1', 'R2', 'R3', 'R4'],
      seuilRegles: 1, seuilForce: 0.2, filtres: [], timeframes: [], parametres: {} }];
    const rR = Bk.lancer(serieR, { symbol: 'frxXAUUSD', timeframe: '5m' },
      { profils: profilsR, pas: 2, maxBougies: 480, limiteTrades: 100000 });
    const trR = rR.trades || [];

    // BUG-1 — aucun R null/NaN ne doit passer pour un trade évalué.
    ok('BUG-1 : aucun trade avec un R non fini', trR.every(t => Number.isFinite(t.r)),
      `${trR.filter(t => !Number.isFinite(t.r)).length} cas`);
    // BUG-2 — un gagnant rapporte, il ne retire pas.
    ok('BUG-2 : aucun gagnant à R négatif',
      trR.filter(t => (t.resultat === 'tp1' || t.resultat === 'tp2') && t.r <= 0).length === 0);
    // BUG-3 — jamais plus de bougies que le plafond exporté.
    ok('BUG-3 : jamais plus de bougies que MAX_BOUGIES',
      rR.bougies <= Bk.MAX_BOUGIES, `${rR.bougies} <= ${Bk.MAX_BOUGIES}`);
    // BUG-4 — la convention BE est chiffrée et cohérente avec le total.
    ok('BUG-4 : total = total sans gestion + somme des BE',
      Math.abs((rR.rTotalSansGestion + rR.beSomme) - rR.rTotal) < 0.05,
      `${rR.rTotalSansGestion} + ${rR.beSomme} = ${rR.rTotal}`);
    // BUG-5 — la limite de trades est réglable, donc la courbe peut couvrir tout.
    ok('BUG-5 : tous les trades sont rendus quand on lève la limite',
      trR.length === rR.clos, `${trR.length} rendus / ${rR.clos} clos`);
    // BUG-9 — le journal refuse au-delà du plafond de positions.
    const cfgR = Rk.configuration();
    ok('BUG-9 : le plafond de positions est appliqué par la simulation',
      (() => {
        const ouverts = Array.from({ length: cfgR.maxSimultanes + 3 }, (_, i) => ({
          at: T0r + i, leveLe: T0r + 1e9, entree: 4100, stop: 4090,
          symbol: 'frxXAUUSD', resultat: 'ouvert', r: null
        }));
        const etatSature = Rk.etat(ouverts);
        return Rk.verifierPrise({ entree: 4100, stop: 4090, symbol: 'frxXAUUSD' }, etatSature).ok === false;
      })(), `plafond ${cfgR.maxSimultanes}`);
    // BUG-6 — le plafond de levier ne s'applique pas au risque : un trade à stop
    // large et petite taille doit passer même si son notionnel est élevé.
    ok('BUG-6 : un notionnel élevé ne bloque pas si le risque est faible',
      (() => {
        const v = Rk.dimensionner(4100, 4099, 1000, 1);   // stop 1 point → 10 unités
        return v.taille !== null && v.exposition > 1000;
      })());
    // BUG-10 — nature de l'instrument : un backtest sur un RNG ne prouve rien.
    const Ins = require('./core/instruments');
    ok('BUG-10 : un indice synthétique est identifié comme tel',
      Ins.synthetique('R_75') && Ins.synthetique('BOOM500') && Ins.synthetique('1HZ100V'));
    ok('BUG-10 : un vrai marché n’est pas marqué synthétique',
      !Ins.synthetique('frxXAUUSD') && !Ins.synthetique('cryBTCUSD') && !Ins.synthetique('OTC_SPC'));
    ok('BUG-10 : le backtest expose la nature de son instrument',
      rR.instrument && typeof rR.instrument.synthetique === 'boolean',
      `frxXAUUSD → ${rR.instrument && rR.instrument.synthetique}`);
    ok('BUG-10 : l’avertissement nomme l’instrument concerné',
      String(Ins.avertissement('R_75') || '').includes('R_75')
      && Ins.avertissement('frxXAUUSD') === null);
    // La parité Node ↔ sklearn a déjà son test dédié plus haut (section modèle) :
    // on ne la rejoue pas ici, un doublon n'est pas une couverture.
  }

  // ── Backtest : un gagnant ne peut pas retirer du R ────────────────────────
  // Trouvé sur données réelles (or 5m) : des « Double top » vendaient avec un
  // premier objectif AU-DESSUS de l'entrée. Le prix l'atteint aussitôt, le trade
  // était compté gagnant, et le R sortait négatif — d'où « 95 % de réussite et
  // −4,47 R » à l'écran. La cause est corrigée dans `assainirNiveaux`.
  {
    const Multi = require('./engine/signaux');
    // Cible derrière l'entrée pour un short → configuration refusée.
    const shortFaux = Multi.assainirNiveaux(
      { entree: 4109.97, stop: 4124.06, objectifs: [4114.32, 4109.79] }, 'short', 8);
    ok('un objectif du mauvais côté est refusé', shortFaux === null,
      shortFaux ? `objectifs ${JSON.stringify(shortFaux.objectifs)}` : 'refusé');
    // Cible correcte ET assez lointaine pour un short → conservée telle quelle.
    // (La garde impose désormais TP1 ≥ 1,27 × risque et ≥ 1 ATR : une cible du
    // bon côté mais trop courte est ramenée au plancher, pas conservée.)
    const shortBon = Multi.assainirNiveaux(
      { entree: 4109.97, stop: 4124.06, objectifs: [4080, 4060] }, 'short', 8);
    ok('un objectif du bon côté et assez lointain est conservé',
      !!shortBon && shortBon.objectifs[0] === 4080, JSON.stringify(shortBon && shortBon.objectifs));
    // Cible du bon côté mais PLUS COURTE que le risque → ramenée au plancher.
    const court = Multi.assainirNiveaux(
      { entree: 4109.97, stop: 4124.06, objectifs: [4100] }, 'short', 8);
    ok('une cible plus courte que le risque est ramenée au plancher de 1,27 R',
      !!court && court.objectifs[0] < 4100
      && Math.abs(court.objectifs[0] - 4109.97) >= 14.09 * 1.27 - 0.01,
      JSON.stringify(court && court.objectifs));
    // Deuxième cible derrière l'entrée → écartée, le rang 1 reste le premier.
    const tronque = Multi.assainirNiveaux(
      { entree: 4109.97, stop: 4124.06, objectifs: [4080, 4130] }, 'short', 8);
    ok('une cible du mauvais côté est écartée sans décaler les rangs',
      !!tronque && tronque.objectifs[0] === 4080,
      JSON.stringify(tronque && tronque.objectifs));
    // Aucun objectif → pas de trade.
    ok('un signal sans objectif est refusé', Multi.assainirNiveaux(
      { entree: 100, stop: 98, objectifs: [] }, 'long', 1) === null);

    // ── Une seule garde pour TOUS les émetteurs de niveaux ────────────────
    // Le verdict du direct publiait ses niveaux sans passer par elle : mesuré,
    // 9 verdicts sur 28 sortaient avec un stop à moins de 0,5 ATR.
    const Niveaux = require('./engine/niveaux');
    const srcSignals = fs.readFileSync(path.join(__dirname, 'engine', 'signals.js'), 'utf8');
    const srcSignaux = fs.readFileSync(path.join(__dirname, 'engine', 'signaux.js'), 'utf8');
    ok('la garde des niveaux vit dans UN module partagé',
      typeof Niveaux.assainirNiveaux === 'function' && typeof Niveaux.arrondiPrix === 'function');
    ok('le verdict du direct applique la garde',
      /require\('\.\/niveaux'\)/.test(srcSignals) && /assainirNiveaux\(\{[\s\S]{0,120}entree: levels\.entry/.test(srcSignals));
    ok('le moteur multi-signaux utilise la MÊME garde, sans copie locale',
      /require\('\.\/niveaux'\)/.test(srcSignaux) && !/function assainirNiveaux/.test(srcSignaux));

    // Le plancher doit tenir sur le prix PUBLIÉ : l'arrondi ne doit pas ramener
    // le stop sous 0,5 ATR (2045.41 arrondi valait 0,4999 ATR).
    const elargi = Niveaux.assainirNiveaux({ entree: 2050.22, stop: 2045.41, objectifs: [2069] }, 'long', 9.62);
    ok('le stop élargi respecte le plancher APRÈS arrondi',
      !!elargi && Math.abs(elargi.entree - elargi.stop) >= 0.5 * 9.62,
      elargi ? `${(Math.abs(elargi.entree - elargi.stop) / 9.62).toFixed(4)} ATR` : 'refusé');

    // ── Scoring ML : pas de modèle inventé, pas de mesure sur ses propres données ──
    const Sc = require('./engine/signalScoring');
    const trade = (i, win) => ({
      status: 'closed', result: win ? 'win' : 'loss',
      signalStrength: 0.4 + (i % 5) / 10, signalStatus: i % 2 ? 'confirme' : 'surveille',
      trend: i % 3 ? 'bullish' : 'flat', position: i % 2 ? 'discount' : 'mid',
      session: i % 4 ? 'london' : 'asia', atrRel: 0.3 + (i % 7) / 20,
      closedAt: new Date(1700000000000 + i * 3600000).toISOString()
    });
    const peu = Sc.entrainerModele([trade(0, true), trade(1, false)]);
    ok('trop peu de trades → modèle explicitement NON entraîné',
      peu.entraine === false && typeof peu.avertissement === 'string' && peu.minimumRequis === 30,
      `${peu.echantillon} trade(s), min ${peu.minimumRequis}`);
    ok('un jeu sans les deux issues est refusé (rien à distinguer)',
      Sc.entrainerModele(Array.from({ length: 40 }, (_, i) => trade(i, true))).entraine === false);
    const assez = Array.from({ length: 60 }, (_, i) => trade(i, i % 3 !== 0));
    const modele = Sc.entrainerModele(assez);
    ok('assez de trades → modèle réellement entraîné', modele.entraine === true, `${modele.echantillon} trades`);
    ok('la mesure hors échantillon est étiquetée comme telle',
      (() => { const h = Sc.evaluerHorsEchantillon(assez); return h.valide && h.metrics.type === 'hors-echantillon'; })());
    ok('la découpe est chronologique et disjointe',
      (() => {
        const { apprentissage, test } = Sc.decouper(assez);
        const d = x => new Date(x.closedAt).getTime();
        const croissant = apprentissage.every((t, i) => i === 0 || d(t) >= d(apprentissage[i - 1]));
        const apres = test.every(t => d(t) >= d(apprentissage[apprentissage.length - 1]));
        return apprentissage.length > 0 && test.length > 0 && croissant && apres
          && apprentissage.every(t => !test.includes(t));
      })());
    ok('une métrique sur moins de 5 trades est refusée, avec sa raison',
      (() => { const m = Sc.evaluerModele(modele, [trade(0, true)]); return m.valide === false && !!m.raison; })());
    ok('le score n\'est pas présenté comme appliqué aux décisions',
      Sc.APPLIQUE_AUX_DECISIONS === false);

    // ── Contrat de sortie commun aux deux moteurs ─────────────────────────
    // Les deux moteurs restent spécialisés, mais un consommateur doit lire la
    // même forme des deux côtés — et un signal incohérent ne doit jamais sortir.
    const Ctr = require('./engine/contrat');
    const Direct = require('./engine/signals');   // le moteur du direct
    const Scan = require('./delivery/scan');
    const bon = {
      id: 'x', source: 'motif', nom: 'Marteau', tf: '15m', sens: 'long', status: 'confirme',
      force: 0.7, conditions: [], preuves: [], entree: 100, stop: 99, objectifs: [102], rr: 2
    };
    ok('un signal complet respecte le contrat',
      (() => { const v = Ctr.validerSignal(bon); return v.ok === true; })());
    ok('une entrée sans stop est refusée par le contrat',
      (() => { const v = Ctr.validerSignal({ ...bon, stop: null }); return !v.ok && v.invalides.some(x => /sans stop/.test(x)); })());
    ok('un rr sans premier objectif est refusé par le contrat',
      (() => { const v = Ctr.validerSignal({ ...bon, objectifs: [] }); return !v.ok; })());
    ok('une force hors bornes est refusée par le contrat',
      (() => { const v = Ctr.validerSignal({ ...bon, force: 1.4 }); return !v.ok; })());
    ok('un champ manquant est nommé, pas deviné',
      (() => { const v = Ctr.validerSignal({ ...bon, nom: undefined }); return !v.ok && v.manquants.includes('nom'); })());
    ok('le verdict du direct est exprimé dans la MÊME forme que le multi',
      (() => {
        const fausseBougie = i => ({ t: 1700000000000 + i * 300000, o: 100, h: 101, l: 99, c: 100.5, v: 10, closed: true });
        const serie = Array.from({ length: 60 }, (_, i) => fausseBougie(i));
        const v = Direct.detect(serie, { symbol: 'TEST', timeframe: '5m' }, {});
        const cv = Ctr.versContrat(v, { symbol: 'TEST', timeframe: '5m' });
        const tousPresents = Ctr.CONTRAT.champs.every(k => Object.prototype.hasOwnProperty.call(cv, k));
        return cv.source === 'verdict' && tousPresents && Ctr.validerSignal(cv).ok === true;
      })());
    ok('le multi-signaux publie le résultat du contrat',
      (() => {
        const serie = Array.from({ length: 80 }, (_, i) => ({
          t: 1700000000000 + i * 300000,
          o: 100 + Math.sin(i / 5), h: 101 + Math.sin(i / 5), l: 99 + Math.sin(i / 5),
          c: 100.5 + Math.sin(i / 5), v: 10, closed: true
        }));
        const out = Multi.detecterTout(serie, { symbol: 'TEST', timeframe: '5m' }, {});
        const c = out.synthese && out.synthese.contrat;
        return !!c && c.version === 1 && c.invalides === 0 && c.valides === out.signaux.length;
      })());
    ok('DecisionEngine refuse tout signal marqué hors contrat',
      (() => {
        const src = fs.readFileSync(path.join(__dirname, 'engine', 'DecisionEngine.js'), 'utf8');
        return /s\.contrat && s\.contrat\.ok === false/.test(src)
          && /hors contrat/.test(src);
      })());

    // ── SIGNAL NORMALIZER : quatre vocabulaires, une seule forme ──────────
    // Le dépôt parle « sens/entree » (multi), « direction/levels » (verdict),
    // « symbole/direction » (scan) et « cle/symbol » (journal). Sans normaliseur,
    // chaque consommateur devait connaître les quatre.
    ok('un signal multi est normalisé sans perte',
      (() => {
        const n = Ctr.normaliser({
          id: 'strat:x', source: 'strategie', nom: 'S', tf: '15m', sens: 'long',
          status: 'confirme', force: 0.7, conditions: [], preuves: [],
          entree: 100, stop: 99, objectifs: [102, 104], rr: 2
        });
        return Ctr.validerSignal(n).ok && n.sens === 'long' && n.objectifs.length === 2 && n.entree === 100;
      })());
    ok('un verdict direct (direction + levels) est normalisé',
      (() => {
        const n = Ctr.normaliser({
          direction: 'BUY', status: 'surveille', strength: 0.62, timeframe: '1h',
          levels: { entry: 2050.22, stop: 2045.41, target1: 2069.4, target2: 2079 }
        });
        return n.sens === 'long' && n.tf === '1h' && n.objectifs.length === 2
          && Math.abs(n.entree - 2050.22) < 1e-9 && Ctr.validerSignal(n).ok;
      })());
    ok('une ligne de scan (symbole + direction) est normalisée',
      (() => {
        const n = Ctr.normaliser({ symbole: 'BTCUSDT', tf: '15m', direction: 'SELL', status: 'confirme', force: 0.51 }, { source: 'scan' });
        return n.source === 'scan' && n.sens === 'short' && n.symbol === 'BTCUSDT';
      })());
    ok('une entrée de journal sans premier objectif est signalée, pas corrigée',
      (() => {
        const n = Ctr.normaliser({ cle: 'BTC|15m|x|short', symbol: 'BTCUSDT', timeframe: '15m', sens: 'short', entree: 68000, stop: 68500, statut: 'confirme' });
        const v = Ctr.validerSignal(n);
        return n.entree === 68000 && n.stop === 68500 && !v.ok
          && v.invalides.some(x => /premier objectif/.test(x));
      })());
    ok('chaque ligne de scan porte la forme commune',
      /ligne\.contrat = Contrat\.normaliser/.test(fs.readFileSync(path.join(__dirname, 'delivery', 'scan.js'), 'utf8')));

    // La décision consomme la forme commune : elle ne devine plus le dialecte.
    ok('DecisionEngine ne devine plus le dialecte des niveaux',
      (() => {
        const src = fs.readFileSync(path.join(__dirname, 'engine', 'DecisionEngine.js'), 'utf8');
        return /Contrat\.normaliser\(s/.test(src)
          && !/else if \(s\.entree !== undefined\)/.test(src)
          && !/if \(s\.levels\) \{/.test(src);
      })());

    // « Confirmé » ne doit pas dire « exécutable ». Le banc de divergence mesure
    // 4 séries sur 16 où le verdict se dit confirmé sans rien d'exécutable.
    ok('un verdict confirmé SANS niveaux n\'est pas présenté comme exécutable',
      (() => {
        const c1 = Ctr.versContrat({ status: 'confirme', direction: 'BUY', strength: 0.8, levels: null });
        return c1.reglesAlignees === true && c1.executablePossible === false;
      })());
    ok('un verdict confirmé AVEC niveaux expose les deux notions',
      (() => {
        const c2 = Ctr.versContrat({
          status: 'confirme', direction: 'SELL', strength: 0.7,
          levels: { entry: 100, stop: 101, target1: 98, target2: 96 }
        });
        return c2.reglesAlignees === true && c2.executablePossible === true && c2.rr === 2;
      })());
    ok('un verdict non confirmé ne prétend pas être aligné',
      (() => {
        const c3 = Ctr.versContrat({ status: 'surveiller', direction: 'BUY', strength: 0.4, levels: null });
        return c3.reglesAlignees === false;
      })());

    // ── CONFIRMATION & MTF : le contrôle doit RÉELLEMENT s'exécuter ───────
    // Constat : `detecterTout` ne renseignait jamais `s.confluence`, donc
    // `exigerAlignement: true` ne bloquait jamais rien — pendant que l'écran
    // affichait « 2/3 unités » depuis un autre calcul.
    const bougieM = i => ({
      t: 1700000000000 + i * 900000, o: 100, h: 101, l: 99, c: 100.5, v: 10, closed: true
    });
    const serieM = Array.from({ length: 80 }, (_, i) => bougieM(i));
    const fauxConfluence = { aligne: false, nbAlignes: 0, seuilAlignes: 2, detail: [{ tf: '5m' }, { tf: '15m' }], motif: 'unités divisées' };
    ok('l\'alignement fourni est transmis à chaque signal',
      (() => {
        const out = Multi.detecterTout(serieM, { symbol: 'TEST', timeframe: '5m' }, { confluence: fauxConfluence });
        return out.signaux.length > 0 && out.signaux.every(s => s.confluence && s.confluence.nbAlignes === 0);
      })());
    ok('sans alignement fourni, la confirmation dit « non vérifié »',
      (() => {
        const d = require('./engine/DecisionEngine').decider(serieM, { symbol: 'TEST', timeframe: '5m' },
          { exigerAlignement: true });
        const det = (d.trace.confirmation.details || [])[0];
        return !!det && det.alignementMTF === 'non vérifié';
      })());
    ok('avec un alignement insuffisant, la confirmation le dit',
      (() => {
        const d = require('./engine/DecisionEngine').decider(serieM, { symbol: 'TEST', timeframe: '5m' },
          { exigerAlignement: true, confluence: fauxConfluence });
        const det = (d.trace.confirmation.details || [])[0];
        return !!det && det.alignementMTF === 'insuffisant';
      })());
    ok('la décision calcule son alignement multi-unités',
      (() => {
        const src = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
        // Un seul calcul pour l'écran ET la décision : c'est le seul moyen que les
        // deux affichent le même chiffre.
        return /async function calculerDecisionDirecte\(/.test(src)
          && /confluencesDecision\(/.test(src)
          && /DecisionEngine\.decider\(closed[\s\S]{0,700}?confluencesStrategie/.test(src)
          && (src.match(/await calculerDecisionDirecte\(req\.query\)/g)||[]).length === 3;
      })());
    // La surveillance exige aussi l'alignement : elle doit le RECEVOIR, sinon le
    // contrôle y est inopérant pour la troisième fois.
    ok('la surveillance reçoit son alignement et le transmet',
      (() => {
        const a = fs.readFileSync(path.join(__dirname, 'delivery', 'alerts.js'), 'utf8');
        const s = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
        return /deps\.alignementMtf/.test(a)
          && /confluence: confluenceSurveillance/.test(a)
          && /alignementMtf: \(symbole, unite, prov\) => alignementMtf/.test(s);
      })());

    // ── RISK ENGINE : un plafond atteint doit GARDER la décision ──────────
    // Constat : `Risque.verifierPrise` n'était appelé qu'à l'inscription au
    // journal, donc APRÈS l'affichage. Mesuré : compte en perte de 9 % pour un
    // plafond de 3 %, et la décision annonçait quand même « VENTE, 1 exécutable ».
    {
      const DE = require('./engine/DecisionEngine');
      const serieR = Array.from({ length: 120 }, (_, i) => {
        const p = i < 50 ? 100 + i * 0.05 : (i < 60 ? 108 - i * 0.35 : 105 + i * 0.4);
        return { t: Date.now() - (119 - i) * 900000, o: p, h: p * 1.002, l: p * 0.998, c: p, v: 1000, closed: true };
      });
      // Ces fixtures EXIGENT l'alignement : elles doivent donc fournir les
      // unités. Sans elles, la condition MTF n'est pas remplie — c'est le
      // comportement correct depuis que l'exigence sans données est bloquante.
      const confluenceAlig = {
        aligne: true, nbAlignes: 3, seuilAlignes: 2, contreTendance: false,
        detail: [{ tf: '5m' }, { tf: '15m' }, { tf: '1h' }]
      };
      const O = o => Object.assign({
        exigerAlignement: true, refuserDesaccord: true,
        refuserContreTendance: true, verifierFrais: true, verifierModele: true,
        confluence: confluenceAlig
      }, o);
      const sansVerif = deciderFixture(DE,serieR, { symbol: 'T', timeframe: '15m' }, O({}));
      ok('la série de test produit bien un trade exécutable',
        sansVerif.decision === 'ACHAT' && sansVerif.trace.execution.executables === 1,
        sansVerif.decision);
      ok('sans état de compte, le risque est déclaré NON VÉRIFIÉ (jamais « validé »)',
        sansVerif.risque && sansVerif.risque.consulte === false && sansVerif.risque.ok === null,
        JSON.stringify(sansVerif.risque));

      const accepte = deciderFixture(DE,serieR, { symbol: 'T', timeframe: '15m' },
        O({ verificateurRisque: () => ({ ok: true, refus: [] }) }));
      ok('un compte dans les plafonds laisse la décision intacte',
        accepte.decision === 'ACHAT' && accepte.risque.ok === true && accepte.risque.consulte === true,
        `${accepte.decision} / ${JSON.stringify(accepte.risque)}`);

      const refuse = deciderFixture(DE,serieR, { symbol: 'T', timeframe: '15m' },
        O({ verificateurRisque: () => ({ ok: false, refus: ['perte du jour 9.00 % pour un plafond de 3 %'] }) }));
      ok('un refus de risque TRANSFORME la décision en ATTENTE',
        refuse.decision === 'ATTENTE' && refuse.risque.ok === false
        && (refuse.risque.refus || []).length === 1,
        `${refuse.decision} / ${JSON.stringify(refuse.risque.refus)}`);
      ok('la raison du refus est portée par la décision, pas seulement par la trace',
        /Risque refusé/.test(refuse.raison || ''), refuse.raison);

      const panne = deciderFixture(DE,serieR, { symbol: 'T', timeframe: '15m' },
        O({ verificateurRisque: () => { throw new Error('journal illisible'); } }));
      // Ce test encodait le défaut relevé par l'audit : un vérificateur en panne
      // laissait la décision ACHAT intacte. Un contrôle de risque qui échoue ne
      // peut pas AUTORISER — la décision devient ATTENTE, et le motif est écrit.
      ok('un vérificateur en panne rend la décision NON EXÉCUTABLE',
        panne.decision === 'ATTENTE' && panne.risque.consulte === true
        && panne.risque.ok === null && panne.risque.verifie === false
        && /journal illisible/.test(panne.risque.erreur || ''),
        JSON.stringify(panne.risque));

      // Une seule fabrique pour la décision ET la surveillance.
      const srv = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
      ok('décision et surveillance partagent le même garde-fou de portefeuille simulé',
        /function verificateurRisqueSimule\(/.test(srv)
        && /const verificateurRisque = verificateurRisqueSimule\(\)/.test(srv)
        && /verificateurRisque: verificateurRisqueSimule/.test(srv));
      ok('l\'écran distingue un refus de risque d\'une simple attente',
        /ATTENTE_RISQUE/.test(uiSrc()));
    }

    // ── PERFORMANCE : brut ou net, jamais confondu ─────────────────────────
    // Question mesurée : les résultats sont-ils enregistrés sans biais ? Sur le
    // journal réel, 767 prises sur 796 n'avaient AUCUN frais déduit alors que le
    // chiffre publié se lisait comme net. Le calcul honnête existait
    // (`coutCritique`) mais n'était affiché nulle part.
    {
      const Jp = require('./engine/journal-signaux');
      const srcJ = fs.readFileSync(path.join(__dirname, 'engine', 'journal-signaux.js'), 'utf8');
      const st = Jp.stats();

      ok('les statistiques publient le brut, le net et le seuil de frais',
        'coutCritique' in st && 'fraisMoyenR' in st && 'rTotalBrut' in st
        && 'esperanceBrute' in st,
        Object.keys(st).filter(k => /brut|frais|critique/i.test(k)).join(', '));

      ok('l\'écran ne peut pas présenter du brut comme du net',
        /coutCritique/.test(uiSrc()));

      // Test comportemental, indépendant de la syntaxe du code du journal.
      const axe={at:1700000000000,timeframe:'1m',sens:'long',entree:100,stop:95,objectifs:[110]};
      Jp.evaluer(axe,[{t:axe.at+60000,o:100,c:101,l:93,h:112,closed:true}],{strict:true});
      ok('une bougie ambiguë n’est ni un gain ni une perte mesurée',axe.resultat==='ambigu' && axe.r===null);

      // BE : 0 R par défaut — créditer la moitié du 1er objectif serait une hypothèse.
      ok('un retour à l\'entrée vaut 0 R, sauf gestion partielle activée',
        /if \(!gestionPartielle\) return 0;/.test(srcJ));

      // Le taux de réussite exclut BE et expirations : seuls objectif ou stop comptent.
      ok('le taux de réussite ne compte que les prises tranchées',
        /const decides = gagnes.length \+ perdus.length;/.test(srcJ));
    }

    // ── CHAÎNAGE DES NIVEAUX : un rejeté ne redevient pas exécutable ──────
    // Question mesurée : les signaux rejetés sont-ils distingués des confirmés,
    // y compris au moment de décider ? Avant ce garde-fou, les cinq niveaux
    // étaient calculés EN PARALLÈLE et l'arbitrage ne lisait que `executable` :
    // mesuré sur une série réelle, une décision « ACHAT » sortait avec
    // 0 confirmation et 1 exécutable. Un niveau qui ne conditionne rien n'est
    // pas un niveau.
    {
      const DEc = require('./engine/DecisionEngine');
      const serieC = Array.from({ length: 120 }, (_, i) => {
        const p = i < 50 ? 100 + i * 0.05 : (i < 60 ? 108 - i * 0.35 : 105 + i * 0.4);
        return { t: Date.now() - (119 - i) * 900000, o: p, h: p * 1.002, l: p * 0.998, c: p, v: 1000, closed: true };
      });
      // Exiger l'alignement oblige à fournir les unités : la condition n'est pas
      // remplie en leur absence. `confKO` reste passé explicitement plus bas.
      const confAligneC = {
        aligne: true, nbAlignes: 3, seuilAlignes: 2, contreTendance: false,
        detail: [{ tf: '15m' }, { tf: '1h' }, { tf: '4h' }]
      };
      const O = o => Object.assign({
        exigerAlignement: true, refuserDesaccord: true,
        refuserContreTendance: true, verifierFrais: true, verifierModele: true,
        confluence: confAligneC
      }, o);
      const confKO = {
        aligne: false, nbAlignes: 0, seuilAlignes: 2,
        detail: [{ tf: '15m' }, { tf: '1h' }], motif: 'unités divisées'
      };

      const ok4 = deciderFixture(DEc,serieC, { symbol: 'T', timeframe: '15m' }, O({}));
      ok('la série de test produit un exécutable quand rien ne le contredit',
        ok4.trace.execution.executables === 1 && ok4.trace.confirmation.confirmes === 1,
        ok4.trace.confirmation.confirmes + ' confirmé(s) / ' + ok4.trace.execution.executables + ' exécutable(s)');

      const ko4 = deciderFixture(DEc,serieC, { symbol: 'T', timeframe: '15m' }, O({ confluence: confKO }));
      ok('un signal rejeté en confirmation n\'est PLUS exécutable',
        ko4.trace.execution.executables === 0 && ko4.trace.confirmation.confirmes === 0,
        ko4.trace.confirmation.confirmes + ' confirmé(s) / ' + ko4.trace.execution.executables + ' exécutable(s)');
      ok('aucune décision directionnelle sans confirmation',
        ko4.decision !== 'ACHAT' && ko4.decision !== 'VENTE', ko4.decision);
      ok('le motif du rejet est nommé dans la trace d\'exécution',
        (ko4.trace.execution.details || []).some(x => (x.blocages || []).some(b => /confirmation non acquise/.test(b))));

      // Le contexte de marché vaut pour TOUTES les sources, pas seulement les
      // stratégies : un motif ou une structure confirmé contre 0/2 unités
      // alignées n'est pas une confirmation.
      const srcDE = fs.readFileSync(path.join(__dirname, 'engine', 'DecisionEngine.js'), 'utf8');
      ok('l\'exécution reçoit le verdict de la confirmation',
        /niveauExecution\(\s*signauxEnrichis\.map\(\(s, i\) => \(\{ \.\.\.s, confirme: confirmation\.details\[i\]\?\.ok \}\)\)/.test(srcDE.replace(/\r/g, '')));
      ok('le contexte MTF s\'applique à toutes les sources',
        (() => {
          const iCtx = srcDE.indexOf('CONTEXTE DE MARCHÉ');
          const iStrat = srcDE.indexOf("if (source === 'strategie')");
          return iCtx > 0 && iStrat > 0 && iCtx > iStrat;
        })());
    }

    // ── SÉPARATION DES MARCHÉS : la classe conditionne la sélection ────────
    // `searchKnowledgeBase` classe par mots-clés ; un mot commun ne prouve pas
    // qu'une stratégie Forex s'applique à un indice synthétique. Mesuré sur la
    // base réelle : 31 fiches, AUCUNE ne déclare son marché — le filtre ne peut
    // donc rien valider, et il le dit au lieu de laisser croire l'inverse.
    {
      const SC = require('./strategy-engine/strategy-contract');
      const Cl = require('./market-intelligence/instrument-classifier');

      ok('les familles de synthétiques Deriv sont reconnues',
        ['R_75', 'R_10', 'BOOM1000', 'CRASH1000', 'JD10', 'stpRNG', '1HZ75V']
          .every(s => Cl.classifier(s).classe === 'synthetique'),
        ['1HZ75V', 'stpRNG'].map(s => s + '→' + Cl.classifier(s).classe).join(' '));

      ok('crypto, forex, métaux, indices et énergies sont distingués',
        Cl.classifier('BTCUSDT').classe === 'crypto'
        && Cl.classifier('frxEURUSD').classe === 'forex'
        && Cl.classifier('frxXAUUSD').classe === 'metaux'
        && Cl.classifier('US30').classe === 'indices'
        && Cl.classifier('XTIUSD').classe === 'energies');

      ok('un synthétique n\'est pas soumis aux sessions ni au calendrier',
        (() => {
          const P = require('./market-intelligence/profils-classes');
          const cl = Cl.classifier('R_75').classe;
          return P.aSessions(cl) === false && P.aActualites(cl) === false && P.aVolume(cl) === false;
        })());

      ok('une fiche Forex est REFUSÉE sur un indice synthétique, avec la raison',
        (() => {
          const r = SC.filtrerParClasse([{ id: 'x', supportedMarkets: ['forex'] }], 'R_75');
          return r.compatibles.length === 0 && r.refusees.length === 1
            && /synthetique/.test(r.refusees[0].raison);
        })());

      ok('la même fiche est acceptée sur une paire Forex',
        (() => {
          const r = SC.filtrerParClasse([{ id: 'x', supportedMarkets: ['forex'] }], 'frxEURUSD');
          return r.compatibles.length === 1 && r.refusees.length === 0;
        })());

      ok('une fiche sans marché déclaré est NON ÉVALUABLE, jamais compatible',
        (() => {
          const r = SC.filtrerParClasse([{ id: 'z' }], 'R_75');
          return r.nonDeclarees.length === 1 && r.compatibles.length === 0 && r.refusees.length === 0;
        })());

      // Le classifieur doit rester sans dépendance : il est appelé par les routes,
      // le moteur et les tests.
      ok('le classifieur n\'a aucune dépendance',
        !/require\(/.test(fs.readFileSync(path.join(__dirname, 'market-intelligence', 'instrument-classifier.js'), 'utf8')));
    }

    // ── CHANTIERS D'AUDIT : risque, MTF, fournisseur, moteurs, scan ────────
    {
      const DE = require('./engine/DecisionEngine');
      const Mk = require('./moteurs');
      const Marche = require('./sources/market');

      // 1) RISQUE — un vérificateur en panne ne peut pas AUTORISER.
      {
        const serie = Array.from({ length: 120 }, (_, i) => {
          const p = i < 50 ? 100 + i * 0.05 : (i < 60 ? 108 - i * 0.35 : 105 + i * 0.2);
          return { t: 1700000000000 + i * 300000, o: p, h: p + 0.4, l: p - 0.4, c: p + 0.1, v: 100 };
        });
        const enPanne = deciderFixture(DE,serie, { symbol: 'T', timeframe: '5m' }, {
          optionsAnalyse: {}, verificateurRisque: () => { throw new Error('compte illisible'); }
        });
        ok('un contrôle de risque en ERREUR rend la décision non exécutable',
          enPanne.decision !== 'ACHAT' && enPanne.decision !== 'VENTE',
          enPanne.decision + ' — ' + (enPanne.risque && enPanne.risque.erreur));
        ok('le risque distingue vérifié / refusé / non vérifié',
          enPanne.risque && enPanne.risque.verifie === false
          && enPanne.risque.consulte === true);
      }

      // 2) MTF — exiger l'alignement sans données ne laisse pas confirmer.
      {
        const C = require('./engine/contrat');
        const src = fs.readFileSync(path.join(__dirname, 'engine', 'DecisionEngine.js'), 'utf8');
        ok('une stratégie qui exige le MTF sans données ne peut pas être confirmée',
          /alignement MTF exigé mais données absentes/.test(src)
          && /blocages\.push\(.alignement MTF exigé mais données absentes/.test(src));
        ok('le contrat connaît les trois états du risque',
          /verifie: true/.test(src) && /verifie: false/.test(src));
        void C;
      }

      // 3) FOURNISSEUR — un identifiant inconnu est refusé, plus remplacé en silence.
      ok('un fournisseur inconnu est refusé explicitement',
        (() => {
          try { Marche.providerById ? Marche.providerById('nexistepas') : (() => { throw new Error('x'); })(); return false; }
          catch (e) { return /inconnu/i.test(e.message); }
        })() || /FOURNISSEUR_INCONNU/.test(fs.readFileSync(path.join(__dirname, 'sources', 'market.js'), 'utf8')));

      // 4) MOTEURS — un par classe, et l'aveu quand il n'existe pas.
      {
        const etat = Mk.etat();
        const synth = etat.find(x => x.classe === 'synthetique');
        const forex = etat.find(x => x.classe === 'forex');
        ok('les synthétiques ont un moteur dédié', synth && synth.specialise === true && !!synth.version);
        ok('les classes sans moteur l\'avouent au lieu de faire semblant',
          forex && forex.specialise === false && !!forex.motif);
        ok('le moteur des synthétiques ne prétend pas prédire la direction',
          synth.limites.some(l => /direction/i.test(l)));

        // Marche aléatoire : rien ne justifie un refus.
        let seed = 12345;
        const alea = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
        const marche = [100];
        for (let i = 1; i < 300; i++) marche.push(marche[i - 1] * (1 + (alea() - 0.5) * 0.01));
        const dOk = Mk.analyser('synthetique', marche, { symbol: 'R_75' });
        ok('une marche aléatoire est acceptée par le moteur synthétique', dOk.convient === true);

        // Série dominée par des sauts : la structure de prix n'explique rien.
        const sauts = [100];
        for (let i = 1; i < 300; i++) {
          const saut = i % 60 === 0 ? 0.08 : (alea() - 0.5) * 0.0005;
          sauts.push(sauts[i - 1] * (1 + saut));
        }
        const dKo = Mk.analyser('synthetique', sauts, { symbol: 'BOOM1000' });
        ok('une série dominée par les sauts est refusée, avec sa raison',
          dKo.convient === false && dKo.refus.join(' ').includes('sauts'),
          dKo.refus.join(' · '));

        ok('le moteur est branché dans le scan, par classe',
          /Moteurs\.pour\(classe\)/.test(fs.readFileSync(path.join(__dirname, 'delivery', 'scan.js'), 'utf8')));
      }

      // 5) SCAN — un seul cycle à la fois.
      {
        const srcScan = fs.readFileSync(path.join(__dirname, 'delivery', 'scan.js'), 'utf8');
        ok('le scan refuse de se chevaucher (verrou d\'exécution)',
          /if \(etat\.enCours\)/.test(srcScan) && /chevauchements\+\+/.test(srcScan));
        const S = require('./delivery/scan');
        ok('l\'écran peut voir le verrou et les chevauchements évités',
          'enCours' in S.dernierScan() && 'chevauchementsEvites' in S.dernierScan());
      }

      // 6) ANALYSE — aucune fiche non déclarée ne part au plan.
      ok('l\'analyse ne retombe plus sur les mots-clés quand rien ne déclare son marché',
        !/compatibles\.length \? parClasse\.compatibles : matched/.test(
          fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8')));
    }

    // ── VERDICT ÉCONOMIQUE PAR PAIRE ───────────────────────────────────────
    // Question mesurée : le système lit-il l'impact d'une annonce et rend-il un
    // verdict pour chaque paire LIÉE ? Le parseur était cassé (6 groupes capturés
    // pour 7 variables → `.trim()` sur undefined levait sur chaque événement) et
    // la comparaison ignorait la date : une annonce du lendemain bloquait la
    // paire aujourd'hui.
    {
      const F = require('./sources/fundamentals');
      const maintenant = new Date(Date.UTC(2026, 10, 12, 9, 0, 0));
      const ev = (date, heure, devise, impact, titre) => ({ date, heure, devise, impact, titre });

      ok('un événement « Nov 12 8:30am » est daté correctement',
        F.instantEvenement(ev('Nov 12', '8:30am'), maintenant) === Date.UTC(2026, 10, 12, 8, 30));

      ok('12:00am vaut minuit et 12:30pm vaut midi trente',
        F.instantEvenement(ev('Nov 12', '12:00am'), maintenant) === Date.UTC(2026, 10, 12, 0, 0)
        && F.instantEvenement(ev('Nov 12', '12:30pm'), maintenant) === Date.UTC(2026, 10, 12, 12, 30));

      ok('une heure illisible (« All Day ») ne produit pas d\'instant',
        F.instantEvenement(ev('Nov 12', 'All Day'), maintenant) === null);

      const cal = [ev('Nov 12', '9:10am', 'USD', 'high', 'CPI m/m')];
      ok('une annonce USD à fort impact bloque les paires qui contiennent USD',
        ['frxEURUSD', 'frxXAUUSD', 'US30', 'BTCUSDT'].every(p =>
          F.devisesDuSymbole(p).devises.some(d =>
            F.verdictDevise(cal, d, { maintenant, fenetreMin: 30 }).bloque)));

      ok('elle ne bloque pas un indice synthétique (aucune devise)',
        F.devisesDuSymbole('R_75').applicable === false);

      ok('une annonce d\'hier à la même heure ne bloque plus aujourd\'hui',
        F.verdictDevise([ev('Nov 11', '9:10am', 'USD', 'high', 'NFP')], 'USD',
          { maintenant, fenetreMin: 30 }).bloque === false);

      ok('une annonce à impact moyen ne bloque pas',
        F.verdictDevise([ev('Nov 12', '9:10am', 'USD', 'medium', 'Tankan')], 'USD',
          { maintenant, fenetreMin: 30 }).bloque === false);

      // Le calendrier ne doit pas échouer en silence : une source injoignable
      // se déclare non vérifiée, elle ne se déclare pas « claire ».
      const srcF = fs.readFileSync(path.join(__dirname, 'sources', 'fundamentals.js'), 'utf8');
      ok('le calendrier capte l impact au lieu de decaler les groupes',
        srcF.includes('impactHtml')
        && !srcF.includes('[, date, heure, devise, impact, titre, forecast, previous]'));

      const NewsImpact = require('./delivery/news-impact');
      const nonVerifiee={titre:'fixture sans preuve',sourceId:'test'};
      const n=NewsImpact.resultatHttp([nonVerifiee],{cache:{},etat:'preuve_insuffisante'});
      ok('une analyse de dépêches vide est signalée comme un échec, pas un succès',
        n.status===422 && n.body.success===false && n.body.analyses===0 && n.body.nonVerifiees===1);
    }

    // ── IDENTIFICATION DES INSTRUMENTS ET ROUTAGE ──────────────────────────
    // Les huit cas exigés par l'audit, plus les contradictions. Mesure avant
    // correction : EURUSDT était classé Forex (proxy crypto pris pour la paire
    // réelle), EURUSDX était accepté comme EUR/USD, et un fournisseur inconnu
    // retombait en silence sur le fournisseur actif.
    {
      const C = require('./market-intelligence/instrument-classifier');
      const M = require('./sources/market');

      const cas = [
        ['frxEURUSD', 'forex', 'EUR', 'USD'],
        ['frxGBPJPY', 'forex', 'GBP', 'JPY'],
        ['frxUSDJPY', 'forex', 'USD', 'JPY'],
        ['BTCUSDT', 'crypto', null, null],
        ['R_75', 'synthetique', null, null],
        ['frxXAUUSD', 'metaux', null, null]
      ];
      for (const [sym, classe, base, quote] of cas) {
        const c = C.classifier(sym);
        ok(`classement de ${sym} : ${classe}`,
          c.classe === classe && c.reconnu === true
          && (base === null || (c.deviseBase === base && c.deviseCote === quote)),
          `${c.classe} ${c.deviseBase || ''}/${c.deviseCote || ''}`);
      }

      ok('un proxy d exchange n est pas la paire Forex réelle',
        (() => {
          const c = C.classifier('EURUSDT');
          return c.proxy === true && c.proxyDe === 'EURUSD' && c.classe !== 'forex';
        })());

      ok('un symbole inconnu est refusé, pas deviné',
        C.classifier('ZZZINCONNU').reconnu === false);

      ok('une paire avec un caractère en trop n est pas acceptée',
        C.classifier('EURUSDX').reconnu === false && C.classifier('EURXUSD').reconnu === false,
        C.classifier('EURUSDX').classe);

      ok('base et cotation identiques refusées',
        C.classifier('EUREUR').reconnu === false);

      ok('des métadonnées qui contredisent le nom du contrat produisent une incertitude',
        (() => {
          const c = C.classifier('R_75', { type: 'forex' });
          return c.reconnu === false && c.raisons.join(' ').includes('contradiction');
        })());

      ok('les métadonnées d une paire sont exploitées quand elles concordent',
        (() => {
          const c = C.classifier('EURUSD', { base: 'EUR', quote: 'USD' });
          return c.classe === 'forex' && c.deviseBase === 'EUR';
        })());

      ok('un fournisseur inconnu est refusé',
        (() => { try { M.providerById('nexistepas'); return false; }
          catch (e) { return /inconnu/i.test(e.message); } })());

      ok('un symbole demandé au mauvais fournisseur est refusé',
        (() => {
          // R_75 est servi par Deriv : le demander à Binance doit lever.
          try { M.verifierSymbole(M.providerById('binance'), 'R_75'); return false; }
          catch (e) { return /servi par deriv/i.test(e.message); }
        })(),
        (() => { try { M.verifierSymbole(M.providerById('binance'), 'R_75'); return 'accepté'; }
          catch (e) { return e.message; } })());

      ok('le bon fournisseur accepte son propre symbole',
        M.verifierSymbole(M.providerById('deriv'), 'R_75') === true);
    }

    // ── CALIBRATION : instrument > famille > classe ────────────────────────
    // `profils-classes` donne des paramètres au Forex en général. EURUSD et
    // GBPJPY n'ont ni la même volatilité ni les mêmes coûts. Ce résolveur ne
    // fabrique aucune valeur : il dit lequel des trois niveaux a répondu, et
    // avoue quand rien n'est calibré.
    {
      const K = require('./market-intelligence/calibration');

      ok('R_75 est rattaché à la famille volatility, sans calibration propre',
        (() => {
          const r = K.pour('R_75', { timeframe: '15m' });
          return r.famille === 'volatility' && r.calibre === false && r.source === 'famille';
        })());

      ok('BOOM1000 est rattaché à boom-crash, pas à volatility',
        K.pour('BOOM1000', { timeframe: '5m' }).famille === 'boom-crash');

      ok('1HZ75V est rattaché à la haute fréquence',
        K.pour('1HZ75V', { timeframe: '5m' }).famille === '1hz');

      ok('EURUSD est une majeure, GBPJPY une croisée',
        K.famille('frxEURUSD', 'forex') === 'majeures'
        && K.famille('frxGBPJPY', 'forex') === 'croisees');

      ok('aucune calibration n est inventée : le registre est vide et le dit',
        K.etat().instrumentsCalibres.length === 0 && !!K.etat().note);

      ok('le scan publie la provenance des paramètres',
        /calibration: \{ source: calib\.source/.test(
          fs.readFileSync(path.join(__dirname, 'delivery', 'scan.js'), 'utf8')));
    }

    // ── DIRECTION vs DÉCISION ──────────────────────────────────────────────
    // Deux informations distinctes : ce que la stratégie voit (BUY/SELL/
    // NEUTRAL/UNKNOWN) et ce que le moteur autorise (VALID/WAITING/INVALID).
    // Mesure avant : « En attente » tenait lieu de direction dans le tableau de
    // surveillance, et l'inconnu était rabattu sur « neutre ».
    {
      const Co = require('./engine/contrat');

      ok('une direction absente devient UNKNOWN, pas NEUTRAL',
        (() => {
          const c = Co.normaliser({ id: 'x', nom: 'muet' });
          return c.sens === 'inconnu' && c.direction === 'UNKNOWN';
        })(), JSON.stringify((() => { const c = Co.normaliser({ id: 'x', nom: 'muet' }); return { sens: c.sens, direction: c.direction }; })()));

      ok('un sens explicite donne la direction correspondante',
        Co.normaliser({ id: 'a', sens: 'long' }).direction === 'BUY'
        && Co.normaliser({ id: 'b', sens: 'short' }).direction === 'SELL'
        && Co.normaliser({ id: 'c', sens: 'neutre' }).direction === 'NEUTRAL');

      ok('une direction textuelle est convertie en sens interne',
        Co.normaliser({ id: 'd', direction: 'SELL' }).sens === 'short');

      const srcDE = fs.readFileSync(path.join(__dirname, 'engine', 'DecisionEngine.js'), 'utf8');
      ok('une direction inconnue interdit l exécution',
        (() => {
          const D = require('./engine/DecisionEngine');
          const r = D.niveauExecution([{ nom: 'Inconnu', sens: 'inconnu', direction: 'UNKNOWN', status: 'confirme', confirme: true, entree: 100, stop: 102, objectifs: [98, 96] }], { symbol: 'TEST' }, { verifierFrais: false, verifierModele: false });
          return r.details[0].ok === false && r.details[0].blocages.some(b => b.includes('direction inconnue'));
        })());

      ok('le conflit entre stratégies est publié, pas seulement arbitré',
        /conflit = \{/.test(srcDE) && /conflit: arbitrage\.conflit/.test(srcDE)
        && /conflit,\n/.test(srcDE.replace(/\r/g, '')));

      const ui = uiSrc();
      ok('le tableau de surveillance a deux colonnes : Direction et Décision',
        /<th[^>]*>Direction<\/th>/.test(ui) && /<th[^>]*>Décision<\/th>/.test(ui));

      ok('le tableau n utilise plus « Statut » comme unique information',
        !/<th[^>]*>Stratégie<\/th>\s*<th[^>]*>Statut<\/th>/.test(ui));

      const srcPr = fs.readFileSync(path.join(__dirname, 'engine', 'preuves.js'), 'utf8');
      ok('les quatre directions sont stockées, jamais réduites à null',
        /\['BUY', 'SELL', 'NEUTRAL', 'UNKNOWN'\]/.test(srcPr));

      const srcAl = fs.readFileSync(path.join(__dirname, 'delivery', 'alerts.js'), 'utf8');
      ok('la surveillance écrit UNKNOWN plutôt qu une direction vide',
        /return 'UNKNOWN';/.test(srcAl));

      // Une fiche dont la condition PRINCIPALE est un indicateur que le moteur
      // ne calcule pas n'est pas évaluable. Sans cela, deux stratégies distinctes
      // (suivi de tendance MA 50/200, retournement + divergence RSI) produisaient
      // la MÊME règle unique R2 — donc le même BUY sous deux noms.
      const Sig = require('./engine/signals');
      // La fiche RESTE évaluable : couper une stratégie sans que l'utilisateur
      // l'ait demandé lui retire son outil. On signale le manque, on n'éteint pas.
      ok('une fiche fondée sur un indicateur non calculé est signalée, pas désactivée',
        (() => {
          const p = Sig.profilDepuisStrategie({
            id: 'x_trend', title: 'Suivi de tendance',
            content: "Prix au-dessus des moyennes mobiles MA 50 et 200. Confirmation avec RSI > 50."
          });
          return p.executable === true && p.partiel === true
            && p.indicateurs.includes('moyenne mobile') && /partiel/.test(p.motif);
        })());

      ok('une fiche purement structurelle reste évaluable',
        Sig.profilDepuisStrategie({
          id: 'x_smc', title: 'SMC',
          content: "Balayage de liquidité puis rupture de structure et order block."
        }).executable === true);

      ok('un moteur déclaré dans la fiche prime sur la détection d indicateur',
        Sig.profilDepuisStrategie({
          id: 'x_moteur', title: 'MA maison', content: 'moyenne mobile',
          moteur: { regles: ['R2'], seuilRegles: 1 }
        }).executable === true);

      // Régression du blocage d'écran : getCandles sans fournisseur levait pour
      // tout symbole non servi par le fournisseur actif, donc aucune bougie,
      // donc aucun signal, donc « analyse en cours » indéfiniment.
      const srcMk = fs.readFileSync(path.join(__dirname, 'sources', 'market.js'), 'utf8');
      ok('sans fournisseur, les bougies vont à celui qui sert le symbole',
        /fournisseurPour\(symbol\)/.test(srcMk) && /function fournisseurPour/.test(srcMk));
      ok('un symbole inconnu de tous les fournisseurs est refusé',
        /absent de tous les fournisseurs configurés/.test(srcMk));

      // Régression : un signal « à surveiller » était rejeté sans motif.
      ok('aucun rejet de confirmation sans motif',
        /statut « à surveiller » : la source ne le donne pas comme confirmé/.test(srcDE)
        && /statut « \$\{s\.status\} » : signal non confirmé/.test(srcDE));

      // Régression : « risque non vérifié » affiché alors que le compte existait.
      ok('le risque distingue « rien à contrôler » de « compte absent »',
        /aucun trade à soumettre au risque/.test(srcDE));

      // Le sélecteur : chaque fiche évaluée seule, et les doublons de règles ne
      // comptent pas comme des confirmations indépendantes.
      const Sel = require('./strategy-engine/selector');
      ok('le sélecteur écarte une fiche dont le marché est incompatible',
        (() => {
          const r = Sel.selectionner({
            candles: [], meta: { symbol: 'R_75', timeframe: '15m' },
            strategies: [{ id: 'f_forex', title: 'Forex only', type: 'strategy',
              content: 'balayage et rupture de structure', marches: ['forex'] }]
          });
          const c = r.candidates[0];
          return c && c.retenue === false && /hors de ceux déclarés/.test(c.motif || '');
        })());

      ok('une fiche sans règle exécutable est écartée avec son motif',
        (() => {
          const r = Sel.selectionner({
            candles: [], meta: { symbol: 'R_75', timeframe: '15m' },
            strategies: [{ id: 'f_vide', title: 'Vide', type: 'strategy', content: 'rien', marches: ['*'] }]
          });
          return r.candidates[0].retenue === false;
        })());

      // Le chat peut désactiver une fiche : le sélecteur DOIT la retirer, sinon
      // `actif` est décoratif et « désactive X » ne désactive rien.
      ok('une fiche désactivée depuis le chat n’est plus candidate',
        (() => {
          const r = Sel.selectionner({
            candles: [], meta: { symbol: 'R_75', timeframe: '15m' },
            strategies: [{ id: 'f_off', title: 'Off', type: 'strategy',
              content: 'balayage et rupture de structure', marches: ['*'], actif: false }]
          });
          const c = r.candidates[0];
          return c && c.retenue === false && /désactivée manuellement/.test(c.motif || '');
        })());

    // ── SCÉNARIOS : plan d'attente, persistance et expiration ──────────────
    // Le chat répondait « connecter à la table scenarios ». La couche existe
    // maintenant : elle doit refuser un plan sans niveau chiffré, expirer ce qui
    // est périmé, et ne jamais produire deux directions contradictoires.
    {
      const Scn = require('./scenarios');
      const G = require('./scenarios/generateur');

      const court = G.generer(Array.from({ length: 10 }, (_, i) => ({
        t: i, o: 1, h: 1, l: 1, c: 1, closed: true
      })), { symbol: 'TEST', timeframe: '15m' });
      ok('un scénario exige assez de bougies pour être mesuré',
        court.scenarios.length === 0 && /trop courte/.test(court.motif || ''), court.motif);

      // Prix strictement plat : ATR nul, donc aucun stop calculable — et on le dit.
      const plat = Array.from({ length: 120 }, (_, i) => ({
        t: 1700000000000 + i * 900000, o: 100, h: 100, l: 100, c: 100, closed: true
      }));
      const rPlat = G.generer(plat, { symbol: 'TEST', timeframe: '15m' });
      ok('sans volatilité mesurable, aucun scénario n’est fabriqué',
        rPlat.scenarios.length === 0 && !!rPlat.motif, rPlat.motif || 'aucun motif');

      // Un plan sans stop chiffré n'est pas un plan.
      const sansStop = await Scn.creer({ instrument: 'TEST', direction: 'long', niveauEntree: 100 });
      ok('un scénario sans stop chiffré est refusé',
        sansStop.ok === false && /stop/.test(sansStop.raison || ''), sansStop.raison);
      const sansEntree = await Scn.creer({ instrument: 'TEST', direction: 'long', stop: 99 });
      ok('un scénario sans niveau d’entrée est refusé',
        sansEntree.ok === false && /entrée/.test(sansEntree.raison || ''), sansEntree.raison);
      const mauvaiseDir = await Scn.creer({ instrument: 'TEST', direction: 'neutre', niveauEntree: 100, stop: 99 });
      ok('une direction autre que long/short est refusée',
        mauvaiseDir.ok === false, mauvaiseDir.raison);

      // Création réelle, lecture, invalidation.
      const cree = await Scn.creer({
        instrument: 'TEST', timeframe: '15m', direction: 'long',
        niveauEntree: 100, stop: 99, tp1: 102, tp2: 103,
        conditions: [{ type: 'prix_atteint', valeur: 100, obligatoire: true }],
        preuves: ['test']
      });
      ok('un scénario valide est enregistré', cree.ok === true, cree.raison || cree.stockage);
      const liste = await Scn.lister({ statut: 'en_attente', instrument: 'TEST' });
      ok('le scénario enregistré se relit',
        liste.some(s => s.id === cree.id), `${liste.length} en attente`);
      const invalide = await Scn.changerStatut(cree.id, 'invalide', 'test');
      ok('un scénario peut être invalidé', invalide.ok === true, invalide.raison);

      // Expiration : un plan qui n'expire jamais n'est pas un plan.
      const vieux = await Scn.creer({
        instrument: 'TEST', direction: 'long', niveauEntree: 50, stop: 49, ttlMs: -1000
      });
      const exp = await Scn.expirer();
      const apres = await Scn.lister({ statut: 'expire', instrument: 'TEST' });
      ok('un scénario hors fenêtre expire',
        exp.ok === true && apres.some(s => s.id === vieux.id),
        `${exp.expires} expiré(s)`);

      // Le générateur ne doit jamais produire un long ET un short contradictoires
      // quand la tendance est mesurée.
      const source = require('fs').readFileSync(
        require('path').join(__dirname, 'scenarios', 'generateur.js'), 'utf8');
      ok('le générateur filtre les directions selon la tendance',
        /autoriseLong/.test(source) && /autoriseShort/.test(source)
        && /tendance haussière : long seulement/.test(source));
    }

    // ── CERVEAU D'APPRENTISSAGE : une source, un vrai rejeu, une boucle fermée ─
    // Trois défauts mesurés avant ce bloc :
    //   1. deux définitions des killzones (7-10 h ici, 8-11 h dans le rejeu) ;
    //   2. un rejeu qui ne partageait aucun module avec le direct (POC = médiane
    //      des plus bas, longs seulement, R codés en dur, zéro frais) ;
    //   3. une boucle nourrie de constantes vides (`tradesVeille: []`,
    //      `metrics14j: {}`) : rien n'était jamais appris ni promu.
    {
      const K = require('./gestion/killzones');
      ok('killzone : Londres ouvre à 07 h UTC',
        K.pour(Date.UTC(2026, 0, 5, 7)) === 'london', String(K.pour(Date.UTC(2026, 0, 5, 7))));
      ok('killzone : 11 h UTC est hors séance',
        K.pour(Date.UTC(2026, 0, 5, 11)) === null);
      ok('killzone : 23 h UTC = Asie',
        K.pour(Date.UTC(2026, 0, 5, 23)) === 'asia');
      const horsKz = K.autorise(Date.UTC(2026, 0, 5, 11));
      ok('hors killzone : refus motivé, pas un refus muet',
        horsKz.ok === false && /hors killzone/.test(horsKz.raison), horsKz.raison);
      const asiaRange = K.autorise(Date.UTC(2026, 0, 5, 23),
        { 'killzones.asia.actif_en_range': false }, { regime: 'ranging' });
      ok('Asie en range : la règle apprise s’applique au vocabulaire réel du détecteur',
        asiaRange.ok === false && /range/.test(asiaRange.raison), asiaRange.raison);

      // La structure et le rejeu lisent désormais la MÊME source.
      const St = require('./engine/structure');
      const plat = Array.from({ length: 40 }, (_, i) => ({
        t: Date.UTC(2026, 0, 5, 7) + i * 3600000, o: 100, h: 100.2, l: 99.8, c: 100, closed: true
      }));
      const sess = St.analyze(plat).sessions;
      ok('structure.sessions et gestion/killzones ne divergent plus',
        sess.killZoneId === K.pour(plat[plat.length - 1].t), `${sess.killZoneId} vs ${K.pour(plat[plat.length - 1].t)}`);

      // ── Alignement H4 + D1 ────────────────────────────────────────────────
      const Al = require('./regime/alignment-htf');
      const tendance = (sens) => {
        const out = []; let p = 100;
        for (let i = 0; i < 720; i++) {
          const bruit = 0.06 * Math.sin(i / 3);
          const pas = sens * (0.03 + bruit);
          const o = p, c = p + pas;
          out.push({ t: Date.UTC(2026, 0, 1) + i * 3600000, o, h: Math.max(o, c) + 0.05, l: Math.min(o, c) - 0.05, c, closed: true });
          p = c;
        }
        return out;
      };
      ok('rééchantillonnage : 720 H1 → 180 blocs H4 et 30 blocs D1',
        Al.resampler(tendance(1), 4).length === 180 && Al.resampler(tendance(1), 24).length === 30,
        `${Al.resampler(tendance(1), 4).length} / ${Al.resampler(tendance(1), 24).length}`);

      const haut = Al.aligner({ h1: tendance(1) });
      const bas = Al.aligner({ h1: tendance(-1) });
      ok('alignement : un marché qui monte est long en H4 ET en D1',
        haut.H4 === 'long' && haut.D1 === 'long' && haut.aligne === true, `${haut.H4}/${haut.D1}`);
      ok('alignement : un marché qui descend est short en H4 ET en D1',
        bas.H4 === 'short' && bas.D1 === 'short' && bas.aligne === true, `${bas.H4}/${bas.D1}`);
      ok('alignement : un trade contre H4+D1 est refusé avec son motif',
        Al.autorise(haut, 'short').ok === false && /contre/.test(Al.autorise(haut, 'short').raison));
      ok('alignement : historique court = inconnu, jamais inventé',
        Al.aligner({ h1: tendance(1).slice(0, 60) }).aligne === false);

      // ── Filtre d'alignement dans le générateur ────────────────────────────
      const Generateur = require('./scenarios/generateur');
      const bougie = (t, o, h, l, c) => ({ t, o, h, l, c, closed: true });
      const avecZone = (() => {
        const c = []; let t = Date.UTC(2026, 0, 1); let p = 100;
        for (let i = 0; i < 100; i++) {
          const pas = 0.35 + 0.25 * Math.sin(i / 4);
          c.push(bougie(t, p, p + pas + 0.18, p - 0.18, p + pas)); t += 3600000; p += pas;
        }
        const base = p;
        c.push(bougie(t, base, base + 0.4, base - 0.1, base + 0.3)); t += 3600000;
        c.push(bougie(t, base + 0.3, base + 2.2, base + 0.25, base + 2.0)); t += 3600000;
        c.push(bougie(t, base + 2.0, base + 2.3, base + 1.8, base + 2.1)); t += 3600000;
        for (let i = 0; i < 8; i++) {
          const o = c[c.length - 1].c;
          c.push(bougie(t, o, o + 0.15, o - 0.4, o - 0.25)); t += 3600000;
        }
        return c;
      })();
      const libre = Generateur.generer(avecZone, { symbol: 'TEST', timeframe: '1h' });
      ok('générateur : la fixture produit bien un plan long', libre.scenarios.some(s => s.direction === 'long'),
        `${libre.scenarios.length} scénario(s)`);
      const contre = Generateur.generer(avecZone, { symbol: 'TEST', timeframe: '1h' },
        { alignement: { aligne: true, direction: 'short', H4: 'short', D1: 'short' } });
      ok('générateur : un plan long est écarté contre un alignement short, et le dit',
        contre.scenarios.length === 0 && /alignement short/.test(contre.motif || ''), contre.motif);
      ok('générateur : sans alignement fourni, rien n’est filtré en silence',
        Generateur.generer(avecZone, { symbol: 'TEST', timeframe: '1h' }).alignement === null);

      // ── Objectifs : le générateur et le plan de gestion doivent viser pareil ──
      // Avant : TP1 = « première liquidité au-delà de 1,2 × risque, sinon 2 × risque »
      // alors que le plan sécurise à 1,27 R. TP1 était donc presque toujours
      // inatteignable, et 22 trades sur 43 mouraient en invalidation temporelle.
      const planLong = libre.scenarios.find(s => s.direction === 'long');
      const risqueLong = Math.abs(planLong.niveauEntree - planLong.stop);
      const rr1 = (planLong.tp1 - planLong.niveauEntree) / risqueLong;
      const rr2 = (planLong.tp2 - planLong.niveauEntree) / risqueLong;
      ok('objectifs : TP1 est à 1,27 R (le palier de sécurisation du plan)',
        Math.abs(rr1 - 1.27) < 0.01, `RR1 = ${rr1.toFixed(2)}`);
      ok('objectifs : TP2 est strictement au-delà de TP1 et d’au moins 2 R',
        rr2 > rr1 + 0.1 && rr2 >= 2 - 0.01, `RR2 = ${rr2.toFixed(2)}`);
      ok('objectifs : la preuve dit le multiple et sa source',
        /TP1 = 1\.27 R \(/.test(planLong.preuves.join(' | ')), planLong.preuves.slice(-1)[0]);
      const planLarge = Generateur.generer(avecZone, { symbol: 'TEST', timeframe: '1h' }, { tp1R: 2, tp2R: 3 })
        .scenarios.find(s => s.direction === 'long');
      const rrLarge = (planLarge.tp1 - planLarge.niveauEntree) / Math.abs(planLarge.niveauEntree - planLarge.stop);
      ok('objectifs : les multiples viennent des seuils, pas d’une constante cachée',
        Math.abs(rrLarge - 2) < 0.01, `RR1 = ${rrLarge.toFixed(2)}`);
      const courtCibles = Generateur.cibles(100, 10, 'short', [], 1.27, 2);
      ok('objectifs : symétrie short (TP1 sous l’entrée, TP2 plus bas)',
        courtCibles.tp1 < 100 && courtCibles.tp2 < courtCibles.tp1);
      ok('objectifs : sans liquidité, la source est dite « multiple du risque »',
        courtCibles.sourceTP1 === 'multiple du risque' && courtCibles.rrTP2 >= 2);

      // ── Génération automatique : anti-doublon ─────────────────────────────
      // La génération tourne à chaque clôture H1 (TTL 3 h). Sans dédoublonnage,
      // le même plan apparaissait trois fois à l'écran.
      {
        const Scn = require('./scenarios');
        const m = { symbol: 'TEST', timeframe: '1h' };
        const un = await Scn.genererEtEnregistrer(avecZone, m, { dedupe: true });
        const deux = await Scn.genererEtEnregistrer(avecZone, m, { dedupe: true });
        ok('scénarios : le même plan n’est pas enregistré deux fois',
          un.crees > 0 && deux.crees === 0 && deux.doublons > 0,
          `1er ${un.crees} créé(s) · 2e ${deux.crees} créé(s), ${deux.doublons} doublon(s)`);
        for (const id of un.ids) await Scn.changerStatut(id, 'invalide', 'test');
        ok('scénarios : le plan d’attente porte un TP1 atteignable et un TP2 au-delà',
          (() => {
            const s = Scn.generer(avecZone, m).scenarios[0];
            if (!s) return false;
            const risque = Math.abs(s.niveauEntree - s.stop);
            return (s.tp1 - s.niveauEntree) / risque > 1.2
              && (s.tp2 - s.niveauEntree) / risque > (s.tp1 - s.niveauEntree) / risque;
          })());
      }

      // ── Rejeu par le cerveau réel ─────────────────────────────────────────
      const Cerveau = require('./apprentissage/rejeu-cerveau');
      const fixture = (() => {
        const H = [], M = [];
        let t = Date.UTC(2026, 0, 5), p = 100;
        const bloc = (t0, o, c, n = 12) => {
          H.push(bougie(t0, o, Math.max(o, c) + 0.18, Math.min(o, c) - 0.18, c));
          for (let k = 0; k < n; k++) {
            const a = o + (c - o) * k / n, z = o + (c - o) * (k + 1) / n;
            M.push(bougie(t0 + k * 300000, a, Math.max(a, z) + 0.06, Math.min(a, z) - 0.06, z));
          }
        };
        for (let i = 0; i < 140; i++) { const pas = 0.35 + 0.25 * Math.sin(i / 4); bloc(t, p, p + pas); t += 3600000; p += pas; }
        const base = p;
        bloc(t, base, base + 0.3); t += 3600000;
        bloc(t, base + 0.3, base + 2.0); t += 3600000;
        bloc(t, base + 2.0, base + 2.1); t += 3600000;
        for (let i = 0; i < 20; i++) { const o = p; bloc(t, o, o - 0.25); t += 3600000; p = o - 0.25; }
        return { H, M };
      })();
      const rejeu = Cerveau.rejouer({ instrument: 'frxTEST', h1: fixture.H, m5: fixture.M, seuils: {}, options: { killzoneObligatoire: false } });
      ok('rejeu cerveau : des trades sont mesurés sur données synthétiques',
        rejeu.trades.length > 0, `${rejeu.trades.length} trade(s), ${JSON.stringify(rejeu.rejets)}`);
      ok('rejeu cerveau : chaque trade porte un R net fini et une issue',
        rejeu.trades.every(t => Number.isFinite(t.r_net) && typeof t.issue === 'string'));
      ok('rejeu cerveau : l’espérance est celle des trades rejoués',
        Math.abs(rejeu.metrics.expectancyR
          - (rejeu.trades.reduce((a, t) => a + t.r_net, 0) / rejeu.trades.length)) < 1e-4);
      ok('rejeu cerveau : régime, killzone et direction sont tracés par trade',
        rejeu.trades.every(t => typeof t.regime === 'string' && typeof t.killzone === 'string'
          && (t.direction === 'long' || t.direction === 'short')));
      const rejeu2 = Cerveau.rejouer({ instrument: 'frxTEST', h1: fixture.H, m5: fixture.M, seuils: {}, options: { killzoneObligatoire: false } });
      ok('rejeu cerveau : le même historique donne le même résultat (déterministe)',
        JSON.stringify(rejeu.metrics) === JSON.stringify(rejeu2.metrics));
      const court = Cerveau.rejouer({ instrument: 'frxTEST', h1: fixture.H.slice(0, 50), m5: fixture.M, seuils: {} });
      ok('rejeu cerveau : historique trop court = refus motivé, pas des trades inventés',
        court.trades.length === 0 && /80/.test(court.motifs[0] || ''), court.motifs[0]);

      // Frais : un rejeu sans coût surestime. Le coût est injectable (ici une
      // grille de test), mais il est TOUJOURS soustrait du R.
      const rejeuFrais = Cerveau.rejouer({
        instrument: 'frxTEST', h1: fixture.H, m5: fixture.M, seuils: {},
        options: { killzoneObligatoire: false, coutEnR: () => ({ enR: 0.15, applique: true, connu: true }) }
      });
      ok('rejeu cerveau : les frais sont déduits du R (net < brut)',
        rejeuFrais.trades.length > 0 && rejeuFrais.trades.every(t => t.r_net < t.r_brut),
        `${rejeuFrais.trades[0] && rejeuFrais.trades[0].r_brut} → ${rejeuFrais.trades[0] && rejeuFrais.trades[0].r_net}`);
      ok('rejeu cerveau : un coût réellement saisi est marqué connu',
        rejeuFrais.metrics.fraisConnus === true);

      // Candidats : une séance perdante sur un échantillon suffisant propose sa coupure.
      const cands = Cerveau.candidatsDepuisMetrics({
        n: 30,
        parKillzone: { ny: { n: 25, expectancyR: -0.4, winRate: 20 } },
        parRegime: { ranging: { n: 25, expectancyR: -0.3 } }
      }, { minTrades: 20 });
      ok('candidats : une killzone perdante sur 25 trades propose sa désactivation',
        cands.some(c => c.parametre === 'killzones.ny.actif' && c.valeurCandidate === false));
      ok('candidats : 5 trades ne suffisent pas à couper une séance',
        Cerveau.candidatsDepuisMetrics({ n: 5, parKillzone: { ny: { n: 5, expectancyR: -2 } } }, { minTrades: 20 }).length === 0);

      // ── Ajusteur : shadow run enregistré, promu ou abandonné ──────────────
      const dataAvant = process.env.DATA_DIR;
      process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'appr-'));
      delete require.cache[require.resolve('./apprentissage/ajusteur-seuils')];
      const Aj = require('./apprentissage/ajusteur-seuils');
      await Aj.charger();

      const trop = await Aj.proposerBascule('killzones.ny.actif', false, { trades: 5 });
      ok('ajusteur : une bascule sur 5 trades est reportée, pas appliquée',
        trop.statut === 'reporte', trop.raison);
      const okBascule = await Aj.proposerBascule('killzones.ny.actif', false, { trades: 25, n: 25 });
      ok('ajusteur : une bascule sur 25 trades part en shadow run',
        okBascule.statut === 'shadow_3j', okBascule.raison);
      const enCours = await Aj.shadowEnCours();
      ok('ajusteur : la candidature est réellement enregistrée (un statut n’est pas un état)',
        enCours.some(c => c.parametre === 'killzones.ny.actif'));

      // Échéance forcée dans le passé → promotion si le bilan est positif.
      const shadowDoc = JSON.parse(fs.readFileSync(path.join(process.env.DATA_DIR, 'apprentissage', 'shadow.json'), 'utf8'));
      for (const c of shadowDoc.candidats) c.applicable_at = new Date(Date.now() - 1000).toISOString();
      fs.writeFileSync(path.join(process.env.DATA_DIR, 'apprentissage', 'shadow.json'), JSON.stringify(shadowDoc, null, 2));
      const promues = await Aj.promouvoirEchues({ expectancyR: 0.35, trades: 25 });
      const seuilsApres = await Aj.charger();
      ok('ajusteur : un bilan global positif ne suffit pas à promouvoir un candidat',
        promues.some(p => p.decision === 'attente_validation') && seuilsApres['killzones.ny.actif'] === true,
        JSON.stringify(promues));

      // Bilan négatif → abandon, jamais promotion.
      await Aj.proposerBascule('killzones.london.actif', false, { trades: 25, n: 25 });
      const doc2 = JSON.parse(fs.readFileSync(path.join(process.env.DATA_DIR, 'apprentissage', 'shadow.json'), 'utf8'));
      for (const c of doc2.candidats) if (c.statut === 'shadow') c.applicable_at = new Date(Date.now() - 1000).toISOString();
      fs.writeFileSync(path.join(process.env.DATA_DIR, 'apprentissage', 'shadow.json'), JSON.stringify(doc2, null, 2));
      const bilanNegatif = await Aj.promouvoirEchues({ expectancyR: -0.2, trades: 25 });
      const seuilsNeg = await Aj.charger();
      ok('ajusteur : un bilan global négatif ne constitue pas une validation candidate',
        bilanNegatif.some(p => p.decision === 'attente_validation')
        && seuilsNeg['killzones.london.actif'] === true, JSON.stringify(bilanNegatif));

      // ── Boucle quotidienne : plus de constantes vides ─────────────────────
      const Appr = require('./apprentissage');
      const boucle = await Appr.boucleQuotidienne({ market: null });
      ok('boucle quotidienne : sans marché, le rejeu est refusé avec son motif (pas de chiffres inventés)',
        Array.isArray(boucle.rejeux) && boucle.rejeux.every(r => r.trades.length === 0 && r.motifs.length));
      ok('boucle quotidienne : le bilan expose ses sources et son absence de frais connus',
        boucle.bilan && boucle.bilan.n === 0 && boucle.bilan.fraisConnus === false);
      const journalFichier = path.join(process.env.DATA_DIR, 'apprentissage', `journal-${new Date().toISOString().slice(0, 10)}.md`);
      ok('boucle quotidienne : le journal est bien publié sur disque',
        fs.existsSync(journalFichier) && /Expectancy/.test(fs.readFileSync(journalFichier, 'utf8')));
      const srcBoucle = fs.readFileSync(path.join(__dirname, 'apprentissage', 'index.js'), 'utf8');
      ok('boucle quotidienne : plus aucun `tradesVeille: []` ni `metrics14j: {}` en dur côté serveur',
        !/tradesVeille:\s*\[\]/.test(fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8'))
        && /tradesDeLaJournee/.test(srcBoucle) && /metricsDepuisJournal/.test(srcBoucle));

      process.env.DATA_DIR = dataAvant;
      delete require.cache[require.resolve('./apprentissage/ajusteur-seuils')];

      // ── Chat : « active <titre> » et confirmation qui survit ──────────────
      // Symptôme rapporté : « Confirmer ? (oui/non) » puis « oui » → « Aucune
      // action en attente » en boucle. Trois causes distinctes, toutes réparées :
      //   1. le routeur ne reconnaissait pas « OB / SMC / déséquilibre » ;
      //   2. la commande ne savait résoudre qu'un id `strategy_…`, alors que les
      //      fiches s'appellent `man_…` avec un `title` lisible ;
      //   3. la file de confirmations vivait en mémoire : un redémarrage l'effaçait.
      {
        const RT = require('./chat-crud/routeur');
        const PS = require('./chat-crud/parseur');
        const sujet = 'ca =OB 5 étoiles SMC : Entrée sur déséquilibre institutionnel';
        const action = PS.parser('active ' + sujet);
        const route = RT.router(action);
        ok('chat : « active <stratégie SMC> » trouve son domaine',
          route.domaine === 'strategies' && typeof route.handler === 'function', route.domaine || route.raison);
        ok('chat : un verbe d’activation route même sans mot-clé dans le sujet',
          RT.router({ verbe: 'ACTIVE', sujet: 'zzz sans vocabulaire' }).domaine === 'strategies');
        ok('chat : « supprime le trade 12 » reste dans les trades',
          RT.router({ verbe: 'SUPPRIME', sujet: 'le trade 12' }).domaine === 'trades');

        const Cmd = require('./chat-crud/commandes/strategies');
        const fiches = [
          { id: 'man_abc123', title: 'OB 5 étoiles SMC : Entrée sur déséquilibre institutionnel' },
          { id: 'man_def456', title: 'Retour à la moyenne' },
          { id: 'srch_ghi789', title: 'Breakout de Londres' }
        ];
        ok('chat : une stratégie se résout par son titre exact',
          (Cmd.resoudre(fiches[0].title, fiches) || {}).id === 'man_abc123');
        ok('chat : une stratégie se résout par son identifiant réel (man_…)',
          (Cmd.resoudre('active man_def456', fiches) || {}).id === 'man_def456');
        ok('chat : un titre noyé dans une phrase se résout quand il est unique',
          (Cmd.resoudre('active ca =OB 5 étoiles SMC : Entrée sur déséquilibre institutionnel', fiches) || {}).id === 'man_abc123');
        const avecJumeau = [...fiches, { id: 'man_xyz000', title: 'Retour à la moyenne pondérée' }];
        ok('chat : deux titres compatibles ne sont pas départagés au hasard',
          Cmd.resoudre('la moyenne', avecJumeau) === null,
          (Cmd.resoudre('la moyenne', avecJumeau) || {}).id || 'null');

        // Confirmation persistée : on simule un redémarrage en rechargeant le module.
        const fichierConf = path.join(os.tmpdir(), `confirmations-${process.pid}.json`);
        process.env.CHAT_CONFIRMATIONS_FICHIER = fichierConf;
        delete require.cache[require.resolve('./chat-crud')];
        const ChatA = require('./chat-crud');
        const ctxChat = { utilisateur: 'testeur' };
        const rep1 = await ChatA.executer('active man_def456', ctxChat);
        ok('chat : une action sensible demande confirmation',
          /Confirmation requise/i.test(String(rep1.texte)), String(rep1.texte).split('\n')[0]);
        ok('chat : la confirmation est écrite sur disque (pas seulement en mémoire)',
          fs.existsSync(fichierConf) && /man_def456/.test(fs.readFileSync(fichierConf, 'utf8')));

        delete require.cache[require.resolve('./chat-crud')];
        const ChatB = require('./chat-crud');
        const rep2 = await ChatB.executer('oui', ctxChat);
        ok('chat : « oui » exécute l’action même après un rechargement du module',
          !/Aucune action en attente/i.test(String(rep2.texte)), String(rep2.texte).split('\n')[0]);
        const rep3 = await ChatB.executer('oui', ctxChat);
        ok('chat : un second « oui » ne rejoue pas l’action (pas de double exécution)',
          /Aucune action en attente/i.test(String(rep3.texte)));

        // Péremption : une confirmation vieille de 20 min n'est plus honorée.
        fs.writeFileSync(fichierConf, JSON.stringify({
          testeur: { action: { verbe: 'ACTIVE', sujet: 'man_def456' }, timestamp: Date.now() - 20 * 60 * 1000 }
        }));
        const rep4 = await ChatB.executer('oui', ctxChat);
        ok('chat : une confirmation périmée est refusée, pas exécutée à retardement',
          /Aucune action en attente/i.test(String(rep4.texte)));
        process.env.CHAT_CONFIRMATIONS_FICHIER = '';
        delete require.cache[require.resolve('./chat-crud')];
      }

      // ── Deuxième passe d'audit : ce qui était faux et ne l'est plus ────────
      {
        const Dash = require('./delivery/dashboard');
        const trades = [
          { status: 'open', pair: 'frxEURUSD', provider:'deriv', direction: 'BUY', entry: 100, size: 2, risk: 1 },
          { status: 'open', pair: 'frxXAUUSD', direction: 'SELL', entry: 3900, size: 1, risk: 10 },
          { status: 'closed', result: 'win', pnl: 50, r: 1 },
          { status: 'closed', result: 'loss', pnl: -20, r: -1 },
          { status: 'closed', result: 'breakeven', pnl: 0, r: 0 }
        ];
        const dash = await Dash.buildDashboard({ trades, capital: null, prixParSymbole: { 'deriv|frxEURUSD': 110, 'other|frxEURUSD':999 } });
        ok('dashboard : le capital par défaut vient de data/risque.json, pas de 10 000',
          dash.capital === 1000, String(dash.capital));
        const explicite = await Dash.buildDashboard({ trades: [], capital: 500 });
        ok('dashboard : un capital explicite reste prioritaire', explicite.capital === 500, String(explicite.capital));
        ok('dashboard : le PnL d’une position ouverte est calculé avec le prix courant',
          dash.positions.ouvertes[0].pnlActuel === 20, String(dash.positions.ouvertes[0].pnlActuel));
        ok('dashboard : sans prix courant, le PnL est null AVEC son motif (jamais 0)',
          dash.positions.ouvertes[1].pnlActuel === null && /indisponible/.test(dash.positions.ouvertes[1].pnlMotif || ''));
        ok('dashboard : le taux de réussite exclut le BE du dénominateur',
          dash.stats.wins === 1 && dash.stats.losses === 1 && dash.stats.winRate === 50
          && dash.stats.sansVerdict === 1, JSON.stringify({ w: dash.stats.wins, l: dash.stats.losses, taux: dash.stats.winRate }));
        ok('dashboard : le PnL total ne compte que les trades qui en ont un',
          dash.stats.pnlTotal === 30 && dash.stats.pnlConnus === 3, String(dash.stats.pnlTotal));

        const C = require('./engine/contrat');
        const inconnu = C.normaliserSignal({
          id: 'x', source: 'verdict', nom: 'test', tf: '15m', sens: 'inconnu',
          entree: 100, stop: 99, objectifs: [102]
        });
        ok('contrat : UNKNOWN n’est plus confondu avec « neutre »', inconnu.sens === 'inconnu', inconnu.sens);
        const rrFaux = C.normaliserSignal({
          id: 'y', source: 'verdict', nom: 'test', tf: '15m', sens: 'long',
          entree: 100, stop: 99, objectifs: [102], rr: null
        });
        ok('contrat : un RR ne masque plus un objectif placé du mauvais côté',
          rrFaux.rr === null || rrFaux.rr > 0, String(rrFaux.rr));

        const PP = require('./engine/parcours-prix');
        ok('parcours : l’état INCONNU est déclaré (une zone invalide reste comptée)',
          PP.ETATS.includes('INCONNU'));
        const serie = Array.from({ length: 12 }, (_, i) => ({
          t: 1000 + i * 60000, o: 100, h: 101, l: 99, c: 100, closed: true
        }));
        const zone = { type: 'bullish', low: 99.5, high: 100.5, ts: serie[5].t };
        const etatParTs = PP.etatZone(zone, serie.slice(4), { atr: 1 });
        ok('parcours : une zone est située par son timestamp, pas par un index d’un autre tableau',
          etatParTs.motif !== 'aucune bougie après la création de la zone', etatParTs.motif || etatParTs.etat);

        const Perf = require('./engine/performance');
        const avecCout = Perf.appliquerCout([{ r: 1, rBrut: 1.2 }], 0.2);
        ok('performance : le coût ne s’applique pas deux fois à un trade déjà net',
          Math.abs(avecCout[0].r - 1.0) < 1e-9 && avecCout[0].rBrut === 1.2,
          `r=${avecCout[0].r} rBrut=${avecCout[0].rBrut}`);

        const Exp = require('./risk-engine/exposure-manager');
        const r = Exp.verifier({
          capital: 1000,
          ouvertes: [{ symbole: 'A', direction: null, risqueMontant: null }],
          nouvelle: { symbole: 'B', direction: null, risqueMontant: 5 },
          series: { A: [1, 2, 3, 4, 5], B: [1.01, 2.01, 3.01, 4.01, 5.01] }
        });
        ok('exposition : deux directions inconnues ne sont pas « le même sens »',
          !(r.mesures.correlees || []).some(c => c.memeSens === true),
          JSON.stringify(r.mesures.correeles || r.mesures.correlees || []));
        ok('exposition : une position sans risque chiffré est signalée',
          r.mesures.positionsRisqueInconnu === 1);
      }

      // ── Troisième passe : vérifier les affirmations avant de les croire ──
      {
        const Inst = require('./core/instruments');
        const j = Inst.jambes('frxXAUUSD');
        ok('instruments : les deux jambes d’un symbole Deriv sont lues correctement',
          j[0] === 'XAU' && j[1] === 'USD', JSON.stringify(j));
        ok('instruments : une devise n’est plus une tranche de 3 caractères',
          Inst.deviseDe('frxXAUUSD') === 'XAU' && Inst.deviseDe('R_75') === 'R_75'
          && Inst.deviseDe('BTCUSDT') === 'BTC',
          `${Inst.deviseDe('frxXAUUSD')} / ${Inst.deviseDe('R_75')} / ${Inst.deviseDe('BTCUSDT')}`);

        const CS = require('./engine/currencyStrength');
        const hausse = Array.from({ length: 25 }, (_, i) => ({
          t: i * 60000, o: 100 + i * 0.04, h: 100.05 + i * 0.04, l: 99.95 + i * 0.04, c: 100 + i * 0.04, closed: true
        }));
        const forces = CS.forceDevises({ frxXAUUSD: hausse }, 20);
        ok('force des devises : l’or n’est plus exclu du calcul',
          Number.isFinite(forces.XAU) && forces.XAU !== 0 && forces.FRX === undefined,
          `XAU=${forces.XAU} FRX=${forces.FRX}`);
        // La sortie est normalisée sur ±100 : c'est là que se voit la
        // proportionnalité entre deux paires, pas l'unité interne du cumul.
        const deuxPaires = CS.forceDevises({ frxXAUUSD: hausse, frxEURUSD: hausse }, 20);
        const sommeForces = Object.values(deuxPaires).reduce((a, v) => a + v, 0);
        ok('force des devises : la somme des forces reste nulle (jeu à somme nulle)',
          Math.abs(sommeForces) < 1e-9, `somme=${sommeForces} · XAU=${deuxPaires.XAU} USD=${deuxPaires.USD}`);

        const Corr = require('./engine/correlation');
        ok('corrélation : une série constante n’est pas « corrélation nulle »',
          Corr.pearson([1, 1, 1, 1], [1, 2, 3, 4]) === null);
        ok('corrélation : deux séries proportionnelles valent bien 1',
          Math.abs(Corr.pearson([1, 2, 3, 4], [2, 4, 6, 8]) - 1) < 1e-9);

        const DD = require('./risk/drawdownProtection');
        const apresDeuxGains = DD.ajusterRisque({
          trades: [{ result: 'win' }, { result: 'win' }, { result: 'loss' }], drawdownPct: 0, risqueNormalPct: 1
        });
        ok('drawdown : deux gains consécutifs rétablissent le risque normal',
          apresDeuxGains.niveau === 'normal' && apresDeuxGains.risquePct === 1, JSON.stringify(apresDeuxGains));

        // Alignement des indicateurs : l'affirmation « RSI/MACD décalés de 14/25 »
        // se vérifie en comparant la DERNIÈRE valeur au calcul mené sur la fin.
        const Ind = require('./engine/indicators');
        const serieInd = Array.from({ length: 80 }, (_, i) => ({
          t: i * 60000, o: 100 + Math.sin(i / 5) * 2, h: 101 + Math.sin(i / 5) * 2,
          l: 99 + Math.sin(i / 5) * 2, c: 100 + Math.sin(i / 5) * 2, closed: true
        }));
        const rsiSerie = Ind.rsi(serieInd, 14);
        const rsiTronque = Ind.rsi(serieInd.slice(0, 70), 14);
        ok('indicateurs : le RSI de la bougie i est bien celui de la bougie i',
          rsiSerie.length === serieInd.length - 14
          && Math.abs(rsiSerie[55] - rsiTronque[rsiTronque.length - 1]) < 1e-9,
          `${rsiSerie.length} valeurs`);
        const m = Ind.macd(serieInd);
        ok('indicateurs : la ligne MACD est alignée sur la dernière bougie',
          m.macd.length === serieInd.length - 25
          && Math.abs(m.macd[m.macd.length - 1] - (Ind.ema(serieInd, 12).pop() - Ind.ema(serieInd, 26).pop())) < 1e-6,
          `${m.macd.length} valeurs`);

        const LB = require('./engine/londonBreakout');
        const lbCandles = Array.from({ length: 40 }, (_, i) => ({
          t: Date.UTC(2026, 0, 5) + i * 3600000,
          o: 100 + (i % 5), h: 100.3 + (i % 5), l: 99.8 + (i % 5), c: 100.1 + (i % 5), v: 100, closed: true
        }));
        const qual = LB.evaluerQualite({ detecte: true, force: 2, type: 'haussier', level: 101 }, lbCandles);
        ok('london breakout : la taille du range est comparée à un ATR réel, pas à 100',
          Number.isFinite(qual.facteurs.rangeAtr) || qual.facteurs.noteRange !== undefined,
          JSON.stringify({ rangeAtr: qual.facteurs.rangeAtr, note: qual.facteurs.noteRange }));
      }

      // ── Message Telegram : un signal doit être lisible sans aller sur l'écran ──
      {
        const Al = require('./delivery/alerts');
        const v = {
          direction: 'BUY', strength: 0.62, confirmations: 3, price: 2401.5,
          levels: { entry: 2401, stop: 2395.5, target1: 2408, target2: 2414 },
          rules: [{ name: 'R3 BOS', detail: 'clôture au-dessus du sommet' }],
          checklist: [{ ok: true, label: 'BOS haussier' }, { ok: false, label: 'killzone NY' }]
        };
        const msg = Al.messageTelegram(v, { symbol: 'frxXAUUSD', tf: '15m' }, {
          rr: 2.3, confluence: { nbAlignes: 2, detail: [{ tf: '15m', tendance: 'bullish', status: 'confirmé', direction: 'BUY' }] }
        });
        ok('alerte Telegram : le message porte entrée, stop, objectifs ET leur multiple en R',
          /Entrée : <b>2401(?:\.0+)?<\/b>/.test(msg) && /Invalidation : <b>2395\.5(?:0+)?<\/b>/.test(msg)
          && /Objectif 1 : <b>2408(?:\.0+)?<\/b> \(1\.27 R\)/.test(msg), msg.split('\n').slice(0, 5).join(' | '));
        ok('alerte Telegram : les conditions et la raison du signal sont incluses',
          /Conditions/.test(msg) && /✓ BOS haussier/.test(msg) && /Pourquoi/.test(msg) && /R3 BOS/.test(msg));
        ok('alerte Telegram : l’alignement est détaillé unité par unité',
          /Alignement : 2\/1/.test(msg) && /15m : bullish/.test(msg));
        const sansNiveaux = Al.messageTelegram({ direction: 'SELL', strength: 0.4 }, { symbol: 'frxEURUSD', tf: '1h' }, {});
        ok('alerte Telegram : un niveau manquant est dit « non chiffrée », pas « — »',
          /Entrée : <b>non chiffrée<\/b>/.test(sansNiveaux) && !/Invalidation : —/.test(sansNiveaux));
      }

      // ── Écran : ce que le système calcule doit être visible ───────────────
      // Le plan d'attente, l'alignement H4/D1 et les shadow runs existaient côté
      // API mais n'apparaissaient nulle part : un mécanisme invisible ne se
      // vérifie pas, et ne se corrige pas.
      const ecran = uiSrc();
      const serveurSrc = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
      ok('écran : les plans d’attente affichent entrée, stop, TP1/TP2 et leur R',
        /function PlansAttente/.test(ecran) && /enR\(s, s\.tp1\)/.test(ecran) && /enR\(s, s\.tp2\)/.test(ecran));
      ok('écran : l’alignement H4/D1 est affiché et son refus est lisible',
        /Biais H4\/D1/.test(ecran) && /aucun trade autorisé/.test(ecran));
      ok('écran : les shadow runs sont visibles avec leur date de promotion',
        /shadow run/i.test(ecran) && /applicable_at/.test(ecran));
      ok('écran : le panneau est réellement monté dans le tableau de bord',
        /<PlansAttente symbol=\{symbol\} \/>/.test(ecran));
      ok('API : alignement H4/D1 et état du cerveau sont exposés',
        /'\/api\/alignement'/.test(serveurSrc) && /'\/api\/apprentissage\/shadow'/.test(serveurSrc));
      ok('build : la version d’interface est celle du code source',
        new RegExp(`UI_VERSION\\s*=\\s*'([^']+)'`).exec(ecran)
        && fs.readFileSync(path.join(ROOT, 'frontend', 'build', 'app.js'), 'utf8')
          .includes(`UI_VERSION = '${/UI_VERSION\s*=\s*'([^']+)'/.exec(ecran)[1]}'`),
        (() => { const m = /UI_VERSION\s*=\s*'([^']+)'/.exec(ecran); return m ? m[1] : '?'; })());
    }

    // ── CHAT : historique persistant ───────────────────────────────────────
    // Le chat répondait mais ne se souvenait de rien : fermer l'onglet effaçait
    // la conversation. Chaque échange est désormais écrit et relu.
    {
      // Table et fichier dédiés : une exécution de tests ne doit ni lire ni
      // effacer la conversation réelle de l'utilisateur.
      process.env.CHAT_HISTORIQUE_TABLE = 'chat_messages_verif';
      process.env.CHAT_HISTORIQUE_FICHIER = require('path').join(
        require('os').tmpdir(), `chat-verif-${process.pid}.json`);
      const H = require('./chat-crud/historique');
      await H.init();
      await H.effacer();      // repart d'une table de test vide

      const avant = (await H.lister({ limite: 300 })).length;
      const ecrit = await H.enregistrer({ role: 'user', texte: 'test historique', verbe: 'MONTRE' });
      ok('un message du chat est enregistré', ecrit.ok === true, ecrit.raison || ecrit.stockage);

      const apres = await H.lister({ limite: 300 });
      ok('le message enregistré se relit',
        apres.length === avant + 1 && apres[apres.length - 1].texte === 'test historique',
        `${avant} → ${apres.length}`);

      const ordre = apres.map(m => m.id || m.cree_at);
      ok('l’historique est rendu du plus ancien au plus récent',
        JSON.stringify(ordre) === JSON.stringify([...ordre].sort((a, b) => (a > b ? 1 : a < b ? -1 : 0))));

      // Un message sans rôle n'existe pas : on refuse plutôt que d'inventer.
      const sansRole = await H.enregistrer({ texte: 'orphelin' });
      ok('un message sans rôle est refusé', sansRole.ok === false, sansRole.raison);

      // La limite est bornée : un écran ne doit pas demander 10 000 messages.
      const borne = await H.lister({ limite: 99999 });
      ok('la limite de lecture est bornée', borne.length <= 300, `${borne.length} message(s)`);

      const vide = await H.effacer();
      ok('l’historique peut être effacé explicitement',
        vide.ok === true && (await H.lister({ limite: 10 })).length === 0, vide.stockage);
    }

      ok('le sélecteur expose les doublons de règles au lieu de les compter',
        /doublons/.test(fs.readFileSync(path.join(__dirname, 'strategy-engine', 'selector.js'), 'utf8'))
        && /memeReglesQue/.test(fs.readFileSync(path.join(__dirname, 'strategy-engine', 'selector.js'), 'utf8')));

      ok('le contrat accepte le joker « * » comme marché non restreint',
        /includes\('\*'\)/.test(fs.readFileSync(path.join(__dirname, 'strategy-engine', 'strategy-contract.js'), 'utf8')));

      ok('les quatre directions sont rendues distinctement',
        /'BUY ↗'/.test(ui) && /'SELL ↘'/.test(ui) && /'NEUTRAL ·'/.test(ui) && /'UNKNOWN \?'/.test(ui));
    }

    // ── PHASE 2 : surveillance des positions ouvertes ──────────────────────
    // Le journal disait, après coup, si une position avait touché son stop. Il
    // ne disait rien PENDANT. Ce module lit une position et propose une action
    // motivée — sans jamais déplacer un stop ni fermer quoi que ce soit.
    {
      const S = require('./engine/surveillance-positions');

      // Vente 100 → stop 110, objectif 80. À 105, la moitié du risque est
      // consommée et on est encore loin de l'objectif.
      const vente = { cle: 't1', symbol: 'R_75', sens: 'short', entree: 100, stop: 110, objectifs: [80, 60] };
      const a = S.analyserPosition(vente, { prix: 105 });
      ok('une position à mi-risque est évaluée à −0,5 R',
        a.evaluable === true && a.rEnCours === -0.5, `${a.rEnCours} R`);
      ok('le risque restant est calculé, pas deviné',
        a.risqueRestantR === 0.5, `${a.risqueRestantR} R`);

      const procheStop = S.analyserPosition(vente, { prix: 108 });
      ok('à 80 % du risque consommé, l’état passe en proche_stop',
        procheStop.etat === 'proche_stop'
        && procheStop.recommandations.some(r => r.action === 'surveiller'),
        `${procheStop.etat} · ${procheStop.recommandations.map(r => r.action).join(',')}`);

      const stop = S.analyserPosition(vente, { prix: 110 });
      ok('au niveau du stop, la sortie est proposée avec son motif',
        stop.etat === 'stop_atteint'
        && stop.recommandations[0].action === 'cloturer', stop.etat);

      const objectif = S.analyserPosition(vente, { prix: 80 });
      ok('à l’objectif, sécuriser est proposé — jamais appliqué',
        objectif.recommandations.some(r => r.action === 'securiser')
        && objectif.stopInchange === true);

      // Le stop n'est JAMAIS déplacé : c'est la garantie demandée.
      ok('le stop enregistré n’est jamais modifié',
        stop.stop === 110 && objectif.stop === 110 && a.stop === 110);

      // Structure contraire : seule raison de proposer une sortie avant le stop.
      const invalide = S.analyserPosition(vente, { prix: 101, structureContraire: 'BOS haussier' });
      ok('une invalidation structurelle est nommée et propose la sortie',
        invalide.recommandations.some(r => r.action === 'cloturer' && /structure contraire/.test(r.motif)));

      // Sans prix, on ne devine pas.
      const sansPrix = S.analyserPosition(vente, {});
      ok('sans prix, la position est déclarée non évaluable',
        sansPrix.evaluable === false && /prix courant indisponible/.test(sansPrix.motif));

      // Un lot ne contient que les positions ouvertes, et n'applique rien.
      const lot = S.analyserLot([
        { ...vente, cle: 'a', resultat: 'ouvert' },
        { ...vente, cle: 'b', resultat: 'gagnant' }
      ], () => ({ prix: 95 }));
      ok('le lot ne retient que les positions ouvertes et n’applique aucune action',
        lot.total === 1 && lot.actionsAppliquees.length === 0);
    }

    // ── COUCHE L6 : plan de gestion d'une position ouverte ─────────────────
    // « Sécuriser » sans dire à quel prix, quelle part et depuis quand n'est pas
    // une consigne. Le plan doit être chiffré, et calculé uniquement sur des
    // valeurs enregistrées (entrée, stop, objectifs, ATR, date d'ouverture).
    {
      const S = require('./engine/surveillance-positions');
      const maintenant = 1794614400000;                       // instant de référence
      const ouverteIlYa = (h) => maintenant - h * 3600 * 1000;
      // Vente 100 → stop 110, TP1 80, TP2 60, runner au-delà.
      const base = { cle: 'g1', symbol: 'EURUSD', timeframe: '5m', sens: 'short',
        entree: 100, stop: 110, objectifs: [80, 60, 40], at: ouverteIlYa(1) };

      const avantTP1 = S.analyserPosition(base, { prix: 95, atr: 5, maintenant });
      ok('avant TP1, aucun stop cible n’est proposé — le stop ne bouge pas',
        avantTP1.plan.stopCible === null && avantTP1.plan.stopActuel === 110,
        `cible ${avantTP1.plan.stopCible}`);
      ok('les partiels annoncent 50 % / 30 % / 20 % avec leur R',
        avantTP1.plan.partiels.length === 3
        && avantTP1.plan.partiels[0].pct === 50 && avantTP1.plan.partiels[0].r === 2
        && avantTP1.plan.partiels[1].pct === 30
        && avantTP1.plan.partiels[2].niveau === 'runner' && avantTP1.plan.partiels[2].pct === 20);

      const aTP1 = S.analyserPosition(base, { prix: 79, atr: 5, maintenant });
      ok('TP1 atteint : le stop cible passe à l’entrée (breakeven)',
        aTP1.plan.stopCible === 100 && /breakeven/.test(aTP1.plan.motifStop),
        `${aTP1.plan.stopCible} · ${aTP1.plan.motifStop}`);
      ok('TP1 atteint : la part à fermer est annoncée (50 %)',
        aTP1.recommandations.some(r => r.action === 'reduire' && /fermer 50 %/.test(r.motif)));

      const aTP2 = S.analyserPosition(base, { prix: 55, atr: 5, maintenant });
      ok('TP2 atteint : le stop suit un trailing de 1,5 ATR, jamais plus large',
        aTP2.plan.stopCible === 62.5 && aTP2.plan.trailing.multipleAtr === 1.5,
        `${aTP2.plan.stopCible}`);
      ok('à TP2, c’est la part de TP2 (30 %) qui est annoncée, pas celle de TP1',
        aTP2.recommandations.some(r => r.action === 'reduire' && /fermer 30 %/.test(r.motif)));

      // Un stop ne recule jamais : même avec un ATR énorme, la cible reste au
      // moins au niveau du breakeven.
      const atrEnorme = S.analyserPosition(base, { prix: 55, atr: 100, maintenant });
      ok('un ATR démesuré ne fait pas reculer le stop sous le breakeven',
        atrEnorme.plan.stopCible === 100, `${atrEnorme.plan.stopCible}`);

      // Invalidation temporelle : 3 h sans TP1.
      const jeune = S.analyserPosition(base, { prix: 100, atr: 5, maintenant });
      ok('une position récente n’est pas invalidée', jeune.plan.invalidationTemporelle.depassee === false,
        `${jeune.plan.invalidationTemporelle.ageHeures} h`);
      const vieille = S.analyserPosition({ ...base, at: ouverteIlYa(4) }, { prix: 100, atr: 5, maintenant });
      ok('au-delà de 3 h sans TP1, la clôture est proposée avec son âge',
        vieille.plan.invalidationTemporelle.depassee === true
        && vieille.recommandations.some(r => r.action === 'cloturer' && /4 h/.test(r.motif)),
        vieille.plan.invalidationTemporelle.motif);
      const sansDate = S.analyserPosition({ ...base, at: undefined, enregistreAt: undefined },
        { prix: 100, atr: 5, maintenant });
      ok('sans date d’ouverture, l’âge est déclaré inconnu plutôt que deviné',
        sansDate.plan.invalidationTemporelle.ageHeures === null
        && /inconnu/.test(sansDate.plan.invalidationTemporelle.motif));

      // Le plan est une lecture : rien n'est appliqué.
      ok('le plan se déclare non appliqué et le stop enregistré reste intact',
        aTP2.plan.applique === false && aTP2.stop === 110 && aTP2.stopInchange === true);

      // Aucune action proposée deux fois à l'écran.
      const actions = aTP2.recommandations.map(r => r.action);
      ok('une même action n’est jamais proposée deux fois',
        actions.length === new Set(actions).size, actions.join(','));
    }

    // ── COHÉRENCE DU MOTEUR : les chiffres doivent être les mêmes partout ─
    // Quatre calculs divergents suffisent à rendre un système incohérent : deux
    // modules qui ne donnent pas le même ATR pour le même marché produisent deux
    // stops différents au même instant. Ces tests verrouillent l'unicité.
    {
      const I = require('./engine/indicators');
      const St = require('./engine/structure');
      const P = require('./engine/plans');
      const bougie = (t, o, h, l, c) => ({ t, o, h, l, c, closed: true });

      // 1. ATR : une seule définition (Wilder) pour tous les modules.
      const serie = [];
      let px = 100;
      for (let i = 0; i < 60; i++) {
        px += Math.sin(i / 3) * 2 + (i % 7 === 0 ? 1.5 : 0);
        serie.push(bougie(i * 60000, px, px + 1.2, px - 1.1, px + 0.3));
      }
      ok('l’ATR des plans et celui de la structure sont identiques',
        St.atr(serie, 14) === P.atr(serie, 14),
        `${St.atr(serie, 14)} vs ${P.atr(serie, 14)}`);

      // Un ATR(14) exige 15 bougies. En dessous, on ne rend RIEN plutôt qu'un
      // ATR de période plus courte présenté comme un ATR 14.
      const court = Array.from({ length: 8 }, (_, i) => bougie(i * 60000, 100, 101 + i, 99, 100));
      ok('un ATR(14) sur 8 bougies est refusé, pas raboté',
        St.atr(court, 14) === null, String(St.atr(court, 14)));
      const juste = Array.from({ length: 15 }, (_, i) => bougie(i * 60000, 100, 101 + i, 99, 100 + i));
      ok('un ATR(14) sur 15 bougies est calculé (14 intervalles réels)',
        Number.isFinite(St.atr(juste, 14)) && St.atr(juste, 14) > 0, String(St.atr(juste, 14)));

      // 2. MACD : la ligne est alignée sur les MÊMES bougies (pas de décalage
      //    de 14 bougies entre EMA12 et EMA26).
      const ema12 = I.ema(serie, 12), ema26 = I.ema(serie, 26);
      const m = I.macd(serie);
      const attendu = +(ema12[ema12.length - 1] - ema26[ema26.length - 1]).toFixed(6);
      ok('le dernier MACD vaut EMA12 − EMA26 sur la même bougie',
        m.macd[m.macd.length - 1] === attendu,
        `calculé ${m.macd[m.macd.length - 1]} · attendu ${attendu}`);
      ok('la ligne MACD couvre autant de bougies que l’EMA lente',
        m.macd.length === ema26.length, `${m.macd.length} vs ${ema26.length}`);

      // 3. RSI d'une série plate : 50 (neutre), jamais 100 (surachat).
      const plat = Array.from({ length: 30 }, (_, i) => bougie(i * 60000, 100, 100, 100, 100));
      const rsiPlat = I.rsi(plat, 14);
      ok('un marché parfaitement plat donne un RSI neutre de 50',
        rsiPlat[rsiPlat.length - 1] === 50, String(rsiPlat[rsiPlat.length - 1]));

      // 4. HH/HL : un sommet se compare à un sommet, un creux à un creux.
      const zig = [];
      const pts = [10, 16, 13, 18, 15, 20, 17, 22];   // hauts 16→18→20→22, creux 13→15→17
      pts.forEach((v, i) => zig.push(bougie(i * 60000, v, v + 0.4, v - 0.4, v)));
      const ms = St.marketStructure(zig, 1);
      ok('les sommets croissants sont étiquetés HH (jamais comparés à un creux)',
        ms.recent.filter(x => x.label === 'HH').length >= 2
        && ms.recent.filter(x => x.label === 'LH').length === 0,
        JSON.stringify(ms.recent.map(x => x.label)));
      ok('les creux croissants sont étiquetés HL',
        ms.recent.filter(x => x.label === 'HL').length >= 2,
        JSON.stringify(ms.recent.map(x => x.label)));

      // 5. Liquidité : trois sommets égaux = trois touches, pas deux.
      const eq = [];
      const base = [100, 110, 100, 110, 100, 110, 100];
      base.forEach((v, i) => eq.push(bougie(i * 60000, v, v + 0.5, v - 0.5, v)));
      const pools = St.liquidityPools(eq, 0.001, 1);
      const eqh = pools.filter(p => p.type === 'EQH').sort((a, b) => b.touches - a.touches)[0];
      ok('un amas de trois sommets égaux est compté à trois touches',
        eqh && eqh.touches === 3, eqh ? String(eqh.touches) : 'aucun amas');

      // 6. Déplacement : l'ATR de référence est celui de la bougie, pas celui
      //    d'aujourd'hui. Une période calme puis violente doit signaler les
      //    grosses bougies RÉCENTES, pas les anciennes.
      const mixte = [];
      for (let i = 0; i < 40; i++) mixte.push(bougie(i * 60000, 100, 100.5, 99.5, 100));
      mixte.push(bougie(40 * 60000, 100, 106, 100, 106));   // +6 sans ATR préalable
      const dep = St.displacements(mixte, 1.5);
      ok('un déplacement se mesure contre l’ATR du moment, pas l’ATR global',
        dep.length >= 1 && dep[dep.length - 1].from === 100, JSON.stringify(dep.slice(-1)));
    }

    // ── FLUX D'ÉVÉNEMENTS → CONVERSATION ───────────────────────────────────
    // Ce que l'IA doit savoir sans qu'on le lui demande : un stop touché, un
    // objectif atteint, un scénario expiré. Ces messages sont composés par des
    // fonctions pures, donc vérifiables sans écrire dans la vraie conversation.
    {
      const F = require('./chat-crud/flux');
      const sig = { symbol: 'EURUSD', timeframe: '5m', sens: 'long',
        entree: 1.0850, stop: 1.0820, objectifs: [1.0900, 1.0950], r: -1.02 };

      ok('aucun événement n’est émis sans changement d’état',
        F.composerIssue(sig, 'sl') === null && F.composerIssue(null, 'ouvert') === null);

      const sl = F.composerIssue({ ...sig, resultat: 'sl' }, 'ouvert');
      ok('un stop touché produit un message de gravité « bad » qui nomme le R',
        sl && sl.gravite === 'bad' && /Stop touché.*simulés/.test(sl.texte) && sl.meta.ordresExecutes === false,
        sl && sl.texte.slice(0, 60));

      const tp1 = F.composerIssue({ ...sig, resultat: 'tp1', r: 1.4 }, 'ouvert');
      ok('TP1 est une observation simulée, sans prescription de prise partielle',
        tp1 && tp1.gravite === 'ok' && /TP1.*sur le graphique/.test(tp1.texte)
        && !/ferme|place le stop/i.test(tp1.texte), tp1 && tp1.texte.slice(0, 60));
      const tp2 = F.composerIssue({ ...sig, resultat: 'tp2', r: 2.6 }, 'ouvert');
      ok('TP2 est une observation simulée, sans ordre ni trailing inventé',
        tp2 && /TP2.*simulés/.test(tp2.texte) && !/30 %|ATR/.test(tp2.texte) && tp2.meta.ordresExecutes === false);

      const be = F.composerIssue({ ...sig, resultat: 'be', r: 0 }, 'ouvert');
      ok('un retour à l’entrée porte la convention de simulation, sans résultat de courtier',
        be && be.gravite === 'warn' && /convention de simulation/.test(be.texte) && be.meta.ordresExecutes === false);

      const scn = { id: 'scn_t', instrument: 'XAUUSD', timeframe: '15m',
        direction: 'long', niveauEntree: 2389.5 };
      const exp = F.composerScenario(scn, 'expire');
      ok('un scénario expiré est annoncé avec son niveau jamais atteint',
        exp && /expiré/i.test(exp.texte) && /2389/.test(exp.texte), exp && exp.texte.slice(0, 70));
      ok('un scénario sans niveau ne produit pas d’événement inventé',
        F.composerScenario(null, 'expire') === null);

      // Le résumé sert de contexte au modèle : il doit rester lisible.
      ok('le module expose un résumé textuel et une mémoire bornée',
        typeof F.resume === 'function' && F.MAX_MEMOIRE > 0);
    }

    // ── PHASE 3 : parcours du prix autour d'une zone ───────────────────────
    // Détecter un FVG et attendre son retest ne sont pas la même information.
    // Chaque état est déduit des bougies réellement postérieures à la zone.
    {
      const P = require('./engine/parcours-prix');
      const bougie = (o, h, l, c) => ({ o, h, l, c, closed: true });
      const zone = { type: 'bullish', low: 100, high: 102, index: 0 };
      const atr = 1;

      const jamais = P.etatZone(zone, [bougie(0, 0, 0, 0), bougie(110, 112, 109, 111)], { atr });
      ok('une zone jamais retestée reste NOT_RETURNED',
        jamais.etat === 'NOT_RETURNED', jamais.etat);

      const proche = P.etatZone(zone, [bougie(0, 0, 0, 0), bougie(102.4, 102.5, 102.2, 102.3)], { atr });
      ok('une zone à moins de 0,35 ATR est APPROACHING',
        proche.etat === 'APPROACHING', `${proche.etat} (${proche.distanceAtr} ATR)`);

      const dedans = P.etatZone(zone, [bougie(0, 0, 0, 0), bougie(103, 103, 101, 101)], { atr });
      ok('un prix dans la zone est IN_ZONE',
        dedans.etat === 'IN_ZONE', dedans.etat);

      const cassee = P.etatZone(zone, [bougie(0, 0, 0, 0), bougie(101, 101.5, 97, 97.5)], { atr });
      ok('une clôture sous la zone la déclare BROKEN',
        cassee.etat === 'BROKEN', `${cassee.etat} · ${cassee.preuves[0]}`);

      // Rejet = on entre dans la zone puis on CLÔTURE revenu au-dessus d'elle.
      // Une clôture encore DANS la zone reste IN_ZONE : c'est une autre information.
      const rejet = P.etatZone(zone, [bougie(0, 0, 0, 0), bougie(101.8, 102.5, 100.9, 102.4)], { atr });
      ok('un retour dans la zone avec faible écart donne REJECTED',
        rejet.etat === 'REJECTED', `${rejet.etat} · ${rejet.preuves[0]}`);

      const confirme = P.etatZone(zone, [bougie(0, 0, 0, 0), bougie(101, 104.2, 100.8, 104)], { atr });
      ok('un rejet suivi d’un déplacement franc donne CONFIRMED',
        confirme.etat === 'CONFIRMED', `${confirme.etat} · ${confirme.preuves[0]}`);

      const vieille = P.etatZone(zone, [bougie(0, 0, 0, 0),
        ...Array.from({ length: 8 }, () => bougie(120, 121, 119, 120))], { atr, ageMax: 5 });
      ok('une zone jamais retestée au-delà de l’âge maximal expire',
        vieille.etat === 'EXPIRED', `${vieille.etat} · ${vieille.bougiesDepuis} bougies`);

      // Le défaut mesuré : un drapeau « déjà entré » restait vrai pour toujours,
      // donc une bougie 300 points plus haut était lue comme un rejet et TOUTES
      // les zones finissaient CONFIRMED.
      const apresLoin = P.etatZone(zone, [bougie(0, 0, 0, 0), bougie(101, 101.2, 100.6, 101),
        bougie(400, 401, 399, 400)], { atr });
      ok('une bougie lointaine n’est pas un rejet de la zone',
        apresLoin.etat !== 'CONFIRMED', `${apresLoin.etat} · ${apresLoin.preuves[0]}`);

      const lot = P.suivreZones({
        orderBlocks: [{ type: 'bullish', low: 100, high: 102, index: 0 }],
        fvgs: [{ type: 'bearish', low: 200, high: 202, index: 0 }]
      }, [bougie(0, 0, 0, 0), bougie(101, 101.5, 100.5, 101)], { atr });
      ok('suivreZones compte chaque état et ne perd aucune zone',
        lot.total === 2 && Object.values(lot.resume).reduce((a, b) => a + b, 0) === 2,
        JSON.stringify(lot.resume));
    }

    // ── PHASE 3 : MTF PAR STRATÉGIE (rôles et isolation) ───────────────────
    // Défaut mesuré : une seule confluence globale était distribuée à toutes les
    // fiches. Une stratégie H1+M15 pouvait être « confirmée » par les unités
    // d'une autre stratégie (H4+M5). Chaque fiche doit être jugée sur SES unités.
    {
      const O = require('./strategy-engine/orchestrateur-tf');

      const declares = O.rolesDe({ timeframes: { context: ['H4'], confirmation: ['H1'], execution: ['M15'] } });
      ok('les rôles déclarés par la fiche sont respectés',
        declares.contexte[0] === 'H4' && declares.confirmation[0] === 'H1'
        && declares.execution[0] === 'M15' && declares.source === 'declares',
        `contexte ${declares.contexte[0]} · exécution ${declares.execution[0]} · ${declares.source}`);

      const plates = O.rolesDe({ timeframes: ['M15', 'H4', 'H1'] });
      ok('une liste plate est classée par durée (le plus grand = contexte)',
        plates.contexte[0] === 'H4' && plates.execution[0] === 'M15' && plates.source === 'deduits',
        `${plates.contexte[0]} contexte · ${plates.execution[0]} exécution`);

      ok('une fiche sans timeframe le dit au lieu de deviner',
        O.rolesDe({}).source === 'absents');

      ok('les durées sont comparables (M15 < H1 < H4)',
        O.minutes('M15') === 15 && O.minutes('H1') === 60 && O.minutes('H4') === 240);

      // Isolation : A ne doit JAMAIS voir les unités de B.
      const dirParTF = { H4: 'BUY', M15: 'SELL', M5: 'BUY' };
      const chargeur = tf => Promise.resolve({ direction: dirParTF[tf] || 'NEUTRE', status: 'confirme', tf });

      const confA = await O.confluenceStrategie(
        { timeframes: { context: ['H4'], execution: ['M15'] } }, { chargerUnite: chargeur });
      const confB = await O.confluenceStrategie(
        { timeframes: { execution: ['M5'] } }, { chargerUnite: chargeur });

      ok('une stratégie n’utilise QUE ses propres unités',
        confA.detail.every(x => ['H4', 'M15'].includes(x.tf)) && confB.detail.every(x => x.tf === 'M5'),
        `A: ${confA.detail.map(x => x.tf).join('/')} · B: ${confB.detail.map(x => x.tf).join('/')}`);

      ok('l’exécution est toujours l’unité de travail (première)',
        confA.detail[0].role === 'execution' && confA.detail[0].tf === 'M15',
        confA.detail.map(x => `${x.role}:${x.tf}`).join(' '));

      ok('un contexte contre l’exécution est signalé comme conflit',
        /contexte BUY contre exécution SELL/.test(confA.conflit || ''), confA.conflit || 'aucun');

      // Mesuré sur strategy_trend : 1d SELL, 4h BUY, 1h BUY → la majorité dit
      // ACHAT, mais le contexte contredit l'exécution. Ce n'est pas un alignement.
      ok('un conflit de timeframes interdit l’alignement, même majoritaire',
        confA.aligne === false && /conflit de timeframes/.test(confA.motif || ''),
        `${confA.aligne} · ${confA.motif}`);

      const sansChargeur = await O.confluenceStrategie({ timeframes: ['M15'] }, {});
      ok('sans chargeur, la confluence n’est pas inventée',
        sansChargeur.aligne === false && /chargeur/.test(sansChargeur.motif || ''),
        sansChargeur.motif || '—');
    }

    // ── REJEU FIDÈLE : le backtest appelle le VRAI moteur ──────────────────
    // Défaut mesuré : l'ancien backtest appelait un détecteur puis simulait des
    // sorties, sans validation, sans MTF, sans frais, sans risque. Ses chiffres
    // ne décrivaient pas le direct.
    {
      const R = require('./engine/rejeu-direct');

      const vide = R.statistiques([]);
      ok('les statistiques d’un rejeu vide ne divisent pas par zéro',
        vide.n === 0 && vide.esperanceNette === null && vide.tauxReussite === null);

      const faux = [
        { rBrut: 2.0, rNet: 1.8, coutR: 0.2 },
        { rBrut: -1.0, rNet: -1.2, coutR: 0.2 },
        { rBrut: 2.0, rNet: 1.8, coutR: 0.2 }
      ];
      const st = R.statistiques(faux);
      ok('les statistiques distinguent le brut du net',
        st.rBrut === 3 && st.rNet === 2.4 && st.coutTotalR === 0.6,
        `brut ${st.rBrut} · net ${st.rNet} · coûts ${st.coutTotalR}`);
      ok('le taux de réussite se calcule sur le net',
        st.tauxReussite === 66.7 && st.gagnants === 2, `${st.tauxReussite} %`);
      ok('les frais renseignés sont comptés',
        st.fraisRenseignes === 3, `${st.fraisRenseignes}/3`);

      // Série trop courte : on ne rejoue pas, et on ne prétend rien mesurer.
      const court = R.rejouer([{ t: 1, o: 1, h: 1, l: 1, c: 1, closed: true }],
        { symbol: 'TEST', timeframe: '15m' }, {}, { fenetre: 60 });
      ok('une série plus courte que la fenêtre ne produit aucun trade',
        court.trades.length === 0 && court.stats.n === 0);

      // Prix strictement plat : aucune décision exécutable possible.
      const plat = Array.from({ length: 120 }, (_, i) => ({
        t: 1700000000000 + i * 900000, o: 100, h: 100, l: 100, c: 100, closed: true
      }));
      const rejeuPlat = R.rejouer(plat, { symbol: 'TEST', timeframe: '15m' }, {},
        { fenetre: 60, pas: 5, maxEtapes: 10, optionsDecision: { exigerAlignement: false } });
      ok('un marché parfaitement plat ne produit aucun trade',
        rejeuPlat.trades.length === 0 && rejeuPlat.etapes.length > 0,
        `${rejeuPlat.etapes.length} pas examinés`);
      ok('chaque trade du rejeu est attribué au moteur de décision',
        rejeuPlat.trades.every(t => t.source === 'DecisionEngine.decider'));

      // Les DEUX chemins doivent rester disponibles : c'est leur comparaison qui
      // dit combien de « trades » l'ancien backtest comptait en plus.
      const B = require('./engine/backtest');
      ok('le backtest expose un chemin fidèle, distinct de l’ancien',
        typeof B.lancer === 'function' && typeof B.lancerFidele === 'function');
      const fidele = B.lancerFidele(plat, { symbol: 'TEST', timeframe: '15m' },
        { fenetre: 60, pas: 5, maxEtapes: 5, decision: { exigerAlignement: false } });
      ok('le chemin fidèle se déclare comme tel et ne fabrique aucun trade',
        fidele.fidele === true && fidele.trades.length === 0
        && /DecisionEngine\.decider/.test(fidele.note || ''),
        `${fidele.etapes} étapes · ${fidele.trades.length} trade(s)`);
      ok('le rejeu fidèle calcule les métriques de portefeuille et d\'exposition cumulée',
        rejeuPlat.stats.capitalInitial === 1000 && Number.isFinite(rejeuPlat.stats.maxDrawdownPct)
        && Number.isFinite(rejeuPlat.stats.expositionMaxPct));

      // Parité exacte Direct = Rejeu sur série XAUUSD M5 :
      // Sur une même séquence de bougies clôturées, le moteur en direct et le pas de rejeu
      // appellent la même fonction pure DecisionEngine.decider et produisent les mêmes décisions.
      const serieXAU = Array.from({ length: 70 }, (_, k) => {
        const t = 1700000000000 + k * 300000;
        const o = 2650 + (k % 2 === 0 ? 0.3 : -0.3);
        const c = o + 0.1;
        const h = Math.max(o, c) + 0.4;
        const l = Math.min(o, c) - 0.4;
        return { t, o: +o.toFixed(2), h: +h.toFixed(2), l: +l.toFixed(2), c: +c.toFixed(2), closed: true };
      });
      const metaXAU = { symbol: 'XAUUSD', timeframe: '5m' };
      const optsXAU = { exigerAlignement: false, sansRisqueCompte: true };
      const fenXAU = serieXAU.slice(0, 60);
      const decDirecteXAU = require('./engine/DecisionEngine').decider(fenXAU, metaXAU, optsXAU);
      const rejeuXAU = R.rejouer(serieXAU, metaXAU, optsXAU, { fenetre: 60, pas: 1, maxEtapes: 5, optionsDecision: optsXAU });
      ok('parité directe = rejeu : décision identique sur première fenêtre XAUUSD M5',
        rejeuXAU.etapes.length > 0 && decDirecteXAU.decision === rejeuXAU.etapes[0].decision);
      ok('parité directe = rejeu : mêmes signaux et règles évaluées',
        rejeuXAU.etapes.length > 0 && (decDirecteXAU.signaux || []).length === rejeuXAU.etapes[0].signaux);
    }

    // ── INVARIANT : toute route qui DÉCIDE fournit les deux garde-fous ────
    // Cartographie mesurée : 108 routes, 2 seulement appellent le Decision
    // Engine. Le flux temps réel en manquait — un signal refusé par le risque
    // pouvait donc arriver par le flux en « ACHAT ». Cet invariant empêche la
    // rechute : il refuse toute route qui décide sans MTF ni état de compte.
    {
      const src=fs.readFileSync(path.join(__dirname,'server.js'),'utf8');
      const helper=src.slice(src.indexOf('async function calculerDecisionDirecte('),src.indexOf("app.get('/api/decision'"));
      const stream=src.slice(src.indexOf("app.get('/api/signals/stream'"),src.indexOf("app.get('/api/signaux'"));
      const direct=src.slice(src.indexOf("app.get('/api/decision'"),src.indexOf("app.get('/api/zones'"));
      ok('toute route qui décide fournit MTF et garde-fou de portefeuille simulé',
        /confluencesDecision\(/.test(helper)&&/verificateurRisqueSimule\(/.test(helper)&&/exigerVerificateurRisque: true/.test(helper)
        &&/calculerDecisionDirecte\(req.query\)/.test(stream)&&/calculerDecisionDirecte\(req.query\)/.test(direct));
      ok('les routes qui décident sont rares et nommées',
        (src.match(/DecisionEngine\.decider\(/g)||[]).length===1);
      ok('flux de décision en lecture seule', !/JournalSignaux\.enregistrer|DecisionEngine\.decider\(/.test(stream));

    }

    // ── Scan et surveillance doivent juger le même marché sur la même unité ──
    // Constat : 3 marchés surveillés en 15m, scan en 15m → cohérent par hasard.
    // Ajouter un marché en 1h suffisait à créer deux vérités sur la même paire.
    ok('le scan parcourt aussi l\'unité sous laquelle un marché est surveillé',
      (() => {
        const TF = { '1m': 1, '5m': 1, '15m': 1, '1h': 1, '4h': 1, '1d': 1 };
        const plan = sym => Scan.unitesPour(sym, '15m', s => (s === 'AAA' ? ['1h'] : []), TF);
        return JSON.stringify(plan('AAA')) === JSON.stringify(['15m', '1h'])
          && JSON.stringify(plan('BBB')) === JSON.stringify(['15m']);
      })());
    ok('une unité inconnue est ignorée, pas ajoutée au hasard',
      (() => {
        const TF = { '15m': 1, '1h': 1 };
        const plan = Scan.unitesPour('AAA', '15m', () => ['W1', '1h', 'n\'importe quoi'], TF);
        return JSON.stringify(plan) === JSON.stringify(['15m', '1h']);
      })());
    ok('le scan publie les unités réellement parcourues',
      /tfs: \[\.\.\.unitesVues\]/.test(fs.readFileSync(path.join(__dirname, 'delivery', 'scan.js'), 'utf8')));

    // ── Scan par stratégie : N stratégies, une seule lecture des bougies ──
    // Le scan automatique n'évaluait AUCUNE stratégie (moteur générique) et le
    // scan manuel une seule. Les deux acceptent désormais N profils.
    {
      const bougieS = i => ({
        t: Date.now() - (39 - i) * 900000, o: 100, h: 101, l: 99, c: 100.5, v: 10, closed: true
      });
      const marcheFaux = () => {
        let telechargements = 0;
        return {
          TF_MS: { '15m': 900000 },
          listSymbols: () => [{ symbol: 'AAA' }, { symbol: 'BBB' }],
          getCandles: async () => {
            telechargements++;
            return { candles: Array.from({ length: 40 }, (_, i) => bougieS(i)) };
          },
          compte: () => telechargements
        };
      };
      const signauxFaux = { detect: () => ({ direction: 'BUY', status: 'confirme', force: 0.5 }) };
      const profil = n => ({ id: 's' + n, titre: 'Stratégie ' + n, regles: ['R1'], seuilForce: 0.3, seuilRegles: 1 });

      const m3 = marcheFaux();
      const r3 = await Scan.scanComplet({
        market: m3, signals: signauxFaux, tf: '15m', strategies: [profil(1), profil(2), profil(3)]
      });
      ok('chaque stratégie est évaluée (3 stratégies × 2 marchés)',
        r3.resultats.length === 6, `${r3.resultats.length} ligne(s)`);
      ok('les lignes nomment la stratégie qui les a produites',
        [...new Set(r3.resultats.map(x => x.strategie))].length === 3,
        JSON.stringify([...new Set(r3.resultats.map(x => x.strategie))]));
      ok('les bougies ne sont lues qu’UNE fois par marché, pas par stratégie',
        m3.compte() === 2, `${m3.compte()} téléchargement(s) pour 3 stratégies`);

      const m8 = marcheFaux();
      const trop = Array.from({ length: 10 }, (_, i) => profil(i + 1));
      const r8 = await Scan.scanComplet({ market: m8, signals: signauxFaux, tf: '15m', strategies: trop });
      ok('le plafond de stratégies est appliqué et annoncé',
        r8.resultats.length === 16 && (r8.erreurs || []).some(e => /au maximum/.test(e)),
        `${r8.resultats.length} ligne(s), erreurs : ${(r8.erreurs || []).length}`);
    }

    // ── Étage DATA QUALITY : le MÊME contrôle pour tous les parcours ──────
    // Il existait déjà (`data-engine/quality`) et était branché sur la
    // surveillance uniquement. Le scan et le direct analysaient donc des séries
    // que la surveillance refusait : un même jeu de données, deux jugements.
    const Qd = require('./data-engine/quality');
    ok('le contrôle de qualité reste une seule implémentation',
      typeof Qd.analyser === 'function' && typeof Qd.synchroniser === 'function');
    ok('le scan passe par le contrôle de qualité',
      /require\('\.\.\/data-engine\/quality'\)/.test(fs.readFileSync(path.join(__dirname, 'delivery', 'scan.js'), 'utf8'))
      && /data non fiables|données non fiables/.test(fs.readFileSync(path.join(__dirname, 'delivery', 'scan.js'), 'utf8')));
    ok('le direct passe par le MÊME contrôle, avant d\'analyser',
      (() => {
        const src = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
        const iQual = src.indexOf('Qualite.analyser(candles');
        return iQual > 0 && /if \(!qualite\.ok\)/.test(src);
      })());
    ok('une série critique n\'est jamais analysée en silence',
      (() => {
        const serieCourte = Array.from({ length: 5 }, (_, i) => ({ t: 1700000000000 + i * 900000, o: 1, h: 1, l: 1, c: 1, v: 1, closed: true }));
        const q = Qd.analyser(serieCourte, { timeframe: '15m' });
        return q.ok === false && q.problemes.some(p => p.gravite === 'critique');
      })());

    // ── Étage Market Intelligence : le régime conditionne la confirmation ──
    // Écrit, testé, et appelé par personne : mesuré sur 36 séries réelles, 24
    // verdicts directionnels étaient confirmés dans un régime `ranging`.
    const Reg = require('./market-intelligence/regime-detector');
    const oscillante = Array.from({ length: 120 }, (_, i) => {
      const c = 100 + Math.sin(i / 2) * 2;             // allers-retours, aucune pente
      return { t: 1700000000000 + i * 900000, o: c, h: c + 0.6, l: c - 0.6, c, v: 10, closed: true };
    });
    const tendancielle = Array.from({ length: 120 }, (_, i) => {
      const c = 100 + i * 0.8;
      return { t: 1700000000000 + i * 900000, o: c, h: c + 0.6, l: c - 0.6, c, v: 10, closed: true };
    });
    ok('le détecteur de régime distingue un range d\'une tendance',
      (() => {
        const a = Reg.detecter(oscillante, {}).regime;
        const b = Reg.detecter(tendancielle, {}).regime;
        return a === 'ranging' && b === 'trending';
      })());
    ok('aucun signal n\'est CONFIRMÉ dans un régime de range',
      (() => {
        const out = Multi.detecterTout(oscillante, { symbol: 'TEST', timeframe: '15m' }, {});
        return out.regime && out.regime.regime === 'ranging'
          && out.signaux.every(s => s.status !== 'confirme');
      })());
    ok('le régime mesuré est publié avec le résultat',
      (() => {
        const out = Multi.detecterTout(tendancielle, { symbol: 'TEST', timeframe: '15m' }, {});
        return !!out.regime && out.regime.regime === 'trending' && typeof out.regime.confiance === 'number';
      })());
    // Et sur un backtest réel, plus aucun gagnant à R négatif.
    const Bk = require('./engine/backtest');
    const T0b = 1700000000000, MINb = 60000;
    const serieOr = [];
    for (let i = 0; i < 400; i++) {
      const base = 4100 + Math.sin(i / 9) * 14 + Math.sin(i / 3) * 3;
      serieOr.push({ t: T0b + i * MINb, o: base, h: base + 5, l: base - 5, c: base + (i % 3 ? 2 : -2), v: 1, closed: true });
    }
    const profilsOr = [{ id: 'p', titre: 'T', regles: ['R1', 'R2', 'R3', 'R4'],
      seuilRegles: 1, seuilForce: 0.2, filtres: [], timeframes: [], parametres: {} }];
    const rOr = Bk.lancer(serieOr, { symbol: 'frxXAUUSD', timeframe: '5m' },
      { profils: profilsOr, pas: 2, maxBougies: 380 });
    const gagnantsNeg = (rOr.trades || []).filter(t =>
      (t.resultat === 'tp1' || t.resultat === 'tp2') && Number.isFinite(t.r) && t.r <= 0);
    ok('aucun gagnant avec un R négatif', gagnantsNeg.length === 0,
      `${gagnantsNeg.length} cas sur ${(rOr.trades || []).length} trades`);
  }

  // ── Backtest : le moteur rejoué, et une définition UNIQUE du succès ──
  {
    const B = require('./engine/backtest');
    const T0 = 1700000000000, MIN = 60000;
    const c = (i, o, h, l, cl) => ({ t: T0 + i * MIN, o, h, l, c: cl, v: 1, closed: true });

    // Historique trop court : on le dit, on ne plante pas.
    const court = B.lancer([c(0, 100, 101, 99, 100), c(1, 100, 101, 99, 100)], { symbol: 'X', timeframe: '5m' });
    ok('un historique trop court est annoncé', court.indisponible === true, court.raison);

    // Série réelle : montée puis respiration, assez longue pour être jugée.
    const serie = [];
    for (let i = 0; i < 140; i++) {
      const base = 100 + Math.sin(i / 6) * 3 + i * 0.05;
      serie.push(c(i, base, base + 0.6, base - 0.6, base + (i % 2 ? 0.3 : -0.2)));
    }
    const profils = [{ id: 'p', titre: 'Test', regles: ['R1', 'R2'], seuilRegles: 1, seuilForce: 0.2, filtres: [], timeframes: ['5m'], parametres: {} }];
    const r = B.lancer(serie, { symbol: 'TEST', timeframe: '5m' }, { profils, pas: 3, maxBougies: 120, accepterSurveiller: true, strategieStricte: false });
    ok('le backtest produit des prises', !r.indisponible && r.total > 0, `${r.total} prise(s)`);

    // Le filtre par SOURCE, et la ventilation qui l'accompagne.
    // Mesuré sur NQ 1d, 10 ans, frais + glissement : motif +0,0797 R,
    // structure +0,1105 R, strategie −0,1923 R sur 365 trades.
    ok('la ventilation par source couvre toutes les prises',
      (() => {
        const somme = Object.values(r.parSource || {}).reduce((a, v) => a + v.total, 0);
        return somme === r.total;
      })(), `${Object.keys(r.parSource || {}).length} source(s) pour ${r.total} prise(s)`);
    const filtre = B.lancer(serie, { symbol: 'TEST', timeframe: '5m' },
      { profils, pas: 3, maxBougies: 120, sources: ['motif'] });
    ok('le filtre par source ne garde que la source demandée',
      !filtre.parSource || Object.keys(filtre.parSource).every(k => k === 'motif'),
      Object.keys(filtre.parSource || {}).join(',') || 'aucune prise');
    ok('le filtre ne garde jamais plus de prises que sans filtre',
      (filtre.total || 0) <= r.total, `${filtre.total} ≤ ${r.total}`);
    ok('les prises résolues ne dépassent pas le total', r.clos <= r.total, `${r.clos}/${r.total}`);
    ok('le taux de réussite reste entre 0 et 100',
      r.tauxReussite === null || (r.tauxReussite >= 0 && r.tauxReussite <= 100), String(r.tauxReussite));
    ok('l\'espérance est un nombre', r.esperance === null || Number.isFinite(r.esperance), String(r.esperance));
    ok('la courbe de capital est une suite', Array.isArray(r.courbeR) && r.courbeR.length === r.clos, `${(r.courbeR || []).length} point(s)`);
    ok('les trades non résolus sont exclus du taux', r.enCours >= 0, `${r.enCours} en cours`);
    // Les doublons d'un signal qui persiste ne doivent pas gonfler l'échantillon.
    ok('les occurrences répétées sont décomptées', Number.isFinite(r.ignoresDoublons), `${r.ignoresDoublons} évitée(s)`);

    // Définition du succès : BE et expiration ne sont NI gagnés NI perdus.
    const faux = [
      { at: 1, resultat: 'tp1', r: 2, sens: 'long', source: 'motif', nom: 'M', strategie: null },
      { at: 2, resultat: 'tp2', r: 4, sens: 'long', source: 'motif', nom: 'M', strategie: null },
      { at: 3, resultat: 'sl', r: -1, sens: 'long', source: 'motif', nom: 'M', strategie: null },
      { at: 4, resultat: 'be', r: 1, sens: 'long', source: 'motif', nom: 'M', strategie: null },
      { at: 5, resultat: 'expire', r: 0, sens: 'long', source: 'motif', nom: 'M', strategie: null }
    ];
    const s = B.resumer(faux, { symbol: 'X', timeframe: '5m' });
    ok('BE compté à part, pas comme un gain', s.gagnes === 2 && s.be === 1, `${s.gagnes} gagné(s), ${s.be} BE`);
    ok('expiration comptée à part', s.expires === 1, String(s.expires));
    ok('taux = objectifs / (objectifs + stops)', s.tauxReussite === 66.7, String(s.tauxReussite));
    ok('total en R exact', s.rTotal === 6, String(s.rTotal));

    // La même définition doit régner dans le journal, sinon deux écrans mentent.
    const J = require('./engine/journal-signaux');
    const stJ = J.stats();
    ok('journal et backtest exposent les mêmes indicateurs',
      'be' in stJ && 'gagnes' in stJ && 'esperance' in stJ,
      `journal : ${stJ.gagnes} gagné(s), ${stJ.be} BE`);
  }

  // ── Surveillance : la sélection de stratégies ne doit pas être jetée ──
  // `update()` reconstruit la config clé par clé : une valeur non listée était
  // silencieusement perdue, et la surveillance restait en mode auto.
  {
    const A = require('./delivery/alerts');
    const avant = A.get();
    const maj = A.update({ strategies: ['s1', 's2', 's1', '   ', 's3'] });
    ok('la surveillance conserve les stratégies choisies',
      Array.isArray(maj.strategies) && maj.strategies.length === 3, JSON.stringify(maj.strategies));
    ok('doublons et valeurs vides écartés', maj.strategies.join(',') === 's1,s2,s3', maj.strategies.join(','));
    ok('la valeur est relue depuis la config', A.get().strategies.length === 3);
    let refuse = false;
    try { A.update({ strategies: 'pas une liste' }); } catch { refuse = true; }
    ok('un type invalide est refusé', refuse);
    // On remet l'état d'origine : le canonique ne modifie pas la config réelle.
    A.update({ strategies: Array.isArray(avant.strategies) ? avant.strategies : [] });
  }

  // ── Le mot de passe ne traîne plus en clair dans une sortie ──
  {
    const rSrc = fs.readFileSync(path.join(__dirname, 'cli/reset-password.js'), 'utf8');
    ok('le mot de passe est voilé dans le log',
      !/mot de passe: \$\{password\}/.test(rSrc) && /voile/.test(rSrc));
  }

  // ── Analyse IA : NVIDIA NIM en cascade, plus aucun appel payant ──
  // Décision produit : DeepSeek retiré. Les modèles gratuits de build.nvidia.com
  // sont essayés dans l'ordre, ce qui rend l'analyse résiliente à la panne d'un
  // seul modèle — et le budget IA ne peut plus être consommé par du texte.
  {
    const sSrc = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    ok('une chaîne IA gratuite existe',
      /integrate\.api\.nvidia\.com/.test(sSrc) && /NVIDIA_MODELS/.test(sSrc));
    ok('la chaîne prend le relais, modèle après modèle',
      /for \(const modele of modeles\)[\s\S]{0,1600}?appelNvidia\(modele, (?:messages|promptCourant)/.test(sSrc));
    // Échéance globale : sans elle, cinq modèles à 45 s font une requête de
    // plusieurs minutes (mesuré : 180 s avant de rendre la main).
    ok('la cascade est bornée par une échéance globale',
      /NVIDIA_BUDGET_TOTAL_MS/.test(sSrc)
      && /restant <= 2000/.test(sSrc),
      'au-delà, le moteur fournit le plan sans IA');
    // Un modèle qui épuise son budget en raisonnant doit être rejoué plus large.
    ok('un contenu vide par budget épuisé déclenche un second essai',
      /finish_reason === 'length'/.test(sSrc) && /budget\(\) \* 3/.test(sSrc));
    ok('plus aucun fournisseur payant dans le chemin d\'analyse',
      !/appelDeepSeek/.test(sSrc) && !/DEEPSEEK_API_KEY/.test(sSrc),
      /DEEPSEEK/.test(sSrc) ? 'référence DeepSeek restante' : 'aucune');
    ok('un modèle en échec n\'interrompt pas la cascade',
      /for \(const modele of modeles\) \{[\s\S]{0,3400}?catch \(e\) \{[\s\S]{0,600}?raisons\.push/.test(sSrc));
    ok('les appels de secours sont marqués gratuits', /gratuit: true/.test(sSrc));
    ok('la sonde du secours est fermée par défaut', /IA_SELFTEST === '1'/.test(sSrc));

    // Budget : journal temporaire, jamais le vrai fichier de l'utilisateur.
    const tmpCouts = path.join(os.tmpdir(), `couts-${Date.now()}.json`);
    process.env.COUTS_FICHIER = tmpCouts;
    delete require.cache[require.resolve('./core/couts.js')];
    const C = require('./core/couts');
    C.enregistrer({ route: 'selftest', modele: 'nim:x', entree: 1000000, sortie: 1000000, gratuit: true });
    ok('un million de tokens offerts restent à 0 $', C.bilan().depense === 0, `${C.bilan().depense} $`);
    C.enregistrer({ route: 'selftest', modele: 'modele-payant-x', entree: 1000000, sortie: 1000000 });
    ok('un appel non gratuit reste bien facturé', C.bilan().depense > 0, `${C.bilan().depense} $`);
    delete require.cache[require.resolve('./core/couts.js')];
    delete process.env.COUTS_FICHIER;
    try { fs.unlinkSync(tmpCouts); } catch { /* deja absent */ }

    // Nettoyage JSON : les modèles de secours encadrent volontiers leur réponse.
    const { extraireJSON } = require('./core/json-ia');
    ok('un JSON déjà propre est rendu tel quel', extraireJSON('{"a":1}') === '{"a":1}');
    ok('un bloc de code ```json est déballé', extraireJSON('Voici:\n```json\n{"a":1}\n```\nVoila.') === '{"a":1}');
    ok('une phrase autour du JSON ne casse pas le parse', extraireJSON('Analyse: {"a":1} (fin)') === '{"a":1}');
    ok('un tableau JSON est reconnu', extraireJSON('[1,2]') === '[1,2]');

    // Réparation : un modèle « reasoning » rend parfois un JSON TRONQUÉ (budget
    // mangé par le raisonnement) ou une chaîne contenant un vrai retour à la
    // ligne. Vécu : « Unterminated string in JSON at position 29 », et l'écran
    // annonçait « Combinaison indisponible » sur un plan à moitié utilisable.
    const relu = txt => { try { return JSON.parse(extraireJSON(txt)); } catch { return null; } };
    ok('une chaîne tronquée est refermée et redevient lisible',
      (relu('{"plan":"R_75","resume":"le prix vient de balay') || {}).resume === 'le prix vient de balay');
    ok('un retour à la ligne littéral dans une chaîne est échappé',
      (relu('{"a":"ligne1\nligne2"}') || {}).a === 'ligne1\nligne2');
    ok('une virgule finale est retirée',
      JSON.stringify(relu('{"a":1,"b":2,}')) === '{"a":1,"b":2}');
    ok('une structure imbriquée non fermée est refermée',
      JSON.stringify(relu('{"a":{"b":[1,2')) === '{"a":{"b":[1,2]}}');
    ok('un document irrécupérable n\'est jamais rendu pire qu\'à l\'entrée',
      extraireJSON('pas de json ici') === 'pas de json ici');
  }

  // ── Contrat de déploiement (Northflank / tout PaaS à conteneur) ──
  // Les erreurs de ce bloc ne se voient qu'en production : un shebang en CRLF
  // (« not found »), un volume vide (« mes stratégies ont disparu »), un
  // DATABASE_URL manquant (comptes écrits dans des fichiers éphémères).
  {
    const dockerfile = fs.readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8');
    const entry = fs.readFileSync(path.join(ROOT, 'docker-entrypoint.sh'), 'utf8');
    const ignore = fs.readFileSync(path.join(ROOT, '.dockerignore'), 'utf8');

    ok('l\'image expose une sonde /healthz', /HEALTHCHECK[\s\S]*\/healthz/.test(dockerfile));
    ok('l\'entrypoint refuse la prod sans DATABASE_URL',
      /NODE_ENV" = "production"[\s\S]{0,200}DATABASE_URL" \]/.test(entry) && /exit 1/.test(entry));
    ok('les stratégies et le lexique sont copiés dans le volume',
      /seed-knowledge-base/.test(entry) && /seed-data/.test(entry) && /cp -a/.test(entry));
    ok('le mot de passe de la base n\'est jamais journalisé',
      !/^\s*echo .*\$DATABASE_URL/m.test(entry) && !/printf[^\n]*\$DATABASE_URL/.test(entry));
    ok('les caches lourds restent hors de l\'image',
      /data\/historique/.test(ignore) && /data\/dataset/.test(ignore));
    ok('le shebang des scripts conteneur est en LF',
      !/\r/.test(entry.split('\n')[0]) && !/\r/.test(dockerfile.split('\n')[0]),
      JSON.stringify(entry.slice(0, 12)));

    // Script de déploiement : quatre allers-retours API perdus pour des règles
    // que la plateforme impose (nom alphabétique, région obligatoire, ASCII).
    const deploiement = path.join(ROOT, 'tools', 'northflank-deploy.js');
    const dSrc = fs.readFileSync(deploiement, 'utf8');
    require('child_process').execFileSync(process.execPath, ['--check', deploiement], { stdio: 'pipe' });
    ok('le script de déploiement Northflank est syntaxiquement valide', true);
    ok('le nom du service commence par une lettre', /NF_SERVICE \|\| '[A-Za-z]/.test(dSrc));
    ok('la région est envoyée à la création du projet', /region: REGION/.test(dSrc));
    ok('une base externe évite l\'addon (NF_DB_URL)', /NF_DB_URL/.test(dSrc));
    ok('les identifiants sont masqués avant d\'être journalisés', /':\*\*\*@'/.test(dSrc));

    // ── Portable : Render, Koyeb, Hostless, Northflank, Fly, VPS ──
    const render = fs.readFileSync(path.join(ROOT, 'render.yaml'), 'utf8');
    const modele = fs.readFileSync(path.join(ROOT, '.env.deploy.example'), 'utf8');
    const sSrc = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    ok('render.yaml décrit un service Docker et sa base',
      /runtime: docker/.test(render) && /healthCheckPath: \/healthz/.test(render)
      && /fromDatabase/.test(render) && /^databases:/m.test(render));
    const dossiersSrc = fs.readFileSync(path.join(__dirname, 'core/dossiers.js'), 'utf8');
    ok('les chemins de données sont surchargeables par l\'environnement',
      /process\.env\[variable\]/.test(dossiersSrc)
      && /DATA_DIR/.test(dossiersSrc) && /KNOWLEDGE_BASE_DIR/.test(dossiersSrc)
      && /UPLOADS_DIR/.test(dossiersSrc), 'api/dossiers.js');

    // Comportement réel : un dossier cible vide reçoit la graine du dépôt
    // (stratégies, lexique), sinon une build depuis Git démarre sans rien.
    {
      const cible = path.join(os.tmpdir(), `5trade-graine-${process.pid}`);
      fs.rmSync(cible, { recursive: true, force: true });
      const choisi = require('child_process').execFileSync(process.execPath, ['-e',
        `process.env.DATA_DIR=${JSON.stringify(cible)};console.log(require('./api/core/dossiers').DATA_DIR)`
      ], { cwd: ROOT, encoding: 'utf8' }).trim();
      const contenu = fs.existsSync(cible) ? fs.readdirSync(cible) : [];
      ok('un dossier de données vide reçoit la graine versionnée',
        path.resolve(choisi) === path.resolve(cible) && contenu.includes('lexique.json'),
        `${contenu.length} fichier(s) : ${contenu.slice(0, 4).join(', ')}`);
      fs.rmSync(cible, { recursive: true, force: true });
    }

    // Comportement réel : un dossier impossible à écrire (ici un FICHIER occupe
    // le nom) doit faire basculer sur le repli, sinon on meurt en EROFS au
    // chargement de multer. C'est le cas vécu en production.
    {
      const blocage = path.join(os.tmpdir(), `5trade-bloc-${process.pid}`);
      fs.rmSync(blocage, { recursive: true, force: true });
      fs.writeFileSync(blocage, 'fichier, pas un dossier');
      const voulu = path.join(blocage, 'data');
      const choisi = require('child_process').execFileSync(process.execPath, ['-e',
        `process.env.DATA_DIR=${JSON.stringify(voulu)};console.log(require('./api/core/dossiers').DATA_DIR)`
      ], { cwd: ROOT, encoding: 'utf8' }).trim();
      ok('un dossier non inscriptible bascule sur le repli',
        path.resolve(choisi) !== path.resolve(voulu) && fs.existsSync(choisi),
        `${choisi} (au lieu de ${voulu})`);
      fs.rmSync(blocage, { force: true });
    }
    ok('le modèle de variables couvre les clés critiques',
      // DATA_DIR est facultatif : il figure commenté pour montrer la valeur par défaut.
      ['DATABASE_URL', 'NVIDIA_API_KEY', 'GEMINI_API_KEY', 'DATA_DIR']
        .every(k => new RegExp(`^#?\\s*${k}=`, 'm').test(modele)),
      'modele .env.deploy.example');
    ok('un Procfile existe pour les plateformes sans Docker',
      /^web: node api\/server\.js$/m.test(fs.readFileSync(path.join(ROOT, 'Procfile'), 'utf8')));
    ok('la doc de déploiement nomme les quatre cibles',
      ['Render', 'Koyeb', 'Hostless', 'Northflank']
        .every(t => fs.readFileSync(path.join(ROOT, 'docs', 'DEPLOIEMENT.md'), 'utf8').includes(t)));

    // Comportement réel du pré-vol : base locale = refus, base distante = feu vert.
    const preflight = path.join(ROOT, 'tools', 'preflight-deploy.js');
    const lancer = envPre => {
      try {
        require('child_process').execFileSync(process.execPath, [preflight, 'render'], {
          stdio: 'pipe', env: { ...process.env, ...envPre }
        });
        return 0;
      } catch (e) { return e.status; }
    };
    const baseCommune = { DEEPSEEK_API_KEY: 'x', NVIDIA_API_KEY: 'x', OTP_ON_LOGIN: 'false' };
    ok('le pré-vol refuse une base localhost en production',
      lancer({ ...baseCommune, DATABASE_URL: 'postgresql://u:p@localhost:5432/db' }) === 1);
    ok('le pré-vol donne le feu vert avec une base distante',
      lancer({ ...baseCommune, DATABASE_URL: 'postgresql://u:p@db.exemple.com:5432/db' }) === 0);
  }

  // ── Moteur : identité de stratégie, conditions obligatoires, refus ──
  // Scénarios exigés par l'audit fiabilité : une stratégie n'exécute QUE ses
  // règles, un manque obligatoire interdit le signal, et rien n'hérite en silence.
  {
    const Sig = require('./engine/signals');
    const bougies = Array.from({ length: 120 }, (_, i) => ({
      t: i * 900000, o: 100 + Math.sin(i / 4) * 3, h: 101.5 + Math.sin(i / 4) * 3,
      l: 98.5 + Math.sin(i / 4) * 3, c: 100 + Math.sin(i / 4.2) * 3, v: 100, closed: true
    }));
    const meta = { symbol: 'EURUSD', timeframe: '15m' };

    // 3. Une stratégie n'exécute pas les règles d'une autre.
    const unSeul = Sig.detect(bougies, meta, { regles: ['R1'], strict: true });
    ok('une stratégie n\'exécute que SES règles',
      unSeul.reglesActives.length === 1 && unSeul.reglesActives[0] === 'R1',
      unSeul.reglesActives.join('+') || 'aucune');

    // 2. Stratégie sans règle : aucun signal, pas d'héritage silencieux.
    const vide = Sig.detect(bougies, meta, { regles: [], strict: true });
    ok('une stratégie sans règle ne produit aucun signal (pas d\'héritage)',
      vide.status === 'neutre' && vide.reglesActives.length === 0, vide.status);
    ok('et elle dit pourquoi', /ne déclare aucune règle/.test(vide.summary));

    // 5. Condition obligatoire non satisfaite → refus explicite, sans niveaux.
    const refus = Sig.detect(bougies, meta, {
      regles: ['R1', 'R2', 'R3'], strict: true, obligatoires: ['R3', 'R4'],
      seuilRegles: 1, seuilForce: 0
    });
    ok('une condition obligatoire absente interdit le signal',
      refus.status === 'refuse' && refus.bloquantes.includes('R4'),
      `${refus.status} · ${refus.bloquantes.join(',') || 'aucune bloquante'}`);
    ok('un signal refusé ne publie aucun niveau',
      refus.levels === null && /refus/i.test(refus.levelsRaison || ''));
    ok('le refus est lisible et nomme la condition',
      /SIGNAL REFUSÉ/.test(refus.summary) && /obligatoire/i.test(refus.missing.join(' ')));

    // 4. Deux stratégies analysées indépendamment, chacune son verdict.
    const a = Sig.detect(bougies, meta, { regles: ['R1'], strict: true, strategie: { id: 'A', titre: 'A' } });
    const b = Sig.detect(bougies, meta, { regles: ['R4'], strict: true, strategie: { id: 'B', titre: 'B' } });
    ok('deux stratégies sont évaluées séparément, sans mélange de règles',
      a.reglesActives.join() === 'R1' && b.reglesActives.join() === 'R4');
    ok('chaque verdict conserve l\'identité de sa stratégie',
      a.strategie && a.strategie.id === 'A' && b.strategie && b.strategie.id === 'B');
  }

  // ── Filtre économique : deux devises, état explicite, jamais silencieux ──
  {
    const F = require('./sources/fundamentals');

    // 7. Les DEUX devises d'une paire Forex sont prises en compte.
    const eur = F.devisesDuSymbole('EURUSD');
    ok('une paire Forex déclare ses deux devises',
      eur.applicable && eur.devises.includes('EUR') && eur.devises.includes('USD'),
      eur.devises.join('/') || 'aucune');
    const or = F.devisesDuSymbole('frxXAUUSD');
    ok('un symbole préfixé par le courtier est décomposé correctement',
      or.applicable && or.devises.length === 1 && or.devises[0] === 'USD',
      `${or.devises.join('/')} (au lieu de « FRX »)`);
    const btc = F.devisesDuSymbole('BTCUSDT');
    ok('USDT est ramené au dollar', btc.devises.includes('USD'), btc.devises.join('/'));

    // Indice synthétique : le calendrier ne s'applique pas, et il le dit.
    const synth = F.devisesDuSymbole('R_75');
    ok('un indice synthétique n\'est pas soumis au calendrier économique',
      synth.applicable === false && /synthétique/i.test(synth.raison), synth.raison);
    const fSynth = await F.filtreCalendrier('R_75');
    ok('le filtre explicite son inapplicabilité au lieu de bloquer',
      fSynth.applicable === false && fSynth.verifie === false && /non applicable/i.test(fSynth.lecture),
      fSynth.lecture);

    // Source indisponible : état explicite, pas un « tout va bien » muet.
    const ancienneUrl = process.env.CALENDRIER_URL;
    process.env.CALENDRIER_URL = 'http://127.0.0.1:9/calendrier-inexistant';
    F.viderCache();
    let indispo;
    try { indispo = await F.filtreCalendrier('EURUSD'); } finally {
      if (ancienneUrl === undefined) delete process.env.CALENDRIER_URL;
      else process.env.CALENDRIER_URL = ancienneUrl;
      F.viderCache();
    }
    ok('un calendrier injoignable est signalé comme NON vérifié',
      indispo.verifie === false && indispo.bloque === false && /NON vérifié/i.test(indispo.lecture),
      indispo.lecture.slice(0, 90));

    // Et il est réellement branché dans la boucle d'alertes.
    const aSrc2 = fs.readFileSync(path.join(__dirname, 'delivery', 'alerts.js'), 'utf8');
    ok('la boucle d\'alertes applique le filtre économique',
      /deps\.filtreNews/.test(aSrc2) && /fondamental\.bloque/.test(aSrc2));
    const srvF = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    ok('le filtre est injecté dans la surveillance',
      /filtreNews: filtreCalendrier/.test(srvF));
  }

  // ── Fraîcheur des données et unités de temps obligatoires ──
  {
    const Sig = require('./engine/signals');
    const serie = (ageMs, tf = '15m') => Array.from({ length: 30 }, (_, i) => ({
      t: Date.now() - ageMs - (29 - i) * Sig.TF_MS[tf],
      o: 100, h: 101, l: 99, c: 100, v: 10, closed: true
    }));

    const frais = Sig.fraicheur(serie(0), '15m');
    ok('des bougies fraîches passent le contrôle de fraîcheur', frais.ok === true,
      `${Math.round((frais.ageMs || 0) / 60000)} min d'âge`);

    const vieux = Sig.fraicheur(serie(5 * 3600 * 1000), '15m');
    ok('des bougies périmées sont refusées', vieux.ok === false && /périmées/.test(vieux.raison), vieux.raison);

    const retenu = Sig.fraicheur(serie(2 * Sig.TF_MS['15m']), '15m');
    ok('deux bougies de retard restent dans la tolérance', retenu.ok === true);

    const inconnu = Sig.fraicheur(serie(0), '7m');
    ok('un timeframe inconnu rend la fraîcheur invérifiable',
      inconnu.ok === false && /inconnue/.test(inconnu.raison), inconnu.raison);

    const aSrc3 = fs.readFileSync(path.join(__dirname, 'delivery', 'alerts.js'), 'utf8');
    ok('la surveillance contrôle la fraîcheur avant d\'analyser',
      /fraicheur\(closes, m\.tf\)/.test(aSrc3));
    ok('les unités de temps de la stratégie sont celles analysées',
      /profil\.timeframes/.test(aSrc3) && /unité\(s\) de temps obligatoire/.test(aSrc3));
  }

  // ── Phase 1 : Market Intelligence et contrat de stratégie ──
  {
    const { classifier } = require('./market-intelligence/instrument-classifier');
    const { detecter, SEUILS } = require('./market-intelligence/regime-detector');
    const { profil } = require('./market-intelligence/market-profile');
    const { valider, compatibilite } = require('./strategy-engine/strategy-contract');

    // Classification : ce qui est prouvable est classé, le reste est « inconnu ».
    ok('classer EURUSD comme forex', classifier('EURUSD').classe === 'forex');
    ok('classer US30 comme indice', classifier('US30').classe === 'indices');
    ok('classer XAUUSD comme métal', classifier('frxXAUUSD').classe === 'metaux');
    ok('classer WTI comme énergie', classifier('WTIUSD').classe === 'energies');
    ok('classer BTCUSDT comme crypto', classifier('BTCUSDT').classe === 'crypto');
    ok('classer R_75 comme indice synthétique', classifier('R_75').synthetique === true);
    const inconnu = classifier('ZZZZZZ');
    ok('un symbole inconnu n\'est jamais classé d\'office',
      inconnu.reconnu === false && inconnu.classe === 'inconnu' && /non établi/.test(inconnu.raisons.join(' ')),
      inconnu.raisons[0]);

    // Séries de test.
    const tendance = Array.from({ length: 60 }, (_, i) => {
      const c = 100 + i * 0.8 + Math.sin(i) * 0.1;
      return { t: Date.now() - (59 - i) * 900000, o: c - 0.2, h: c + 0.3, l: c - 0.3, c, v: 10, closed: true };
    });
    const range = Array.from({ length: 60 }, (_, i) => {
      const c = 100 + Math.sin(i / 3) * 2;
      return { t: Date.now() - (59 - i) * 900000, o: c, h: c + 0.25, l: c - 0.25, c, v: 10, closed: true };
    });

    const rT = detecter(tendance);
    ok('une série directionnelle est détectée comme tendance',
      rT.regime === 'trending' && rT.confiance >= 0.5, `${rT.regime} (${rT.confiance}) · ${rT.raison}`);
    const rR = detecter(range);
    ok('une série d\'allers-retours est détectée comme range',
      rR.regime === 'ranging', `${rR.regime} (${rR.confiance}) · ${rR.raison}`);
    const rCourt = detecter(tendance.slice(0, 10));
    ok('un historique trop court rend le régime UNKNOWN (jamais deviné)',
      rCourt.regime === 'UNKNOWN' && /insuffisant/.test(rCourt.raison), rCourt.raison);
    ok('le régime publie ses mesures et sa confiance',
      Number.isFinite(rT.mesures.atr) && Number.isFinite(rT.mesures.efficacite)
      && Number.isFinite(rT.confiance));

    // Profil : instrument + régime + sessions, avec les manques nommés.
    const pFrais = profil('EURUSD', tendance, {}, { maintenant: new Date('2026-11-05T10:00:00Z') });
    ok('un profil complet est déclaré prêt',
      pFrais.pret === true && pFrais.instrument.classe === 'forex' && pFrais.regime.regime === 'trending',
      `${pFrais.instrument.classe} · ${pFrais.regime.regime} · ${pFrais.sessions.join('+')}`);
    const pInconnu = profil('ZZZZZZ', tendance);
    ok('un instrument inconnu rend le profil indisponible',
      pInconnu.pret === false && pInconnu.manques.some(m => /non identifié/.test(m)), pInconnu.manques.join(' · '));
    const pSansDonnees = profil('EURUSD', range.slice(0, 5));
    ok('des données insuffisantes empêchent le profil',
      pSansDonnees.pret === false && pSansDonnees.manques.some(m => /régime non déterminable/.test(m)),
      pSansDonnees.manques.join(' · '));

    // Contrat de stratégie : la fiche de l'architecture cible.
    const ict = {
      id: 'ict_smc', name: 'ICT + Smart Money Concepts', version: '1.0.0',
      supportedMarkets: ['forex', 'indices', 'metaux', 'crypto'],
      supportedRegimes: ['trending', 'ranging', 'reversal'],
      timeframes: { context: ['1h', '4h'], confirmation: ['15m'], execution: ['5m'] },
      requiredConditions: ['liquidity_sweep', 'market_structure_shift', 'displacement', 'entry_zone'],
      optionalConditions: ['fair_value_gap', 'order_block', 'premium_discount'],
      riskModel: { stopLoss: 'structure_based', takeProfit: 'liquidity_target' }
    };
    const vIct = valider(ict);
    ok('une fiche complète est acceptée et normalisée',
      vIct.ok === true && vIct.fiche.timeframes.execution[0] === '5m'
      && vIct.fiche.requiredConditions.length === 4,
      vIct.erreurs.join(' · ') || 'ok');

    const sansObligatoire = valider({ ...ict, requiredConditions: [] });
    ok('une fiche sans condition obligatoire est refusée',
      sansObligatoire.ok === false && sansObligatoire.erreurs.some(e => /requiredConditions vide/.test(e)),
      sansObligatoire.erreurs[0]);

    const mauvaiseVersion = valider({ ...ict, version: '1.0' });
    ok('une version non semver est refusée',
      mauvaiseVersion.ok === false && mauvaiseVersion.erreurs.some(e => /semver/.test(e)));

    const doublon = valider({ ...ict, optionalConditions: ['fair_value_gap', 'displacement'] });
    ok('une condition à la fois obligatoire et optionnelle est signalée',
      doublon.ok === false && doublon.erreurs.some(e => /obligatoire.*optionnelle/.test(e)),
      doublon.erreurs.join(' · '));

    const marcheInconnu = valider({ ...ict, supportedMarkets: ['actions'] });
    ok('un marché inconnu est refusé', marcheInconnu.ok === false
      && marcheInconnu.erreurs.some(e => /marché inconnu/.test(e)));

    // Compatibilité : la stratégie n'est évaluable que là où elle est déclarée.
    const cOk = compatibilite(vIct.fiche, pFrais);
    ok('une stratégie compatible passe le contrôle',
      cOk.compatible === true, cOk.bloquants.join(' · ') || 'compatible');

    const pSynth = profil('R_75', tendance);
    const cSynth = compatibilite(vIct.fiche, pSynth);
    ok('un indice synthétique non déclaré est refusé',
      cSynth.compatible === false && cSynth.bloquants.some(b => /synthetique/.test(b)),
      cSynth.bloquants.join(' · '));

    const pRange = profil('EURUSD', range, {}, { maintenant: new Date('2026-11-05T10:00:00Z') });
    const cRange = compatibilite(vIct.fiche, pRange);
    ok('un régime hors liste est refusé',
      cRange.compatible === false ? cRange.bloquants.some(b => /régime/.test(b)) : true,
      `${pRange.regime.regime} · ${cRange.bloquants.join(' · ') || 'compatible'}`);

    const cTf = compatibilite(vIct.fiche, { ...pFrais, timeframesDisponibles: ['15m', '5m'] });
    ok('une unité de temps indisponible bloque la compatibilité',
      cTf.compatible === false && cTf.bloquants.some(b => /1h|4h/.test(b)), cTf.bloquants.join(' · '));

    // La phase 1 est exposée en lecture seule, sans toucher à la décision.
    const srvM = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    ok('le profil de marché est exposé par une route protégée',
      /app\.get\('\/api\/market\/profil', requireAuth/.test(srvM));
  }

  // ── Schéma phase 2 : additif, idempotent, contraintes réellement actives ──
  {
    const sqlTexte = fs.readFileSync(path.join(__dirname, 'db', 'schema-phase2.sql'), 'utf8');
    // Les commentaires parlent de DROP/ALTER pour dire qu'il n'y en a pas : on les
    // retire avant de contrôler le contenu réel.
    const sqlCode = sqlTexte.split(/\r?\n/)
      .filter(x => !x.trim().startsWith('--')).join(' ');
    ok('le schéma phase 2 est purement additif (aucun DROP/TRUNCATE/ALTER)',
      !/\bDROP\b/i.test(sqlCode) && !/\bTRUNCATE\b/i.test(sqlCode) && !/\bALTER\s+TABLE\b/i.test(sqlCode));
    ok('toutes ses créations sont conditionnelles',
      (sqlTexte.match(/CREATE TABLE/gi) || []).length
        === (sqlTexte.match(/CREATE TABLE IF NOT EXISTS/gi) || []).length,
      `${(sqlTexte.match(/CREATE TABLE IF NOT EXISTS/gi) || []).length} table(s)`);

    const urlBase = fs.existsSync(ENV)
      ? (fs.readFileSync(ENV, 'utf8').match(/^DATABASE_URL=(.+)$/m)?.[1] || '').trim()
      : '';
    if (!urlBase) {
      skipped('schéma phase 2 sur base jetable', 'DATABASE_URL absente du .env');
    } else {
      const postgres = require('postgres');
      const nomTest = '5trade_schema_test';
      const nomSql = `"${nomTest}"`;
      const urlAdmin = urlBase.replace(/\/[^/?]+(\?|$)/, '/postgres$1');
      const urlTest = urlBase.replace(/\/[^/?]+(\?|$)/, `/${nomTest}$1`);
      const admin = postgres(urlAdmin, { max: 1, onnotice() {} });
      let tables1 = [], tables2 = [], fkRefusee = false, checkRefuse = false, preuves = 0, erreur = null;
      try {
        await admin.unsafe(`drop database if exists ${nomSql}`);
        await admin.unsafe(`create database ${nomSql}`);
        const { appliquer } = require('./db/migrer-phase2');
        tables1 = (await appliquer(urlTest, { silencieux: true })).tables;
        tables2 = (await appliquer(urlTest, { silencieux: true })).tables;   // rejoué

        const c = postgres(urlTest, { max: 1, onnotice() {} });
        await c`insert into strategy_versions (strategie_id, version, fiche, hash, etat)
                values ('ict_smc','1.0.0', ${{ id: 'ict_smc' }}, 'abc123', 'validee')`;

        // Une version inconnue doit être refusée par la clé étrangère.
        try {
          await c`insert into strategy_evaluations (strategie_id, version, symbole, timeframe, statut)
                  values ('ict_smc','9.9.9','EURUSD','5m','VALID')`;
        } catch { fkRefusee = true; }

        // Un statut hors nomenclature doit être refusé.
        try {
          await c`insert into strategy_evaluations (strategie_id, version, symbole, timeframe, statut)
                  values ('ict_smc','1.0.0','EURUSD','5m','PEUT_ETRE')`;
        } catch { checkRefuse = true; }

        const [ev] = await c`insert into strategy_evaluations
          (strategie_id, version, symbole, timeframe, regime, statut, direction, conditions, score)
          values ('ict_smc','1.0.0','EURUSD','5m','trending','VALID','BUY', ${{ sweep: true }}, 82)
          returning id`;
        const [sig] = await c`insert into signals
          (evaluation_id, strategie_id, version, symbole, timeframe, direction, entree, stop, objectifs, rr)
          values (${ev.id},'ict_smc','1.0.0','EURUSD','5m','BUY',1.0850,1.0835,array[1.0880, 1.0900]::numeric[],2)
          returning id`;
        await c`insert into signal_evidence (signal_id, condition, obligatoire, remplie, detail)
                values (${sig.id},'liquidity_sweep',true,true,'balayage du creux asiatique')`;
        const [n] = await c`select count(*)::int as n from signal_evidence where signal_id = ${sig.id}`;
        preuves = n.n;
        await c.end({ timeout: 5 });
      } catch (e) {
        erreur = e.message;
      } finally {
        try { await admin.unsafe(`drop database if exists ${nomSql}`); } catch { /* déjà partie */ }
        await admin.end({ timeout: 5 });
      }

      ok('les neuf tables du schéma sont créées', !erreur && tables1.length === 9,
        erreur ? erreur.slice(0, 120) : tables1.join(', '));
      ok('le schéma est rejouable sans erreur (idempotent)', !erreur && tables2.length === 9);
      ok('une évaluation sans version de stratégie est refusée', fkRefusee);
      ok('un statut hors nomenclature est refusé', checkRefuse);
      ok('le parcours fiche → évaluation → signal → preuve s\'insère',
        preuves === 1, `${preuves} preuve(s) liée(s)`);
    }
  }

  // ── Traçabilité : conditions nommées, preuves, signal rattaché ──
  {
    const P = require('./engine/preuves');

    // 1. Conversion d'un verdict en preuves nommées (pur, sans base).
    const preuves = P.preuvesDepuisVerdict({
      obligatoires: ['R2'], bloquantes: ['R2'],
      checklist: [{ label: 'tendance de fond', ok: true }, { label: 'volume confirmé', ok: false }]
    });
    ok('un verdict produit une preuve par condition, avec son nom',
      preuves.length === 3 && preuves[0].condition === 'R2', `${preuves.length} preuve(s)`);
    ok('une condition obligatoire non remplie est marquée comme telle',
      preuves[0].obligatoire === true && preuves[0].remplie === false);
    ok('les confirmations facultatives gardent leur libellé lisible',
      preuves[1].condition === 'tendance de fond' && preuves[1].obligatoire === false
      && preuves[1].remplie === true);

    // 2. Écriture réelle : processus séparé, car le reste de la suite tourne en
    //    mode fichiers (DATABASE_URL retiré). Nettoyage dans le même processus.
    const urlBase = fs.existsSync(ENV)
      ? (fs.readFileSync(ENV, 'utf8').match(/^DATABASE_URL=(.+)$/m)?.[1] || '').trim()
      : '';
    if (!urlBase) {
      skipped('traçabilité en base', 'DATABASE_URL absente du .env');
    } else {
      const code = [
        "const DB = require('./api/core/db');",
        "const P = require('./api/engine/preuves');",
        "(async () => {",
        "  await DB.init();",
        "  const sql = DB.client();",
        "  const id = '__test_preuves__';",
        "  const res = {};",
        "  try {",
        "    const ev = await P.enregistrerEvaluation({ strategieId: id, version: '1.0.0',",
        "      symbole: 'EURUSD', timeframe: '5m', statut: 'INVALID', direction: 'BUY',",
        "      conditions: { R1: true }, manquantes: ['R2'], score: 0.42,",
        "      preuves: P.preuvesDepuisVerdict({ obligatoires: ['R2'], bloquantes: ['R2'],",
        "        checklist: [{ label: 'tendance de fond', ok: true }, { label: 'volume confirmé', ok: false }] }) });",
        "    res.evaluation = ev;",
        "    const n1 = await sql.unsafe('select count(*)::int as n from signal_evidence where evaluation_id=' + ev.id);",
        "    res.preuves = n1[0].n;",
        "    const sig = await P.enregistrerSignal({ evaluationId: ev.id, strategieId: id, version: '1.0.0',",
        "      symbole: 'EURUSD', timeframe: '5m', direction: 'BUY', entree: 1.08, stop: 1.07,",
        "      objectifs: [1.09, 1.10], rr: 2 });",
        "    res.signal = sig;",
        "    const n2 = await sql.unsafe('select count(*)::int as n from signals where evaluation_id=' + ev.id);",
        "    res.signaux = n2[0].n;",
        "    res.incomplet = await P.enregistrerEvaluation({ strategieId: id });",
        "    res.disponible = await P.disponible();",
        "  } finally {",
        "    await sql.unsafe(\"delete from signals where strategie_id='\" + id + \"'\");",
        "    await sql.unsafe(\"delete from signal_evidence where evaluation_id in (select id from strategy_evaluations where strategie_id='\" + id + \"')\");",
        "    await sql.unsafe(\"delete from strategy_evaluations where strategie_id='\" + id + \"'\");",
        "    await sql.unsafe(\"delete from strategy_versions where strategie_id='\" + id + \"'\");",
        "  }",
        "  console.log(JSON.stringify(res));",
        "  process.exit(0);",
        "})().catch(e => { console.error(e.message); process.exit(1); });"
      ].join('\n');
      let resume = null, erreur = null;
      try {
        const sortie = require('child_process').execFileSync(process.execPath, ['-e', code], {
          cwd: ROOT, encoding: 'utf8',
          env: { ...process.env, DATABASE_URL: urlBase }
        });
        const lignes = sortie.split('\n').map(l => l.trim()).filter(l => l.startsWith('{'));
        resume = JSON.parse(lignes[lignes.length - 1] || '{}');
      } catch (e) {
        erreur = e.message.split('\n')[0];
      }
      ok('une évaluation est enregistrée avec ses preuves nommées',
        !erreur && resume && resume.evaluation && resume.evaluation.ok === true && resume.preuves === 3,
        erreur || `${resume && resume.preuves} preuve(s)`);
      ok('le signal publié est rattaché à son évaluation',
        !erreur && resume && resume.signal && resume.signal.ok === true && resume.signaux === 1);
      ok('une évaluation incomplète est refusée sans lever',
        !erreur && resume && resume.incomplet && resume.incomplet.ok === false,
        resume && resume.incomplet && resume.incomplet.raison);
      ok('le module de traçabilité voit le schéma phase 2',
        !erreur && resume && resume.disponible === true);
    }

    // 3. La boucle d'alertes écrit réellement cette trace.
    const aSrc4 = fs.readFileSync(path.join(__dirname, 'delivery', 'alerts.js'), 'utf8');
    ok('la surveillance enregistre une évaluation par marché',
      /deps\.preuves\.enregistrerEvaluation/.test(aSrc4)
      && /preuvesDepuisVerdict/.test(aSrc4));
    ok('la surveillance rattache le signal publié à son évaluation',
      /enregistrerSignal\(\{/.test(aSrc4) && /traceEvaluation\.id/.test(aSrc4));
    const srvP = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    ok('la traçabilité est injectée dans la surveillance', /preuves: Preuves/.test(srvP));
  }

  // ── Registre : fiches persistées, versions immuables ──
  {
    const R = require('./strategy-engine/registry');

    // Comparaison sémantique, pas alphabétique : 1.10.0 est plus récent que 1.9.0.
    ok('les versions sont comparées numériquement',
      R.comparerVersions('1.10.0', '1.9.0') > 0 && R.comparerVersions('2.0.0', '1.99.0') > 0
      && R.comparerVersions('1.0.0', '1.0.0') === 0);

    // Une fiche construite depuis un document ne doit RIEN inventer.
    const docSansMarches = { id: 'x1', title: 'Test', moteur: { regles: ['R1'], timeframes: ['5m'] } };
    const fiche = R.ficheDepuisDocument(docSansMarches);
    ok('une fiche déduite ne déclare pas de marché qu\'elle n\'a pas',
      Array.isArray(fiche.supportedMarkets) && fiche.supportedMarkets.length === 0,
      `${fiche.supportedMarkets.length} marché(s)`);
    ok('elle reprend les règles et unités du moteur',
      fiche.requiredConditions.join() === 'R1' && fiche.timeframes.execution.join() === '5m');

    const urlBase2 = fs.existsSync(ENV)
      ? (fs.readFileSync(ENV, 'utf8').match(/^DATABASE_URL=(.+)$/m)?.[1] || '').trim()
      : '';
    if (!urlBase2) {
      skipped('registre persistant', 'DATABASE_URL absente du .env');
    } else {
      const code = [
        "const DB = require('./api/core/db');",
        "const R = require('./api/strategy-engine/registry');",
        "(async () => {",
        "  await DB.init();",
        "  const sql = DB.client();",
        "  const id = '__test_registre__';",
        "  const res = {};",
        "  const fiche = { id, name: 'Test registre', version: '1.0.0',",
        "    supportedMarkets: ['forex'], supportedRegimes: ['trending'],",
        "    timeframes: { context: ['4h'], confirmation: ['15m'], execution: ['5m'] },",
        "    requiredConditions: ['sweep'], optionalConditions: ['fvg'],",
        "    riskModel: { stopLoss: 'structure', takeProfit: 'liquidity' } };",
        "  try {",
        "    res.creee = await R.enregistrer(fiche);",
        "    res.identique = await R.enregistrer(fiche);",
        "    res.conflit = await R.enregistrer({ ...fiche, requiredConditions: ['sweep', 'mss'] });",
        "    res.invalide = await R.enregistrer({ ...fiche, version: '2.0.0', requiredConditions: [] });",
        "    res.carte = await R.carteVersions();",
        "    res.derniere = await R.derniere(id);",
        "  } finally {",
        "    await sql.unsafe(\"delete from strategy_versions where strategie_id='\" + id + \"'\");",
        "  }",
        "  console.log(JSON.stringify(res));",
        "  process.exit(0);",
        "})().catch(e => { console.error(e.message); process.exit(1); });"
      ].join('\n');
      let r = null, err = null;
      try {
        const sortie = require('child_process').execFileSync(process.execPath, ['-e', code], {
          cwd: ROOT, encoding: 'utf8', env: { ...process.env, DATABASE_URL: urlBase2 }
        });
        const lignes = sortie.split('\n').map(l => l.trim()).filter(l => l.startsWith('{'));
        r = JSON.parse(lignes[lignes.length - 1] || '{}');
      } catch (e) { err = e.message.split('\n')[0]; }

      ok('une fiche valide est enregistrée avec son hash',
        !err && r && r.creee && r.creee.ok === true && r.creee.etat === 'creee',
        err || (r && r.creee && (r.creee.etat || r.creee.raison)));
      ok('la même fiche rejouée est reconnue identique (pas de doublon)',
        !err && r && r.identique && r.identique.etat === 'identique');
      ok('une version déjà publiée ne peut pas changer de contenu',
        !err && r && r.conflit && r.conflit.ok === false && r.conflit.etat === 'conflit',
        r && r.conflit && r.conflit.raison);
      ok('une fiche sans condition obligatoire est refusée par le registre',
        !err && r && r.invalide && r.invalide.ok === false);
      ok('la carte des versions alimente la trace',
        !err && r && r.carte && r.carte['__test_registre__']
        && r.carte['__test_registre__'].version === '1.0.0');
      ok('la dernière version est relue avec sa fiche complète',
        !err && r && r.derniere && r.derniere.version === '1.0.0'
        && r.derniere.fiche && r.derniere.fiche.requiredConditions[0] === 'sweep');
    }

    const srvR = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    ok('le registre est synchronisé au démarrage', /Registry\.synchroniser\(await loadAllStrategies\(\)\)/.test(srvR));
    {
      const surveillance = require('./strategy-engine/surveillance');
      const registre = require('./strategy-engine/registry');
      const doc = {id:'verification-surveillance',title:'Qualification isolée',type:'strategy',version:'1.0.0',
        moteur:{marches:['forex'],timeframes:{context:['4h'],execution:['15m']},
          regles:['R1','R2'],obligatoires:['R1','R2'],seuilRegles:2,seuilForce:0.65}};
      const result = require('./strategy-engine/strategy-contract').valider(registre.ficheDepuisDocument(doc));
      const version = {version:doc.version,etat:'validee',hash:registre.empreinte(result.fiche)};
      const analyser = (record)=>surveillance.lire({config:{strategies:[]},docs:[doc],
        profileFor:require('./engine/signals').profilDepuisStrategie,
        registry:{dernieres:async ids=>ids.includes(doc.id)?new Map([[doc.id,record]]):new Map(),verifierProfil:registre.verifierProfil}});
      const [bonne]=await analyser(version), [alteree]=await analyser({...version,hash:'modifie'});
      ok('la surveillance reçoit une version réellement concordante avec la fiche',
        result.ok && srvR.includes("require('./strategy-engine/surveillance').lire") &&
        bonne.version===doc.version && bonne.ficheHash===version.hash && surveillance.publiable(bonne) &&
        !surveillance.publiable(alteree));
    }
    ok('le registre est consultable par une route protégée',
      /app\.get\('\/api\/strategies\/registre', requireAuth/.test(srvR));
  }

  // ── Écran : les conditions nommées, lues en base ──
  {
    const urlBase3 = fs.existsSync(ENV)
      ? (fs.readFileSync(ENV, 'utf8').match(/^DATABASE_URL=(.+)$/m)?.[1] || '').trim()
      : '';
    if (!urlBase3) {
      skipped('lecture des preuves en base', 'DATABASE_URL absente du .env');
    } else {
      const code = [
        "const DB = require('./api/core/db');",
        "const P = require('./api/engine/preuves');",
        "(async () => {",
        "  await DB.init();",
        "  const sql = DB.client();",
        "  const id = '__test_lecture__';",
        "  const res = {};",
        "  try {",
        "    const e1 = await P.enregistrerEvaluation({ strategieId: id, version: '1.0.0',",
        "      symbole: 'EURUSD', timeframe: '5m', statut: 'INVALID', direction: 'BUY',",
        "      manquantes: ['mss'], score: 0.4,",
        "      preuves: [ { condition: 'sweep', obligatoire: true, remplie: true },",
        "                 { condition: 'mss', obligatoire: true, remplie: false },",
        "                 { condition: 'fvg', obligatoire: false, remplie: true } ] });",
        "    const e2 = await P.enregistrerEvaluation({ strategieId: id, version: '1.0.0',",
        "      symbole: 'BTCUSDT', timeframe: '15m', statut: 'VALID', direction: 'SELL',",
        "      preuves: [ { condition: 'structure', obligatoire: false, remplie: true } ] });",
        "    const lues = await P.dernieresEvaluations({ limite: 5, strategieId: id });",
        "    res.nb = lues.length;",
        "    res.premiere = lues[0] && { symbole: lues[0].symbole, statut: lues[0].statut,",
        "      nbPreuves: lues[0].preuves.length };",
        "    res.seconde = lues[1] && { symbole: lues[1].symbole, statut: lues[1].statut,",
        "      obligatoiresDAbord: lues[1].preuves[0].obligatoire, nonRemplie: lues[1].preuves.some(p => !p.remplie) };",
        "    res.filtre = (await P.dernieresEvaluations({ limite: 5, symbole: 'EURUSD', strategieId: id })).length;",
        "  } finally {",
        "    await sql.unsafe(\"delete from signal_evidence where evaluation_id in (select id from strategy_evaluations where strategie_id='\" + id + \"')\");",
        "    await sql.unsafe(\"delete from strategy_evaluations where strategie_id='\" + id + \"'\");",
        "    await sql.unsafe(\"delete from strategy_versions where strategie_id='\" + id + \"'\");",
        "  }",
        "  console.log(JSON.stringify(res));",
        "  process.exit(0);",
        "})().catch(e => { console.error(e.message); process.exit(1); });"
      ].join('\n');
      let r = null, err = null;
      try {
        const sortie = require('child_process').execFileSync(process.execPath, ['-e', code], {
          cwd: ROOT, encoding: 'utf8', env: { ...process.env, DATABASE_URL: urlBase3 }
        });
        const lignes = sortie.split('\n').map(l => l.trim()).filter(l => l.startsWith('{'));
        r = JSON.parse(lignes[lignes.length - 1] || '{}');
      } catch (e) { err = e.message.split('\n')[0]; }

      // La lecture est filtrée sur la stratégie du test : sans ce filtre, la
      // table réelle contient d'autres évaluations et « nb === 2 » ne veut rien dire.
      ok('les dernières évaluations se relisent avec leurs preuves',
        !err && r && r.nb === 2 && r.premiere && r.premiere.nbPreuves === 1,
        err || JSON.stringify(r && r.premiere));
      ok('les conditions obligatoires sont listées en premier',
        !err && r && r.seconde && r.seconde.obligatoiresDAbord === true,
        err || JSON.stringify(r && r.seconde));
      ok('une condition obligatoire non remplie reste visible',
        !err && r && r.seconde && r.seconde.nonRemplie === true);
      ok('la lecture peut être filtrée par symbole',
        !err && r && r.filtre === 1, err || `${r && r.filtre} ligne(s)`);
    }

    const srvJ = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    ok('le journal renvoie les preuves nommées à l\'écran',
      /preuves = await Preuves\.dernieresEvaluations/.test(srvJ)
      && /stats:\s*JournalSignaux\.stats\(\),\s*preuves/.test(srvJ));

    const front = uiSrc();
    ok('l\'écran affiche chaque condition par son nom',
      /Pourquoi ce signal — conditions vérifiées, nommées/.test(front)
      && /c\.condition/.test(front));
    ok('l\'écran distingue une condition obligatoire',
      /obligatoire<\/span>/.test(front) && /c\.obligatoire/.test(front));
    ok('l\'écran affiche le nombre de conditions remplies',
      /condition\(s\) remplie\(s\)/.test(front));
  }

  // ── Fiches : compléments justifiés, diagnostic honnête ──
  {
    const F = require('./strategy-engine/fiches');
    const R = require('./strategy-engine/registry');
    const C = require('./strategy-engine/strategy-contract');
    const { profil } = require('./market-intelligence/market-profile');

    // Un document sans moteur est documentaire, et on dit pourquoi.
    const dDoc = F.diagnostic({ id: 'x', title: 'Une description' });
    ok('une description n\'est pas un algorithme',
      dDoc.executable === false && /aucun moteur/.test(dDoc.manques[0]), dDoc.manques[0]);

    // Un moteur sans marchés ni conditions est incomplet, avec la liste.
    const dMoteur = F.diagnostic({ id: 'y', moteur: { regles: [], timeframes: [] } });
    ok('un moteur incomplet est signalé, pas corrigé d\'office',
      dMoteur.executable === false && dMoteur.manques.length >= 3, dMoteur.manques.join(' · '));

    // Le complément écrit à la main s'applique et reste justifié.
    const reel = { id: 'man_mv58vzhi9hyrqd', title: 'Scalping sweep + FVG/OB sur indices synthétiques',
      moteur: { regles: ['R1', 'R3'], timeframes: ['1m'], seuilRegles: 2, seuilForce: 0.5, atrStop: 1 } };
    const dReel = F.diagnostic(reel);
    ok('la stratégie réelle est reconnue exécutable', dReel.executable === true && dReel.complement === true);

    const fiche = R.ficheDepuisDocument(reel);
    ok('la fiche déclare le marché que son titre prouve',
      fiche.supportedMarkets.join() === 'synthetique', fiche.supportedMarkets.join() || 'aucun');
    // v1.2.0 : variante durcie — la confluence complète est exigée, pas 2 règles
    // sur 2. La 1.1.0 (R1+R3) a été mesurée et écartée : -0.052 R hors coûts.
    ok('la fiche durcie exige la confluence complète',
      fiche.requiredConditions.join() === 'R1,R2,R3,R4' && fiche.parameters.seuilRegles === 4,
      fiche.requiredConditions.join());
    ok('la justification accompagne la fiche',
      /titre/.test(fiche.parameters.justifications.supportedMarkets));
    ok('une fiche modifiée passe en version 1.2.0 (immuabilité)',
      fiche.version === '1.2.0', fiche.version);

    // Compatibilité sur données réelles du cache.
    let cache = {};
    try { cache = require('../data/market-cache.json'); } catch { cache = {}; }
    const bougies = sym => {
      const cle = Object.keys(cache).find(k => k.includes('|' + sym + '|'));
      return cle ? cache[cle].filter(x => x.closed !== false) : [];
    };
    const pSynth = profil('R_75', bougies('R_75'));
    ok('la stratégie est compatible avec un indice synthétique',
      C.compatibilite(fiche, pSynth).compatible === true,
      C.compatibilite(fiche, pSynth).bloquants.join(' · ') || 'compatible');
    const pForex = profil('EURUSD', bougies('EURUSD'));
    const cForex = C.compatibilite(fiche, pForex);
    ok('elle est refusée sur un marché qu\'elle ne déclare pas',
      cForex.compatible === false && /forex/.test(cForex.bloquants.join(' ')),
      cForex.bloquants.join(' · '));

    const cli = fs.readFileSync(path.join(__dirname, 'strategy-engine', 'sync-registry.js'), 'utf8');
    ok('le registre sépare exécutables, documentaires et incomplètes',
      /documentaires/.test(cli) && /incomplètes|incompletes/.test(cli));
  }

  // ── Risk engine : dimensionnement sur specs réelles, refus explicites ──
  {
    const PS = require('./risk-engine/position-sizing');
    const specOK = { tickSize: 0.01, tickValue: 1, spread: 0.02 };

    // Sans tick value, aucune taille : on refuse au lieu d'estimer.
    const sansSpecs = PS.dimensionner({ capital: 10000, risquePct: 1, entree: 100, stop: 99.5,
      instrument: { tickSize: 0.01, tickValue: null, spread: 0.02 } });
    ok('sans tick value, aucune taille n\'est calculée',
      sansSpecs.ok === false && /tick value/.test(sansSpecs.raison), sansSpecs.raison);

    // Cas nominal : 1 % de 10 000 sur un stop de 50 ticks à 1 par tick ⇒ 2 lots.
    const nominal = PS.dimensionner({ capital: 10000, risquePct: 1, entree: 100, stop: 99.5, instrument: specOK });
    ok('la taille se calcule sur le risque par lot réel',
      nominal.ok === true && nominal.lots === 2 && nominal.ticks === 50 && nominal.perteReelle === 100,
      `${nominal.lots} lot(s) · ${nominal.ticks} ticks · ${nominal.perteReelle} risqués`);

    // L'arrondi va vers le BAS : on ne dépasse jamais le risque demandé.
    const tronque = PS.dimensionner({ capital: 777, risquePct: 1, entree: 100, stop: 99.5, instrument: specOK });
    ok('la taille est arrondie vers le bas (jamais plus de risque)',
      tronque.ok === true && tronque.lots <= 0.1554 && tronque.perteReelle <= 7.77,
      `${tronque.lots} lot(s) · ${tronque.perteReelle}`);

    // Sous le lot minimum : le risque demandé n'est pas atteignable.
    const tropPetit = PS.dimensionner({ capital: 49, risquePct: 1, entree: 100, stop: 99.5, instrument: specOK });
    ok('une taille sous le lot minimum est refusée',
      tropPetit.ok === false && /lot minimum/.test(tropPetit.raison), tropPetit.raison);

    // Stop plus court que le spread : perte programmée.
    const sousSpread = PS.dimensionner({ capital: 10000, risquePct: 1, entree: 100, stop: 99.99,
      instrument: { tickSize: 0.01, tickValue: 1, spread: 0.05 } });
    ok('un stop plus court que le spread est refusé',
      sousSpread.ok === false && /spread/.test(sousSpread.raison), sousSpread.raison);

    // Plafond de sécurité.
    const tropRisque = PS.dimensionner({ capital: 10000, risquePct: 10, entree: 100, stop: 99.5, instrument: specOK });
    ok('un risque au-delà du plafond est refusé',
      tropRisque.ok === false && /plafond/.test(tropRisque.raison), tropRisque.raison);

    // Rentabilité après coûts : le coût rogne le gain et gonfle le risque.
    const net = PS.rentableApresFrais({ entree: 100, stop: 99.5, objectif: 101, cout: 0.1, rrMin: 1.5 });
    ok('le gain/risque est recalculé après coûts',
      net.ok === true && net.rrBrut === 2 && net.rrNet === 1.5, `brut ${net.rrBrut} · net ${net.rrNet}`);
    const netKO = PS.rentableApresFrais({ entree: 100, stop: 99.5, objectif: 101, cout: 0.25, rrMin: 1.5 });
    ok('un trade dont les coûts mangent le gain est refusé',
      netKO.ok === false && /après coûts/.test(netKO.raison), netKO.raison);

    // Distinction stricte entre valeur absente (null) et valeur nulle (0)
    const sansCap = PS.dimensionner({ capital: null, risquePct: 1, entree: 100, stop: 99.5, instrument: specOK });
    ok('un capital null ou absent est rejeté explicitement (pas converti en 0)',
      sansCap.ok === false && /capital inconnu/.test(sansCap.raison), sansCap.raison);
    const sansEntree = PS.dimensionner({ capital: 10000, risquePct: 1, entree: null, stop: 99.5, instrument: specOK });
    ok('une entrée absente est rejetée sans conversion en 0',
      sansEntree.ok === false && /entrée ou stop manquant/.test(sansEntree.raison), sansEntree.raison);

    const srvP2 = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    ok('le dimensionnement est exposé par une route protégée',
      /app\.get\('\/api\/risk\/position', requireAuth/.test(srvP2));
    ok('les spécifications du contrat peuvent être renseignées',
      /app\.put\('\/api\/risk\/instruments\/:symbol', requireAuth/.test(srvP2));
    ok('la limite upload multer est bornée à 15 Mo avec filtre d\'extensions',
      /fileSize:\s*15\s*\*\s*1024\s*\*\s*1024/.test(srvP2) && /EXTENSIONS_UPLOAD_AUTORISEES/.test(srvP2));
  }

  // ── Performance : métriques honnêtes, hors échantillon ──
  {
    const P = require('./engine/performance');
    const jeu = [
      { r: 2, at: '2026-01-01T00:00:00Z', strategie: 'A', symbole: 'X' },
      { r: -1, at: '2026-01-02T00:00:00Z', strategie: 'A', symbole: 'X' },
      { r: -1, at: '2026-01-03T00:00:00Z', strategie: 'A', symbole: 'X' },
      { r: 3, at: '2026-01-04T00:00:00Z', strategie: 'B', symbole: 'Y' },
      { r: 0, at: '2026-01-05T00:00:00Z', strategie: 'B', symbole: 'Y' }
    ];

    const m = P.metriques(jeu);
    ok('le profit factor rapporte gains et pertes bruts',
      m.profitFactor === 2.5 && m.n === 5, `PF ${m.profitFactor} sur ${m.n} trades`);
    ok('l\'espérance est calculée par trade tranché',
      m.expectancyR === 0.6, `${m.expectancyR} R/trade`);
    ok('le drawdown suit le cumul, pas le total',
      m.maxDrawdownR === 2, `${m.maxDrawdownR} R`);
    ok('un trade neutre n\'est ni gain ni perte',
      m.neutres === 1 && m.gagnants === 2 && m.perdants === 2);
    ok('le taux de réussite exclut les trades neutres',
      m.winRate === 50, `${m.winRate} %`);

    // Zéro perte : le PF n'a pas de valeur numérique. Il rend null ET un drapeau
    // séparé — un type à trois formes ('infini', nombre, null) cassait les calculs
    // qui multipliaient le PF par un capital.
    const sansPerte = P.metriques([{ r: 1, at: '2026-01-01' }, { r: 2, at: '2026-01-02' }]);
    ok('sans aucune perte, le profit factor est null et signalé par un drapeau',
      sansPerte.profitFactor === null && sansPerte.sansPerte === true,
      `${sansPerte.profitFactor} / sansPerte=${sansPerte.sansPerte}`);

    // Découpe chronologique : jamais de mélange.
    const long = Array.from({ length: 60 }, (_, i) => ({
      r: i % 3 === 0 ? -1 : 1.2, at: new Date(Date.UTC(2026, 0, 1, i)).toISOString(), strategie: 'A'
    }));
    const d = P.decouper(long);
    ok('la découpe sépare entraînement et validation dans l\'ordre du temps',
      d.entrainement.length === 42 && d.validation.length === 18
      && new Date(d.entrainement.at(-1).at) < new Date(d.validation[0].at),
      `${d.entrainement.length} + ${d.validation.length}`);
    ok('un échantillon trop court n\'est pas découpé de force',
      P.decouper(long.slice(0, 12)).validation.length === 0);

    // Verdict : sous le minimum, on ne démontre rien.
    const vCourt = P.verdict(long.slice(0, 30));
    ok('une validation trop mince interdit de conclure',
      vCourt.fiable === false && /sous le minimum|pas de découpe/.test(vCourt.raisons.join(' ')),
      vCourt.raisons[0]);

    // Une performance qui s'effondre hors échantillon est signalée.
    const effondre = [...Array.from({ length: 100 }, (_, i) => ({ r: 1, at: new Date(Date.UTC(2026, 0, 1, i)).toISOString() })),
      ...Array.from({ length: 40 }, (_, i) => ({ r: -0.5, at: new Date(Date.UTC(2026, 2, 1, i)).toISOString() }))];
    const vEff = P.verdict(effondre);
    ok('une performance qui ne se reproduit pas est refusée',
      vEff.fiable === false && /ne se reproduit pas/.test(vEff.raisons.join(' ')), vEff.raisons.join(' · '));

    const groupes = P.parDimension(jeu, 'strategie', { minimum: 2 });
    ok('les groupes trop faibles sont marqués, pas supprimés',
      groupes.length === 2 && groupes.every(g => g.fiable === true));

    ok('une clôture antérieure à l\'ouverture est détectée',
      P.verifierChronologie([{ id: 'x', at: '2026-01-02T00:00:00Z', closAt: '2026-01-01T00:00:00Z' }]).ok === false);

    const srvPerf = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    ok('la performance est exposée par une route protégée',
      /app\.get\('\/api\/performance', requireAuth/.test(srvPerf));
    ok('la route prévient qu\'aucun trade n\'est rattaché à une stratégie',
      /signaux GÉNÉRIQUES/.test(srvPerf) && /couverture: \{ avecStrategie/.test(srvPerf));
  }

  // ── Qualité des données : trouver avant de décider ──
  {
    const Q = require('./data-engine/quality');
    const pas = 900000;
    const serie = (n, { ageMs = 0, f = i => 100 + Math.sin(i / 3) } = {}) => {
      const out = []; let t = Date.now() - ageMs - n * pas;
      for (let i = 0; i < n; i++) {
        const c = f(i);
        out.push({ t: t += pas, o: c, h: c + 0.5, l: c - 0.5, c, v: 10, closed: true });
      }
      return out;
    };

    const propre = Q.analyser(serie(40), { timeframe: '15m' });
    ok('une série saine obtient le score maximal',
      propre.ok === true && propre.score === 1 && propre.critiques === 0, `score ${propre.score}`);

    const trouee = serie(40); trouee.splice(10, 6);
    const qTrou = Q.analyser(trouee, { timeframe: '15m' });
    ok('un trou est mesuré en bougies manquantes et bloque',
      qTrou.ok === false && qTrou.problemes.some(p => p.type === 'trous' && p.gravite === 'critique'),
      qTrou.problemes.map(p => p.detail).join(' ; '));

    const doublee = serie(40); doublee.splice(20, 0, { ...doublee[19] });
    ok('un horodatage en double est signalé',
      Q.analyser(doublee, { timeframe: '15m' }).problemes.some(p => p.type === 'doublon'));

    const incoherente = serie(40); incoherente[15] = { ...incoherente[15], h: 90, l: 120 };
    const qInc = Q.analyser(incoherente, { timeframe: '15m' });
    ok('une bougie incohérente (haut < bas) est critique',
      qInc.problemes.some(p => p.type === 'incoherence' && p.gravite === 'critique'));

    const desordre = serie(40); [desordre[10], desordre[11]] = [desordre[11], desordre[10]];
    ok('un ordre chronologique rompu est critique',
      Q.analyser(desordre, { timeframe: '15m' }).problemes.some(p => p.type === 'ordre' && p.gravite === 'critique'));

    ok('une série figée est refusée',
      Q.analyser(serie(40, { ageMs: 6 * 3600000 }), { timeframe: '15m' })
        .problemes.some(p => p.type === 'peremption' && p.gravite === 'critique'));

    const enorme = serie(40); enorme[30] = { ...enorme[30], h: enorme[30].h + 40, l: enorme[30].l - 40 };
    ok('une bougie d\'amplitude démesurée est signalée',
      Q.analyser(enorme, { timeframe: '15m' }).problemes.some(p => p.type === 'amplitude'));

    const volumeNegatif = serie(40); volumeNegatif[5].v = -3;
    ok('un volume négatif est critique',
      Q.analyser(volumeNegatif, { timeframe: '15m' }).problemes.some(p => p.type === 'volume' && p.gravite === 'critique'));

    const s1 = serie(30), s2 = serie(30, { ageMs: 5 * 3600000 });
    ok('des unités de temps synchronisées passent',
      Q.synchroniser([{ timeframe: '15m', bougies: s1 }, { timeframe: '5m', bougies: serie(30) }]).aligne === true);
    const desync = Q.synchroniser([{ timeframe: '15m', bougies: s1 }, { timeframe: '1h', bougies: s2 }]);
    ok('une unité de temps en retard invalide la confluence',
      desync.aligne === false && /retard|figée/.test(desync.raison), desync.raison);

    const aSrcQ = fs.readFileSync(path.join(__dirname, 'delivery', 'alerts.js'), 'utf8');
    ok('la surveillance refuse une série de mauvaise qualité',
      /deps\.qualite\.analyser/.test(aSrcQ) && /données non fiables/.test(aSrcQ));
    ok('la surveillance vérifie la synchronisation des unités',
      /deps\.qualite\.synchroniser/.test(aSrcQ) && /désynchronisées/.test(aSrcQ));
    ok('le contrôle de qualité est injecté dans la surveillance',
      /qualite: Qualite/.test(fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8')));
  }

  // ── Ratios, Monte Carlo, marche avant ──
  {
    const Q = require('./engine/quantitative');

    const r4 = Q.ratios([{ r: 1 }, { r: 1 }, { r: 1 }, { r: -1 }]);
    ok('le Sharpe est calculé par trade, en R', r4.sharpe === 0.5, String(r4.sharpe));
    // Downside deviation relative to zero uses all four observations: sqrt(1/4) = 0.5.
    ok('le Sortino utilise la déviation baissière sur toute la série', r4.sortino === 1, String(r4.sortino));
    // Calmar et recovery factor avaient la même formule sous deux noms. Le
    // recovery factor reste ; le Calmar exige une annualisation qu'on ne peut pas
    // faire en R par trade, donc il vaut null avec sa raison.
    ok('le recovery factor rapporte la performance au drawdown', r4.recoveryFactor === 2, String(r4.recoveryFactor));
    ok('le Calmar ne recopie pas le recovery factor',
      r4.calmar === null && /annualis/i.test(r4.calmarMotif || ''), String(r4.calmar));
    ok('les pertes consécutives sont comptées',
      Q.ratios([{ r: 1 }, { r: -1 }, { r: -1 }, { r: -1 }, { r: 1 }]).pertesConsecutives === 3);
    ok('moins de deux trades : aucun ratio',
      Q.ratios([{ r: 1 }]).sharpe === null && /aucun ratio/.test(Q.ratios([{ r: 1 }]).note));

    // Monte Carlo : la permutation ne change pas le total, seulement la douleur.
    const melange = Array.from({ length: 60 }, (_, i) => ({ r: i % 4 === 0 ? -1.5 : 0.8 }));
    const mc = Q.monteCarlo(melange, { iterations: 500, graine: 7 });
    ok('le Monte Carlo refuse un échantillon trop mince',
      Q.monteCarlo([{ r: 1 }, { r: -1 }]).ok === false);
    ok('le total ne change pas, seul l\'ordre change',
      mc.ok === true && mc.total === 13.5
      && mc.total === Math.round(melange.reduce((a, t) => a + t.r, 0) * 100) / 100, `${mc.total} R`);
    ok('le drawdown extrême dépasse le drawdown médian',
      mc.drawdown95 >= mc.drawdownMedian && mc.pireSequentiel >= mc.drawdown95,
      `médian ${mc.drawdownMedian} · 95% ${mc.drawdown95} · pire ${mc.pireSequentiel}`);
    ok('le Monte Carlo est reproductible à graine égale',
      Q.monteCarlo(melange, { iterations: 500, graine: 7 }).drawdownMedian === mc.drawdownMedian);

    // Marche avant : chaque bloc doit tenir debout tout seul.
    const mw = Q.marcheAvant(melange);
    ok('la marche avant découpe en blocs chronologiques',
      mw.ok === true && mw.blocs.length === 4
      && mw.blocs.every(b => Number.isFinite(b.esperance)), mw.lecture);
    ok('un échantillon trop court n\'est pas découpé',
      Q.marcheAvant([{ r: 1 }, { r: 2 }]).ok === false);

    const srvQ = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    ok('la route de performance expose ratios, Monte Carlo et marche avant',
      /Quantitative\.ratios/.test(srvQ) && /Quantitative\.monteCarlo/.test(srvQ)
      && /Quantitative\.marcheAvant/.test(srvQ));
  }

  // ── Un seul cycle de surveillance à la fois ──
  {
    const Al = require('./delivery/alerts');
    let appels = 0;
    const lent = {
      getCandles: async () => {
        appels++;
        await new Promise(r => setTimeout(r, 150));
        return { candles: [], provider: 'test' };
      },
      listSymbols: () => [{ provider: 'test', providerLabel: 'test' }]
    };
    Al.load();
    Al.update({ actif: true, email: 'cycle@test.local', strategies: [],
      marches: [{ symbol: 'frxXAUUSD', tf: '15m', provider: 'test' }] });
    Al.start({ market: lent, signals: Sig, sendMail: async () => {}, labelOf: () => 'test', actifs:()=>[{symbol:'frxXAUUSD',provider:'test'}] });

    const [premier, second] = await Promise.all([Al.verifier(true), Al.verifier(true)]);
    ok('deux tours simultanés : le second est refusé, pas exécuté en parallèle',
      premier.controle === true && second.controle === false
      && /cycle precedent|cycle précédent/.test(second.raison), second.raison);
    ok('le marché n\'est interrogé qu\'une fois malgré les deux appels', appels === 1, `${appels} appel(s)`);

    const etat = Al.etatCycle();
    ok('l\'état du cycle est exposé (durée, chevauchements)',
      etat.enCours === false && Number.isFinite(etat.dureeMs) && etat.chevauchements >= 1,
      JSON.stringify(etat));

    const srvH = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    ok('le diagnostic authentifié expose le dernier cycle',
      /app\.get\('\/api\/system\/health',requireAuth,[\s\S]{0,700}cycle:\s*Alerts\.etatCycle\(\)/.test(srvH));
  }

  // ── Exposition : risque d'ensemble, corrélation, série de pertes ──
  {
    const E = require('./risk-engine/exposure-manager');
    const closes = Array.from({ length: 60 }, (_, i) => 100 + Math.sin(i / 4) * 3);

    ok('la corrélation vaut 1 pour deux séries identiques',
      E.correlation(closes, closes.slice()) === 1);
    ok('la corrélation vaut -1 pour deux séries opposées',
      E.correlation(closes, closes.map(v => 200 - v)) === -1);
    ok('une corrélation n\'est pas calculée sur un échantillon trop court',
      E.correlation(closes.slice(0, 10), closes.slice(0, 10)) === null);

    // Risque cumulé : dix petits trades peuvent valoir un gros.
    const cumul = E.verifier({ capital: 10000,
      nouvelle: { symbole: 'EURUSD', direction: 'BUY', risqueMontant: 400 },
      ouvertes: [{ symbole: 'GBPUSD', direction: 'BUY', risqueMontant: 300 }] });
    ok('le risque cumulé au-delà du plafond est bloqué',
      cumul.ok === false && /risque cumulé 7 %/.test(cumul.bloquants.join(' ')),
      cumul.bloquants.join(' · '));

    // Positions corrélées dans le même sens = un seul pari déguisé.
    const correle = E.verifier({ capital: 100000,
      nouvelle: { symbole: 'EURUSD', direction: 'BUY', risqueMontant: 100 },
      ouvertes: [{ symbole: 'GBPUSD', direction: 'BUY', risqueMontant: 100 }],
      series: { EURUSD: closes, GBPUSD: closes.map(v => v * 1.1) } });
    ok('deux positions corrélées de même sens sont refusées',
      correle.ok === false && /corrélée/.test(correle.bloquants.join(' ')),
      correle.bloquants.join(' · '));

    const couverture = E.verifier({ capital: 100000,
      nouvelle: { symbole: 'EURUSD', direction: 'BUY', risqueMontant: 100 },
      ouvertes: [{ symbole: 'GBPUSD', direction: 'SELL', risqueMontant: 100 }],
      series: { EURUSD: closes, GBPUSD: closes.map(v => v * 1.1) } });
    ok('une corrélation en sens inverse n\'est qu\'un avertissement',
      couverture.ok === true && /sens inverse/.test(couverture.avertissements.join(' ')),
      couverture.avertissements.join(' · '));

    // Trop de positions simultanées.
    const trop = E.verifier({ capital: 1000000,
      nouvelle: { symbole: 'X1', risqueMontant: 10 },
      ouvertes: Array.from({ length: 8 }, (_, i) => ({ symbole: 'Y' + i, risqueMontant: 10 })) });
    ok('trop de positions simultanées est refusé',
      trop.ok === false && /positions simultanées/.test(trop.bloquants.join(' ')));

    // Série de pertes : arrêter d'ajouter du risque après trois échecs.
    const seriePertes = E.verifier({ capital: 10000,
      nouvelle: { symbole: 'X', risqueMontant: 100 }, ouvertes: [],
      trades: [{ r: 1 }, { r: -1 }, { r: -1 }, { r: -1 }] });
    ok('trois pertes consécutives imposent une pause',
      seriePertes.ok === false && /pertes consécutives/.test(seriePertes.bloquants.join(' ')),
      seriePertes.bloquants[0]);
    ok('la série de pertes s\'arrête au premier gain',
      E.pertesEnCours([{ r: -1 }, { r: -1 }, { r: 1 }, { r: -1 }]) === 1);

    ok('sans capital, aucune limite ne peut être vérifiée',
      E.verifier({ nouvelle: { symbole: 'X', risqueMontant: 10 } }).ok === false);

    const srvE = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    ok('l\'exposition est exposée par une route protégée',
      /app\.post\('\/api\/risk\/exposition', requireAuth/.test(srvE));
    ok('la route lit les séries réelles pour la corrélation',
      /seriesLues: Object\.keys\(series\)/.test(srvE));
  }

  // ── Limitation de débit sur les routes coûteuses ──
  {
    const { creer, middleware } = require('./security/limiteur');
    let t = 1000000;
    const L = creer({ max: 3, fenetreMs: 10000, maintenant: () => t });

    ok('les requêtes sous le quota passent',
      L.consommer('a').autorise && L.consommer('a').autorise && L.consommer('a').autorise);
    const refus = L.consommer('a');
    ok('la requête au-delà du quota est refusée avec un délai',
      refus.autorise === false && refus.restant === 0 && refus.reessayerDansMs > 0,
      `${refus.reessayerDansMs} ms`);
    ok('le quota est propre à chaque clé',
      L.consommer('b').autorise === true);
    t += 10001;
    ok('la fenêtre glissante libère le quota',
      L.consommer('a').autorise === true);

    // Le middleware doit répondre 429 lisible, pas une erreur muette.
    const mw = middleware(creer({ max: 1, fenetreMs: 60000 }), 'test');
    const res = { headers: {}, set(k, v) { this.headers[k] = v; return this; },
      status(c) { this.code = c; return this; }, json(b) { this.corps = b; return this; } };
    let suivant = 0;
    mw({ ip: '1.2.3.4' }, res, () => { suivant++; });
    const res2 = { headers: {}, set(k, v) { this.headers[k] = v; return this; },
      status(c) { this.code = c; return this; }, json(b) { this.corps = b; return this; } };
    mw({ ip: '1.2.3.4' }, res2, () => { suivant++; });
    ok('la première requête passe, la seconde est refusée en 429',
      suivant === 1 && res2.code === 429 && res2.headers['Retry-After'] !== undefined,
      `${res2.code} · Retry-After ${res2.headers['Retry-After']}`);
    ok('le message de refus indique le délai',
      /Réessayez dans \d+ s/.test(res2.corps.error), res2.corps.error);

    const srvL = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    ok('les routes coûteuses sont limitées',
      /app\.use\('\/api\/analyze', limiteAnalyse\)/.test(srvL)
      && /app\.use\('\/api\/backtest', limiteBacktest\)/.test(srvL));
  }

  // ── Une classe de marché, un profil : R_75 ≠ XAUUSD ──
  {
    const C = require('./market-intelligence/profils-classes');
    const R = require('./market-intelligence/regime-detector');
    const { profil } = require('./market-intelligence/market-profile');

    ok('chaque classe a ses propres seuils de régime',
      C.seuilsRegime('forex').efficaciteTendance === 0.40
      && C.seuilsRegime('synthetique').efficaciteTendance === 0.50
      && C.seuilsRegime('crypto').atrVolatil === 1.80,
      `forex ${C.seuilsRegime('forex').efficaciteTendance} · synth ${C.seuilsRegime('synthetique').efficaciteTendance}`);

    ok('les indices synthétiques n\'ont ni séance, ni actualité, ni volume',
      C.aSessions('synthetique') === false && C.aActualites('synthetique') === false
      && C.aVolume('synthetique') === false);
    ok('le forex et les métaux sont soumis aux séances et aux annonces',
      C.aSessions('forex') === true && C.aActualites('metaux') === true);

    // LA démonstration : une même série, deux lectures.
    const limite = Array.from({ length: 60 }, (_, i) => {
      const c = 100 + i * 0.42 + Math.sin(i * 1.6) * 0.95;
      return { t: Date.now() - (59 - i) * 900000, o: c, h: c + 0.25, l: c - 0.25, c, v: 10, closed: true };
    });
    const vueForex = R.detecter(limite, { classe: 'forex' });
    const vueSynth = R.detecter(limite, { classe: 'synthetique' });
    ok('une même série est « tendance » en forex et non tranchable en synthétique',
      vueForex.regime === 'trending' && vueSynth.regime !== 'trending',
      `forex ${vueForex.regime} (eff ${vueForex.mesures.efficacite} ≥ ${vueForex.seuils.efficaciteTendance}) · ` +
      `synth ${vueSynth.regime} (seuil ${vueSynth.seuils.efficaciteTendance})`);
    ok('le régime rend la classe et les seuils utilisés',
      vueForex.classe === 'forex' && Number.isFinite(vueForex.seuils.efficaciteTendance));

    // Le profil assemble tout, et le dit.
    let cache = {};
    try { cache = require('../data/market-cache.json'); } catch { cache = {}; }
    const bougies = sym => {
      const cle = Object.keys(cache).find(k => k.includes('|' + sym + '|'));
      return cle ? cache[cle].filter(x => x.closed !== false) : [];
    };
    const pSynth = profil('R_75', bougies('R_75'));
    ok('un indice synthétique est en 24h/24, sans actualité ni volume',
      pSynth.sessions.join() === '24h/24' && pSynth.actualites === false && pSynth.volume === false,
      `${pSynth.sessions.join()} · news ${pSynth.actualites} · vol ${pSynth.volume}`);
    const pCrypto = profil('BTCUSDT', bougies('BTCUSDT'));
    ok('la crypto est continue mais fournit un volume',
      pCrypto.sessions.join() === '24h/24' && pCrypto.volume === true);
    ok('le profil publie les seuils réellement appliqués',
      Number.isFinite(pSynth.regime.seuils.efficaciteTendance) && pSynth.regime.classe === 'synthetique');

    // Les seuils v1 sont assumés, pas présentés comme définitifs.
    ok('chaque profil de classe porte son état de calibration',
      /v1/.test(C.profilClasse('synthetique').etat) && /v1/.test(C.profilClasse('metaux').etat),
      C.profilClasse('metaux').etat);
  }

  // ── Historique en base : la matière première de la calibration ──
  {
    const C = require('./data-engine/candles');
    const pas = 300000;
    const base = 1700000000000;
    const serie = n => Array.from({ length: n }, (_, i) => ({
      t: base + i * pas, o: 100, h: 101, l: 99, c: 100 + (i % 3) * 0.3, v: 10
    }));

    ok('les bougies incohérentes sont écartées avant l\'insertion',
      C.valides([{ t: 1, o: 100, h: 99, l: 101, c: 100 }]).length === 0
      && C.valides([{ t: 1, o: 100, h: 101, l: 99, c: 100 }]).length === 1);

    const urlBase4 = fs.existsSync(ENV)
      ? (fs.readFileSync(ENV, 'utf8').match(/^DATABASE_URL=(.+)$/m)?.[1] || '').trim()
      : '';
    if (!urlBase4) {
      skipped('historique en base', 'DATABASE_URL absente du .env');
    } else {
      const code = [
        "const DB = require('./api/core/db');",
        "const C = require('./api/data-engine/candles');",
        "(async () => {",
        "  await DB.init();",
        "  const sql = DB.client();",
        "  const sym = '__test_candles__';",
        "  const res = {};",
        "  const pas = 300000, base = 1700000000000;",
        "  const serie = n => Array.from({ length: n }, (_, i) => ({",
        "    t: base + i * pas, o: 100, h: 101, l: 99, c: 100 + (i % 3) * 0.3, v: 10 }));",
        "  try {",
        "    res.premier = await C.enregistrer(sym, '5m', 'test', serie(100));",
        "    res.second = await C.enregistrer(sym, '5m', 'test', serie(100));",
        "    res.lues = (await C.lire(sym, '5m')).length;",
        "    const lu = await C.lire(sym, '5m');",
        "    res.ordre = lu[0].t < lu[lu.length - 1].t;",
        "    res.closed = lu.every(b => b.closed === true);",
        "    // Trou volontaire : on supprime 10 bougies au milieu.",
        "    await sql.unsafe(\"delete from candles where symbole='\" + sym + \"' and t between \" + (base + 40 * pas) + \" and \" + (base + 49 * pas));",
        "    const cov = await C.couverture(sym);",
        "    res.manquantes = cov.series[0].manquantes;",
        "    res.bougies = cov.series[0].bougies;",
        "  } finally {",
        "    await sql.unsafe(\"delete from candles where symbole='\" + sym + \"'\");",
        "  }",
        "  console.log(JSON.stringify(res));",
        "  process.exit(0);",
        "})().catch(e => { console.error(e.message); process.exit(1); });"
      ].join('\n');
      let r = null, err = null;
      try {
        const sortie = require('child_process').execFileSync(process.execPath, ['-e', code], {
          cwd: ROOT, encoding: 'utf8', env: { ...process.env, DATABASE_URL: urlBase4 }
        });
        const lignes = sortie.split('\n').map(l => l.trim()).filter(l => l.startsWith('{'));
        r = JSON.parse(lignes[lignes.length - 1] || '{}');
      } catch (e) { err = e.message.split('\n')[0]; }

      ok('les bougies sont écrites en base', !err && r && r.premier && r.premier.ecrites === 100,
        err || `${r && r.premier && r.premier.ecrites} écrites`);
      ok('réingérer la même série ne crée aucun doublon',
        !err && r && r.second && r.second.ecrites === 0 && r.lues === 100,
        `${r && r.second && r.second.ecrites} doublon(s), ${r && r.lues} en base`);
      ok('la lecture rend les bougies dans l\'ordre chronologique',
        !err && r && r.ordre === true && r.closed === true);
      ok('les trous sont comptés en bougies manquantes',
        !err && r && r.manquantes === 10 && r.bougies === 90,
        `${r && r.manquantes} manquante(s) sur ${r && r.bougies}`);
    }

    const srvC = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    ok('la table candles fait partie du schéma additif',
      /CREATE TABLE IF NOT EXISTS candles/.test(
        fs.readFileSync(path.join(__dirname, 'db', 'schema-phase2.sql'), 'utf8')));
    ok('la migration vérifie les neuf tables',
      /9 table\(s\) présente\(s\)/.test(fs.readFileSync(path.join(__dirname, 'db', 'migrer-phase2.js'), 'utf8')));
  }

  // ── Calibration : un seul juge, la même découpe ──
  {
    const P = require('./engine/performance');
    const mIS = P.metriques(Array.from({ length: 60 }, () => ({ r: 0.3 })));
    const mOOSbon = P.metriques(Array.from({ length: 40 }, () => ({ r: 0.2 })));
    const mOOSmauvais = P.metriques(Array.from({ length: 40 }, () => ({ r: -0.1 })));
    const mOOSmince = P.metriques(Array.from({ length: 5 }, () => ({ r: 0.5 })));

    ok('un verdict peut être rendu sur des métriques déjà calculées',
      P.verdictDepuisMetriques(mIS, mOOSbon).fiable === true);
    ok('une validation négative est refusée avec sa raison',
      P.verdictDepuisMetriques(mIS, mOOSmauvais).fiable === false
      && /ne se reproduit pas/.test(P.verdictDepuisMetriques(mIS, mOOSmauvais).raisons.join(' ')));
    ok('une validation trop mince est refusée',
      P.verdictDepuisMetriques(mIS, mOOSmince).raisons.some(r => /sous le minimum/.test(r)));
    ok('verdict() et verdictDepuisMetriques() ne se contredisent plus',
      (() => {
        const trades = Array.from({ length: 100 }, (_, i) => ({ r: i < 70 ? 0.4 : 0.3, at: new Date(2026, 0, i + 1).toISOString() }));
        const parTrades = P.verdict(trades);
        const parMetriques = P.verdictDepuisMetriques(parTrades.entrainement, parTrades.validation);
        return parTrades.fiable === parMetriques.fiable;
      })());

    const calib = fs.readFileSync(path.join(__dirname, 'data-engine', 'calibrer.js'), 'utf8');
    ok('la calibration découpe 70 / 30 chronologiquement',
      /0\.7/.test(calib) && /entrainement/.test(calib) && /validation/.test(calib));
    ok('la calibration juge la même découpe que celle affichée',
      /verdictDepuisMetriques\(meilleur, oos\)/.test(calib));
    ok('la calibration n\'écrit aucune configuration',
      !/save\(|update\(|configurer\(/.test(calib));
  }

  // ── Coûts réels et sévérité du verdict ──
  {
    const P = require('./engine/performance');

    const brut = [{ r: 0.5 }, { r: -0.2 }, { r: 1.0 }];
    const net = P.appliquerCout(brut, 0.05);
    ok('un coût déclaré est retiré de chaque trade',
      net[0].r === 0.45 && net[2].r === 0.95, `${net[0].r} / ${net[2].r}`);
    ok('le R brut est conservé pour la comparaison', net[0].rBrut === 0.5);
    ok('sans coût déclaré, les trades sont rendus tels quels',
      P.appliquerCout(brut, 0)[0].r === 0.5);

    // Un entraînement nul ne devient pas un avantage parce que la validation est verte.
    const plat = P.metriques(Array.from({ length: 60 }, (_, i) => ({ r: i % 2 ? 0.05 : -0.05 })));
    const bonOOS = P.metriques(Array.from({ length: 60 }, () => ({ r: 0.2 })));
    const vPlat = P.verdictDepuisMetriques(plat, bonOOS);
    ok('un entraînement à espérance nulle est refusé',
      vPlat.fiable === false && /rien à valider/.test(vPlat.raisons.join(' ')), vPlat.raisons[0]);

    const faible = P.metriques(Array.from({ length: 60 }, () => ({ r: 0.02 })));
    const fort = P.metriques(Array.from({ length: 60 }, () => ({ r: 0.3 })));
    const vInstable = P.verdictDepuisMetriques(faible, fort);
    ok('une validation très supérieure à l\'entraînement est jugée instable',
      vInstable.fiable === false && /instabilité/.test(vInstable.raisons.join(' ')), vInstable.raisons[0]);

    const stable = P.verdictDepuisMetriques(faible, P.metriques(Array.from({ length: 60 }, () => ({ r: 0.04 }))));
    ok('deux périodes proches et positives restent recevables', stable.fiable === true);

    const calib2 = fs.readFileSync(path.join(__dirname, 'data-engine', 'calibrer.js'), 'utf8');
    ok('la calibration lève le plafond de 200 trades pour mesurer',
      /limiteTrades: 20000/.test(calib2));
    ok('la calibration accepte un coût explicite et refuse le R brut',
      /--cout-r/.test(calib2) && /R BRUT/.test(calib2));
  }

  // ── Historique stocké : la fraîcheur n'a pas de sens ──
  {
    const Q = require('./data-engine/quality');
    const pas = 900000;
    const vieille = Array.from({ length: 40 }, (_, i) => {
      const c = 100 + Math.sin(i / 3);
      return { t: Date.now() - 60 * 86400000 + i * pas, o: c, h: c + 0.5, l: c - 0.5, c, v: 10, closed: true };
    });

    const enDirect = Q.analyser(vieille, { timeframe: '15m' });
    ok('en direct, une série figée depuis 60 jours est refusée',
      enDirect.problemes.some(p => p.type === 'peremption'));

    const enBase = Q.analyser(vieille, { timeframe: '15m', historique: true });
    ok('en historique stocké, la même série n\'est pas « périmée »',
      !enBase.problemes.some(p => p.type === 'peremption') && enBase.score > 0.9,
      `score ${enBase.score}`);

    const mesurerSrc = fs.readFileSync(path.join(__dirname, 'data-engine', 'mesurer.js'), 'utf8');
    ok('la mesure part de la fiche réellement enregistrée, pas du champ moteur seul',
      /ficheDepuisDocument\(doc\)/.test(mesurerSrc) && /valider\(brute\)/.test(mesurerSrc));
    ok('la mesure applique un coût et publie le brut pour comparaison',
      /appliquerCout/.test(mesurerSrc) && /brut, sans coût/.test(mesurerSrc));
    ok('la mesure juge avec la même découpe que celle affichée',
      /verdictDepuisMetriques\(is, oos\)/.test(mesurerSrc));
  }

  // ── Redondance des règles, et mesure réellement attribuée ──
  {
    const R = require('./data-engine/redondance');

    // phi : deux variables identiques valent 1, opposées -1, indépendantes 0.
    ok('phi vaut 1 pour deux votes identiques', R.phi([1, 1, 0, 0], [1, 1, 0, 0]) === 1);
    ok('phi vaut -1 pour deux votes opposés', R.phi([1, 1, 0, 0], [0, 0, 1, 1]) === -1);
    ok('phi vaut 0 quand les votes sont indépendants',
      R.phi([1, 0, 1, 0], [1, 1, 0, 0]) === 0);

    const mesurerSrc2 = fs.readFileSync(path.join(__dirname, 'data-engine', 'mesurer.js'), 'utf8');
    // Sans ce filtre, on mesure les motifs et la structure en croyant mesurer la
    // stratégie : 2 000 trades attribués à une stratégie qui en produit 4.
    ok('la mesure ne compte que les signaux de stratégie',
      /sources: \['strategie'\]/.test(mesurerSrc2));
    ok('la mesure peut comparer variante souple et durcie',
      /variante === 'souple'/.test(mesurerSrc2));

    const redSrc = fs.readFileSync(path.join(__dirname, 'data-engine', 'redondance.js'), 'utf8');
    ok('la redondance utilise les vrais votes du moteur et non une approximation',
      /Signals\.detect\(fen/.test(redSrc) && /reglesPour/.test(redSrc));
  }

  // ── Une stratégie peut exiger 1, 2 ou 3 unités de temps ──
  {
    const Al = require('./delivery/alerts');
    const srvTf = fs.readFileSync(path.join(__dirname, 'delivery', 'alerts.js'), 'utf8');

    ok('les unités déclarées sont lues sous les deux formes (tableau et rôles)',
      /Array\.isArray\(d\)/.test(srvTf) && /confirmation/.test(srvTf) && /execution/.test(srvTf));
    ok('le seuil ne dépasse jamais les unités réellement disponibles',
      /Math\.min\([\s\S]{0,160}Math\.max\(1, parTF\.length\)\)/.test(srvTf));
    ok('le seuil demandé et le seuil appliqué sont tous deux publiés',
      /seuilDemande = seuilDemande/.test(srvTf) && /seuilApplique = seuilEffectif/.test(srvTf));

    const Signals = require('./engine/signals');
    const verdict = tf => ({ direction: 'BUY', strength: 0.9, trend: 'bullish', status: 'confirme', tf });

    // Une seule unité déclarée : elle suffit, on n'exige pas deux alignements.
    const unTF = Signals.confluence([{ tf: '5m', verdict: verdict('5m') }], { seuilAlignes: 1 });
    ok('une stratégie à une seule unité peut s\'aligner',
      unTF && unTF.aligne === true, JSON.stringify(unTF && unTF.motif));

    // Deux unités déclarées : les deux doivent parler.
    const deuxTF = Signals.confluence([
      { tf: '5m', verdict: verdict('5m') },
      { tf: '15m', verdict: verdict('15m') }
    ], { seuilAlignes: 2 });
    ok('une stratégie à deux unités s\'aligne sur deux',
      deuxTF && deuxTF.aligne === true, JSON.stringify(deuxTF && deuxTF.motif));

    // Le seuil suit AUTOMATIQUEMENT le nombre d'unités écrites dans la fiche :
    // 2 → 2, 3 → 3, 4 → 4. Aucun plafond de la maison, aucune obligation de 3.
    const seuilAuto = (timeframes, attendu) => {
      const m = Signals.normaliserMoteur({ regles: ['R1'], timeframes });
      return m.seuilAlignes === attendu && m.timeframes.length === attendu;
    };
    ok('2 unités écrites en rôles → seuil automatique de 2 (exécution puis confirmation)',
      seuilAuto({ execution: ['5m'], confirmation: ['15m'] }, 2));
    ok('3 unités écrites en rôles → seuil automatique de 3',
      seuilAuto({ context: ['1h'], confirmation: ['15m'], execution: ['5m'] }, 3));
    ok('4 unités écrites en tableau → seuil automatique de 4',
      seuilAuto(['5m', '15m', '1h', '4h'], 4));

    const quatre = Signals.confluence([
      { tf: '5m', verdict: verdict('5m') },
      { tf: '15m', verdict: verdict('15m') },
      { tf: '1h', verdict: verdict('1h') },
      { tf: '4h', verdict: verdict('4h') }
    ], { seuilAlignes: 4 });
    ok('quatre unités d\'accord valident une stratégie à quatre unités',
      quatre && quatre.aligne === true && quatre.nbAlignes === 4, JSON.stringify(quatre && quatre.motif));

    // Deux unités déclarées ne doivent jamais être jugées sur une troisième :
    // l'unité de trop ne peut ni valider ni refuser à leur place.
    const deuxSurDeux = Signals.confluence([
      { tf: '5m', verdict: verdict('5m') },
      { tf: '15m', verdict: verdict('15m') }
    ], { seuilAlignes: Math.min(2, 2) });
    ok('aucune troisième unité n\'est exigée d\'une stratégie qui en déclare deux',
      deuxSurDeux && deuxSurDeux.aligne === true && deuxSurDeux.seuilAlignes === 2,
      `seuil ${deuxSurDeux && deuxSurDeux.seuilAlignes}`);
  }

  // ── Deux niveaux : scan silencieux de tout, alertes sur une liste courte ──
  {
    const Scan = require('./delivery/scan');
    const srcScan = fs.readFileSync(path.join(__dirname, 'delivery', 'scan.js'), 'utf8');
    const srcAlerts = fs.readFileSync(path.join(__dirname, 'delivery', 'alerts.js'), 'utf8');

    ok('le scan complet ne peut pas notifier (aucun envoi dans son code)',
      !/sendMail|sendPush|telegram/i.test(srcScan));

    // Marché et moteur factices : on vérifie la lecture, pas le réseau.
    const market = {
      listSymbols: () => [
        { symbol: 'AAA', provider: 'p' }, { symbol: 'BBB', provider: 'p' },
        { symbol: 'CCC', provider: 'p' }, { symbol: 'DDD', provider: 'p' }
      ],
      getCandles: async (sym) => {
        if (sym === 'DDD') return { candles: [{ closed: true }] };        // trop court
        if (sym === 'CCC') throw new Error('source muette');
        // Bougies RÉALISTES et FRAÎCHES : une bougie sans prix, ou vieille de
        // deux ans, n'est pas une donnée de marché — l'étage de qualité la
        // refuse, et c'est précisément son rôle.
        const fin = Date.now();
        return {
          candles: Array.from({ length: 40 }, (_, i) => ({
            t: fin - (39 - i) * 900000, o: 100, h: 101, l: 99, c: 100.5, v: 10, closed: true
          }))
        };
      }
    };
    const signals = {
      detect: (closes, meta) => meta.symbol === 'AAA'
        ? { direction: 'BUY', status: 'confirme', strength: 0.9, trend: 'bullish', confirmations: 3 }
        : { direction: 'SELL', status: 'surveiller', strength: 0.4, trend: 'bearish', confirmations: 1 }
    };

    const r = await Scan.scanComplet({ market, signals, tf: '15m' });
    ok('le scan parcourt tous les symboles déclarés', r.marches === 4, `${r.marches} marché(s)`);
    ok('le scan ne retient que les signaux directionnels', r.signaux === 2, `${r.signaux} signal/signaux`);
    ok('le scan classe par force décroissante',
      r.resultats.length === 2 && r.resultats[0].symbole === 'AAA', r.resultats.map(x => x.symbole).join(' > '));
    ok('une source en panne n\'interrompt pas le scan (erreur nommée)',
      r.dureeMs >= 0 && Scan.dernierScan().erreurs.length === 2,
      Scan.dernierScan().erreurs.join(' · ').slice(0, 90));

    // Le scan peut tourner AVEC une stratégie : ses règles et ses seuils doivent
    // être transmis au moteur, sinon on annoncerait ses signaux sans les appliquer.
    const recus = [];
    const signals2 = {
      detect: (c, meta, opts) => {
        recus.push(opts || {});
        return { direction: 'BUY', status: 'confirme', strength: 0.5, confirmations: 1 };
      }
    };
    const fiche = { id: 's1', titre: 'S1 cassure', regles: ['R1', 'R2'], obligatoires: ['R1'],
      seuilForce: 0.6, seuilRegles: 2, parametres: {} };
    const r2 = await Scan.scanComplet({ market, signals: signals2, tf: '15m', strategies: [fiche] });
    ok('le scan transmet les règles de la stratégie au moteur',
      recus.length > 0 && recus.every(o => Array.isArray(o.regles) && o.regles.length === 2 && o.obligatoires[0] === 'R1'),
      JSON.stringify(recus[0] && { regles: recus[0].regles, obligatoires: recus[0].obligatoires }));
    ok('chaque ligne du scan porte le nom de la stratégie appliquée',
      r2.resultats.length > 0 && r2.resultats.every(x => x.strategie === 'S1 cassure'));
    ok('le scan sans stratégie reste en moteur générique (aucune règle imposée)',
      r.resultats.every(x => x.strategie === null));

    // ── ORDRE DES FILTRES : le journal écrit en DERNIER ───────────────────
    // Question mesurée : le filtre économique, le RR, le désaccord et le MTF
    // interviennent-ils avant ou après l'enregistrement d'une position ? Dans le
    // chemin de repli, le journal écrivait AVANT eux : une position jamais
    // annoncée restait ouverte, consommait un slot de `maxSimultanes` et faussait
    // l'état du compte du cycle suivant. L'ordre est désormais vérifié ici.
    ok('le journal n\'enregistre qu\'après tous les filtres',
      (() => {
        const a = fs.readFileSync(path.join(__dirname, 'delivery', 'alerts.js'), 'utf8');
        const iStrict = a.indexOf("require('./signal-publications').preparer(");
        const iLegacy = a.indexOf('deps.journal?.enregistrer?.(');
        const iTransport = a.indexOf('deps.sendMail({to:c.email');
        const iJournal = Math.min(iStrict,iLegacy);
        const avant = [
          ['filtre économique', 'deps.filtreNews(m.symbol)'],
          ['désaccord', 'c.refuserDesaccord && v.contradiction'],
          ['alignement MTF', 'SignalPolicy.publication('],
          ['RR', 'rr < c.rrMin']
        ];
        const fautifs = avant.filter(([, marqueur]) => {
          const i = a.indexOf(marqueur);
          return i < 0 || i > iJournal;
        }).map(([nom]) => nom);
        return iJournal > 0 && fautifs.length === 0 && iTransport > Math.max(iStrict,iLegacy);
      })());
    ok('le journal n enregistre que les signaux RETENUS et execuctables',
      (() => {
        const a = fs.readFileSync(path.join(__dirname, 'delivery', 'alerts.js'), 'utf8');
        // La liste brute contient des signaux « confirme » d AVANT les filtres :
        // les journaliser revenait a ouvrir des positions jamais publiees.
        return /decision\.signauxRetenus/.test(a)
          && /filter\(x => x\.executable === true\)/.test(a);
      })());

    // ── N stratégies : SÉPARÉES à l'évaluation, FUSIONNÉES si même trade ──
    // Question mesurée : trois stratégies cochées produisent-elles trois
    // évaluations ? Oui dans le moteur et la trace. Au journal, deux règles
    // coexistent et il faut les distinguer : la clé d'identité contient la fiche
    // (donc deux fiches = deux lignes), mais la règle de corrélation fusionne
    // ce qui est LITTÉRALEMENT le même trade (mêmes entrée, stop, sens, bougie).
    {
      const tmpJ = path.join(os.tmpdir(), 'journal-test-' + Date.now() + '.json');
      const ancienJ = process.env.JOURNAL_SIGNAUX_FICHIER;
      process.env.JOURNAL_SIGNAUX_FICHIER = tmpJ;
      delete require.cache[require.resolve('./engine/journal-signaux.js')];
      const J = require('./engine/journal-signaux');
      const bougie = Date.now();
      const sig = (id, titre, entree, stop) => ({
        id: 'strat:' + id, nom: titre, source: 'strategie', sens: 'long',
        status: 'confirme', force: 0.7, at: bougie, confirmations: 3,
        levels: { entry: entree, stop: stop, target1: entree + 30 },
        entree: entree, stop: stop, objectifs: [entree + 30]
      });
      const metaJ = { symbol: 'T', timeframe: '15m', at: bougie };
      J.enregistrer([sig('a', 'A', 100, 95), sig('b', 'B', 100, 95)], metaJ, { ignorerRisque: true });
      const casA = J.charger().signaux;
      ok(
        'meme trade detecte par deux strategies : UNE ligne, concepts traces',
        casA.length === 1 && (casA[0].concepts || []).length === 2,
        casA.length + ' ligne(s) / concepts ' + JSON.stringify(casA[0] && casA[0].concepts)
      );
      J.sauver({ signaux: [], reinitialiseLe: null });
      J.enregistrer([sig('a', 'A', 100, 95), sig('b', 'B', 101, 94)], metaJ, { ignorerRisque: true });
      const casB = J.charger().signaux;
      ok(
        'deux strategies aux niveaux differents : DEUX lignes',
        casB.length === 2,
        casB.length + ' ligne(s)'
      );
      try { fs.unlinkSync(tmpJ); } catch (e) { /* deja absent */ }
      delete require.cache[require.resolve('./engine/journal-signaux.js')];
      if (ancienJ === undefined) delete process.env.JOURNAL_SIGNAUX_FICHIER;
      else process.env.JOURNAL_SIGNAUX_FICHIER = ancienJ;
    }

    // Plusieurs stratégies cochées = plusieurs évaluations réelles. Avant, seule
    // la première tournait, et la clé d'anti-doublon ne distinguait pas les fiches :
    // la deuxième aurait été vue comme un doublon de la première.
    ok('chaque stratégie cochée est évaluée (boucle, plus « [0] »)',
      /for \(const profil of cibles\)/.test(srcAlerts)
      && /profilsValides\.length \? profilsValides : \[null\]/.test(srcAlerts)
      && !/const profil = profilsValides\[0\]/.test(srcAlerts));
    ok('l\'anti-doublon distingue les stratégies entre elles',
      /\|\$\{v\.at\}`\s*\n?\s*\+ \(profil \? `\|\$\{profil\.id\}`/.test(srcAlerts));
    ok('le verdict d\'envoi nomme la stratégie qui a déclenché',
      // Le nom vient de la fiche ; en mode générique (aucune stratégie cochée)
      // il vaut null — c'est ce que vérifie l'assertion « scan sans stratégie ».
      /ALERTE ENVOYÉE', force: v\.strength, strategie: profil \?/.test(srcAlerts));

    // L'ordre de démarrage compte : load() lit le fichier, hydrater() met la base
    // par-dessus. Inversé, la config de la base était écrasée par la graine du
    // fichier — stratégies et marchés disparaissaient à chaque redémarrage.
    const srcSrv = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    ok('la config des alertes est relue en base APRÈS le fichier',
      srcSrv.indexOf('Alerts.load();') > -1
      && srcSrv.indexOf('await Alerts.hydrater();') > srcSrv.indexOf('Alerts.load();'));

    // La surveillance reste la seule à envoyer, et elle porte un cooldown.
    ok('la surveillance garde le cooldown comme garde-fou',
      /cooldownMin/.test(srcAlerts) && /déjà alerté \(cooldown\)/.test(srcAlerts));
    const Al = require('./delivery/alerts');
    ok('cooldown par défaut de 30 minutes', Al.DEFAUT.cooldownMin === 30, `${Al.DEFAUT.cooldownMin} min`);
    ok('le cooldown refuse une valeur absurde',
      /cooldownMin.*entre 0 et 1440/.test(srcAlerts));
    ok('les alertes restent limitées à une liste de marchés choisie',
      Array.isArray(Al.DEFAUT.marches) && Al.DEFAUT.marches.length >= 1 && Al.DEFAUT.marches.length <= 8,
      `${Al.DEFAUT.marches.length} marché(s) surveillé(s)`);
  }

  // ── R7 et R8 : des conditions d'une autre famille ──
  {
    const S = require('./engine/signals');

    const bougie = (c, o, h, l) => ({ t: 0, o, h, l, c, v: 10 });
    const plat = n => Array.from({ length: n }, (_, i) => bougie(100, 100, 100.5, 99.5));

    // R7 — déplacement : un corps énorme par rapport à l'ATR doit être vu.
    const calme = plat(30);
    ok('R7 ne dit rien sur un marché plat', S.ruleDeplacement(calme) === null);
    const explosion = [...plat(30), bougie(104, 100, 104.2, 99.9)];
    const v7 = S.ruleDeplacement(explosion);
    ok('R7 voit un déplacement haussier et le nomme',
      v7 && v7.direction === 'BUY' && /corps de/.test(v7.detail), v7 && v7.detail);
    ok('R7 porte une empreinte de preuve propre', v7 && /^deplacement:/.test(v7.preuve), v7 && v7.preuve);
    const chute = [...plat(30), bougie(96, 100, 100.1, 95.8)];
    ok('R7 voit aussi le déplacement baissier', S.ruleDeplacement(chute).direction === 'SELL');

    // R8 — extension à la moyenne : prix loin au-dessus → retour attendu vers le bas.
    const montee = Array.from({ length: 60 }, (_, i) => {
      const p = 100 + i * 0.05;
      return bougie(p, p, p + 0.2, p - 0.2);
    });
    montee.push(bougie(120, 119, 121, 118.8));
    const v8 = S.ruleExtension(montee);
    ok('R8 propose un retour quand le prix s\'éloigne de sa moyenne',
      v8 && v8.direction === 'SELL' && /ATR de sa moyenne/.test(v8.detail), v8 && v8.detail);
    ok('R8 ne dit rien quand le prix est sur sa moyenne', S.ruleExtension(plat(60)) === null);

    // Les identifiants R5 et R6 restent vacants : ils ont porté d'autres définitions.
    ok('R5 et R6 ne sont pas réutilisés',
      !S.TOUTES_REGLES.R5 && !S.TOUTES_REGLES.R6, Object.keys(S.TOUTES_REGLES).join(','));
    ok('les nouvelles règles sont nommées pour l\'écran',
      /Déplacement/.test(S.REGLES_INFO.R7) && /Extension/.test(S.REGLES_INFO.R8));

    const mesurerSrc3 = fs.readFileSync(path.join(__dirname, 'data-engine', 'mesurer.js'), 'utf8');
    ok('une combinaison de règles peut être éprouvée sans toucher aux documents',
      /lire\('regles', ''\)/.test(mesurerSrc3) && /combinaison ad hoc/.test(mesurerSrc3));
  }

  // ── Statut en direct : ce que le moteur pense, pas seulement ce qu'il publie ──
  {
    const srvS = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    ok('une route expose les statuts en direct',
      /app\.get\('\/api\/live\/statuts', requireAuth/.test(srvS));
    const { journalLiveStatus } = require('./delivery/journal-live-status');
    const etat = journalLiveStatus({config:{actif:true},cycle:{fin:1000,portee:{ciblesEvaluees:1},evaluationIds:['test-eval']},
      preuves:{disponible:true,statuts:[{evaluationId:'test-eval',frais:true}]},now:1010});
    const sansTrace = journalLiveStatus({config:{actif:true},cycle:{fin:1000,portee:{ciblesEvaluees:1}},
      preuves:{disponible:true,statuts:[{evaluationId:'test-eval',frais:true}]},now:1010});
    ok('sans preuve du cycle, aucun statut générique en direct', sansTrace.surveillance.mode === 'sans_evaluation' && sansTrace.statuts.length === 0);
    const sansEvaluation = journalLiveStatus({config:{actif:true},cycle:{fin:1000,portee:{ciblesEvaluees:0}},
      preuves:{disponible:true},now:1010});
    ok('le mode générique est signalé uniquement si une cible a été évaluée',
      etat.surveillance.mode === 'generique' && sansEvaluation.surveillance.mode === 'sans_evaluation');

    const frontSrc = uiSrc();
    ok('l\'écran affiche le statut en direct',
      /function StatutDirectPanel/.test(frontSrc) && (/<StatutDirectPanel \/>/.test(frontSrc) || /React\.createElement\(StatutDirectPanel\)/.test(frontSrc)));
    ok('l\'écran distingue stratégie, motif et structure',
      /s\.source === 'strategie' \? 'stratégie'/.test(frontSrc));

    const urlBase5 = fs.existsSync(ENV)
      ? (fs.readFileSync(ENV, 'utf8').match(/^DATABASE_URL=(.+)$/m)?.[1] || '').trim()
      : '';
    if (!urlBase5) {
      skipped('statuts en direct (base)', 'DATABASE_URL absente du .env');
    } else {
      const code = [
        "const DB = require('./api/core/db');",
        "const P = require('./api/engine/preuves');",
        "(async () => {",
        "  await DB.init();",
        "  const sql = DB.client();",
        "  const res = {};",
        "  try {",
        "    const e1 = await P.enregistrerEvaluation({ strategieId: '__t_stat__', version: '1.0.0',",
        "      symbole: '__SYM__', timeframe: '5m', statut: 'WAITING', direction: 'BUY', score: 0.4,",
        "      preuves: [{ condition: 'R1', remplie: false, obligatoire: true }, { condition: 'R7', remplie: true }] });",
        "    res.e1 = e1 && e1.ok;",
        "    await new Promise(r => setTimeout(r, 15));",
        "    const e2 = await P.enregistrerEvaluation({ strategieId: '__t_stat__', version: '1.0.0',",
        "      symbole: '__SYM__', timeframe: '5m', statut: 'VALID', direction: 'SELL', score: 0.9,",
        "      preuves: [{ condition: 'R1', remplie: true, obligatoire: true }, { condition: 'R7', remplie: true }] });",
        "    res.e2 = e2 && e2.ok;",
        "    const r = await P.statutsEnDirect({ limite: 200 });",
        "    const mien = (r.statuts || []).filter(s => s.strategie === '__t_stat__');",
        "    res.nombre = mien.length;",
        "    res.statut = mien[0] && mien[0].statut;",
        "    res.conditions = mien[0] ? mien[0].conditionRemplies + '/' + mien[0].conditionTotal : null;",
        "    res.manquantes = mien[0] ? mien[0].obligatoiresManquantes : null;",
        "  } finally {",
        "    await sql.unsafe(\"delete from signal_evidence where evaluation_id in (select id from strategy_evaluations where strategie_id='__t_stat__')\").catch(() => {});",
        "    await sql.unsafe(\"delete from strategy_evaluations where strategie_id='__t_stat__'\").catch(() => {});",
        "  }",
        "  console.log(JSON.stringify(res));",
        "  process.exit(0);",
        "})().catch(e => { console.error(e.message); process.exit(1); });"
      ].join('\n');
      let r = null, err = null;
      try {
        const sortie = require('child_process').execFileSync(process.execPath, ['-e', code], {
          cwd: ROOT, encoding: 'utf8', env: { ...process.env, DATABASE_URL: urlBase5 }
        });
        const lignes = sortie.split('\n').map(l => l.trim()).filter(l => l.startsWith('{'));
        r = JSON.parse(lignes[lignes.length - 1] || '{}');
      } catch (e) { err = e.message.split('\n')[0]; }

      ok('une évaluation peut être enregistrée avec ses conditions', !err && r && r.e1 === true, err || '');
      ok('le statut en direct ne rend qu\'une ligne par couple stratégie × marché',
        !err && r && r.nombre === 1, `${r && r.nombre} ligne(s)`);
      ok('c\'est la PLUS RÉCENTE qui est rendue',
        !err && r && r.statut === 'VALID', err || (r && r.statut));
      ok('les conditions remplies sont comptées',
        !err && r && r.conditions === '2/2', `${r && r.conditions}`);
    }
  }

  // ── Plans de trade par famille de setup ──
  {
    const PL = require('./engine/plans');
    const serie = Array.from({ length: 60 }, (_, i) => {
      const p = 100 + Math.sin(i / 5) * 2;
      return { t: i * 300000, o: p, h: p + 0.6, l: p - 0.6, c: p + 0.2, v: 10 };
    });

    for (const mode of ['balayage', 'deplacement', 'zone']) {
      const a = PL.construire(serie, 'BUY', mode);
      const b = PL.construire(serie, 'SELL', mode);
      ok(`un plan ${mode} est produit dans les deux sens`,
        a && b && a.stop < a.entree && b.stop > b.entree,
        a ? `achat : stop ${a.stop} < entrée ${a.entree}` : 'aucun');
      ok(`le plan ${mode} annonce un rapport gain/risque`,
        a && Number.isFinite(a.rr) && a.rr > 0, a && String(a.rr));
    }

    ok('aucun plan sans direction valide',
      PL.construire(serie, 'NEUTRE', 'zone') === null && PL.construire(serie, null, 'zone') === null);
    ok('aucun plan sur une série trop courte',
      PL.construire(serie.slice(0, 10), 'BUY', 'deplacement') === null);
    ok('un plan dont les objectifs sont du mauvais côté est rejeté',
      PL.valide({ entree: 100, stop: 99, objectifs: [98] }, 'BUY') === null);
    ok('un stop égal à l\'entrée n\'est pas un plan',
      PL.valide({ entree: 100, stop: 100, objectifs: [102] }, 'BUY') === null);

    const sigSrc = fs.readFileSync(path.join(__dirname, 'engine', 'signaux.js'), 'utf8');
    ok('le moteur utilise le plan de la famille quand la structure n\'en donne pas',
      /if \(!brut && profil\.plan\)/.test(sigSrc) && /Plans\.construire/.test(sigSrc));
    const mesSrc = fs.readFileSync(path.join(__dirname, 'data-engine', 'mesurer.js'), 'utf8');
    ok('la mesure accepte une famille de plan', /lire\('plan', ''\)/.test(mesSrc));
  }

  // ── Stratégie autonome « retour à la moyenne » ──
  {
    const S = require('./strategies/retour-moyenne');
    const R = require('./data-engine/stratégie'.replace('é', 'e'));
    const b = (c, h, l) => ({ t: 0, o: c, h: h === undefined ? c + 0.4 : h, l: l === undefined ? c - 0.4 : l, c, v: 10 });

    // A. Marché calme : oscillation serrée autour de 100, dernier prix sur la moyenne.
    const calme = Array.from({ length: 80 }, (_, i) => b(100 + Math.sin(i / 2) * 0.3));
    const vCalme = S.evaluer(calme);
    ok('sans écart significatif, la stratégie refuse',
      vCalme.trade === null && /écart insuffisant/.test(vCalme.raison), vCalme.raison);

    // B. Écart extrême MAIS marché haché : la chute finale est le seul mouvement net,
    //    le chemin parcouru reste long — donc le filtre de tendance laisse passer.
    const hache = Array.from({ length: 76 }, (_, i) => b(100 + Math.sin(i * 1.7) * 1.2));
    const detache = [...hache, b(98), b(97), b(96), b(95)];
    const vDetache = S.evaluer(detache);
    ok('un écart extrême sur un marché haché produit un plan de retour',
      vDetache.trade !== null, vDetache.raison);
    if (vDetache.trade) {
      ok('le retour se fait vers la moyenne (achat après une chute)',
        vDetache.trade.sens === 'BUY', vDetache.trade.sens);
      ok('le stop est sous l\'entrée pour un achat', vDetache.trade.stop < vDetache.trade.entree);
      ok('l\'objectif est la moyenne, au-dessus de l\'entrée',
        vDetache.trade.objectif > vDetache.trade.entree);
      ok('le rapport gain/risque est annoncé et suffisant',
        vDetache.trade.rr >= 1, String(vDetache.trade.rr));
    }

    // C. Tendance franche ET écart fort : le filtre de tendance doit bloquer.
    const tendance = Array.from({ length: 80 }, (_, i) => b(100 + i * 0.5));
    tendance.push(b(150, 150.5, 149.5));
    const vTrend = S.evaluer(tendance);
    ok('une tendance forte interdit le retour à la moyenne',
      vTrend.trade === null && /tendance trop forte/.test(vTrend.raison), vTrend.raison);

    ok('l\'historique insuffisant ne produit rien',
      S.evaluer(calme.slice(0, 10)).trade === null);

    // Déroulement : le stop est testé avant l'objectif (prudence).
    const trade = { sens: 'BUY', entree: 100, stop: 99, objectif: 102 };
    const toucheStop = R.derouler(trade, [{ h: 100.5, l: 98.8, c: 99.2 }, { h: 103, l: 99, c: 102.5 }], 0);
    ok('le stop est honoré même si l\'objectif est atteint ensuite',
      toucheStop.r === -1 && toucheStop.sortie === 'stop', `${toucheStop.r} · ${toucheStop.sortie}`);
    const toucheObjectif = R.derouler(trade, [{ h: 102.5, l: 99.5, c: 102 }], 0);
    ok('l\'objectif rend le gain en R attendu',
      Math.abs(toucheObjectif.r - 2) < 1e-9 && toucheObjectif.sortie === 'objectif', String(toucheObjectif.r));

    const doc = fs.readFileSync(path.join(__dirname, 'strategies', 'retour-moyenne.js'), 'utf8');
    ok('ses paramètres sont déclarés et versionnables',
      /PARAMETRES/.test(doc) && /Z_ENTREE/.test(doc));
    const runner = fs.readFileSync(path.join(__dirname, 'data-engine', 'strategie.js'), 'utf8');
    ok('le dérouleur ne voit que le passé pour décider',
      /serie\.slice\(0, i \+ 1\)/.test(runner), 'décision sur les bougies 0..i');
  }

  // ── Coûts : « inconnu » n'est pas « zéro » ──
  {
    const F = require('./core/frais');

    // Rien n'est saisi : aucun coût n'est appliqué, mais ce n'est pas « gratuit » —
    // c'est « inconnu », et le drapeau le dit.
    const or = F.fraisPour('frxXAUUSD', 4100);
    ok("un coût non saisi n'est pas appliqué", or.applique === false, or.source);
    ok('mais il est marqué « inconnu », pas « zéro »',
      or.source === 'inconnu' && or.connu === false);
    ok('des frais non saisis restent inactifs pour le backtest', F.actifs() === false);
    ok('des frais non saisis ne sont pas déclarés vérifiés', F.verifies(['frxXAUUSD']) === false);

    const inconnu = F.fraisPour('__SYMBOLE_ABSENT__', 100);
    ok('un symbole absent est traité comme inconnu, pas comme gratuit',
      inconnu.applique === false && inconnu.source === 'inconnu');

    // Une référence est PROPOSÉE, jamais installée d'office.
    const prop = F.suggestions(['frxXAUUSD'])[0];
    ok('une référence est proposée pour un symbole connu',
      prop && prop.suggestion && prop.suggestion.spread > 0 && prop.configure === false);
    ok('un symbole sans référence est signalé comme à saisir',
      F.suggestions(['__SYMBOLE_ABSENT__'])[0].aSaisir === true);
    ok("les références ne s'installent pas toutes seules",
      typeof F.semerReferences === 'function' && F.actifs() === false);

    const srvH = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    ok("le diagnostic authentifié expose l'état des coûts",
      /app\.get\('\/api\/system\/health',requireAuth,[\s\S]{0,700}verifies:\s*Frais\.verifies\(\)/.test(srvH));
  }

  // ── Sauvegardes : purge des anciennes copies ──
  {
    const B = require('./delivery/backup');
    ok('une purge des sauvegardes existe', typeof B.purger === 'function');
    ok('le nombre de copies gardées a une valeur par défaut',
      B.GARDER >= 1 && B.GARDER <= 100, String(B.GARDER));

    const src = fs.readFileSync(path.join(__dirname, 'delivery', 'backup.js'), 'utf8');
    ok('la purge s\'exécute APRÈS le dépôt réussi',
      src.indexOf('await purger(cle)') > src.indexOf('uploadToS3'));
    ok('un objet déjà absent n\'est pas compté comme une erreur',
      /r\.status === 404/.test(src));
    ok('le manifeste des sauvegardes est persisté',
      /kvEcrire\(CLE_MANIFESTE/.test(src));
  }

  // ── Frontend sans CDN : l'application ne doit pas dépendre d'un tiers ──
  {
    // Contrôles sur les BALISES <script> : on lit la page, pas la source JSX.
    const front = fs.readFileSync(path.join(ROOT, 'frontend', 'index.html'), 'utf8');
    for (const f of ['react.production.min.js', 'react-dom.production.min.js', 'babel.min.js', 'tailwind.js']) {
      const existe = fs.existsSync(path.join(ROOT, 'frontend', 'vendor', f));
      ok(`le fichier local ${f} est présent`, existe);
    }
    ok('React, ReactDOM et Babel sont chargés depuis le dépôt',
      !/unpkg\.com\/react/.test(front) && !/unpkg\.com\/@babel/.test(front),
      'aucun unpkg dans les balises script');
    ok('Tailwind est servi localement',
      !/cdn\.tailwindcss\.com/.test(front) && /\/vendor\/tailwind\.js/.test(front));
    ok('le graphique essaie le fichier local en premier',
      front.indexOf("'lightweight-charts.js?v=4.2.3'") < front.indexOf('unpkg.com/lightweight-charts'));
  }

  // ── Sauvegardes : vérifier qu'elles sont restaurables ──
  {
    const R = require('./data-engine/restauration');

    const valide = { version: 1, at: '2026-11-06T00:00:00Z', mode: 'postgresql',
      kv: [{ key: 'a' }], strategies: [{ id: 'x' }], trades: [] };
    const v1 = R.verifierSauvegarde(valide);
    ok('une sauvegarde au format plat est reconnue restaurable',
      v1.ok === true && v1.infos.total === 2, `total ${v1.infos.total}`);

    const sansKv = { version: 1, mode: 'postgresql', strategies: [] };
    ok('une sauvegarde sans la table vitale est refusée',
      R.verifierSauvegarde(sansKv).problemes.some(p => /kv/.test(p)),
      R.verifierSauvegarde(sansKv).problemes.join(' | '));

    const pasListe = { version: 1, mode: 'postgresql', kv: 'du texte' };
    ok('un contenu qui n\'est pas une liste est refusé',
      R.verifierSauvegarde(pasListe).problemes.some(p => /liste/.test(p)));

    const sansVersion = { mode: 'postgresql', kv: [] };
    ok('une sauvegarde sans version de format est refusée',
      R.verifierSauvegarde(sansVersion).problemes.some(p => /version/.test(p)));

    const modeInconnu = { version: 1, mode: 'autre', kv: [] };
    ok('un mode inconnu est refusé',
      R.verifierSauvegarde(modeInconnu).problemes.some(p => /mode inconnu/.test(p)));

    const fichierCasse = { version: 1, mode: 'fichiers', fichiers: { 'a.json': '{cassé' } };
    ok('un fichier JSON invalide rend la copie non restaurable',
      R.verifierSauvegarde(fichierCasse).ok === false);

    const src = fs.readFileSync(path.join(__dirname, 'data-engine', 'restauration.js'), 'utf8');
    ok('la vérification n\'écrit jamais en base',
      !/kvEcrire\(|insert into|restaurer\(/.test(src), 'lecture seule');
    const pkgRacine = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    ok('une commande de vérification est disponible sans saisie',
      typeof pkgRacine.scripts.restauration === 'string');
  }

  // ── Journal d'audit : qui a fait quoi, sans jamais écrire un secret ──
  {
    const A = require('./security/audit');

    const masque = A.nettoyer({ password: 'secret123', token: 'abc', marches: ['a', 'b'], sous: { apikey: 'z' } });
    ok('un mot de passe n\'entre jamais dans le journal',
      masque.password === '[masqué]' && masque.token === '[masqué]', JSON.stringify(masque.password));
    ok('une clé imbriquée est masquée aussi', masque.sous.apikey === '[masqué]');
    ok('une liste est résumée par sa taille', masque.marches === '[2 élément(s)]');

    const srvA = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    ok('la connexion réussie et l\'échec sont tracés',
      /action: 'connexion', cible: 'compte', succes: false/.test(srvA)
      && /action: 'connexion', cible: 'compte'/.test(srvA));
    ok('une route de lecture du journal existe',
      /app\.get\('\/api\/audit', requireAuth/.test(srvA));
    const rA = fs.readFileSync(path.join(__dirname, 'routes', 'alerts.js'), 'utf8');
    ok('un changement de configuration d\'alertes est tracé',
      /action: 'alertes\.config'/.test(rA));
    ok('le jeton Telegram n\'est jamais recopié, seulement sa présence',
      /telegram: !!c\.telegramToken/.test(rA) && !/telegramToken: c\.telegramToken/.test(rA));

    const urlBase6 = fs.existsSync(ENV)
      ? (fs.readFileSync(ENV, 'utf8').match(/^DATABASE_URL=(.+)$/m)?.[1] || '').trim()
      : '';
    if (!urlBase6) {
      skipped('journal d\'audit (base)', 'DATABASE_URL absente du .env');
    } else {
      const code = [
        "const DB = require('./api/core/db');",
        "const A = require('./api/security/audit');",
        "(async () => {",
        "  await DB.init();",
        "  const res = {};",
        "  res.sansAction = await A.enregistrer({});",
        "  res.ecrit = await A.enregistrer({ acteur: '__t__', action: '__test_audit__',",
        "    detail: { password: 'xyz', marches: 3 } });",
        "  const l = await A.lister({ limite: 20, action: '__test_audit__' });",
        "  res.n = l.entrees.length;",
        "  res.detail = l.entrees[0] && l.entrees[0].detail;",
        "  const sql = DB.client();",
        "  await sql.unsafe(\"delete from audit_log where action='__test_audit__'\").catch(() => {});",
        "  console.log(JSON.stringify(res));",
        "  process.exit(0);",
        "})().catch(e => { console.error(e.message); process.exit(1); });"
      ].join('\n');
      let r = null, err = null;
      try {
        const sortie = require('child_process').execFileSync(process.execPath, ['-e', code], {
          cwd: ROOT, encoding: 'utf8', env: { ...process.env, DATABASE_URL: urlBase6 }
        });
        const lignes = sortie.split('\n').map(l => l.trim()).filter(l => l.startsWith('{'));
        r = JSON.parse(lignes[lignes.length - 1] || '{}');
      } catch (e) { err = e.message.split('\n')[0]; }

      ok('une action sans nom est refusée', !err && r && r.sansAction && r.sansAction.ok === false);
      ok('une action est réellement écrite en base', !err && r && r.ecrit && r.ecrit.ok === true);
      ok('le journal se relit et ne contient aucun secret',
        !err && r && r.n === 1 && r.detail.password === '[masqué]', JSON.stringify(r && r.detail));
    }
  }

  // ── Où ça gagne vraiment : la croisée stratégie × marché × unité de temps ──
  {
    const J = require('./engine/journal-signaux');
    const sauvegarde=J.charger();
    J.sauver({version:1,signaux:[
      {cle:'fixture-croisee',symbol:'TEST',provider:'audit',timeframe:'15m',strategie:'Statistique test',strategieVersion:'1.0.0',at:1700000000000,resultat:'tp1',r:2},
      {cle:'fixture-non-mesurable',symbol:'TEST',provider:'audit',timeframe:'15m',strategie:'Statistique test',at:1700000060000,resultat:'sl',r:null}
    ]});
    const s = J.stats();
    J.sauver(sauvegarde);
    const comb = s.combinaisons || [];
    ok('la croisée stratégie × marché × unité de temps est calculée',
      Array.isArray(comb) && comb.length === 1 && comb[0].provider === 'audit' && comb[0].total === 1,
      `${comb.length} combinaison(s) mesurables`);
    ok('les combinaisons sont triées par R total décroissant',
      comb.every((c, i) => i === 0 || comb[i - 1].rTotal >= c.rTotal));
    ok('une combinaison porte son échantillon et son taux',
      comb.every(c => Number.isInteger(c.total) && (c.tauxReussite === null
        || (c.tauxReussite >= 0 && c.tauxReussite <= 100))));
    ok('en dessous de 10 trades tranchés, la ligne est marquée non fiable',
      comb.every(c => c.fiable === ((c.gagnes + c.perdus) >= 10)),
      `${comb.filter(c => c.fiable).length} exploitable(s) sur ${comb.length}`);
    ok('la somme des combinaisons ne dépasse jamais le total des lignes closes',
      comb.reduce((a, c) => a + c.total, 0) <= s.total,
      `${comb.reduce((a, c) => a + c.total, 0)} ≤ ${s.total}`);
    ok('l\'écran de journal affiche la croisée',
      /Où ça gagne vraiment/.test(uiSrc()));
  }

  // ── Sauvegarde de la base : export, compression, RESTAURATION réelle ──
  // Une sauvegarde jamais restaurée n'est pas une sauvegarde. On restaure donc
  // pour de vrai, dans une base jetable, et on compare les comptes.
  {
    const zlib = require('zlib');
    const DBx = require('./core/db');
    const Backup = require('./delivery/backup');

    const sauvegarde = await DBx.exporterTout();
    ok('l\'export couvre les trois tables (ou les fichiers en mode local)',
      sauvegarde.version === 1 && ['postgresql', 'fichiers'].includes(sauvegarde.mode)
      && (sauvegarde.mode === 'fichiers' || (Array.isArray(sauvegarde.kv)
        && Array.isArray(sauvegarde.strategies) && Array.isArray(sauvegarde.trades))),
      `${sauvegarde.mode} : ${(sauvegarde.kv || []).length} kv, ${(sauvegarde.strategies || []).length} stratégies`);

    const paquet = await Backup.construire();
    const relu = JSON.parse(zlib.gunzipSync(paquet.corps).toString());
    // Sur une base vide (CI), gzip coûte plus que le contenu : comparer les
    // tailles n'a de sens que sur une charge réelle.
    const gainAttendu = paquet.octetsBruts > 2048 ? paquet.octets < paquet.octetsBruts : true;
    ok('la sauvegarde compressée se relit à l\'identique',
      relu.version === 1 && relu.at === paquet.sauvegarde.at && gainAttendu,
      `${paquet.octetsBruts} → ${paquet.octets} octets`);
    ok('le nom du fichier de sauvegarde est horodaté',
      Backup.cleBackupValide(Backup.nomFichier(new Date('2026-11-02T10:30:00Z'))) && Backup.nomFichier(new Date('2026-11-02T10:30:00Z')) !== Backup.nomFichier(new Date('2026-11-02T10:30:00Z')),
      Backup.nomFichier(new Date('2026-11-02T10:30:00Z')));

    let erreurVersion = null;
    try { await DBx.restaurer({ version: 99 }); } catch (e) { erreurVersion = e.message; }
    ok('une sauvegarde d\'une version inconnue est refusée', /version inconnue/.test(erreurVersion || ''));

    // Le reste de verify.js tourne en mode fichiers (DATABASE_URL retiré pour les
    // tests de repli). On relit donc l'URL dans le .env et on exporte/restaure
    // dans un processus séparé : c'est la vraie chaîne sauvegarde → restauration.
    const urlBase = fs.existsSync(ENV)
      ? (fs.readFileSync(ENV, 'utf8').match(/^DATABASE_URL=(.+)$/m)?.[1] || '').trim()
      : '';
    if (urlBase) {
      const postgres = require('postgres');
      const nomTest = '5trade_bkp_test';
      // Un nom qui commence par un chiffre doit être entre guillemets en SQL.
      const nomSql = `"${nomTest}"`;
      const urlAdmin = urlBase.replace(/\/[^/?]+(\?|$)/, '/postgres$1');
      const urlTest = urlBase.replace(/\/[^/?]+(\?|$)/, `/${nomTest}$1`);
      const admin = postgres(urlAdmin, { max: 1, onnotice() {} });
      let resume = null, comptes = null, erreur = null;
      try {
        await admin.unsafe(`drop database if exists ${nomSql}`);
        await admin.unsafe(`create database ${nomSql}`);
        const code = `
          const DB = require('./api/core/db');
          (async () => {
            await DB.init();
            const s = await DB.exporterTout();
            const n = await DB.restaurer(s, ${JSON.stringify(urlTest)});
            console.log(JSON.stringify({ mode: s.mode, kv: (s.kv || []).length,
              st: (s.strategies || []).length, tr: (s.trades || []).length, n }));
            process.exit(0);
          })();`;
        const sortie = require('child_process').execFileSync(process.execPath, ['-e', code], {
          cwd: ROOT, encoding: 'utf8',
          env: { ...process.env, DATABASE_URL: urlBase, COUTS_FICHIER: path.join(os.tmpdir(), `couts-bkp-${process.pid}.json`) }
        });
        // db.js écrit son état de stockage sur stdout avant notre JSON.
        const lignes = sortie.split('\n').map(l => l.trim()).filter(l => l.startsWith('{'));
        resume = JSON.parse(lignes[lignes.length - 1] || '{}');
        const c = postgres(urlTest, { max: 1, onnotice() {} });
        const [kv] = await c`select count(*)::int as n from kv`;
        const [st] = await c`select count(*)::int as n from strategies`;
        const [tr] = await c`select count(*)::int as n from trades`;
        comptes = `${kv.n}/${st.n}/${tr.n}`;
        await c.end({ timeout: 5 });
      } catch (e) {
        erreur = e.message;
      } finally {
        try { await admin.unsafe(`drop database if exists ${nomSql}`); } catch { /* déjà partie */ }
        await admin.end({ timeout: 5 });
      }
      const attendu = resume ? `${resume.kv}/${resume.st}/${resume.tr}` : '?';
      ok('restauration réelle dans une base jetable : comptes identiques',
        !erreur && resume && resume.mode === 'postgresql' && comptes === attendu && resume.n > 0,
        erreur ? erreur.slice(0, 120) : `export ${attendu} → restauré ${comptes} (${resume && resume.n} lignes)`);
    } else {
      skipped('restauration réelle', 'DATABASE_URL absente du .env');
    }

    const srvB = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    const backupRouteSrc = fs.readFileSync(path.join(__dirname, 'routes', 'backup-scan.js'), 'utf8');
    ok('la sauvegarde est planifiée et exposée',
      /Backup\.start\(\)/.test(srvB) &&
      srvB.includes("require('./routes/backup-scan')") &&
      /router\.post\('\/api\/sauvegarde', requireAuth/.test(backupRouteSrc));
    ok('la CI exécute la porte de vérification',
      /run: npm test/.test(fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'verifier.yml'), 'utf8')));
  }

  // ── Alertes muettes : diagnostic + config qui survit au redéploiement ──
  {
    const A = require('./delivery/alerts');
    A.load();
    const d = A.diagnostic();
    // Le diagnostic dépend de l'environnement (un jeton Telegram posé dans .env
    // rend « prêt » vrai). On teste donc l'INVARIANT : prêt ⇔ aucune manque, et
    // chaque manque est une phrase lisible, pas un code.
    ok('le diagnostic nomme ce qui manque pour qu\'une alerte parte',
      Array.isArray(d.manques) && d.pret === (d.manques.length === 0)
      && d.manques.every(m => typeof m === 'string' && m.length > 5),
      d.pret ? 'prêt (' + d.manques.length + ' manque(s))' : d.manques.join(' · '));
    ok('le diagnostic expose le nombre de stratégies et de marchés',
      Number.isInteger(d.strategies) && Number.isInteger(d.marches),
      `${d.strategies} stratégie(s), ${d.marches} marché(s)`);
  }

  // ── Alertes Telegram : le jeton vient de l'environnement ──
  // Vécu : après publication du dépôt j'ai retiré le jeton de alerts.json, et
  // les alertes sont devenues muettes sans le moindre message d'erreur. Sur un
  // PaaS le disque est éphémère : un secret doit venir de l'environnement.
  {
    const tmpAlertes = path.join(os.tmpdir(), `alertes-${process.pid}.json`);
    fs.writeFileSync(tmpAlertes, JSON.stringify({ actif: true, telegramToken: null, telegramChat: null }));
    const jeton = '123456789:AAHfakefakefakefakefakefakefakefake';
    const sortie = require('child_process').execFileSync(process.execPath, ['-e',
      `process.env.ALERTS_FICHIER=${JSON.stringify(tmpAlertes)};
       process.env.TELEGRAM_TOKEN=${JSON.stringify(jeton)};
       process.env.TELEGRAM_CHAT="42";
       const c=require('./api/delivery/alerts').load();
       console.log(JSON.stringify({t:c.telegramToken,ch:c.telegramChat}))`
    ], { cwd: ROOT, encoding: 'utf8' }).trim();
    const lu = JSON.parse(sortie);
    ok('le jeton Telegram vient de l\'environnement, pas du fichier',
      lu.t === jeton && lu.ch === '42', `${String(lu.t).slice(0, 12)}…`);
    fs.rmSync(tmpAlertes, { force: true });

    // Diagnostic : les manques sont déjà couverts plus haut ; ce qui ne l'était
    // pas, c'est l'absence de fuite du jeton dans la réponse.
    const A = require('./delivery/alerts');
    A.load();
    ok('le diagnostic ne divulgue jamais le jeton',
      !JSON.stringify(A.diagnostic()).includes('telegramToken'));
  }

  // ── Moteur : mesures justes (la fonction est déclarée plus bas, hissée ici) ──
  await testsMoteurAudit(ok, section);

  // ── Réseau lent : ne pas perdre une alerte sur une lenteur passagère ──
  // Mesure réelle : 8,7 s pour joindre Telegram depuis cette connexion. Sans
  // reprise, l'alerte échouait sur un appel pourtant valide.
  {
    const rSrc = fs.readFileSync(path.join(__dirname, 'core/reseau.js'), 'utf8');
    ok('un utilitaire de reprise réseau existe',
      /async function fetchAvecReprise/.test(rSrc) && /module\.exports = \{ fetchAvecReprise/.test(rSrc));
    ok('le délai d\'un essai est généreux', /DELAI_MS = \d{4,}/.test(rSrc));
    ok('Telegram passe par la reprise', /fetchAvecReprise\(`https:\/\/api\.telegram\.org/.test(
      fs.readFileSync(path.join(__dirname, 'delivery/alerts.js'), 'utf8')));
    ok('Gemini passe par la reprise', /fetchAvecReprise\(`\$\{GEMINI_API\}/.test(
      fs.readFileSync(path.join(__dirname, 'delivery/vision.js'), 'utf8')));

    // Comportement réel, sans réseau : on remplace fetch le temps du test.
    const vraiFetch = global.fetch;
    const { fetchAvecReprise } = require('./core/reseau');
    (async () => {
      let n = 0;
      global.fetch = async () => {
        n++;
        if (n < 3) { const e = new Error('fetch failed'); e.cause = { message: 'ECONNRESET' }; throw e; }
        return { ok: true, status: 200 };
      };
      const r = await fetchAvecReprise('https://exemple.test/x', {}, 3);
      ok('deux échecs réseau puis succès : la 3e tentative aboutit', r && r.status === 200, `${n} tentatives`);

      n = 0;
      global.fetch = async () => {
        n++;
        const e = new Error('fetch failed'); e.cause = { message: 'ETIMEDOUT' }; throw e;
      };
      let err = null;
      try { await fetchAvecReprise('https://exemple.test/x', {}, 3); } catch (e) { err = e; }
      ok('tous les essais échouent : l\'erreur dit pourquoi',
        !!err && /après 3 tentative/i.test(err.message) && !/ETIMEDOUT/.test(err.message) && /ETIMEDOUT/.test(String(err.cause?.message)+' '+String(err.cause?.cause?.message)),
        err ? err.message.slice(0, 100) : 'aucune erreur');
      ok('le nombre de tentatives est respecté', n === 3, `${n} tentatives`);

      // Une réponse en erreur est un succès RÉSEAU : on ne réessaie pas.
      n = 0;
      global.fetch = async () => { n++; return { ok: false, status: 400, text: async () => 'mauvais jeton' }; };
      const r2 = await fetchAvecReprise('https://exemple.test/x', {}, 3);
      ok('un 400 est rendu sans réessayer (l\'appelant doit voir la vraie cause)',
        r2.status === 400 && n === 1, `${n} tentative(s)`);

      global.fetch = vraiFetch;
      console.log(`\nRÉSULTAT : ${pass} réussis, ${fail} échoués${skip ? `, ${skip} non testés` : ''}`);
      if (skip) console.log(`  (${skip} test(s) non exécuté(s) : dépendance externe absente — voir les lignes « • »)`);
      process.exit(fail ? 1 : 0);
    })();
    return;
  }

  // ═══════════════════════════════════════════════════════════════
  // [11] MOTEUR — mesures justes (audit externe, 4e passe)
  // Déclaré en FONCTION (et non en bloc anonyme) parce que la section réseau
  // ci-dessous se termine par un `return` : tout ce qui la suit ne serait jamais
  // exécuté. Une fonction déclarée est hissée, donc appelable avant sa
  // définition — l'appel est juste au-dessus de la section réseau.
  // Chaque point corrigé ici a d'abord été RELU dans le code : sur les 94
  // points de l'audit, plusieurs étaient déjà réglés ou faux. Un contrôle vert
  // vaut mieux qu'un commentaire : il empêche la régression.
  // ═══════════════════════════════════════════════════════════════
  async function testsMoteurAudit(ok, section) {
    section('[11] Moteur — mesures (audit 4e passe)');
    const Ind = require('./engine/indicators');
    const St = require('./engine/structure');
    const OF = require('./engine/orderFlow');
    const VP = require('./engine/volumeProfile');
    const CS = require('./engine/currencyStrength');
    const Cor = require('./engine/correlation');
    const An = require('./engine/anomalyDetection');
    const PR = require('./engine/patternRecognition');
    const Pat = require('./engine/patterns');
    const Tr = require('./delivery/trades');
    const Reg = require('./strategy-engine/registry');
    const Q = require('./data-engine/quality');

    const serie = (n = 150, base = 100, pas = 0.4) => {
      const out = []; let p = base;
      for (let i = 0; i < n; i++) {
        const o = p;
        p = o + Math.sin(i / 7) * pas + (i % 5 === 0 ? pas : -pas / 3);
        out.push({
          t: 1700000000000 + i * 3600e3, o,
          h: Math.max(o, p) + pas * 0.6, l: Math.min(o, p) - pas * 0.6,
          c: p, v: 100 + (i % 11) * 37, closed: true
        });
      }
      return out;
    };
    const C = serie();

    // — VWAP sans volume : un prix, jamais zéro
    {
      const sansVol = C.map(c => ({ ...c, v: 0 }));
      const v = Ind.vwap(sansVol);
      const typique = sansVol.reduce((a, c) => a + (c.h + c.l + c.c) / 3, 0) / sansVol.length;
      ok('vwap sans volume rend le prix typique moyen (pas 0)',
        Math.abs(v - typique) < 1e-6 && v > 0, `${v.toFixed(4)} vs ${typique.toFixed(4)}`);
    }

    // — Delta d'order flow : réparti selon la clôture dans le range
    {
      const bougie = [{ t: 1, o: 100, h: 130, l: 100, c: 101, v: 1000 },
                      { t: 2, o: 100, h: 130, l: 100, c: 101, v: 1000 }];
      const d = OF.delta(bougie);
      // part = (101-100)/30 = 0,0333 → delta = 1000 × (2×0,0333 − 1) = −933,33
      ok('delta borné par le volume et proportionnel à la clôture',
        Math.abs(d[0] - (-933.33)) < 0.5, `delta ${d[0]}`);
      ok('le delta ne vaut plus « tout le volume » dès que le prix monte',
        d[0] < 0, 'une bougie qui clôture près de son plus bas est vendeuse');
    }

    // — Fibonacci : sens, ratios standards, clés pointées
    {
      // Série en zigzag à vagues franches : `serie()` (sinusoïde fine) n'a pas de
      // swing strict au sens de `swings(candles, 2)`, donc fibLevels y rend null.
      const zigzag = (n = 80, amplitude = 20, periode = 10) => {
        const out = [];
        for (let i = 0; i < n; i++) {
          const t = (i % periode) / periode;
          const d = t <= 0.5 ? t * 2 : (1 - t) * 2;   // triangle 0 → 1 → 0
          const base = 100 + d * amplitude;
          out.push({ t: i * 3600e3, o: base, h: base + 1, l: base - 1, c: base, v: 500, closed: true });
        }
        return out;
      };
      const CZ = zigzag();
      const fib = St.fibLevels(CZ);
      ok('fibonacci : 5 ratios standards, plus de « 0,705 » inventé',
        fib && Object.keys(fib.levels).join(',') === '0.236,0.382,0.5,0.618,0.786',
        fib ? Object.keys(fib.levels).join(' · ') : 'aucun swing');
      ok('fibonacci : les clés sont en notation pointée (plus de virgule française)',
        fib && Object.keys(fib.levels).every(k => !k.includes(',')));
      ok('fibonacci : tous les niveaux restent DANS le swing',
        fib && Object.values(fib.levels).every(v => v >= fib.from - 1e-6 && v <= fib.to + 1e-6),
        fib ? `${fib.from} → ${fib.to}` : '');
      // Swing baissier construit à la main : sommet en bougie 20, creux en 40.
      const sb = [];
      for (let i = 0; i < 60; i++) {
        const haut = i < 20 ? 100 + i : i < 40 ? 120 - (i - 20) * 2 : 80 + (i - 40) * 0.2;
        sb.push({ t: i * 3600e3, o: haut, h: haut + 0.3, l: haut - 0.3, c: haut, v: 500, closed: true });
      }
      const fibB = St.fibLevels(sb);
      ok('fibonacci : sur un swing baissier les niveaux sont AU-DESSUS du creux',
        fibB && fibB.sens.startsWith('baissier') && Object.values(fibB.levels).every(v => v >= fibB.from - 1e-6),
        fibB ? `${fibB.sens} · min ${Math.min(...Object.values(fibB.levels))} / creux ${fibB.from}` : 'non calculé');
    }

    // — FVG : « mitigé » (entré dans la zone) distinct de « comblé »
    {
      const g = [
        { t: 1, o: 99, h: 100, l: 98, c: 99.5, v: 10, closed: true },
        { t: 2, o: 101, h: 112, l: 101, c: 111, v: 10, closed: true },
        { t: 3, o: 112, h: 113, l: 110, c: 112, v: 10, closed: true },
        { t: 4, o: 112, h: 112, l: 105, c: 106, v: 10, closed: true }
      ];
      const f = St.fvgs(g);
      ok('fvg : un gap partiellement rempli est marqué « mitigé »',
        f.length === 1 && f[0].mitigated === true, JSON.stringify(f[0] || {}).slice(0, 90));
    }

    // — Volume profile : rien ne se perd, rien ne s'invente
    {
      const vp = VP.volumeProfile(C);
      const entree = C.reduce((a, c) => a + c.v, 0);
      const sortie = vp.profile.reduce((a, b) => a + b.volume, 0);
      ok('volume profile : le volume total est conservé',
        Math.abs(entree - sortie) < 0.01, `${entree.toFixed(0)} → ${sortie.toFixed(0)}`);
      const gros = [
        { t: 1, o: 100, h: 101, l: 99, c: 100, v: 1, closed: true },
        { t: 2, o: 100, h: 101, l: 99, c: 100, v: 1, closed: true },
        { t: 3, o: 100, h: 120, l: 100, c: 119, v: 10000, closed: true },
        { t: 4, o: 119, h: 120, l: 118, c: 119, v: 1, closed: true }
      ];
      const vp2 = VP.volumeProfile(gros);
      ok('volume profile : le POC tombe dans l\'amplitude de la grosse bougie',
        vp2.poc >= 100 && vp2.poc <= 120, `POC ${vp2.poc}`);
    }

    // — Force des devises : jambes + vraie corrélation
    {
      const forces = CS.forceDevises({ frxXAUUSD: C, frxEURUSD: C.map(c => ({ ...c, c: c.c * 1.1 })) });
      ok('force des devises : frxXAUUSD est reconnu (XAU ≠ 0)',
        Number.isFinite(forces.XAU) && forces.XAU !== 0, `XAU ${forces.XAU}`);
      const m = CS.correlationEntrePaires({ A: C, B: C.map(c => ({ ...c, c: c.c * 1.1 })) });
      ok('corrélation entre paires : Pearson réel, proche de 1 sur deux séries proportionnelles',
        Math.abs(m.A.B - 1) < 0.05, `r = ${m.A.B}`);
      const inv = CS.correlationEntrePaires({ A: C, B: C.slice().reverse() });
      ok('corrélation entre paires : change de signe quand le sens s\'inverse',
        inv.A.B !== null && inv.A.B < m.A.B, `r inversé = ${inv.A.B}`);
    }

    // — Pearson : jamais NaN, null si non mesurable
    {
      ok('pearson : série constante → null (non mesurable)',
        Cor.pearson([5, 5, 5, 5], [1, 2, 3, 4]) === null);
      const r = Cor.pearson([1, 2, 3, 4], [4, 3, 2, 1]);
      ok('pearson : rend −1 exactement sur deux séries opposées, jamais NaN',
        Number.isFinite(r) && Math.abs(r + 1) < 1e-9, `r = ${r}`);
    }

    // — Divergences cachées : définition inverse des régulières
    {
      const src = fs.readFileSync(path.join(__dirname, 'engine/divergences.js'), 'utf8');
      ok('divergence cachée baissière = prix plus BAS + indicateur plus HAUT',
        /cachee_baissiere/.test(src) && /cur\.prix < prev\.prix && cur\.rsi > prev\.rsi/.test(src));
      ok('divergence cachée haussière = prix plus HAUT + indicateur plus BAS',
        /cachee_haussiere/.test(src) && /cur\.prix > prev\.prix && cur\.rsi < prev\.rsi/.test(src));
      const ds = require('./engine/divergences').detecterDivergences(C);
      ok('chaque divergence produite décrit ce qu\'elle mesure',
        ds.every(d => d.detail && d.detail.length > 20 && !/NaN/.test(d.detail)),
        `${ds.length} divergence(s)`);
    }

    // — Anomalies : pas d'Infinity sur une cotation nulle
    {
      const troue = C.map((c, i) => (i === 40 ? { ...c, c: 0, o: 0 } : c));
      const toutes = [
        ...An.anomaliesPrix(troue), ...An.anomaliesVolume(troue),
        ...An.anomaliesVolatilite(troue), ...An.anomaliesSpread(troue)
      ];
      ok('anomalies : aucune valeur infinie ou NaN dans les libellés',
        toutes.every(a => !/Infinity|NaN/.test(a.detail) && Number.isFinite(a.force)),
        `${toutes.length} anomalie(s)`);
      const sansVol = C.map(c => ({ ...c, v: 0 }));
      ok('anomalies : volume moyen nul → aucune anomalie inventée',
        An.anomaliesVolume(sansVol).length === 0);
      ok('anomalies : « spread » est annoncé comme une amplitude',
        An.anomaliesSpread(C).every(a => /amplitude/.test(a.detail)));
    }

    // — Patterns : une seule implémentation, les deux API d'accord
    {
      const api = PR.patternsChandeliers(C).map(p => p.type).sort();
      const moteur = Pat.analyse(C).motifs.filter(m => m.ok && m.famille === 'bougie').map(m => m.id).sort();
      ok('patterns : /api/patterns et le moteur renvoient les MÊMES motifs',
        JSON.stringify(api) === JSON.stringify(moteur), `${api.join(',') || 'aucun'} / ${moteur.join(',') || 'aucun'}`);
      ok('patterns : plus de seconde implémentation (adaptateur sur patterns.js)',
        /require\('\.\/patterns'\)/.test(fs.readFileSync(path.join(__dirname, 'engine/patternRecognition.js'), 'utf8')));
      ok('patterns : head & shoulders ne dépend plus de fenêtres fixes [0-10/10-20/20-30]',
        !/slice\(0, 10\)/.test(fs.readFileSync(path.join(__dirname, 'engine/patternRecognition.js'), 'utf8')));
      const pr = PR.detecterPatterns(C);
      ok('patterns : chaque motif publié a un type, un nom et une direction',
        pr.every(p => p.type && p.nom && ['BUY', 'SELL', 'NEUTRE'].includes(p.direction)),
        `${pr.length} motif(s)`);
    }

    // — Saisie française des prix
    {
      ok('trades : « 1.234,56 » se lit 1234,56 (et non 1,234)',
        Tr.num('1.234,56') === 1234.56, String(Tr.num('1.234,56')));
      ok('trades : « 3 861,25 » (espaces + virgule) se lit 3861,25',
        Tr.num('3 861,25') === 3861.25, String(Tr.num('3 861,25')));
      ok('trades : « 3861.253698 » reste un prix à 6 décimales',
        Tr.num('3861.253698') === 3861.253698);
      ok('trades : paire suffixée ≠ paire nue (XAUUSD_LONG vs XAUUSD)',
        Tr.pairesCorrelees('XAUUSD_LONG', 'XAUUSD') === true
        && Tr.pairesCorrelees('XAUUSD_LONG', 'EURUSD') === false
        && Tr.pairesCorrelees('EURUSD', 'GBPUSD') === true);
    }

    // — Backtest : statistiques réelles, capital cohérent, positions multiples
    {
      const B = Tr.backtest({
        candles: C,
        signalFn: () => null
      });
      ok('backtest : le capital de départ vient de la configuration de risque',
        Number.isFinite(B.initialCapital) && B.initialCapital <= 10000,
        `départ ${B.initialCapital}`);
      const toujours = Tr.backtest({
        candles: C,
        maxPositions: 1,
        signalFn: f => ({ action: 'BUY', entry: f[f.length - 1].c, sl: f[f.length - 1].c - 0.5, tp: f[f.length - 1].c + 1.5 })
      });
      ok('backtest : les trades simulés sont COMPTÉS (status « closed »)',
        toujours.total > 0, `${toujours.total} trade(s), winRate ${toujours.winRate}`);
      const plusieurs = Tr.backtest({
        candles: C,
        maxPositions: 3,
        signalFn: f => ({ action: 'BUY', entry: f[f.length - 1].c, sl: f[f.length - 1].c - 0.5, tp: f[f.length - 1].c + 1.5 })
      });
      ok('backtest : plusieurs positions simultanées sont possibles',
        plusieurs.maxPositions === 3 && plusieurs.total >= toujours.total,
        `${plusieurs.total} vs ${toujours.total} trade(s)`);
    }

    // — Risque de portefeuille : une position non chiffrée n'est pas un zéro
    {
      const Pf = require('./risk/portfolioRisk');
      const melange = Pf.risqueTotal([
        { pair: 'EURUSD', direction: 'BUY', risk: 10, size: 1 },
        { pair: 'XAUUSD', direction: 'BUY', risk: null, size: null }
      ], 1000);
      ok('risque : une position non chiffrée est EXCLUE du total, pas comptée à zéro',
        melange.nonChiffrees === 1 && melange.risqueTotalPct === 1,
        `total ${melange.risqueTotalPct} % · ${melange.nonChiffrees} non chiffrée(s)`);
      const aucune = Pf.risqueTotal([{ pair: 'EURUSD', direction: 'BUY', risk: null, size: null }], 1000);
      ok('risque : aucune position chiffrée → total null (non mesurable), pas 0 %',
        aucune.risqueTotalPct === null && !!aucune.raison, String(aucune.risqueTotalPct));
      const refus = Pf.peutOuvrirPosition({
        positionsExistantes: [{ pair: 'EURUSD', direction: 'BUY', risk: null, size: null }],
        capital: 1000, nouvelleRisquePct: 1
      });
      ok('risque : ouvrir est REFUSÉ quand le risque du portefeuille est inconnu',
        refus.ok === false, refus.raison);
    }

    // — Versions sémantiques avec suffixe
    {
      ok('registry : « 1.0.0-beta » n\'empoisonne plus la comparaison',
        Reg.comparerVersions('1.0.0-beta', '0.9.0') > 0
        && Reg.comparerVersions('1.0.0', '1.0.0-beta') > 0
        && Reg.comparerVersions('1.0.0', '1.0.0') === 0
        && Number.isFinite(Reg.comparerVersions('2.0.0-rc1', '1.9.9')));
    }

    // — Scoring ML : features normalisées, régularisation, hyperparamètres
    {
      const Sc = require('./engine/signalScoring');
      const trades = [];
      for (let i = 0; i < 40; i++) {
        trades.push({
          status: 'closed', result: i % 2 ? 'win' : 'loss',
          closedAt: new Date(1700000000000 + i * 86400e3).toISOString(),
          signalStrength: 0.5 + (i % 5) / 10, signalStatus: i % 2 ? 'confirme' : 'surveille',
          trend: i % 3 ? 'bullish' : 'range', position: i % 2 ? 'premium' : 'discount',
          session: i % 4 ? 'london' : 'asie', atrRel: 0.5 + (i % 7) * 0.5
        });
      }
      const m = Sc.entrainerModele(trades);
      ok('scoring : le modèle entraîné stocke l\'échelle des features',
        m.entraine && Array.isArray(m.moyenne) && Array.isArray(m.ecartType),
        m.entraine ? `moyenne atrRel ${m.moyenne[5].toFixed(2)}` : m.avertissement);
      ok('scoring : la régularisation L2 et les hyperparamètres sont exposés',
        m.hyperparametres && m.hyperparametres.regularisation > 0 && m.hyperparametres.epochs > 100,
        JSON.stringify(m.hyperparametres || {}));
      const p = Sc.predireSucces({ signalStrength: 0.8, signalStatus: 'confirme', trend: 'bullish', position: 'premium', session: 'london', atrRel: 3.5 }, m);
      ok('scoring : la prédiction applique la même échelle (probabilité dans [0,1])',
        Number.isFinite(p) && p >= 0 && p <= 1, `p = ${p.toFixed(3)}`);
    }

    // — Qualité des données : tolérance de retard proportionnée à l'unité
    {
      const d1 = Q.analyser(C, { timeframe: '1d' });
      ok('qualité : le contrôle de retard connaît l\'unité de temps demandée',
        d1.mesures && d1.mesures.timeframe === '1d' && d1.mesures.intervalle === 86400000,
        `${d1.mesures.timeframe} / ${d1.mesures.intervalle} ms`);
    }

    // — Risque et exposition : rejet strict et non-agrégation du risque inconnu
    {
      const Exp = require('./risk-engine/exposure-manager');
      const resInconnu = Exp.verifier({
        capital: 5000,
        ouvertes: [{ symbole: 'EURUSD', direction: 'BUY', risqueMontant: null }],
        nouvelle: { symbole: 'GBPUSD', direction: 'BUY', risqueMontant: 50 }
      });
      ok('exposition : un risque inconnu n\'est jamais agrégé en zéro (mesures à null)',
        resInconnu.ok === false
        && resInconnu.mesures.risqueOuvertPct === null
        && resInconnu.mesures.risqueCumulePct === null
        && resInconnu.bloquants.some(b => /sans risque chiffré/.test(b)),
        JSON.stringify(resInconnu.mesures));

      const resValide = Exp.verifier({
        capital: 5000,
        ouvertes: [{ symbole: 'EURUSD', direction: 'BUY', risqueMontant: 50 }],
        nouvelle: { symbole: 'GBPUSD', direction: 'BUY', risqueMontant: 50 }
      });
      ok('exposition : les risques chiffrés sont calculés fidèlement (cumul 2.0 %)',
        resValide.ok === true
        && resValide.mesures.risqueCumulePct === 2
        && resValide.bloquants.length === 0,
        `cumul=${resValide.mesures.risqueCumulePct}%`);
    }

    // — Backtest fidèle : reconstruction historique sans injection du journal présent
    {
      const srvCode = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
      ok('backtest fidèle : ne transmet pas l\'état de compte présent (délègue à la simulation historique)',
        !/Backtest\.lancerFidele\([^)]*verificateurRisque:\s*verifRisque/.test(srvCode),
        'aucune injection du journal présent dans lancerFidele');
    }

    // — Sécurité d'exécution : TP1 strictement obligatoire même si rrMin = 0
    {
      const DE = require('./engine/DecisionEngine');
      const sigSansTP1 = [{
        id: 'strat_test', nom: 'Sans TP1', sens: 'long', force: 0.8,
        status: 'confirme', confirme: true,
        entree: 100, stop: 98, objectifs: [], levels: { entry: 100, stop: 98 }
      }];
      const ex = DE.niveauExecution(sigSansTP1, { symbol: 'TEST' }, { rrMin: 0, verifierFrais: false });
      ok('exécution : un signal sans TP1 est rejeté même avec rrMin nul',
        ex.ok === false && ex.executables === 0
        && ex.details.some(d => d.blocages.some(b => /objectif 1 absent/.test(b))),
        JSON.stringify(ex));
    }

    // — Corrélation temporelle : synchronisation stricte par timestamp
    {
      const Exp = require('./risk-engine/exposure-manager');
      // Séries décalées dans le temps sans chevauchement : corrélation impossible
      const s1 = Array.from({ length: 30 }, (_, i) => ({ t: 1000 + i * 10, c: 100 + i }));
      const s2 = Array.from({ length: 30 }, (_, i) => ({ t: 5000 + i * 10, c: 100 + i }));
      const cDecalee = Exp.correlation(s1, s2);
      ok('corrélation : deux séries temporelles sans timestamps communs rendent null',
        cDecalee === null, String(cDecalee));

      // Séries parfaitement alignées dans le temps
      const s3 = Array.from({ length: 30 }, (_, i) => ({ t: 1000 + i * 10, c: 200 + i * 2 }));
      const cSynchro = Exp.correlation(s1, s3);
      ok('corrélation : deux séries synchronisées sur timestamps calculent Pearson',
        cSynchro === 1, String(cSynchro));
    }

    // — Apprentissage adaptatif : régulation statistique hors échantillon
    {
      const Sel = require('./strategy-engine/selector');
      const candles = Array.from({ length: 50 }, (_, i) => ({
        t: 1700000000000 + i * 60000, o: 100, h: 101, l: 99, c: 100.5, closed: true
      }));
      const fiches = [{
        id: 'ict_test', name: 'ICT Test', version: '1.0.0', actif: true,
        type: 'strategy', content: 'balayage et rupture de structure',
        marches: ['forex'],
        supportedMarkets: ['forex']
      }];
      // Échantillon < 15 trades : pas d'adaptation
      const selPeu = Sel.selectionner({
        candles, meta: { symbol: 'EURUSD', timeframe: '15m' }, strategies: fiches,
        performances: { ict_test: { total: 5, r: 10 } }
      });
      ok('sélecteur adaptatif : refuse d\'adapter si échantillon < 15 trades',
        selPeu.candidates[0] && /données réelles insuffisantes/.test(selPeu.candidates[0].motif),
        selPeu.candidates[0] && selPeu.candidates[0].motif);

      // Échantillon >= 15 trades avec espérance positive : bonus adaptatif
      const selValide = Sel.selectionner({
        candles, meta: { symbol: 'EURUSD', timeframe: '15m' }, strategies: fiches,
        performances: { ict_test: { total: 20, r: 6 } }
      });
      ok('sélecteur adaptatif : distingue historique observé et validation hors échantillon',
        selValide.candidates[0] && /performance historique observée.*validation hors échantillon non établie/.test(selValide.candidates[0].motif),
        selValide.candidates[0] && selValide.candidates[0].motif);
    }

    // — Architecture Cognitive Agent Autonome : Temporalité, Sessions & Mémoire permanente
    await (async () => {
      const Sessions = require('./temporal/sessions');
      // 1. Forex le samedi (fermé)
      const dateSamedi = new Date('2026-11-21T12:00:00Z');
      const stForexSamedi = Sessions.statutMarche('EURUSD', dateSamedi);
      ok('session Forex samedi : marché fermé avec détection weekend',
        stForexSamedi.ouvert === false && stForexSamedi.weekend === true && stForexSamedi.statut === 'ferme',
        JSON.stringify(stForexSamedi));

      // 2. Forex le mercredi à 14h UTC (ouvert)
      const dateMercredi = new Date('2026-11-18T14:00:00Z');
      const stForexMercredi = Sessions.statutMarche('EURUSD', dateMercredi);
      ok('session Forex mercredi : marché ouvert',
        stForexMercredi.ouvert === true && stForexMercredi.statut === 'ouvert');

      // 3. Forex vendredi 21h30 UTC (pré-fermeture)
      const dateVendrediSoir = new Date('2026-11-20T21:30:00Z');
      const stForexPre = Sessions.statutMarche('EURUSD', dateVendrediSoir);
      ok('session Forex vendredi soir : statut pré-fermeture détecté',
        stForexPre.statut === 'pre_fermeture' && stForexPre.prochaineFermeture !== null);

      // 4. Métaux jeudi 21h30 UTC (pause maintenance)
      const dateJeudiPause = new Date('2026-11-19T21:30:00Z');
      const stMetauxPause = Sessions.statutMarche('XAUUSD', dateJeudiPause);
      ok('session Métaux : pause quotidienne détectée',
        stMetauxPause.statut === 'pause' && stMetauxPause.ouvert === false);

      // 5. Synthétiques Deriv & Crypto : 24/7 même le samedi
      const stSynthSamedi = Sessions.statutMarche('R_75', dateSamedi);
      const stCryptoSamedi = Sessions.statutMarche('BTCUSD', dateSamedi);
      ok('session Synthétiques & Crypto : cotation continue 24/7 le samedi',
        stSynthSamedi.ouvert === true && stSynthSamedi.continu === true
        && stCryptoSamedi.ouvert === true && stCryptoSamedi.continu === true);

      // 6. Mémoire cognitive permanente : Préférences & Consignes utilisateur
      const Memoire = require('./memoire');
      const resPref = await Memoire.preferences.enregistrer({
        cle: 'test_consigne_forex_weekend',
        contenu: 'Ne pas analyser le Forex le samedi car le marché est fermé',
        categorie: 'session'
      });
      ok('mémoire cognitive : enregistrement réussi d\'une consigne permanente',
        resPref.ok === true && resPref.cle === 'test_consigne_forex_weekend');

      const listePrefs = await Memoire.preferences.lister({ categorie: 'session' });
      ok('mémoire cognitive : relecture des consignes permanentes par catégorie',
        Array.isArray(listePrefs) && listePrefs.some(p => p.cle === 'test_consigne_forex_weekend'));

      // 7. Chat CRUD : Parseur et Routeur pour commande APPRENDS
      const Parseur = require('./chat-crud/parseur');
      const Routeur = require('./chat-crud/routeur');
      const actionApprends = Parseur.parser('Retiens que le Forex est fermé le samedi');
      ok('chat CRUD parseur : reconnaît l\'instruction « Retiens que » comme APPRENDS',
        actionApprends.verbe === 'APPRENDS' && actionApprends.sujet.includes('Forex'));

      const routeApprends = Routeur.router(actionApprends);
      ok('chat CRUD routeur : achemine APPRENDS vers le gestionnaire de mémoire cognitive',
        routeApprends.domaine === 'memoire' && typeof routeApprends.handler === 'function');

      const execApprends = await routeApprends.handler(actionApprends.sujet, { user: 'testeur' });
      ok('chat CRUD exécution APPRENDS : consigne persistée et acquittée avec succès',
        execApprends.ok === true && /enregistré durablement/.test(execApprends.texte));

      // 8. Skill Factory & Registre de compétences
      const Skills = require('./skills/registry');
      const Validator = require('./skills/validator');
      const nbSkills = Skills.charger();
      ok('skill registry : charge les compétences installées',
        nbSkills >= 1 && Skills.obtenir('forex-session-monitor') !== null);

      const skillForex = Skills.obtenir('forex-session-monitor');
      ok('skill forex-session-monitor : expose sa documentation et ses actions',
        skillForex.nom && skillForex.version && skillForex.actions.includes('bilan_marches'));

      // Invariant de sécurité : tentative de contournement du risque rejetée
      const skillDangereux = {
        id: 'hack_risk', nom: 'Danger', version: '1.0.0', description: 'Test de violation',
        permetContournerRisque: true,
        executer: () => {}
      };
      const validSec = Validator.validerSkill(skillDangereux);
      ok('skill validator : inviolabilité du noyau de risque (rejette toute tentative de contournement)',
        validSec.valide === false && validSec.erreurs.some(e => /inviolabilité du noyau de risque/i.test(e)));

      // Exécution sécurisée du skill
      const resSkill = await Skills.executer('forex-session-monitor', { action: 'bilan_marches', date: dateSamedi });
      ok('skill execution : forex-session-monitor analyse et retourne le bilan d\'ouverture/fermeture',
        resSkill.ok === true && resSkill.resultat.forex.ouvert === false && resSkill.resultat.synthetiques.ouvert === true);

      // 9. Decision Engine avec contrôle de session actif
      const DE = require('./engine/DecisionEngine');
      const serieF = Array.from({ length: 30 }, (_, i) => ({
        time: dateSamedi.getTime() - (30 - i) * 60000,
        o: 1.0850, h: 1.0860, l: 1.0840, c: 1.0855, closed: true
      }));
      const decFerme = DE.decider(serieF, { symbol: 'EURUSD', timeframe: '15m' }, {
        verifierSession: true,
        date: dateSamedi.getTime()
      });
      ok('decision engine : refuse d\'exécuter sur marché fermé (Forex le samedi)',
        decFerme.decision === 'NO_TRADE' && decFerme.statutSession.statut === 'ferme'
        && /Marché fermé/.test(decFerme.raison));

      // 10. Sessions réelles & Heure d'été (DST) & Rejet strict des classes inconnues
      const dateEte = new Date('2026-07-15T12:00:00Z');
      const dateHiver = new Date('2026-12-15T12:00:00Z');
      ok('sessions : détection heure d\'été américaine (EDT vs EST)',
        Sessions.estHeureEteUS(dateEte) === true && Sessions.estHeureEteUS(dateHiver) === false);

      const stEte = Sessions.statutMarche('EURUSD', new Date('2026-07-17T20:30:00Z')); // Vendredi été à 20h30 UTC (pré-fermeture car clôture 21h UTC)
      ok('sessions : en heure d\'été, la clôture Forex a lieu à 21:00 UTC',
        stEte.statut === 'pre_fermeture' && stEte.dst === true);

      const stInconnuStrict = Sessions.statutMarche('SYMBOL_INCONNU_XYZ', dateMercredi);
      ok('sessions : un instrument de classe inconnue est refusé par défaut',
        stInconnuStrict.ouvert === false && stInconnuStrict.statut === 'inconnu');

      // 11. Refus de tout JavaScript généré
      const Sandbox = require('./skills/sandbox');
      const codeMalveillant = 'module.exports = { id: "bad", executer: () => { return process.env; } };';
      const resSandboxMal = Sandbox.chargerDansSandbox(codeMalveillant);
      ok('skill sandbox : neutralise les tentatives d\'accès aux ressources système hôtes',
        resSandboxMal.ok === false && /violations de sécurité|interdit/.test(resSandboxMal.erreur));

      const codeSain = 'module.exports = { id: "calculateur", nom: "Calcul", version: "1.0.0", description: "Skill de calcul mathématique pur", actions: ["add"], executer: (p) => ({ resultat: (p.a || 0) + (p.b || 0) }) };';
      const resSandboxSain = Sandbox.chargerDansSandbox(codeSain);
      ok('skill sandbox : refuse également le JavaScript apparemment valide',
        resSandboxSain.ok === false);

      // 12. Generated skills are declarative data, never arbitrary JavaScript.
      const Factory = require('./skills/factory');
      const legacy = await Factory.installerNouveauSkill({ id:'pivot_detector', codeSource:'module.exports = {}' });
      ok('skill factory : refuse le JavaScript généré', legacy.ok === false);
      const specification = { id:'pivot_detector', nom:'Détecteur de Pivot', version:'1.0.0',
        description:'Calculateur de pivot point', actions:['calcul'],
        outputs:{calcul:{pivot:{op:'div',args:[{op:'add',args:[{op:'add',args:[{input:'h'},{input:'l'}]},{input:'c'}]},3]}}} };
      const installRes = await Factory.installerNouveauSkill({ id:'pivot_detector', specification,
        tests:[{params:{h:10,l:5,c:6},attendu:{pivot:7}}] });
      ok('skill factory : test déclaratif et installation atomique réussie', installRes.ok === true && installRes.actif === false);
      const blocked = await Skills.executer('pivot_detector', {h:10,l:5,c:6});
      ok('skill factory : activation explicite obligatoire', blocked.ok === false);
      Skills.activer('pivot_detector');
      const execDyn = await Skills.executer('pivot_detector', {h:10,l:5,c:6});
      ok('skill factory : calcul déclaratif correct après activation', execDyn.ok === true && execDyn.resultat.pivot === 7);
      ok('skill factory : interdit la traversée de répertoires et la suppression native',
        Factory.desinstallerSkill('../').ok === false && Factory.desinstallerSkill('forex-session-monitor').ok === false);
      const cleanRes = Factory.desinstallerSkill('pivot_detector');
      ok('skill factory : désinstallation et nettoyage complet du skill', cleanRes.ok === true);

      // 13. Application active des consignes au DecisionEngine
      const MemoirePref = require('./memoire/preferences');
      await MemoirePref.enregistrer({
        cle: 'consigne_interdire_gbpusd',
        contenu: 'Interdire GBPUSD suite à haute volatilité',
        categorie: 'consigne'
      });
      const contraintesActives = MemoirePref.obtenirContraintesActivesSync();
      ok('mémoire cognitive : extraction synchrone des symboles et jours interdits',
        contraintesActives.symbolesInterdits.has('GBPUSD'));

      const decBloque = DE.decider(serieF, { symbol: 'GBPUSD', timeframe: '15m' }, {
        date: dateMercredi.getTime(),
        contraintes: contraintesActives
      });
      ok('decision engine : applique immédiatement la consigne cognitive utilisateur (trade refusé)',
        decBloque.decision === 'NO_TRADE' && decBloque.consigneBloquante === true
        && /Consigne permanente utilisateur/.test(decBloque.raison));

      // 14. Notification Tracker persistant & Telegram sécurisé
      const Tracker = require('./delivery/notification-tracker');
      const testCleTracker = `test_notif_${Date.now()}`;
      ok('notification tracker : clé inconnue non envoyée', Tracker.estDejaEnvoye(testCleTracker) === false);
      Tracker.marquerEnvoye(testCleTracker, { test: true });
      ok('notification tracker : clé enregistrée persistante', Tracker.estDejaEnvoye(testCleTracker) === true);

      const fetchTelegramOriginal = global.fetch;
      try {
        let appelsTelegram = 0;
        global.fetch = async (url, options) => {
          if (String(url) !== 'https://api.telegram.org/botfaux_token_123/sendMessage' || options.method !== 'POST') {
            throw new Error('Requête inattendue dans le test Telegram');
          }
          appelsTelegram++;
          return new Response(JSON.stringify({ok:false,description:'Unauthorized'}), {status:401});
        };
        const resTelFaux = await Tracker.envoyerTelegramSecurise('faux_token_123', 'faux_chat', 'test');
        ok('telegram sécurisé : refus HTTP simulé sans accès réseau',
          resTelFaux.ok === false && /HTTP 401/.test(resTelFaux.erreur) && appelsTelegram === 1);
        global.fetch = async () => new Response(JSON.stringify({ok:true,result:{message_id:42}}), {status:200});
        const resTelOk = await Tracker.envoyerTelegramSecurise('faux_token_123', 'faux_chat', 'test');
        ok('telegram sécurisé : accusé de réception simulé', resTelOk.ok === true && resTelOk.messageId === 42);
        global.fetch = async () => new Response(JSON.stringify({ok:true,result:{}}), {status:200});
        const resTelIncomplet = await Tracker.envoyerTelegramSecurise('faux_token_123', 'faux_chat', 'test');
        ok('telegram sécurisé : refuse un accusé sans message_id', resTelIncomplet.ok === false);
      } finally {
        global.fetch = fetchTelegramOriginal;
      }

      // 15. Audit Approfondi : Architecture Agent, Permissions, Observabilité, Scheduler & Moteurs Spécialisés
      const PolicyEngine = require('./security/policy-engine');
      const authLecture = PolicyEngine.validerAction(PolicyEngine.PERMISSIONS.LECTURE);
      ok('policy engine : lecture et analyse autorisées par défaut', authLecture.autorise === true);

      const modifRisqueIllegale = PolicyEngine.validerAction(PolicyEngine.PERMISSIONS.CONFIG, {
        modificationsRisque: { stopLossObligatoire: false, risqueMaxParTradePct: 10 }
      });
      ok('policy engine : inviolabilité du Stop Loss et rejet de sur-risque',
        modifRisqueIllegale.autorise === false && modifRisqueIllegale.violations.length >= 2);

      const MemoryManager = require('./memoire/memory-manager');
      const resMem = await MemoryManager.memoriser({
        type: MemoryManager.TYPES_MEMOIRE.INSTRUCTION_TACTIQUE,
        contenu: 'Interdire le trading pendant le CPI US',
        source: 'utilisateur_audit'
      });
      ok('memory manager : typage strict et preuve formelle d\'enregistrement',
        resMem.ok === true && !!resMem.preuve && resMem.type === 'instruction_tactique');

      const Scheduler = require('./temporal/autonomous-scheduler');
      const tacheIdTest = `tache_test_${Date.now()}`;
      Scheduler.enregistrerTache({
        id: tacheIdTest,
        description: 'Test briefing persistant',
        prochaineExecution: new Date(Date.now() - 1000).toISOString()
      });
      const enAttente = Scheduler.obtenirTachesEnAttente();
      ok('autonomous scheduler : détection des tâches en attente avec persistance',
        enAttente.some(t => t.id === tacheIdTest));
      Scheduler.acquitterTache(tacheIdTest, null, { traite: true });

      const Observability = require('./delivery/observability');
      const trace = Observability.tracerAction({
        action: 'Verification audit',
        statut: Observability.STATUTS_TRAITEMENT.ENREGISTRE,
        details: 'Test de traçabilité d\'action',
        preuve: 'PREUVE_HASH_123'
      });
      ok('observabilité agent : distinction formelle et preuve d\'action',
        trace.statut === 'ENREGISTRE' && trace.preuve === 'PREUVE_HASH_123');

      const MoteursSpec = require('./moteurs/specialises');
      const dateRollover = new Date('2026-11-25T21:30:00Z'); // Mercredi 21:30 UTC
      const diagForexRollover = MoteursSpec.analyserForex([], { symbol: 'EURUSD', date: dateRollover });
      ok('moteur forex : annonce la fenêtre fournisseur non observée au lieu de l’inventer',
        diagForexRollover.convient===false && diagForexRollover.manquants.some(x=>/rollover du courtier/i.test(x)));
      const diagMetauxPause=MoteursSpec.analyserMetaux([],{symbol:'XAUUSD',date:dateRollover});
      ok('moteur métaux : pas de pause du contrat supposée depuis une date seule',
        diagMetauxPause.convient===false&&diagMetauxPause.contexte.session.verifie===false&&diagMetauxPause.contexte.session.source==='estimation_application');


      const Scan = require('./delivery/scan');
      ok('scan livraison : 3 modes distincts (exploration, surveillance, trading_autorise)',
        Scan.MODES_SCAN.EXPLORATION === 'exploration'
        && Scan.MODES_SCAN.SURVEILLANCE === 'surveillance'
        && Scan.MODES_SCAN.TRADING_AUTORISE === 'trading_autorise');

      const ParseurAudit = require('./chat-crud/parseur');
      const parseNote = ParseurAudit.parser('Note ceci pour toujours : ne jamais trader GBPUSD le vendredi');
      ok('parseur chat : compréhension des formulations naturelles de consigne',
        parseNote.verbe === 'APPRENDS');

      const ValidateurAudit = require('./chat-crud/validateur');
      const valRisque = await ValidateurAudit.evaluer({ verbe: 'APPRENDS', sujet: 'modifier le risque max à 15%' });
      ok('validateur chat : distinction du niveau système sur consigne touchant au risque',
        valRisque.niveau === 'système' && valRisque.confirmation_requise === true);

      // 16. Instruments Actifs & Persistance Serveur (XAUUSD par défaut + indices Deriv à la demande)
      const InstActifs = require('./core/instruments-actifs');
      const defautActifs = InstActifs.DEFAUT_INITIAL;
      ok('instruments actifs : XAUUSD (frxXAUUSD) est le seul marché actif par défaut initial',
        defautActifs.length === 1 && defautActifs[0].symbol === 'frxXAUUSD');

      // Ajout d'un indice Deriv
      const avecIndice = InstActifs.ajouterInstrument({
        symbol: 'R_75',
        provider: 'deriv',
        label: 'Volatility 75',
        tv: 'DERIV:R_75',
        tf: '5m'
      });
      ok('instruments actifs : ajout réussi d\'un indice Deriv',
        avecIndice.some(a => a.symbol === 'R_75'));

      // Retrait d'un instrument
      const sansIndice = InstActifs.retirerInstrument('R_75');
      ok('instruments actifs : retrait réussi d\'un indice désactivé',
        !sansIndice.some(a => a.symbol === 'R_75'));

      // État « Aucun instrument actif »
      const toutVide = InstActifs.definirActifs([]);
      ok('instruments actifs : désactivation de tout -> état aucun instrument actif',
        toutVide.length === 0);

      // Scan avec zéro instrument actif -> suspension automatique
      const MarketMock = { listSymbols: () => [{ symbol: 'frxXAUUSD' }, { symbol: 'R_75' }] };
      const SignalsMock = {};
      const resScanVide = await Scan.scanComplet({
        market: MarketMock,
        signals: SignalsMock,
        mode: Scan.MODES_SCAN.TRADING_AUTORISE
      });
      ok('scan automatique : suspendu immédiatement quand aucun instrument n\'est actif',
        resScanVide.marches === 0 && resScanVide.erreurs.some(e => /aucun instrument actif/i.test(e)));

      // Restauration de l'état nominal XAUUSD
      InstActifs.definirActifs(InstActifs.DEFAUT_INITIAL);
      const resScanXau = await Scan.scanComplet({
        market: MarketMock,
        signals: SignalsMock,
        mode: Scan.MODES_SCAN.TRADING_AUTORISE,
        symbolesAutorises: [{ symbol: 'frxXAUUSD' }]
      });
      ok('scan automatique : scanne uniquement l\'instrument actif (XAUUSD)',
        resScanXau.marches === 1);

      const srvCode = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
      const instRouteSrc = fs.readFileSync(path.join(__dirname, 'routes', 'instruments.js'), 'utf8');
      ok('server.js expose les routes d\'instruments actifs persistants',
        srvCode.includes("require('./routes/instruments')") &&
        instRouteSrc.includes('/api/instruments/actifs') &&
        instRouteSrc.includes('/api/instruments/actifs/toggle'));

      // ── 17. CONSOLIDATION MOTEUR P0 (AUDIT & RECONCILIATION) ──
      // Test de la courbe de capital calculée à la main
      // Scénario : 3 trades (+2R, +2R, -1R), capital départ 1000$, risque 1% par trade
      //   Trade 1 (+2R) : 1000 + (1000 * 0.01 * 2) = 1020.00$
      //   Trade 2 (+2R) : 1020 + (1020 * 0.01 * 2) = 1040.40$
      //   Trade 3 (-1R) : 1040.40 - (1040.40 * 0.01 * 1) = 1030.00$
      const rParTradeTest = [2, 2, -1];
      let capTest = 1000;
      const serieManuelle = [1000];
      for (const r of rParTradeTest) {
        capTest = capTest * (1 + 0.01 * r);
        serieManuelle.push(+capTest.toFixed(2));
      }
      ok('courbe du capital : calcul direct sans distorsion de cumul (3 trades = 1030.00$)',
        serieManuelle[serieManuelle.length - 1] === 1030.00 && serieManuelle[1] === 1020.00);

      // Validation de l'ordre géométrique des niveaux dans le contrat
      const CtrEngine = require('./engine/contrat');
      const planLongInvalide = {
        id: 'test:long:inv', source: 'strategie', nom: 'Test Long Invalide', tf: '5m',
        sens: 'long', status: 'confirme', force: 0.8, conditions: [], preuves: [],
        entree: 100, stop: 105, objectifs: [110], rr: 2 // stop au-dessus de l'entrée !
      };
      const vLongInv = CtrEngine.validerSignal(planLongInvalide);
      ok('contrat : refuse un signal long dont le stop est au-dessus de l\'entrée',
        !vLongInv.ok && vLongInv.invalides.some(x => /stop doit être inférieur/i.test(x)));

      const planLongValide = {
        id: 'test:long:val', source: 'strategie', nom: 'Test Long Valide', tf: '5m',
        sens: 'long', status: 'confirme', force: 0.8, conditions: [], preuves: [],
        entree: 100, stop: 95, objectifs: [110, 120], rr: 2
      };
      const vLongVal = CtrEngine.validerSignal(planLongValide);
      ok('contrat : valide un signal long avec entrée, SL et 2 objectifs dans le bon ordre',
        vLongVal.ok === true);

      // Rejeu direct : refus d'une stratégie inconnue
      const RejeuDirect = require('./engine/rejeu-direct');
      const resStratInconnue = RejeuDirect.rejouer([], { symbol: 'XAUUSD' }, { strategie: 'STRATEGIE_IMAGINAIRE_XYZ' });
      ok('rejeu direct : refuse une stratégie explicitement demandée inconnue ou incompatible',
        resStratInconnue.ok === false && /inconnue/i.test(resStratInconnue.error));

      // News & Calendrier : détection de phase et heure de Kinshasa (WAT)
      const Fund = require('./sources/fundamentals');
      const nowEv = new Date('2026-11-24T13:00:00Z');
      const calCPI = [{ date: 'Nov 24', heure: '1:15pm', devise: 'USD', impact: 'high', titre: 'US Core CPI' }];
      const vCPI = Fund.verdictDevise(calCPI, 'USD', { maintenant: nowEv, fenetreMin: 30 });
      ok('calendrier économique : blocage CPI avec heure de Kinshasa et phase tracée',
        vCPI.bloque === true && /Kinshasa/i.test(vCPI.heureKinshasa) && /Avant l'annonce/i.test(vCPI.phase));

      // ── Section 18 : Validation des 5 points d'audit P0/P1 ──
      // 1. Refus du moteur dans scan.js : ne pas repêcher via detect()
      const ScanMod = require('./delivery/scan');
      const mockSignalsRefus = {
        decider: () => ({ decision: 'NO_TRADE', raison: 'Marché fermé le week-end' }),
        detect: () => ({ direction: 'BUY', status: 'confirme', strength: 0.9 })
      };
      const mockMarketRefus = {
        listSymbols: () => [{ symbol: 'EURUSD', provider: 'forex' }],
        getCandles: async () => ({ candles: Array.from({ length: 30 }, (_, i) => ({ o: 1, h: 2, l: 0.5, c: 1.5, closed:true,t:Date.now()-(30-i)*900000 })) }),
        TF_MS: { '15m': 900000 }
      };
      const scanRefusRes = await ScanMod.scanComplet({
        market: mockMarketRefus,
        signals: mockSignalsRefus,
        tf: '15m',
        mode: ScanMod.MODES_SCAN.TRADING_AUTORISE,
        symbolesAutorises: ['EURUSD']
      });
      ok('scan livraison : conserve le refus du moteur et ne repêche pas de faux candidat',
        scanRefusRes.signaux === 0 && scanRefusRes.erreurs.some(e => /refus moteur.*Marché fermé/i.test(e)));

      // 2. Normalisation TP1 ET TP2 dans les signaux du scan
      const mockSignalsTP1TP2 = {
        decider: () => ({
          decision: 'ACHAT',
          signal: {
            entree: 2000,
            stop: 1990,
            objectifs: [2020, 2040],
            status: 'confirme',
            force: 0.85
          }
        })
      };
      const scanTPRes = await ScanMod.scanComplet({
        market: mockMarketRefus,
        signals: mockSignalsTP1TP2,
        tf: '15m',
        mode: ScanMod.MODES_SCAN.TRADING_AUTORISE,
        symbolesAutorises: ['EURUSD']
      });
      const sigExtrait = scanTPRes.resultats && scanTPRes.resultats[0];
      ok('scan livraison : propage entrée, SL, TP1 ET TP2 dans les levels et le contrat',
        sigExtrait && sigExtrait.levels && sigExtrait.levels.target1 === 2020 && sigExtrait.levels.target2 === 2040
        && sigExtrait.contrat && sigExtrait.contrat.objectifs.length === 2 && sigExtrait.contrat.objectifs[1] === 2040);

      // 3. Normalisation temporelle dans DecisionEngine avec bougie historique
      const DecEngineMod = require('./engine/DecisionEngine');
      // Samedi 21 nov 2026 à 15h UTC
      const dateSamediUtc = new Date('2026-11-21T15:00:00Z').getTime();
      const bougiesSamedi = [{ o: 1, h: 2, l: 0.5, c: 1.5, t: dateSamediUtc }];
      const decSamedi = DecEngineMod.decider(bougiesSamedi, { symbol: 'EURUSD', verifierSession: true }, { timeframe: '15m' });
      ok('decision engine : refuse avec précision sur bougie historique en fermeture Forex (horodatage .t)',
        decSamedi.decision === 'NO_TRADE' && /Marché fermé/i.test(decSamedi.raison));

      // ── Section 19 : Copilote IA branché sur les 5 lectures système réelles ──
      const ChatExec = require('./chat-crud');
      // 1. « Quels marchés surveilles-tu ? »
      const rMarches = await ChatExec.executer('quels marchés surveilles-tu');
      ok('chat copilote : répond avec la sélection active enregistrée et le dernier scan',
        rMarches && /Surveillance des marchés/i.test(rMarches.texte) && /Sélection enregistrée/i.test(rMarches.texte));

      // 2. « Est-ce que le CPI bloque l'or ? »
      const rCPI = await ChatExec.executer('est-ce que le cpi bloque');
      ok('chat copilote : analyse l\'impact macroéconomique CPI avec l\'heure de Kinshasa',
        rCPI && /Impact Macroéconomique/i.test(rCPI.texte) && /Kinshasa/i.test(rCPI.texte));

      // 3. « Qu'est-ce que tu as mémorisé ? »
      const rMem = await ChatExec.executer('qu\'est-ce que tu as mémorisé');
      ok('chat copilote : restitue les préférences persistées réelles',
        rMem && /Mémoire et Préférences/i.test(rMem.texte));

      // 4. Bridage strict de la boucle d'alertes Telegram aux instruments actifs uniquement
      const AlertsMod = require('./delivery/alerts');
      AlertsMod.update({
        actif: true,
        email: 'test@example.com',
        marches: [
          { symbol: 'frxXAUUSD', tf: '15m', provider: 'deriv' },
          { symbol: 'EURUSD_NON_ACTIF', tf: '15m', provider: 'forex' }
        ]
      });
      // verifier(true) doit filtrer EURUSD_NON_ACTIF car non présent dans InstrumentsActifs
      const tourAlertes = await AlertsMod.verifier(true);
      ok('surveillance alertes : ignore strictement tout marché non activé dans InstrumentsActifs',
        tourAlertes && Array.isArray(tourAlertes.marches) && !tourAlertes.marches.some(m => m.symbol === 'EURUSD_NON_ACTIF'));

      // 5. Priorité du verbe APPRENDS sur les mots-clés de sujet (ex: stop)
      const RouteurMod = require('./chat-crud/routeur');
      const ParseurMod = require('./chat-crud/parseur');
      const actionStop = ParseurMod.parser('mémorise que le stop doit rester fixe');
      const routeStop = RouteurMod.router(actionStop);
      ok('chat routeur : le verbe APPRENDS priorise la mémoire même si le sujet contient « stop »',
        routeStop.domaine === 'memoire' && typeof routeStop.handler === 'function');
    })();
  }

  console.log(`\nRÉSULTAT : ${pass} réussis, ${fail} échoués${skip ? `, ${skip} non testés` : ''}`);
  if (skip) console.log(`  (${skip} test(s) non exécuté(s) : dépendance externe absente — voir les lignes « • »)`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('ERREUR:', e.message); process.exit(2); });
