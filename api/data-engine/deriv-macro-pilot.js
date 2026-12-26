'use strict';
const { evaluateHistoricalMacro } = require('../market-intelligence/historical-macro');

const RELEASE = Object.freeze({
 id:'bls-ppi-2026-11', title:'PPI américain · novembre 2026', currency:'USD',
 // The official calendar was last modified Dec 7. The cutoff deliberately
 // follows that date and is not presented as a publication timestamp.
 knownAt:'2026-12-09T00:00:00.000Z', scheduledAt:'2026-12-15T13:30:00.000Z',
 status:'scheduled', impact:'high', affects_gold:true,
 source:'https://www.bls.gov/schedule/2026/12_sched_list.htm'
});
const POLICY = Object.freeze({preMinutes:30,postMinutes:15});
const WINDOW = Date.parse(RELEASE.scheduledAt);

function audit({start,end,step,provider,symbol}, candles, days, hash) {
 if (start>WINDOW+POLICY.postMinutes*60000 || end<WINDOW-POLICY.preMinutes*60000) return null;
 const verified = new Map(days.filter(day=>day.etat==='archive').map(day=>[day.date,day]));
 const restrictedAt=[];
 let evaluated=0, excluded=0;
 for(const bar of candles){
  const decisionMs=bar.t+step;
  const date=new Date(bar.t).toISOString().slice(0,10);
  const session=verified.get(date);
  // Session proof for the whole candle, not merely for an overlapping slot.
  if(!session?.windows.some(w=>bar.t>=w.from&&decisionMs<=w.to)){excluded++;continue;}
  evaluated++;
  if(decisionMs<WINDOW-POLICY.preMinutes*60000||decisionMs>WINDOW+POLICY.postMinutes*60000)continue;
  const decisionAt=new Date(decisionMs).toISOString();
  const decision=evaluateHistoricalMacro({provider,instrument:symbol,decisionAt,
   ...POLICY,revisions:[RELEASE]});
  if(decision.state==='restricted')restrictedAt.push(decisionAt);
 }
 return {mode:'source_officielle_partielle',calendarComplete:false,researchOnly:true,evidenceBasis:'reconstitution_documentaire_non_observee_point_in_time',
  event:{...RELEASE,releaseSource:'https://www.bls.gov/news.release/archives/ppi_12152026.htm'},
  policy:POLICY, eventSha256:hash({event:RELEASE,policy:POLICY}),
  evaluated,excluded,restrictedAt,unknown:evaluated-restrictedAt.length};
}
module.exports={audit};
