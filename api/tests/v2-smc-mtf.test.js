'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { detectFVG, computePremiumDiscount, detectStructure, detectLiquidity, detectOrderBlocks } = require('../engine/smc-zones');
const { evaluateMTFAlignment } = require('../engine/mtf-alignment');

test('SMC detector identifies bullish FVG, Inverse FVG and ignores unclosed bars', () => {
  const candles = [
    { t: 1000, o: 100, h: 102, l: 99, c: 101, closed: true },
    { t: 2000, o: 101, h: 108, l: 101, c: 107, closed: true },
    { t: 3000, o: 107, h: 110, l: 105, c: 109, closed: true }, // Bullish FVG: [102, 105]
    { t: 4000, o: 109, h: 109, l: 98, c: 99, closed: false }   // Unclosed: must NOT invert
  ];
  const fvg = detectFVG(candles, { instrument: 'XAUUSD', timeframe: '5m' });
  assert.equal(fvg.length, 1);
  assert.equal(fvg[0].type, 'FVG');
  assert.equal(fvg[0].direction, 'BULLISH');
  assert.deepEqual(fvg[0].zone, { low: 102, high: 105 });

  candles[3].closed = true; // Now closed below 102 -> becomes INVERSE_FVG
  const inv = detectFVG(candles, { instrument: 'XAUUSD', timeframe: '5m' });
  assert.equal(inv[0].type, 'INVERSE_FVG');
  assert.equal(inv[0].direction, 'BEARISH');
  assert.equal(inv[0].confirmedAt, 4000);
  assert.deepEqual(inv[0].evidenceCandles, [1000, 2000, 3000, 4000]);
});

test('Premium/Discount computes Equilibrium and OTE 62-79% deterministically', () => {
  const candles = [
    { t: 1, o: 100, h: 100, l: 100, c: 100, closed: true },
    { t: 2, o: 120, h: 150, l: 110, c: 140, closed: true },
    { t: 3, o: 140, h: 200, l: 130, c: 190, closed: true },
    { t: 4, o: 190, h: 195, l: 120, c: 130, closed: true },
    { t: 5, o: 130, h: 135, l: 120, c: 125, closed: true }
  ];
  const pd = computePremiumDiscount(candles);
  assert.equal(pd.zone.equilibrium, 150);
  assert.equal(pd.zoneLabel, 'DISCOUNT');
  assert.deepEqual(pd.zone.oteBullish, { low: 121, high: 138 });
});

test('MTF alignment reports real 2/3 contradictions and blocks look-ahead future bars', () => {
  const now = 1_700_000_000_000;
  const conflict = evaluateMTFAlignment({
    asOfMs: now,
    analyses: {
      bias: { direction: 'BULLISH', timestamp: now - 60_000 },
      structure: { direction: 'BULLISH', timestamp: now - 60_000 },
      entry: { direction: 'BEARISH', timestamp: now - 60_000 }
    }
  });
  assert.equal(conflict.aligned, false);
  assert.equal(conflict.alignmentLabel, '2/3');
  assert.equal(conflict.contradictions.length, 1);

  const future = evaluateMTFAlignment({
    asOfMs: now,
    analyses: {
      bias: { direction: 'BULLISH', timestamp: now + 60_000 }, // future!
      structure: { direction: 'BULLISH', timestamp: now - 60_000 },
      entry: { direction: 'BULLISH', timestamp: now - 60_000 }
    }
  });
  assert.equal(future.aligned, false);
  assert.equal(future.lookAheadViolations.length, 1);
});

test('SMC structure, liquidity and order blocks detect BOS/CHoCH and OB without look-ahead', () => {
  const series = [
    { t: 1000, o: 100, h: 102, l: 99, c: 101, closed: true },
    { t: 2000, o: 101, h: 104, l: 100, c: 103, closed: true },
    { t: 3000, o: 103, h: 110, l: 102, c: 108, closed: true }, // Swing High = 110 (confirmed at t=5000)
    { t: 4000, o: 108, h: 109, l: 104, c: 105, closed: true },
    { t: 5000, o: 105, h: 106, l: 101, c: 102, closed: true }, // Bearish candle (candidate OB)
    { t: 6000, o: 102, h: 114, l: 102, c: 112, closed: true }  // Closes > 110 after confirmation -> Bullish BOS
  ];
  const st = detectStructure(series, { instrument: 'XAUUSD', timeframe: '5m', pivotLen: 2 });
  assert.equal(st.events.length, 1);
  assert.equal(st.events[0].type, 'BOS');
  assert.equal(st.events[0].direction, 'BULLISH');
  assert.equal(st.events[0].timestamp, 6000);

  const obs = detectOrderBlocks(series, { instrument: 'XAUUSD', timeframe: '5m' });
  assert.equal(obs.length, 1);
  assert.equal(obs[0].direction, 'BULLISH');
  assert.equal(obs[0].timestamp, 5000);
  assert.equal(obs[0].invalidated, false);

  const liq = detectLiquidity(series, { instrument: 'XAUUSD', timeframe: '5m' });
  assert.ok(Array.isArray(liq.pools) && Array.isArray(liq.sweeps));
});

test('SMC rejects malformed and nonchronological OHLC rather than inventing zones', () => {
  const bars = [
    {t:1000,o:100,h:102,l:99,c:101,closed:true},
    {t:2000,o:101,h:108,l:101,c:107,closed:true},
    {t:3000,o:107,h:110,l:105,c:109,closed:true}
  ];
  assert.equal(detectFVG(bars).length,1);
  for (const bad of [{...bars[1],closed:undefined},{...bars[1],h:100},
    {...bars[1],l:109},{...bars[1],t:1000},{...bars[1],t:null},
    {...bars[1],o:null},{...bars[1],c:'107'}]) {
    const series=[bars[0],bad,bars[2]];
    assert.deepEqual(detectFVG(series),[]);
    assert.deepEqual(detectStructure(series).events,[]);
    assert.deepEqual(detectLiquidity(series).sweeps,[]);
    assert.deepEqual(detectOrderBlocks(series),[]);
  }
  assert.deepEqual(detectFVG([...bars].reverse()),[]);
  assert.deepEqual(detectFVG([...bars.slice(0,2),{...bars[2],closed:false}]),[]);
});
