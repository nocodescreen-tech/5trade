'use strict';
// Fixed-duration units supported natively by the live Deriv/Binance catalogues.
// Calendar periods (W1/MN1) are deliberately not part of this contract yet.
const TF_MS = Object.freeze({
  '1m':60000, '5m':300000, '15m':900000, '30m':1800000,
  '1h':3600000, '2h':7200000, '4h':14400000, '8h':28800000, '1d':86400000
});
const TIMEFRAMES = Object.freeze(Object.keys(TF_MS));
module.exports={TF_MS,TIMEFRAMES};
