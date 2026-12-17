'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { projectChartTpo } = require('../engine/chart-tpo');
const { chartTpo } = require('../../frontend/src/features/chart-series');

const step = 300000;
const t = Date.UTC(2026, 11, 15);
const rows = Array.from({length:12}, (_,i) => ({ t:t+i*step, l:100, h:116, closed:true }));
const open = { t:t+12*step, l:20, h:900, closed:false };
const scope = { symbol:'R_75', provider:'deriv', timeframe:'5m', source:'rest' };
const now = open.t + 100;
const packet = (options={}) => projectChartTpo({ ...scope, candles:[...rows,open], ...options },now);

test('project TPO on exact Deriv closures without requiring or reading volume',()=>{
  const p=packet();
  assert.deepEqual(p,{ ...scope, available:true, method:'time_at_price_ohlc_estimate',
    sampleCandles:12,poc:100.5,val:100,vah:112,actualCoverage:.75,firstOpenAt:t,lastCloseAt:open.t });
  assert.deepEqual(packet({candles:rows.map(x=>({...x,v:500}))}),p);
  assert.deepEqual(packet({candles:[...rows,{...open,l:1,h:1000000}]}),p);
});

test('reject cached, insufficient, duplicate, future and unsupported streams',()=>{
  for(const options of [
    {offline:true}, {source:'cache'}, {candles:rows.slice(0,3)},
    {candles:[...rows, rows.at(-1)]}, {candles:[...rows,{...open,closed:true}]},
    {timeframe:'bad'}, {provider:''}, {symbol:''}
  ]) assert.equal(packet(options).available,false,JSON.stringify(options));
});

test('canvas accepts only a profile that still belongs to visible chart scope and closures',()=>{
  const p=packet();
  assert.equal(chartTpo(p,[...rows,open],scope),p);
  for(const patch of [{provider:'binance'},{symbol:'EURUSD'},{timeframe:'15m'},
    {firstOpenAt:0},{lastCloseAt:0},{actualCoverage:.5},{sampleCandles:11},{source:'cache'},
    {method:'estimation_ohlcv'}]) {
    assert.equal(chartTpo({...p,...patch},rows,scope),null);
  }
  assert.equal(chartTpo(p,[...rows,{...open,closed:true}],scope),null);
});
