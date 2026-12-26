'use strict';
// An additive fingerprint of the exact candle series, not a trading
// qualification, freshness, continuity or provider-authenticity verdict.
// Keep existing JSON digests and formal proof contracts untouched.
const crypto=require('node:crypto');
const {TF_MS}=require('../core/timeframes');
const VERSION='ohlcv-closed-v1';
const FIELDS=['t','o','h','l','c','v','closed','provider'];

function canonical(rows,{symbol,provider,tf,asOf=Date.now()}={}){
  const step=Object.hasOwn(TF_MS,tf)?TF_MS[tf]:null;
  if(typeof symbol!=='string'||!/^[A-Za-z0-9_.=^/-]{1,80}$/.test(symbol)||
    typeof provider!=='string'||!/^[a-z0-9_-]{1,40}$/.test(provider)||!step||
    !Number.isSafeInteger(asOf)||!Array.isArray(rows)||!rows.length)
    throw Error('Périmètre ou série OHLCV invalide');
  const scope={symbol,provider,timeframe:tf};
  let previous=-Infinity,explicitRows=0;
  const tuples=rows.map(b=>{
    if(!b||b.closed!==true||!Number.isSafeInteger(b.t)||b.t<0||b.t<=previous||
      !Number.isSafeInteger(b.t+step)||b.t+step>asOf||![b.o,b.h,b.l,b.c].every(Number.isFinite)||
      b.l<=0||b.l>Math.min(b.o,b.c)||b.h<Math.max(b.o,b.c,b.l)||
      (b.provider!==undefined&&b.provider!==provider)||
      (b.v!=null&&(!Number.isFinite(b.v)||b.v<0)))
      throw Error('Bougie OHLCV ouverte, incohérente, dupliquée ou hors périmètre');
    previous=b.t;
    if(b.provider!==undefined)explicitRows++;
    // An absent volume and the SQL NULL representing absence are equivalent;
    // zero (including Deriv's existing no-volume convention) is distinct.
    return [b.t,b.o,b.h,b.l,b.c,b.v??null,true,provider];
  });
  const window={from:tuples[0][0],to:tuples.at(-1)[0]+step,count:tuples.length};
  const sha256=crypto.createHash('sha256').update(JSON.stringify([VERSION,[scope.symbol,scope.provider,scope.timeframe],
    [window.from,window.to,window.count],tuples])).digest('hex');
  // The enclosing market response / archive key supplies context when a row
  // has no source marker. This is not independent authentication of a feed.
  const providerEvidence={explicitRows,scopedRows:tuples.length-explicitRows,authenticityProven:false};
  return {proof:{version:VERSION,status:'available',scope,window,sha256,providerEvidence},tuples};
}
function fingerprint(rows,scope){
  try{return canonical(rows,scope).proof;}
  catch(e){return {version:VERSION,status:'unavailable',reason:e.message};}
}
// An exact value-by-value comparison. No automatically selected intersection:
// unequal timestamps or boundaries cannot count as verified parity.
function compare(left,right,scope){
  const a=fingerprint(left,scope),b=fingerprint(right,scope);
  if(a.status!=='available'||b.status!=='available')return {status:'unavailable',left:a,right:b,reason:'Une série comparable et clôturée est indisponible'};
  const x=canonical(left,scope).tuples,y=canonical(right,scope).tuples;
  if(x.length!==y.length||x.some((r,i)=>r[0]!==y[i]?.[0]))
    return {status:'different_window',left:a,right:b,reason:'Les deux séries ne couvrent pas exactement les mêmes ouvertures'};
  const firstDifference=x.findIndex((r,i)=>r.some((v,k)=>v!==y[i][k]));
  if(firstDifference!==-1)return {status:'different_values',left:a,right:b,
    firstDifference:{t:x[firstDifference][0],fields:FIELDS.filter((_,k)=>x[firstDifference][k]!==y[firstDifference][k])}};
  return {status:'identical',left:a,right:b,reason:'Valeurs OHLCV identiques sur la même fenêtre ; ni provenance indépendamment authentifiée, ni qualification.'};
}
// Use the entire requested reference window (not merely the intersection).
// Read at most one extra row to detect interior additions; filtering the extra
// prefix prevents an out-of-window preceding candle from becoming a mismatch.
async function compareArchiveWindow(rows,scope,repo){
  const left=fingerprint(rows,scope);
  if(left.status!=='available'||typeof repo?.read!=='function')
    return {status:'unavailable',left,reason:'Archive PostgreSQL ou référence clôturée indisponible'};
  try{
    const {from,to,count}=left.window;
    const step=TF_MS[scope.tf];
    const archive=await repo.read(scope.symbol,scope.tf,scope.provider,{limite:Math.min(50000,count+1),jusqua:to-step});
    const exact=archive.filter(b=>b.t>=from&&b.t<to);
    // No archive mutation or historical backfill in this diagnostic.
    return compare(rows,exact,scope);
  }catch{return {status:'unavailable',left,reason:'Relecture exacte PostgreSQL non confirmée'};}
}
module.exports={VERSION,fingerprint,compare,compareArchiveWindow};
