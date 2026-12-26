'use strict';
const DB=require('../core/db'),Market=require('../sources/market'),Archive=require('../data-engine/provider-candles');
const History=require('../sources/historique'),Weekly=require('../strategy-engine/weekly-research'),Derived=require('../strategy-engine/weekly-deriv-research');
function registerWeeklyResearchRoutes(app,{requireAuth,market=Market,archiveFor=()=>DB.isPg()?Archive.repository():null,history=History,clock=Date.now,calendarReader=require('../sources/weekly-deriv-calendar').fetchDays}={}){
 if(typeof requireAuth!=='function')throw Error('Authentification requise pour les données W1.');
 const derived=Derived.createService({market,history,clock,calendarReader});
 const noStore=res=>res.set?.('Cache-Control','no-store');
 const count=(x,provider)=>typeof x==='string'&&/^\d+$/.test(x)?Number(x):x??(provider==='deriv'?1:300);
 function fail(res,e){const code=[400,422,429,503].includes(e?.code)?e.code:503;return res.status(code).json({success:false,error:String(e.message||e).slice(0,300),engineSupported:false,publicationAutorisee:false});}
 app.get('/api/market/weekly/candles',requireAuth,async(req,res)=>{
  noStore(res);try{
   const q=req.query||{};
   if(Object.keys(q).some(k=>!['symbol','provider','count','source','closedOnly'].includes(k))||q.closedOnly!==undefined&&!['0','1'].includes(q.closedOnly))
    throw Object.assign(Error('Périmètre W1 invalide.'),{code:400});
   const input={symbol:q.symbol,provider:q.provider,count:count(q.count,q.provider),source:q.source||'live',closedOnly:q.closedOnly==='1'};
   if(input.provider==='deriv'){Derived.scope(input,market);return res.json(await derived.request(input,{repo:input.source==='archive'?archiveFor():null}));}
   Weekly.scope(input,market);return res.json(await Weekly.read(input,{market,repo:input.source==='archive'?archiveFor():null,clock}));
  }catch(e){return fail(res,e);}
 });
 app.post('/api/market/weekly/archive/sync',requireAuth,async(req,res)=>{
  noStore(res);try{
   const b=req.body||{};
   if(Object.keys(b).some(k=>!['symbol','provider','count'].includes(k)))throw Object.assign(Error('La synchronisation W1 ne peut ni qualifier ni publier.'),{code:400});
   const input={symbol:b.symbol,provider:b.provider,count:count(b.count,b.provider)};
   if(input.provider==='deriv'){Derived.scope(input,market);return res.json(await derived.request(input,{repo:archiveFor(),sync:true}));}
   Weekly.scope(input,market);return res.json(await Weekly.sync(input,{market,repo:archiveFor(),history,clock}));
  }catch(e){return fail(res,e);}
 });
}
module.exports={registerWeeklyResearchRoutes};
