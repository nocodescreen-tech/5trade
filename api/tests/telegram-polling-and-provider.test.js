'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createTelegramPoller } = require('../delivery/telegram-polling');
const { computeQuantMetrics } = require('../engine/quant-metrics');
const Market = require('../sources/market');

test('Telegram local poller persists offset, deduplicates update_id, and survives restart', async () => {
  const store = new Map();
  const kvStore = {
    kvLire: async (k, def) => (store.has(k) ? store.get(k) : def),
    kvEcrire: async (k, v) => { store.set(k, v); }
  };
  const handled = [];
  const fakeFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      ok: true,
      result: [
        { update_id: 100, message: { chat: { id: 99999 }, text: '/help' } },
        { update_id: 101, message: { chat: { id: 12345 }, text: '/prix' } },
        { update_id: 101, message: { chat: { id: 12345 }, text: '/prix' } }
      ]
    })
  });

  const poller1 = createTelegramPoller({
    getConfig: () => ({ telegramToken: 'test-token', telegramChat: '12345' }),
    kvStore,
    onUpdate: async (u) => handled.push(u.message.text),
    fetchFn: fakeFetch
  });

  const res1 = await poller1.pollOnce();
  assert.equal(res1.ok, true);
  assert.equal(res1.processed, 1);
  assert.deepEqual(handled, ['/prix']);
  assert.equal(poller1.status().offset, 102);
  await poller1.stop('idle');

  // Simulate process restart with a fresh poller instance backed by the same kvStore
  const poller2 = createTelegramPoller({
    getConfig: () => ({ telegramToken: 'test-token', telegramChat: '12345' }),
    kvStore,
    onUpdate: async (u) => handled.push(u.message.text),
    fetchFn: fakeFetch
  });
  await poller2.hydrate();
  assert.equal(poller2.status().offset, 102);
  const dup = await poller2.markSeen(101);
  assert.equal(dup, false);
  await poller2.stop('idle');
});

test('Telegram poller enforces strict mutual exclusion with webhook mode', async () => {
  const poller = createTelegramPoller({
    getConfig: () => ({ telegramToken: 'test-token', telegramChat: '12345' }),
    onUpdate: async () => {},
    fetchFn: async () => ({ ok: true, status: 200, json: async () => ({ ok: true, result: [] }) })
  });
  await poller.setWebhookMode();
  assert.equal(poller.status().mode, 'webhook');
  const blocked = await poller.pollOnce();
  assert.equal(blocked.ok, false);
  assert.match(blocked.error, /Exclusion mutuelle/);
});

test('Market.createMarketProviderAdapter enforces provider-interface contract', async () => {
  const adapter = Market.createMarketProviderAdapter('deriv');
  assert.equal(typeof adapter.getCandles, 'function');
  const blocked = await adapter.getCandles({ symbol: 'EURUSD', timeframe: '5m', allowedInstruments: ['XAUUSD'] });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.isRealtime, false);
  assert.match(blocked.error, /Instrument non autorisé/);
});

test('Quant Lab computeQuantMetrics builds non-empty equityCurve and drawdownCurve on valid closed trades', () => {
  const trades = [
    { id: 't1', pnl: 120, r: 1.2, openedAt: '2026-12-01T08:00:00Z', instrument: 'XAUUSD', ledger: 'paper' },
    { id: 't2', pnl: -40, r: -0.4, openedAt: '2026-12-01T10:00:00Z', instrument: 'XAUUSD', ledger: 'paper' },
    { id: 't3', pnl: 200, r: 2.0, openedAt: '2026-12-02T09:00:00Z', instrument: 'XAUUSD', ledger: 'paper' },
    { id: 't4', pnl: -60, r: -0.6, openedAt: '2026-12-02T14:00:00Z', instrument: 'XAUUSD', ledger: 'paper' }
  ];
  const m = computeQuantMetrics(trades);
  assert.equal(m.tradeCount, 4);
  assert.ok(Array.isArray(m.equityCurve) && m.equityCurve.length >= 4);
  assert.ok(Array.isArray(m.drawdownCurve) && m.drawdownCurve.length >= 4);
  assert.ok(m.profitFactor > 1);
  assert.ok(m.maxDrawdownPct > 0);
});
