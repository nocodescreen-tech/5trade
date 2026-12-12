'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { evaluate, SCOPE } = require('../../docs/research/ema-eurusd-m15-prospective');
const step = 900000;
const start = Date.UTC(2026, 11, 14, 8);
const now = start + 100 * step + 30000;
const fixture = () => Array.from({ length: 100 }, (_, i) => ({
  t: start + i * step, o: 1.1, h: 1.101, l: 1.099, c: 1.1, closed: true, provider: 'deriv',
}));
const meta = { startedAt: now - step, now };
const input = (candles = fixture()) => ({ ...SCOPE, source: 'deriv-public-options', cached: false, requestedAt: now - 1000, observedAt: now - 500, candles });
test('fresh complete window without cross is evaluated, not a refusal', () => {
  const r = evaluate(input(), meta);
  assert.equal(r.evaluated, true);
  assert.equal(r.reason, 'PAS_DE_CROISEMENT');
  assert.equal(r.cross, null);
  assert.equal(r.candles, 100);
  assert.match(r.digest, /^[0-9a-f]{64}$/);
  assert.equal(evaluate(input(), { ...meta, now: now + 1000 }).observationId, r.observationId);
});
test('detects genuine chosen closing crossing in a synthetic window without enabling orders or publication', () => {
  const candles = fixture();
  candles.at(-1).h = candles.at(-1).c = 1.102;
  const r = evaluate(input(candles), meta);
  assert.equal(r.cross, 'BUY');
  assert.equal(r.reason, 'CROISEMENT_RECHERCHE');
  assert.equal(r.costsVerified, false);
  assert.equal(r.publication, false);
  assert.equal(r.orders, false);
});
test('rejects wrong symbol, timeframe, provider, proxy/cache or one foreign candle', () => {
  for (const change of [{ symbol: 'EURUSD' }, { timeframe: '5m' }, { provider: 'yahoo' }, { cached: true }, { source: 'proxy' }]) {
    assert.equal(evaluate({ ...input(), ...change }, meta).reason, 'SOURCE_OU_MARCHE_NON_CONFORME');
  }
  const candles = fixture();
  candles[38].provider = 'yahoo';
  assert.equal(evaluate(input(candles), meta).evaluated, false);
});
test('malformed chronologies, gaps and insufficient warmup fail closed', () => {
  const candles = fixture();
  const duplicate = [...candles.slice(0, 75), candles[74], ...candles.slice(75)];
  assert.equal(evaluate(input(duplicate), meta).reason, 'CLOTURES_INVALIDES');
  assert.equal(evaluate(input(candles.slice(1)), meta).reason, 'AMORCAGE_EMA_INSUFFISANT');
  const first = { ...candles[0], t: start - step };
  assert.equal(evaluate(input([first, ...candles.filter((_, i) => i !== 38)]), meta).reason, 'CONTINUITE_M15_NON_PROUVEE');
});
test('uses closure time, never the partial or future print, and refuses old acquisitions', () => {
  const previous = fixture().slice(0, 99);
  const pending = { ...fixture().at(-1), closed: false };
  const future = { ...fixture().at(-1), t: start + 100 * step };
  assert.equal(evaluate(input([...previous, pending, future]), meta).reason, 'DERNIERE_CLOTURE_NON_RECENTE');
  assert.equal(evaluate({ ...input(), requestedAt: now - 31000 }, meta).reason, 'COLLECTE_NON_RECENTE');
  assert.equal(evaluate({ ...input(), requestedAt: now - 31000, observedAt: now - 29000 }, meta).reason, 'DERNIERE_CLOTURE_NON_RECENTE');
  assert.equal(evaluate({ ...input(), observedAt: now - step }, meta).reason, 'COLLECTE_NON_RECENTE');
  assert.equal(evaluate(input(), { ...meta, startedAt: now - 30000 }).reason, 'AUCUNE_NOUVELLE_CLOTURE');
  assert.equal(evaluate(input(), { ...meta, startedAt: now + 1 }).reason, 'DATE_DE_DEPART_NON_VERIFIEE');
});

test('single read-only public request and wrong-symbol reply rejected', async () => {
  const { collect, parseReply } = require('../tools/ema-eurusd-forward-evidence');
  let sent;
  const rows = fixture().map(b => ({ epoch: b.t / 1000, open: b.o, high: b.h, low: b.l, close: b.c }));
  class MockSocket extends EventTarget {
    constructor(url) {
      super();
      assert.equal(url, 'wss://api.derivws.com/trading/v1/options/ws/public');
      queueMicrotask(() => this.dispatchEvent(new Event('open')));
    }
    send(raw) {
      assert.equal(sent, undefined);
      sent = JSON.parse(raw);
      assert.equal(sent.ticks_history, 'frxEURUSD');
      assert.equal(sent.granularity, 900);
      assert.equal(sent.subscribe, undefined);
      assert.equal(sent.authorize, undefined);
      const reply = { req_id: sent.req_id, msg_type: 'candles', echo_req: sent, candles: rows };
      assert.throws(() => parseReply({ ...reply, echo_req: { ...sent, ticks_history: 'frxGBPUSD' } }), /non vérifiable/);
      queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(reply) })));
    }
    close() {}
  }
  const r = await collect(meta.startedAt, { Socket: MockSocket, clock: () => now });
  assert.equal(r.evaluated, true);
  assert.equal(r.reason, 'PAS_DE_CROISEMENT');
  assert.equal(r.publication, false);
});
