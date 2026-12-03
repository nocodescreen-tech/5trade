'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULT_PRIMARY_INSTRUMENT, resolveAllowedInstruments, createProviderAdapter } = require('../data-engine/provider-interface');
const { STATES, auditStrategy, canTransition } = require('../strategy-engine/quarantine');
const { evaluateRiskGuard } = require('../risk/risk-guard');

test('Market Data provider enforces XAUUSD default, strict allowlist and cache vs realtime', async () => {
  assert.equal(DEFAULT_PRIMARY_INSTRUMENT, 'XAUUSD');
  assert.deepEqual(resolveAllowedInstruments(), ['XAUUSD']);
  assert.deepEqual(resolveAllowedInstruments(['R_75']), ['XAUUSD', 'R_75']);

  let clock = 1_700_000_000_000;
  let calls = 0;
  const adapter = createProviderAdapter({
    id: 'deriv',
    now: () => clock,
    fetchCandles: async () => {
      calls++;
      return [{ t: clock - 1000, o: 2600, h: 2605, l: 2598, c: 2602 }];
    }
  });

  const denied = await adapter.getCandles({ symbol: 'R_100', allowedInstruments: ['XAUUSD'] });
  assert.equal(denied.ok, false);
  assert.equal(calls, 0);

  const live = await adapter.getCandles({ symbol: 'XAUUSD', allowedInstruments: ['XAUUSD'] });
  assert.equal(live.ok, true);
  assert.equal(live.isRealtime, true);
  assert.equal(live.isCached, false);

  const cached = await adapter.getCandles({ symbol: 'XAUUSD', allowedInstruments: ['XAUUSD'], useCache: true });
  assert.equal(cached.ok, true);
  assert.equal(cached.isCached, true);
  assert.equal(cached.isRealtime, false); // Jamais temps réel si en cache
  assert.equal(calls, 1);
});

test('Strategy quarantine isolates empty strategies and blocks executable code', () => {
  const empty = auditStrategy({ title: 'Empty', rules: [], timeframes: ['5m'] });
  assert.equal(empty.valid, false);
  assert.equal(empty.status, STATES.QUARANTINED);
  assert.equal(empty.executable, false);

  const injected = auditStrategy({ title: 'Injected', rules: ['eval("1+1")'], timeframes: ['5m'] });
  assert.equal(injected.valid, false);
  assert.equal(injected.status, STATES.QUARANTINED);

  const validActive = auditStrategy({ title: 'SMC Sweep', rules: ['R1'], timeframes: ['5m'], status: STATES.ACTIVE });
  assert.equal(validActive.valid, true);
  assert.equal(validActive.executable, true);

  assert.equal(canTransition(STATES.DRAFT, STATES.ACTIVE), false);
  assert.equal(canTransition(STATES.VALIDATED, STATES.ACTIVE), true);
});

test('Risk guard blocks kill switch, stale data, unknown contract and loss limits', () => {
  const validContract = { tickSize: 0.01, tickValue: 1, contractSize: 100 };

  const ok = evaluateRiskGuard({ contract: validContract, dataFresh: true });
  assert.equal(ok.allowed, true);

  const blocked = evaluateRiskGuard({
    killSwitch: true,
    dataFresh: false,
    contract: { tickSize: null, tickValue: null, contractSize: 100 },
    openPositionsCount: 3,
    maxOpenPositions: 3,
    dailyPnlPct: -3.5,
    maxDailyLossPct: 3
  });
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.blocks.length >= 5);
});
