'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const MTF = require('../engine/mtf-alignment');

const AS_OF = 1_700_000_000_000;

test('4.1 pedagogical H4 -> H1 -> M15 -> M5 alignment validates all 4 stages with explicit reasons', () => {
  const chain = [
    { role: 'bias', tf: '4h' },
    { role: 'zone', tf: '1h' },
    { role: 'confirmation', tf: '15m' },
    { role: 'execution', tf: '5m' }
  ];
  const res = MTF.evaluateUniversalMTFAlignment({
    chain,
    asOfMs: AS_OF,
    analyses: {
      bias: { direction: 'BULLISH', timestamp: AS_OF - 3600_000, closed: true, reason: 'H4 : biais haussier confirmé' },
      zone: { direction: 'BULLISH', timestamp: AS_OF - 1800_000, closed: true, reason: 'H1 : zone de demande valide' },
      confirmation: { direction: 'BULLISH', timestamp: AS_OF - 600_000, closed: true, reason: 'M15 : sweep puis confirmation structurelle' },
      execution: { direction: 'BULLISH', timestamp: AS_OF - 60_000, closed: true, reason: 'M5 : déclenchement conforme au contrat' }
    }
  });
  assert.equal(res.aligned, true);
  assert.equal(res.direction, 'BULLISH');
  assert.equal(res.stages.length, 4);
  assert.ok(res.stages.every(s => s.status === 'VALIDATED'));
});

test('4.2 supports custom 2-step and 3-step alignments (H4->M15, H1->M5, M15->M1, D1->H4->H1)', () => {
  for (const tfs of [['1d', '4h', '1h'], ['4h', '15m'], ['1h', '5m'], ['15m', '1m']]) {
    const chain = tfs.map((tf, idx) => ({ role: idx === 0 ? 'bias' : idx === tfs.length - 1 ? 'execution' : 'confirmation', tf }));
    const analyses = Object.fromEntries(chain.map(s => [s.role, { direction: 'BEARISH', timestamp: AS_OF - 60_000, closed: true }]));
    const res = MTF.evaluateUniversalMTFAlignment({ chain, analyses, asOfMs: AS_OF });
    assert.equal(res.aligned, true, `Alignment ${tfs.join('->')} should pass`);
    assert.equal(res.direction, 'BEARISH');
  }
});

test('4.3 rejects H4/H1 contradiction, missing confirmation, invalidated zone, and unclosed HTF candle', () => {
  const chain = [
    { role: 'bias', tf: '4h' },
    { role: 'zone', tf: '1h' },
    { role: 'confirmation', tf: '15m' },
    { role: 'execution', tf: '5m' }
  ];

  // Contradiction H4 vs H1
  const contra = MTF.evaluateUniversalMTFAlignment({
    chain,
    asOfMs: AS_OF,
    analyses: {
      bias: { direction: 'BULLISH', timestamp: AS_OF - 3600_000, closed: true },
      zone: { direction: 'BEARISH', timestamp: AS_OF - 1800_000, closed: true },
      confirmation: { direction: 'BULLISH', timestamp: AS_OF - 600_000, closed: true },
      execution: { direction: 'BULLISH', timestamp: AS_OF - 60_000, closed: true }
    }
  });
  assert.equal(contra.aligned, false);
  assert.equal(contra.stages[1].status, 'CONTRADICTED');

  // Missing confirmation
  const missing = MTF.evaluateUniversalMTFAlignment({
    chain,
    asOfMs: AS_OF,
    analyses: {
      bias: { direction: 'BULLISH', timestamp: AS_OF - 3600_000, closed: true },
      zone: { direction: 'BULLISH', timestamp: AS_OF - 1800_000, closed: true },
      execution: { direction: 'BULLISH', timestamp: AS_OF - 60_000, closed: true }
    }
  });
  assert.equal(missing.aligned, false);
  assert.equal(missing.stages[2].status, 'WAITING');

  // Invalidated zone before trigger
  const inv = MTF.evaluateUniversalMTFAlignment({
    chain,
    asOfMs: AS_OF,
    analyses: {
      bias: { direction: 'BULLISH', timestamp: AS_OF - 3600_000, closed: true },
      zone: { direction: 'BULLISH', timestamp: AS_OF - 1800_000, closed: true, invalidated: true, reason: 'Zone H1 cassée en clôture' },
      confirmation: { direction: 'BULLISH', timestamp: AS_OF - 600_000, closed: true },
      execution: { direction: 'BULLISH', timestamp: AS_OF - 60_000, closed: true }
    }
  });
  assert.equal(inv.aligned, false);
  assert.equal(inv.stages[1].status, 'INVALIDATED');

  // Unclosed higher-timeframe candle (look-ahead prevention)
  const unclosed = MTF.evaluateUniversalMTFAlignment({
    chain,
    asOfMs: AS_OF,
    analyses: {
      bias: { direction: 'BULLISH', timestamp: AS_OF - 1000, openTimeMs: AS_OF - 3600_000, closed: false },
      zone: { direction: 'BULLISH', timestamp: AS_OF - 1800_000, closed: true },
      confirmation: { direction: 'BULLISH', timestamp: AS_OF - 600_000, closed: true },
      execution: { direction: 'BULLISH', timestamp: AS_OF - 60_000, closed: true }
    }
  });
  assert.equal(unclosed.aligned, false);
  assert.ok(unclosed.lookAheadViolations.length >= 1);
  assert.equal(unclosed.stages[0].status, 'INVALIDATED');
});
