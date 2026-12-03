'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  TELEGRAM_COMMAND_MANIFEST,
  parseTelegramCommand,
  executeTelegramCommand,
  executeTelegramCallback
} = require('../delivery/telegram-commands');
const mountAlerts = require('../routes/alerts');

function makeCandles(n = 60) {
  const out = [];
  let p = 3600;
  const start = Date.now() - n * 300_000;
  for (let i = 0; i < n; i++) {
    const o = p;
    const c = o + (i % 3 === 0 ? -2.5 : 3.2);
    const h = Math.max(o, c) + 1.8;
    const l = Math.min(o, c) - 1.5;
    out.push({ t: start + i * 300_000, o, h, l, c, v: 100, closed: true });
    p = c;
  }
  return out;
}

test('TELEGRAM_COMMAND_MANIFEST contains 22 valid Telegram Bot API commands', () => {
  assert.equal(TELEGRAM_COMMAND_MANIFEST.length, 22);
  const seen = new Set();
  for (const item of TELEGRAM_COMMAND_MANIFEST) {
    assert.match(item.command, /^[a-z0-9_]{1,32}$/);
    assert.ok(item.description.length > 5 && item.description.length <= 256);
    assert.equal(seen.has(item.command), false, `Duplicate command: ${item.command}`);
    seen.add(item.command);
  }
});

test('parseTelegramCommand normalizes aliases and strips @botname suffix', () => {
  assert.deepEqual(parseTelegramCommand('/aide@FiveTradeBot'), { raw: 'aide', command: 'help', args: [], argStr: '' });
  assert.deepEqual(parseTelegramCommand('/price XAUUSD 15m'), { raw: 'price', command: 'prix', args: ['XAUUSD', '15m'], argStr: 'XAUUSD 15m' });
  assert.deepEqual(parseTelegramCommand('/eval BUY 3640 3630 3660'), { raw: 'eval', command: 'eval', args: ['BUY', '3640', '3630', '3660'], argStr: 'BUY 3640 3630 3660' });
  assert.equal(parseTelegramCommand('bonjour sans slash'), null);
});

test('All 22 Telegram commands execute read-only with real engines and HTML escaping', async () => {
  const candles = makeCandles(80);
  const ctx = {
    DB: {
      listTrades: async () => [
        { pair: 'XAUUSD', direction: 'BUY', status: 'open', entry: 3640, sl: 3630, tp: 3660 },
        { pair: 'XAUUSD', direction: 'BUY', status: 'closed', pnl: 120, r: 2, followedPlan: true, ledger: 'paper' }
      ],
      listStrategies: async () => [{ id: 's1', title: 'SMC <Gold> & OB', actif: true }]
    },
    Alerts: {
      get: () => ({ actif: true, intervalleMs: 60000, telegramToken: '123456:secret', telegramChat: '123', email: 'a@b.c' }),
      diagnostic: () => ({ manques: [] })
    },
    Market: {
      getCandles: async () => ({ candles, source: 'live', provider: 'deriv' })
    },
    Scan: {
      dernierScan: () => ({ at: Date.now(), tf: '15m', marches: 1, signaux: [{ symbole: 'frxXAUUSD', timeframe: '15m', statut: 'VALID', direction: 'BUY', mtfAligned: true, zone: 'OB' }] })
    },
    News: {
      calendrier: () => [{ title: 'US CPI', currency: 'USD', impact: 'high', source: 'FF', scheduled_at: new Date(Date.now() + 3600_000).toISOString() }]
    },
    DecisionEngine: require('../engine/DecisionEngine'),
    apiLatencyTracker: { snapshot: () => ({ count: 10, p50Ms: 5, p95Ms: 18, p99Ms: 25 }) },
    aiModelRegistry: { status: () => [{ id: 'nemotron', circuit: 'closed' }] },
    genererBriefing: async () => ({ texte: '☀️ <b>Briefing test</b>', inline_keyboard: [] })
  };

  const samples = [
    '/start', '/help', '/recap', '/prix XAUUSD', '/radar', '/scan', '/signaux',
    '/smc XAUUSD 5m', '/decision XAUUSD 5m', '/eval BUY 3640 3630 3660 XAUUSD',
    '/macro XAUUSD', '/news', '/sessions', '/risque', '/taille 10000 1 3640 3630',
    '/positions', '/journal', '/quant', '/strategies', '/marches', '/alertes', '/systeme'
  ];

  for (const cmd of samples) {
    const out = await executeTelegramCommand(cmd, ctx);
    assert.equal(out.ok, true, `Command failed: ${cmd}`);
    assert.equal(typeof out.texte, 'string');
    assert.ok(out.texte.length > 20, `Empty output for ${cmd}`);
    assert.ok(!out.texte.includes('123456:secret'), `Token leaked in ${cmd}`);
  }

  const strat = await executeTelegramCommand('/strategies', ctx);
  assert.ok(strat.texte.includes('SMC &lt;Gold&gt; &amp; OB'), 'Strategy title must be HTML-escaped');

  const size = await executeTelegramCommand('/taille 10000 1 3640 3630', ctx);
  assert.ok(size.texte.includes('$100.00') && size.texte.includes('10.0000 unités'));

  const ev = await executeTelegramCommand('/eval BUY 3640 3630 3660 XAUUSD', ctx);
  assert.ok(ev.texte.includes('BLOCKED') && ev.texte.includes('R:R théorique 2'));

  const unknown = await executeTelegramCommand('/inconnue', ctx);
  assert.equal(unknown.ok, false);
});

test('Telegram callbacks allow read-only shortcuts and block mutating trade callbacks', async () => {
  const ctx = { Alerts: { get: () => ({}) }, DB: { listTrades: async () => [] } };
  const okCb = await executeTelegramCallback('cmd:risque', ctx);
  assert.equal(okCb.handled, true);
  assert.ok(okCb.texte.includes('Risk Center'));

  const blockedCb = await executeTelegramCallback('trade:open:XAUUSD:BUY', ctx);
  assert.equal(blockedCb.handled, false);
  assert.equal(blockedCb.texte, null);
});

test('Telegram command listing and sync routes enforce requireAuth', () => {
  const routes = new Map();
  const auth = () => {};
  const app = {};
  for (const m of ['get', 'post', 'put', 'all']) app[m] = (p, ...h) => routes.set(`${m} ${p}`, h);
  mountAlerts(app, { requireAuth: auth, Alerts: { get: () => ({}) }, DB: {} });
  assert.equal(routes.get('get /api/alerts/telegram/commands')[0], auth);
  assert.equal(routes.get('post /api/alerts/telegram/sync-commands')[0], auth);
});
