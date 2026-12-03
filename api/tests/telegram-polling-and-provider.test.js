'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createTelegramPoller } = require('../delivery/telegram-polling');
const Market = require('../sources/market');

test('Telegram local poller filters by chat ownership and advances offset', async () => {
  const handled = [];
  const fakeFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      ok: true,
      result: [
        { update_id: 100, message: { chat: { id: 99999 }, text: '/help' } },
        { update_id: 101, message: { chat: { id: 12345 }, text: '/prix' } }
      ]
    })
  });

  const poller = createTelegramPoller({
    getConfig: () => ({ telegramToken: 'test-token', telegramChat: '12345' }),
    onUpdate: async (u) => handled.push(u.message.text),
    fetchFn: fakeFetch
  });

  const res = await poller.pollOnce();
  assert.equal(res.ok, true);
  assert.equal(res.processed, 1);
  assert.deepEqual(handled, ['/prix']);
  assert.equal(poller.status().offset, 102);
  poller.stop();
});

test('Market.createMarketProviderAdapter enforces provider-interface contract', async () => {
  const adapter = Market.createMarketProviderAdapter('deriv');
  assert.equal(typeof adapter.getCandles, 'function');
  const blocked = await adapter.getCandles({ symbol: 'EURUSD', timeframe: '5m', allowedInstruments: ['XAUUSD'] });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.isRealtime, false);
  assert.match(blocked.error, /Instrument non autorisé/);
});
