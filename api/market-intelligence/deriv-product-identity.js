'use strict';
// Identity snapshot only, not historical coverage, trading hours or product eligibility.
// Public active_symbols:'brief', req_id:2461, exact scoped fields sorted by symbol.
// https://developers.deriv.com/docs/data/active-symbols/
const observedAt='2026-12-26T13:37:24.303Z';
const identitySha256='5489a706ed8aa5fa8b2bdaf5411007e9e2e96c257fedec3fa571dd28994d4ee4';
const rows=Object.freeze([
 {symbol:'cryBTCUSD',market:'cryptocurrency',submarket:'non_stable_coin',name:'BTC/USD'},
 {symbol:'cryETHUSD',market:'cryptocurrency',submarket:'non_stable_coin',name:'ETH/USD'},
 {symbol:'OTC_DJI',market:'indices',submarket:'americas_OTC',name:'Wall Street 30'},
 {symbol:'OTC_FCHI',market:'indices',submarket:'europe_OTC',name:'France 40'},
 {symbol:'OTC_FTSE',market:'indices',submarket:'europe_OTC',name:'UK 100'},
 {symbol:'OTC_GDAXI',market:'indices',submarket:'europe_OTC',name:'Germany 40'},
 {symbol:'OTC_HSI',market:'indices',submarket:'asia_oceania_OTC',name:'Hong Kong 50'},
 {symbol:'OTC_N225',market:'indices',submarket:'asia_oceania_OTC',name:'Japan 225'},
 {symbol:'OTC_NDX',market:'indices',submarket:'americas_OTC',name:'US Tech 100'},
 {symbol:'OTC_SPC',market:'indices',submarket:'americas_OTC',name:'US 500'},
 {symbol:'OTC_SX5E',market:'indices',submarket:'europe_OTC',name:'Euro 50'}
].map(Object.freeze));
const isScopedFamily=s=>/^(OTC|CRY)/i.test(String(s||'').trim());
function identity(symbol,meta={}){
 if(meta.provider!=='deriv')return null;
 const row=rows.find(r=>r.symbol===symbol);
 if(!row)return null;
 const types=row.market==='indices'?['INDEX','INDICES']:['CRYPTO','CRYPTOCURRENCY'];
 if(meta.type&&!types.includes(String(meta.type).toUpperCase()))return null;
 if(meta.market&&meta.market!==row.market)return null;
 if(meta.submarket&&meta.submarket!==row.submarket)return null;
 return {...row,provider:'deriv',family:row.market==='indices'?'indices_otc_deriv':'crypto_deriv',
  label:row.market==='indices'?row.name+' — OTC Deriv':row.name+' — flux Deriv (hors spot Binance)',
  provenance:{source:'active_symbols',observedAt,identitySha256},
  profilAnalytiqueValide:false,qualificationAutorisee:false};
}
module.exports={rows,observedAt,identitySha256,isScopedFamily,identity};
