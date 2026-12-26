'use strict';
// Official dated monthly list, prospectively observed only. A publication
// date or Last Modified label is never proof of earlier availability.
const crypto=require('node:crypto'),BLS=require('./bls-schedule');
const MONTHS=['January','February','March','April','May','June','July','August','September','October','November','December'];
const DAYS=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const VERSION='bls-monthly-observed-v1',MAX_ROWS=128;
const sourceError=(code,message)=>Object.assign(Error(message),{code});
const invalid=()=>sourceError('BLS_MONTHLY_FORMAT','Liste mensuelle BLS non vérifiée.');
const strip=s=>s.replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;/gi,' ').replace(/&amp;/gi,'&').replace(/\s+/g,' ').trim();
const monthFmt=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit'});
function validMonth(month){return typeof month==='string'&&/^20\d{2}-(?:0[1-9]|1[0-2])$/.test(month);}
function allowedMonth(month,now){
 if(!validMonth(month)||!Number.isSafeInteger(now))return false;
 const d=Object.fromEntries(monthFmt.formatToParts(now).map(x=>[x.type,x.value]));
 const next=new Date(Date.UTC(+d.year,+d.month,1)).toISOString().slice(0,7);
 return month===d.year+'-'+d.month||month===next;
}
function adapter(month){
 if(!validMonth(month))throw invalid();
 const [year,m]=month.split('-').map(Number),name=MONTHS[m-1],source='bls-monthly:'+month;
 const url='https://www.bls.gov/schedule/'+year+'/'+String(m).padStart(2,'0')+'_sched_list.htm';
 function parseSnapshot(body,observedAt){
  if(typeof body!=='string'||Buffer.byteLength(body)>BLS.MAX_BYTES||!allowedMonth(month,observedAt))throw invalid();
  const titles=[...body.matchAll(/<title>\s*([^<]+)\s*<\/title>/gi)];
  if(titles.length!==1||strip(titles[0][1])!=='Schedule of Selected Releases for '+name+' '+year)throw invalid();
  const tables=[...body.matchAll(/<table\s+class=["']release-list["']\s*>([\s\S]*?)<\/table>/gi)];
  if(tables.length!==1||!/NOTE:\s*All times on calendar are Eastern Time\./i.test(body))throw invalid();
  const rows=[...tables[0][1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)];
  if(rows.length<2||rows.length>MAX_ROWS+1)throw invalid();
  const heads=[...rows[0][1].matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)].map(x=>strip(x[1]));
  if(heads.join('|')!=='Date|Time|Release')throw invalid();
  const events=[],sourceDates=[],seen=new Set();
  const family={'Consumer Price Index':'CPI','Producer Price Index':'PPI','Employment Situation':'EMPLOYMENT_SITUATION'};
  for(const row of rows.slice(1)){
   const cells=[...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(x=>x[1]);
   if(cells.length!==3)throw invalid();
   const date=/^(\w+), (\w+) (\d{2}), (\d{4})$/.exec(strip(cells[0]));
   const title=/<strong>([\s\S]*?)<\/strong>/i.exec(cells[2]);
   if(!date||date[2]!==name||+date[4]!==year||!title)throw invalid();
   const day=+date[3],d=new Date(Date.UTC(year,m-1,day));
   if(d.getUTCMonth()!==m-1||DAYS[d.getUTCDay()]!==date[1])throw invalid();
   const label=strip(title[1]),kind=Object.hasOwn(family,label)?family[label]:null;
   if(!kind)continue;
   const period=/^for ([A-Za-z]+ \d{4})$/.exec(strip(cells[2].replace(title[0],'')));
   // No status field exists in this source: missing dates, cancellations,
   // additions and non-standard release labels cannot be inferred.
   const time=/^(0[1-9]|1[0-2]):([0-5]\d) (AM|PM)$/.exec(strip(cells[1]));
   if(!period||!time||!MONTHS.includes(period[1].split(' ')[0]))throw invalid();
   const id=source+':'+kind+':'+period[1];
   if(seen.has(id))throw invalid();seen.add(id);
   const hh=String(+time[1]%12+(time[3]==='PM'?12:0)).padStart(2,'0');
   const scheduled=BLS.instant(month.replace('-','')+date[3]+'T'+hh+time[2]+'00',';TZID=America/New_York',false);
   sourceDates.push(scheduled);
   if(scheduled<observedAt-BLS.POLICY.postMinutes*60000||scheduled>observedAt+BLS.HORIZON)continue;
   events.push({id,title:label,family:kind,referencePeriod:period[1],currency:'USD',status:'scheduled',scheduledAt:new Date(scheduled).toISOString(),sequence:null,impact:'high',affects_gold:true,source:url,knownAt:new Date(observedAt).toISOString()});
  }
  events.sort((a,b)=>a.scheduledAt.localeCompare(b.scheduledAt)||a.id.localeCompare(b.id));
  const bounds=sourceDates.length?{first:new Date(Math.min(...sourceDates)).toISOString(),last:new Date(Math.max(...sourceDates)).toISOString()}:null;
  return {version:VERSION,source,sourceUrl:url,month,sourceScope:'monthly_selected_releases',observedAt,
   bodySha256:crypto.createHash('sha256').update(Buffer.from(body,'utf8')).digest('hex'),bodyBytes:Buffer.byteLength(body),
   selectedFamilies:[...BLS.FAMILIES],selectionWindow:{from:observedAt-BLS.POLICY.postMinutes*60000,to:observedAt+BLS.HORIZON},
   sourceEventCount:rows.length-1,sourceSelectedEventCount:seen.size,sourceSelectedEventBounds:bounds,
   observedEventBounds:events.length?{first:events[0].scheduledAt,last:events.at(-1).scheduledAt}:null,
   selectionStatus:events.length?'observation_partielle':'aucun_evenement_prospectif_confirme_dans_la_liste',
   eventCount:events.length,events,policy:BLS.POLICY,calendarComplete:false,body};
 }
 async function observe({fetcher=globalThis.fetch,clock=Date.now}={}){
  if(!allowedMonth(month,clock()))throw invalid();
  let response;
  try{response=await fetcher(url,{redirect:'error',signal:AbortSignal.timeout(8000),headers:{Accept:'text/html','Cache-Control':'no-cache'}});}
  catch(e){throw sourceError(e?.name==='TimeoutError'||e?.name==='AbortError'?'BLS_MONTHLY_TIMEOUT':'BLS_MONTHLY_NETWORK','Liste mensuelle BLS indisponible.');}
  if(!response?.ok||(response.url&&response.url!==url))throw sourceError('BLS_MONTHLY_RESPONSE','Réponse officielle mensuelle BLS non conforme.');
  let body;
  try{body=await BLS.boundedBody(response);}catch(e){
   if(e?.name==='TimeoutError'||e?.name==='AbortError')throw sourceError('BLS_MONTHLY_TIMEOUT','Liste mensuelle BLS indisponible.');
   throw invalid();
  }
  return parseSnapshot(body,clock());
 }
 return {SOURCE:source,URL:url,parseSnapshot,observe,publicSnapshot:BLS.publicSnapshot};
}
function compare(monthly,ics,asOf){
 const common={calendarComplete:false,qualification:false,publication:false,ordres:false};
 if(!monthly||!ics||monthly.conflict||ics.conflict||monthly.observedAt>asOf||ics.observedAt>asOf||
  asOf-monthly.observedAt>=86400000||asOf-ics.observedAt>=86400000)return {...common,status:'comparaison_indisponible'};
 const result=monthly.events.map(e=>{
  const timestamp=Date.parse(e.scheduledAt);
  const comparable=timestamp>=ics.selectionWindow.from&&timestamp<=ics.selectionWindow.to;
  const sameFamily=ics.events.filter(x=>x.family===e.family&&x.scheduledAt&&x.scheduledAt.slice(0,7)===monthly.month);
  const sameTime=sameFamily.filter(x=>x.scheduledAt===e.scheduledAt);
  const status=!comparable?'hors_fenetre_ics':sameTime.length===1&&sameFamily.length===1?
   (sameTime[0].status==='cancelled'?'annulation_ics_non_corroboree':'horaire_identique'):
   sameFamily.length===0?'absent_ics_non_annule':sameFamily.length===1?'horaire_divergent_non_corrobore':'correspondance_ambiguë';
  return {monthlyId:e.id,family:e.family,scheduledAt:e.scheduledAt,status,icsCandidates:sameFamily.map(x=>({id:x.id,scheduledAt:x.scheduledAt,status:x.status}))};
 });
 const monthlyFamilies=new Set(monthly.events.map(e=>e.family));
 const icsOnly=ics.events.filter(e=>e.scheduledAt?.slice(0,7)===monthly.month&&!monthlyFamilies.has(e.family)).map(e=>({id:e.id,scheduledAt:e.scheduledAt,status:'absent_liste_non_annule'}));
 return {...common,status:'comparaison_partielle',monthlySha256:monthly.bodySha256,icsSha256:ics.bodySha256,monthlyObservedAt:monthly.observedAt,icsObservedAt:ics.observedAt,result,icsOnly,
 reason:'Comparaison par famille et horaire, non identité officielle. Divergence ou absence ne vaut ni annulation ni autorisation.'};
}
module.exports={adapter,allowedMonth,compare,VERSION};
