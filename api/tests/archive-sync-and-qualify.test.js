'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { evaluateSeriesOOS, STRICT_CRITERIA } = require('../tools/qualify-strategies-oos.cjs');
const { registerArchiveSyncRoutes } = require('../routes/archive-sync');
const { TF_MS } = require('../sources/market');

function makeTrendingCandles(count, stepMs = TF_MS['15m']) {
  const start = 1790000000000;
  const out = [];
  let price = 2500;
  for (let i = 0; i < count; i++) {
    // Oscillating wave with mild drift so strategies generate > 20 trades
    const wave = Math.sin(i / 6) * 8 + Math.cos(i / 13) * 4;
    const o = price;
    const c = Math.max(100, price + wave * 0.25);
    const h = Math.max(o, c) + 4;
    const l = Math.min(o, c) - 4;
    out.push({ t: start + i * stepMs, o, h, l, c, v: 100, closed: true });
    price = c;
  }
  return out;
}

function makeMockApp() {
  const routes = {};
  return {
    routes,
    post(path, ...handlers) {
      routes[path] = handlers[handlers.length - 1];
    }
  };
}

function makeMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; }
  };
}

describe('OOS Strategy Qualifier & Archive Sync', () => {
  it('rejects series shorter than STRICT_CRITERIA.minTotalCandles', () => {
    const res = evaluateSeriesOOS({
      provider: 'deriv',
      symbol: 'frxXAUUSD',
      tf: '15m',
      candles: makeTrendingCandles(500)
    });
    assert.equal(res.ok, false);
    assert.match(res.reason, /Historique insuffisant/);
  });

  it('rejects unknown instrument fees without inventing costs', () => {
    const res = evaluateSeriesOOS({
      provider: 'deriv',
      symbol: 'UNKNOWN_PAIR_XYZ',
      tf: '15m',
      candles: makeTrendingCandles(1200)
    });
    assert.equal(res.ok, false);
    assert.match(res.reason, /Frais inconnus/);
  });

  it('evaluates OOS strategies strictly against fixed thresholds', () => {
    const res = evaluateSeriesOOS({
      provider: 'deriv',
      symbol: 'frxXAUUSD',
      tf: '15m',
      candles: makeTrendingCandles(1500),
      strategyIds: ['bollinger-20', 'ema-9-21']
    });
    assert.equal(res.ok, true);
    assert.equal(res.criteria.minTrades, STRICT_CRITERIA.minTrades);
    assert.equal(res.results.length, 2);
    for (const r of res.results) {
      assert.ok(['QUALIFIED', 'NO-GO'].includes(r.verdict));
      assert.equal(r.oosCandles, 600);
      assert.ok(r.coutPrix > 0);
      if (r.verdict === 'QUALIFIED') {
        assert.ok(r.trades >= STRICT_CRITERIA.minTrades);
        assert.ok(r.netR > STRICT_CRITERIA.minNetR);
        assert.ok(r.profitFactor >= STRICT_CRITERIA.minProfitFactor);
        assert.ok(r.drawdownR <= STRICT_CRITERIA.maxDrawdownR);
      } else {
        assert.ok(r.reasons.length >= 1);
      }
    }
  });

  it('validates /api/market/archive/sync and /api/strategies/qualify-all inputs', async () => {
    const app = makeMockApp();
    registerArchiveSyncRoutes(app);
    assert.equal(typeof app.routes['/api/market/archive/sync'], 'function');
    assert.equal(typeof app.routes['/api/strategies/qualify-all'], 'function');

    const resBadSym = makeMockRes();
    await app.routes['/api/market/archive/sync']({ body: { symbol: '', tf: '15m' } }, resBadSym);
    assert.equal(resBadSym.statusCode, 400);

    const resBadTf = makeMockRes();
    await app.routes['/api/market/archive/sync']({ body: { symbol: 'frxXAUUSD', tf: '99m' } }, resBadTf);
    assert.equal(resBadTf.statusCode, 400);

    const resBadCount = makeMockRes();
    await app.routes['/api/market/archive/sync']({ body: { symbol: 'frxXAUUSD', tf: '15m', nombre: 50 } }, resBadCount);
    assert.equal(resBadCount.statusCode, 400);

    const resQualBadTf = makeMockRes();
    await app.routes['/api/strategies/qualify-all']({ body: { symbol: 'frxXAUUSD', tf: 'bad' } }, resQualBadTf);
    assert.equal(resQualBadTf.statusCode, 400);
  });
});

it('rejects unsupported MTF provider before fetching history', async()=>{
 const app=makeMockApp();registerArchiveSyncRoutes(app);
 const res=makeMockRes();await app.routes['/api/market/archive/sync']({body:{symbol:'R_75',tf:'5m',provider:'yahoo',multiTimeframe:true}},res);
 assert.equal(res.statusCode,422);
});

it('rejects invalid exact strategy archive parameters before provider access', async()=>{
 const app=makeMockApp();registerArchiveSyncRoutes(app);
 for(const body of [{strategyId:'',nombre:2400},{strategyId:'saved',nombre:799},{strategyId:'saved',nombre:10001}]){
   const res=makeMockRes();
   await app.routes['/api/market/archive/sync']({body:{symbol:'frxXAUUSD',tf:'5m',provider:'deriv',...body}},res);
   assert.equal(res.statusCode,400);
 }
});

it('rejects unsupported native Yahoo history before a provider call', async()=>{
 const app=makeMockApp();registerArchiveSyncRoutes(app);
 for(const tf of ['2h','4h','8h']){
  const res=makeMockRes();await app.routes['/api/market/archive/sync']({body:{symbol:'GC=F',provider:'yahoo',tf,nombre:2400}},res);
  assert.equal(res.statusCode,422);assert.equal(res.body.code,'ARCHIVE_UNIT_UNSUPPORTED');assert.match(res.body.error,/Aucun autre fournisseur/);
 }
});

it('classifies provider errors and does not leak external exception text', async(t)=>{
 const H=require('../sources/historique');
 const app=makeMockApp();registerArchiveSyncRoutes(app);
 for(const [error,status,code,vendorStatus] of [
  [Error('Binance 451 pour BTCUSDT 5m'),422,'ARCHIVE_PROVIDER_REFUSED',451],
  [Error('Binance 503 pour BTCUSDT 5m'),503,'ARCHIVE_PROVIDER_TEMPORARY',503],
  [Error('Deriv : délai dépassé'),503,'ARCHIVE_PROVIDER_TEMPORARY',undefined],
  [Object.assign(Error('write private/path secret'),{code:'EROFS'}),503,'ARCHIVE_STORAGE',undefined],
  [Error('unexpected private/path secret'),503,'ARCHIVE_PROVIDER_UNKNOWN',undefined],
  [Error('Horodatage UTC ou OHLCV historique invalide : deriv'),422,'ARCHIVE_PROVIDER_INVALID',undefined],
  [Error('Aucune bougie reçue pour R_75'),422,'ARCHIVE_PROVIDER_EMPTY',undefined],
  [Object.assign(Error('Deriv : contenu externe'),{providerCode:'InvalidSymbol'}),422,'ARCHIVE_PROVIDER_REFUSED',undefined]
 ]){
  const fetch=t.mock.method(H,'telecharger',async()=>{throw error;});
  const logs=[];const log=t.mock.method(console,'warn',m=>logs.push(JSON.parse(m)));
  try{
   const res=makeMockRes();await app.routes['/api/market/archive/sync']({requestId:'test-request',body:{symbol:'BTCUSDT',provider:'binance',tf:'5m',nombre:2400}},res);
   assert.equal(res.statusCode,status);assert.equal(res.body.success,false);assert.equal(res.body.code,code);assert.equal(res.body.requestId,'test-request');assert.equal(res.body.vendorStatus,vendorStatus);
   assert.equal(logs[0].event,'archive_sync_failed');assert.equal(logs[0].requested,2400);assert.equal(logs[0].code,code);assert.doesNotMatch(JSON.stringify([res.body,logs]),/private\/path|secret/);
  }finally{fetch.mock.restore();log.mock.restore();}
 }
});

it('does not qualify a revised or unreadable canonical archive; preserves existing candles',async(t)=>{
 const H=require('../sources/historique'),DB=require('../core/db'),A=require('../data-engine/provider-candles'),E=require('../core/event-bus');
 const bars=makeTrendingCandles(1200,TF_MS['5m']).map(b=>({...b,provider:'deriv'}));
 t.mock.method(H,'telecharger',async()=>({provider:'deriv',demandees:1200}));t.mock.method(H,'charger',()=>bars);t.mock.method(DB,'isPg',()=>true);
 const publish=t.mock.method(E,'publish',()=>{});let loads=0;const app=makeMockApp();registerArchiveSyncRoutes(app,{loadAllStrategies:async()=>{loads++;return [];}});
 const altered=bars.map(b=>({...b}));altered[0].c+=.001;const write=t.mock.fn(async()=>({ok:true,ecrites:5}));
 for(const [read,status,code] of [[async()=>altered,409,'ARCHIVE_PARITY'],[async()=>{throw Error('PG unavailable');},503,'ARCHIVE_POSTGRES']]){
  const repo=t.mock.method(A,'repository',()=>({init:async()=>{},write,read}));
  try{const res=makeMockRes();await app.routes['/api/market/archive/sync']({body:{symbol:'frxXAUUSD',provider:'deriv',tf:'5m',nombre:1200}},res);assert.equal(res.statusCode,status);assert.equal(res.body.code,code);assert.equal(res.body.success,false);}
  finally{repo.mock.restore();}
 }
 assert.equal(loads,0);assert.equal(publish.mock.calls.length,0);
 assert.ok(write.mock.calls.every(c=>c.arguments[5].preserveRevisions===true));
});

it('returns a successful archive only after exact PostgreSQL reread',async(t)=>{
 const H=require('../sources/historique'),DB=require('../core/db'),A=require('../data-engine/provider-candles'),E=require('../core/event-bus');
 const bars=makeTrendingCandles(500,TF_MS['5m']).map(b=>({...b,provider:'deriv'}));
 t.mock.method(H,'telecharger',async()=>({provider:'deriv',demandees:500,jours:1.7}));t.mock.method(H,'charger',()=>bars);t.mock.method(DB,'isPg',()=>true);
 const emit=t.mock.method(E,'publish',()=>{});
 t.mock.method(A,'repository',()=>({init:async()=>{},write:async()=>({ok:true,ecrites:500}),read:async()=>bars}));
 const app=makeMockApp();registerArchiveSyncRoutes(app);const res=makeMockRes();
 await app.routes['/api/market/archive/sync']({body:{symbol:'frxXAUUSD',provider:'deriv',tf:'5m',nombre:500}},res);
 assert.equal(res.statusCode,200);assert.equal(res.body.success,true);assert.equal(res.body.pgSynced,true);assert.equal(res.body.obtenues,500);assert.equal(res.body.archiveParity.status,'identical');assert.equal(emit.mock.calls.length,1);
});

it('synchronizes compiled research-only cards across all declared units without operational qualification',async(t)=>{
 const DB=require('../core/db'),H=require('../sources/historique'),A=require('../data-engine/provider-candles');
 const U=require('../engine/universal-walk-forward');
 const doc={id:'future',title:'EMA RSI',type:'strategy',source:'decrite',actif:false,marches:['synthetique:deriv'],
   content:'Contexte H1 : EMA 9/21. Déclenchement M15 : RSI et retest de zone avec stop structurel et objectif 2R.',
   sourceAnalysis:{preuvesProvenance:'sections-indexees-source-v1'},
   structured:{conditionsNonImplementees:['Contrat exact des conditions sources non démontré (analyse indexée).']},
   timeframeProfile:{required:['H1','M15'],roles:{context:'H1',setup:'M15',confirmation:'M15',trigger:'M15'}}};
 const scope={symbol:'R_75',provider:'deriv',tf:'15m'};
 const candidate=U.decrire(doc,scope);
 assert(candidate.eligible);
 let qualifies=0,reads=[],byUnit={};
 t.mock.method(DB,'isPg',()=>true);
 t.mock.method(H,'telecharger',async({tf,nombre,provider})=>{
   reads.push(tf);const step=TF_MS[tf],end=Math.floor(Date.now()/step)*step;
   byUnit[tf]=Array.from({length:nombre},(_,i)=>({t:end-(nombre-i)*step,o:100,c:100.1,h:100.3,l:99.9,closed:true,provider}));
   return {provider};
 });
 t.mock.method(H,'charger',(_provider,_symbol,unit)=>byUnit[unit]);
 t.mock.method(A,'repository',()=>({init:async()=>{},write:async()=>({ok:true}),read:async(_s,unit,_p,{limite,jusqua})=>byUnit[unit].filter(b=>b.t<=jusqua).slice(-limite)}));
 const app=makeMockApp();registerArchiveSyncRoutes(app,{loadAllStrategies:async()=>[doc],qualifyExact:async()=>{qualifies++;throw Error('never');}});
 const request={...scope,nombre:2400,strategyId:doc.id,researchEngine:'universal',ficheSha256:candidate.liaison.ficheSha256};
 for(const [body,status] of [[{...request,ficheSha256:'stale'},409],[{...request,tf:'5m'},422],[{...request,symbol:'frxXAUUSD'},422]]){
   const rejected=makeMockRes();await app.routes['/api/market/archive/sync']({body},rejected);assert.equal(rejected.statusCode,status,rejected.body.error);
 }
 assert.deepEqual(reads,[]);
 const res=makeMockRes();await app.routes['/api/market/archive/sync']({body:request},res);
 assert.equal(res.statusCode,200,res.body.error);assert.equal(res.body.researchEngine,'universal');
 assert.equal(res.body.publicationAutorisee,false);assert.equal(res.body.obtenues,2400);
 assert.deepEqual(reads,['15m','1h']);assert.equal(qualifies,0);assert.equal(doc.actif,false);
 assert(res.body.coverage.every(c=>c.etatSynchronisation==='verifie'));
});
