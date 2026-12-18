'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { alignStrategiesMetadata, runAutoQualification } = require('../strategy-engine/auto-qualifier');
const EventBus = require('../core/event-bus');
const { TF_MS } = require('../sources/market');

function makeSeries(n = 1500) {
  const out = [];
  let p = 2500;
  for (let i = 0; i < n; i++) {
    const o = p;
    const wave = Math.sin(i / 6) * 8 + Math.cos(i / 13) * 4;
    const c = Math.max(100, p + wave * 0.25);
    out.push({
      t: 1790000000000 + i * TF_MS['15m'],
      o,
      h: Math.max(o, c) + 4,
      l: Math.min(o, c) - 4,
      c,
      v: 100,
      closed: true
    });
    p = c;
  }
  return out;
}

describe('Auto-Qualifier Pipeline', () => {
  it('never transfers integrated model evidence to saved strategy records', async () => {
    const saved = [];
    const docs = [
      { id: 'bollinger-20', title: 'Bollinger 20' },
      { id: 's-custom', title: 'EMA 9/21', moteur: { modele: 'ema-9-21' } },
      { id: 'unrelated', title: 'Unrelated' }
    ];
    const results = [
      { strategyId: 'bollinger-20', symbol: 'frxXAUUSD', tf: '15m', provider: 'deriv', trades: 34, winRate: 0.47, netR: 11.04, profitFactor: 1.64, drawdownR: 6.21, coutPrix: 0.34, verdict: 'QUALIFIED', reasons: [] },
      { strategyId: 'ema-9-21', symbol: 'frxXAUUSD', tf: '15m', provider: 'deriv', trades: 31, winRate: 0.29, netR: -6.57, profitFactor: 0.7, drawdownR: 12.23, coutPrix: 0.34, verdict: 'NO-GO', reasons: ['netR <= 0'] }
    ];

    const aligned = await alignStrategiesMetadata(results, {
      loadStrategies: async () => docs,
      saveStrategy: async (d) => saved.push(d)
    });

    assert.equal(aligned.length, 0);
    assert.equal(saved.length, 0);
  });

  it('runs OOS evaluation and emits strategy.updated on EventBus', async () => {
    const events = [];
    const unsub = EventBus.on(EventBus.EVENTS.STRATEGY_UPDATED, (e) => events.push(e));
    const saved = [];

    const out = await runAutoQualification({
      symbol: 'frxXAUUSD',
      tf: '15m',
      provider: 'deriv',
      candles: makeSeries(1500),
      strategyIds: ['bollinger-20', 'ema-9-21'],
      loadStrategies: async () => [{ id: 'bollinger-20', title: 'Bollinger' }],
      saveStrategy: async (d) => saved.push(d)
    });
    unsub();

    assert.equal(out.ok, true);
    assert.equal(out.results.length, 2);
    assert.equal(out.alignedCount, 0);
    assert.equal(saved.length, 0);
    assert.equal(events.length, 1);
    assert.equal(events[0].payload.source, 'auto-qualifier');
  });
});

it('autoSync refreshes the archive even when it already contains sufficient data',async()=>{
 const load=require('../strategy-engine/auto-qualifier').loadOrSyncCandles;
 const calls=[],bars=makeSeries(1500);
 const deps={db:{isPg:()=>true},clock:()=>bars.at(-1).t+TF_MS['15m'],
 history:{telecharger:async()=>{calls.push('download');return {provider:'deriv'};},charger:()=>bars},
 archive:{repository:()=>({init:async()=>{},write:async()=>{calls.push('write');return {ok:true};},read:async()=>{calls.push('read');return bars;}})}};
 const opts={symbol:'frxXAUUSD',tf:'15m',provider:'deriv',nombre:1000};
 assert.equal((await load({...opts,autoSync:true},deps)).source,'postgresql');
 assert.deepEqual(calls,['download','write','read']);
 calls.length=0;
 assert.equal((await load(opts,deps)).synced,false);
 assert.deepEqual(calls,['read']);
});
it('failed PostgreSQL writes and reads never silently fall back to a local archive',async()=>{
 const load=require('../strategy-engine/auto-qualifier').loadOrSyncCandles;
 const bars=makeSeries(1500),opts={symbol:'frxXAUUSD',tf:'15m',nombre:1000};
 const deps={db:{isPg:()=>true},clock:()=>bars.at(-1).t+TF_MS['15m'],
 history:{telecharger:async()=>({provider:'deriv'}),charger:()=>bars},
 archive:{repository:()=>({init:async()=>{},write:async()=>({ok:false}),read:async()=>{throw Error('DB down');}})}};
 await assert.rejects(load({...opts,autoSync:true},deps),/Écriture PostgreSQL non confirmée/);
 await assert.rejects(load(opts,deps),/DB down/);
});

it('rejects an incomplete archive read even when the newest candle is present',async()=>{
 const load=require('../strategy-engine/auto-qualifier').loadOrSyncCandles;
 const bars=makeSeries(5),opts={symbol:'R_75',tf:'15m',nombre:1000,autoSync:true};
 const deps={db:{isPg:()=>true},clock:()=>bars.at(-1).t+TF_MS['15m'],
 history:{telecharger:async()=>({provider:'deriv'}),charger:()=>bars},
 archive:{repository:()=>({init:async()=>{},write:async()=>({ok:true}),read:async()=>bars.filter((_,idx)=>idx!==1)})}};
 await assert.rejects(load(opts,deps),/Relecture PostgreSQL incomplète/);
});
