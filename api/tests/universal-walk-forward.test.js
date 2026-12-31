'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const UniversalWF = require('../engine/universal-walk-forward');
const { OperatorRegistry } = require('../engine/operator-registry');
const { MissingCapabilityResolver } = require('../engine/capability-resolver');
const Contracts = require('../strategy-engine/strategy-contract');
const Frais = require('../core/frais');

function makeSeries(count, stepMs, startMs = Date.UTC(2026, 10, 1, 0, 0, 0)) {
  const out = [];
  let price = 100;
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i / 8) * 1.2 + Math.cos(i / 20) * 0.8;
    const o = price;
    const c = Math.max(10, o + wave * 0.25);
    const h = Math.max(o, c) + 0.4;
    const l = Math.min(o, c) - 0.4;
    out.push({ t: startMs + i * stepMs, o, h, l, c, v: 100, closed: true });
    price = c;
  }
  return out;
}

test('capability resolver exposes newly added technical operators (EMA, RSI, MACD, Bollinger, VWAP, CHOCH)', () => {
  const registry = new OperatorRegistry();
  const resolver = new MissingCapabilityResolver({ registry });
  const res = resolver.resolve({
    title: 'EMA 9/21 + RSI + MACD + Bollinger + VWAP + CHoCH',
    content: 'Contexte VWAP et EMA 9/21, confirmation RSI, MACD, Bollinger Bands et CHoCH.'
  });
  const ids = res.operators.map((o) => o.operatorId);
  for (const expected of ['EMA_9_21', 'VWAP', 'CHOCH', 'RSI', 'MACD', 'BOLLINGER_BANDS']) {
    assert.ok(ids.includes(expected), `expected ${expected} in ${ids.join(',')}`);
  }
  assert.equal(res.ok, true);
});

test('universal walk-forward compiles and runs unseen strategy without a custom research file', async () => {
  const doc = {
    id: 'uni_ema_rsi_1',
    title: 'EMA 9/21 + RSI + Retest M15',
    type: 'strategy',
    actif: true,
    content: 'Sur 15m, utiliser EMA 9/21, RSI et retest de zone avec stop structurel et objectif 2R.'
  };
  const described = UniversalWF.decrire(doc, { symbol: 'R_75', provider: 'deriv', tf: '15m' });
  assert.ok(described, 'unseen strategy should be recognized by universal runner');
  assert.equal(described.universal, true);
  assert.equal(described.eligible, true);
  assert.equal(described.liaison.endpoint, '/backtest/walk-forward/universal');

  const candles = makeSeries(750, 900000);
  const report = await UniversalWF.executer({
    doc,
    candles,
    seriesByTf: { '15m': candles },
    symbol: 'R_75',
    provider: 'deriv',
    tf: '15m',
    fees: Frais.configuration(),
    train: 300,
    test: 150,
    maxFolds: 2,
    pas: 5
  });
  assert.equal(report.mode, 'variante_recherche');
  assert.equal(report.publicationAutorisee, false);
  assert.equal(report.preparation.origine, UniversalWF.ENGINE_ID);
  assert.ok(Array.isArray(report.folds) && report.folds.length >= 2);
});

test('strategy-contract marchesDeclares ignores empty supportedMarkets and normalizes free-text labels', () => {
  const markets = Contracts.marchesDeclares({
    supportedMarkets: [],
    structured: { marchesDeclares: ['EUR/USD', 'NAS100', 'Deriv Indices'] }
  });
  assert.deepEqual(markets.sort(), ['forex', 'indices', 'synthetique']);
  assert.ok(markets.every(Contracts.marcheConnu));
});

test('alerts encrypts telegramToken at rest with AES-256-GCM and decrypts on reload', () => {
  const tmpFile = path.join(os.tmpdir(), `alerts-enc-test-${Date.now()}.json`);
  const prevFile = process.env.ALERTS_FICHIER;
  const prevKey = process.env.SECRET_ENCRYPTION_KEY;
  const prevTok = process.env.TELEGRAM_TOKEN;
  const prevBot = process.env.TELEGRAM_BOT_TOKEN;
  try {
    delete process.env.TELEGRAM_TOKEN;
    delete process.env.TELEGRAM_BOT_TOKEN;
    process.env.ALERTS_FICHIER = tmpFile;
    process.env.SECRET_ENCRYPTION_KEY = 'unit-test-encryption-secret-32chars!';
    const Alerts = require('../delivery/alerts');
    Alerts.update({ telegramToken: '123456:ABC-DEF_secret_bot_token', telegramChat: '99999' });
    const rawOnDisk = JSON.parse(fs.readFileSync(tmpFile, 'utf8'));
    assert.ok(rawOnDisk.telegramToken.startsWith('enc:v1:'), 'token on disk must be encrypted');
    assert.ok(!rawOnDisk.telegramToken.includes('ABC-DEF_secret_bot_token'), 'plaintext must not appear on disk');
    const reloaded = Alerts.load();
    assert.equal(reloaded.telegramToken, '123456:ABC-DEF_secret_bot_token');
  } finally {
    if (prevFile === undefined) delete process.env.ALERTS_FICHIER; else process.env.ALERTS_FICHIER = prevFile;
    if (prevKey === undefined) delete process.env.SECRET_ENCRYPTION_KEY; else process.env.SECRET_ENCRYPTION_KEY = prevKey;
    if (prevTok !== undefined) process.env.TELEGRAM_TOKEN = prevTok;
    if (prevBot !== undefined) process.env.TELEGRAM_BOT_TOKEN = prevBot;
    try { fs.unlinkSync(tmpFile); } catch {}
  }
});


const timeframeFixture = {
  id: 'universal-m15-scope',
  title: 'EMA 9/21 + RSI + Retest M15',
  type: 'strategy',
  actif: true,
  content: 'Sur 15m, utiliser EMA 9/21, RSI et retest de zone avec stop structurel et objectif 2R.'
};
const wrongTf = { symbol: 'R_75', provider: 'deriv', tf: '5m' };

test('universal engine refuses a mismatched trigger even if the real trigger series is supplied', async () => {
  const described = UniversalWF.decrire(timeframeFixture, wrongTf);
  assert.equal(described.eligible, false);
  assert.equal(described.suggestedTriggerTf,'15m');
  await assert.rejects(UniversalWF.executer({
    doc: timeframeFixture, ...wrongTf, candles: makeSeries(750, 300000),
    seriesByTf: { '15m': makeSeries(300, 900000) },
    fees: Frais.configuration(), train: 300, test: 150
  }), { status: 422, code: 'WALK_FORWARD_TIMEFRAME_MISMATCH', message: described.motif });
});

test('actual universal research POST rejects the same mismatch as its candidate GET before archive or provider access', async () => {
  const routes = new Map();
  const auth = () => {};
  const app = {
    get: (url, ...handlers) => routes.set(url, handlers),
    post: (url, ...handlers) => routes.set(url, handlers)
  };
  let historyReads = 0;
  const unexpectedHistory = () => { historyReads++; throw Error('history boundary'); };
  const market = { TF_MS: { '5m': 300000, '15m': 900000 }, getCandles: unexpectedHistory };
  const fees = { configuration: () => ({}), fraisPour: () => ({ connu: true }) };
  const server = fs.readFileSync(require.resolve('../server'), 'utf8');
  const handlers = server.slice(server.indexOf('const WFCandidate=require('), server.indexOf("require('./routes/strategies-research')"));
  new Function('app', 'requireAuth', 'loadAllStrategies', 'Market', 'Registry', 'Signals', 'require',
    'let validationChronologiqueEnCours=false;\n' + handlers)(
    app, auth, async () => [timeframeFixture], market, { carteVersions: async () => ({}) },
    require('../engine/signals'), (id) => id === './core/frais' ? fees :
      id === './data-engine/provider-candles' ? { repository: unexpectedHistory } : require('../' + id.slice(2))
  );
  const invoke = async (url, req) => {
    let status = 200, payload;
    const res = { status(n) { status = n; return this; }, json(x) { payload = x; return this; } };
    const [middleware, handler] = routes.get('/api/backtest/walk-forward/' + url);
    assert.equal(middleware, auth);
    await handler(req, res);
    return { status, ...payload };
  };
  const { candidats } = await invoke('candidates', { query: wrongTf });
  assert.equal(candidats[0].eligible, false);
  const body = { ...wrongTf, strategyId: timeframeFixture.id };
  for (const source of ['archive', 'live']) {
    const result = await invoke('universal', { body: { ...body, source } });
    assert.deepEqual(result, { status: 422, success: false, code: 'WALK_FORWARD_TIMEFRAME_MISMATCH', error: candidats[0].motif });
  }
  assert.equal(historyReads, 0);
  const matching = await invoke('universal', { body: { ...body, tf: '15m' } });
  assert.match(matching.error, /history boundary/);
  assert.equal(historyReads, 1);
});

test('universal engine surfaces specific compilation blockers in motif instead of generic placeholder', () => {
  const blockedDoc = {
    ...timeframeFixture,
    id: 'sd-blocked',
    title: 'Institutional Supply & Demand Pro',
    structured: { conditionsNonImplementees: ['Filtre de spread dynamique non modélisé.'] }
  };
  const described = UniversalWF.decrire(blockedDoc, { symbol: 'R_75', provider: 'deriv', tf: '15m' });
  assert.equal(described.eligible, false);
  assert.equal(described.code, 'WALK_FORWARD_COMPILATION_BLOCKED');
  assert.match(described.motif, /Filtre de spread dynamique non modélisé\./);
  assert.deepEqual(described.conditionsNonImplementees, ['Filtre de spread dynamique non modélisé.']);
});
