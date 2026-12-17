const { test } = require('node:test');
const assert = require('node:assert/strict');
const { volumeProfile, niveauxVolume } = require('../engine/volumeProfile');

test('OHLCV micro-priced instruments retain distinct buckets, volume, and the correct POC', () => {
  const bars = [{ l: 0.000001001, h: 0.000001010, v: 100 }, { l: 0.000001011, h: 0.000001030, v: 400 }];
  const vp = volumeProfile(bars, { nbBuckets: 4 });
  assert.equal(vp.disponible, true);
  assert.equal(vp.methode, 'estimation_ohlcv');
  assert.ok(vp.profile.every(b => b.high > b.low));
  assert.equal(vp.profile.at(-1).high, bars[1].h);
  assert.ok(Math.abs(vp.profile.reduce((sum, b) => sum + b.volume, 0) - 500) < 1e-9);
  assert.ok(vp.poc >= bars[1].l && vp.poc <= bars[1].h);
  assert.ok(vp.val <= vp.poc && vp.poc <= vp.vah && vp.vah > vp.val);
  assert.equal(niveauxVolume(vp)[0].prix, vp.poc);
});

test('zero or missing provider volume never yields a POC', () => {
  for (const v of [undefined, 0]) {
    const vp = volumeProfile([{ l: 10, h: 11, v }, { l: 11, h: 12, v: 0 }]);
    assert.equal(vp.disponible, false);
    assert.equal(vp.poc, null);
    assert.deepEqual(vp.profile, []);
  }
});
