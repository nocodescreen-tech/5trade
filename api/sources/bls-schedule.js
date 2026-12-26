'use strict';
// Bounded observer for the official BLS calendar, not a complete economic
// calendar. Source: https://www.bls.gov/help/hlpical.htm (Eastern Time).
const crypto=require('node:crypto');
const URL='https://www.bls.gov/schedule/news_release/bls.ics';
const SOURCE='bls-ics';
const VERSION='bls-observed-schedule-v1';
const DAY=86400000,MAX_BYTES=524288,MAX_EVENT_COUNT=2000,MAX_SELECTED_EVENTS=64,HORIZON=31*DAY;
const FAMILIES=Object.freeze(['CPI','PPI','EMPLOYMENT_SITUATION']);
const POLICY=Object.freeze({preMinutes:30,postMinutes:15,impactClassification:'local_research_policy_high_selected_families'});
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const invalid=()=>Error('Calendrier officiel BLS incomplet ou ambigu.');
const textValue=x=>x.replace(/\\([nN,;\\])/g,(_,c)=>/[nN]/.test(c)?'\n':c);
const FAMILY_BY_TITLE=Object.freeze({'consumer price index':'CPI','producer price index':'PPI','employment situation':'EMPLOYMENT_SITUATION'});
const family=title=>Object.hasOwn(FAMILY_BY_TITLE,title.toLowerCase())?FAMILY_BY_TITLE[title.toLowerCase()]:null;
const formatters=new Map(['UTC','America/New_York'].map(zone=>[zone,new Intl.DateTimeFormat('en-US',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'})]));
function tuple(ms,zone){
 const parts=formatters.get(zone).formatToParts(ms);
 const d=Object.fromEntries(parts.map(x=>[x.type,x.value]));
 return [d.year,d.month,d.day,d.hour,d.minute,d.second].join('');
}
function instant(value,params,legacyEastern){
 const m=/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/.exec(value||'');
 if(!m||!/^((;VALUE=DATE-TIME)?(;TZID=(?:US-Eastern|America\/New_York|US\/Eastern))?|;TZID=(?:US-Eastern|America\/New_York|US\/Eastern);VALUE=DATE-TIME)$/.test(params))throw invalid();
 const digits=m.slice(1,7).join(''),utc=Date.UTC(+m[1],+m[2]-1,+m[3],+m[4],+m[5],+m[6]);
 if(tuple(utc,'UTC')!==digits)throw invalid();
 const zone=/;TZID=([^;]+)/.exec(params)?.[1];
 if(m[7]){
  if(zone)throw invalid();return utc;
 }
 if(!zone||zone==='US-Eastern'&&!legacyEastern)throw invalid();
 // The BLS legacy US-Eastern alias is accepted only with its observed
 // explicit EST/EDT VTIMEZONE definition. Compare actual calendar fields
 // in America/New_York to reject missing/ambiguous DST transition times.
 const matches=[utc+4*3600000,utc+5*3600000].filter(t=>tuple(t,'America/New_York')===digits);
 if(matches.length!==1)throw invalid();
 return matches[0];
}
function easternDefinition(lines){
 const start=lines.indexOf('BEGIN:VTIMEZONE'),end=lines.indexOf('END:VTIMEZONE',start+1);
 if(start<0||end<=start)return false;
 const zone=lines.slice(start+1,end);
 if(zone.filter(x=>x==='TZID:US-Eastern').length!==1)return false;
 const check=(name,entries)=>{
  const a=zone.indexOf('BEGIN:'+name),b=zone.indexOf('END:'+name,a+1);
  return a>=0&&b>a&&entries.every(e=>zone.slice(a+1,b).filter(x=>x===e).length===1);
 };
 return check('DAYLIGHT',['TZOFFSETFROM:-0500','TZOFFSETTO:-0400','RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU'])&&
  check('STANDARD',['TZOFFSETFROM:-0400','TZOFFSETTO:-0500','RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU']);
}
function parseSnapshot(body,observedAt){
 if(typeof body!=='string'||Buffer.byteLength(body)>MAX_BYTES||Buffer.byteLength(body)===0||
    !Number.isSafeInteger(observedAt)||observedAt<0)throw invalid();
 const unfolded=body.replace(/\r?\n[ \t]/g,'');
 if(/\r(?!\n)/.test(unfolded)||unfolded.includes('\0'))throw invalid();
 const lines=unfolded.split(/\r?\n/).filter(x=>x.length);
 if(lines[0]!=='BEGIN:VCALENDAR'||lines.at(-1)!=='END:VCALENDAR'||
    lines.filter(x=>x==='BEGIN:VCALENDAR').length!==1||lines.filter(x=>x==='END:VCALENDAR').length!==1||
    lines.filter(x=>x==='PRODID:-//Department of Labor//Bureau of Labor Statistics//EN').length!==1||
    lines.filter(x=>x==='VERSION:2.0').length!==1)throw invalid();
 const legacyEastern=easternDefinition(lines),events=[],seen=new Set(),sourceDates=[];
 let current=null,total=0;
 const parseEvent=props=>{
  const summary=props.get('SUMMARY');
  if(!summary||summary.params)throw invalid();
  const title=textValue(summary.value).trim(),kind=family(title);
  if(!kind)return;
  if(title.length>240||['RRULE','RDATE','EXDATE','RECURRENCE-ID'].some(x=>props.has(x)))throw invalid();
  const uid=props.get('UID'),date=props.get('DTSTART'),status=props.get('STATUS'),sequence=props.get('SEQUENCE');
  if(!uid||uid.params||!/^[A-Za-z0-9._@-]{1,200}$/.test(uid.value)||seen.has(uid.value)||
     status?.params||status&&!['CONFIRMED','TENTATIVE','CANCELLED'].includes(status.value)||
     sequence&&(sequence.params||!/^\d{1,9}$/.test(sequence.value)))throw invalid();
  seen.add(uid.value);
  const cancelled=status?.value==='CANCELLED';
  const scheduledMs=date?instant(date.value,date.params,legacyEastern):null;
  if(!cancelled&&!Number.isSafeInteger(scheduledMs))throw invalid();
  if(scheduledMs!==null)sourceDates.push(scheduledMs);
  // A selected snapshot is limited to 31 prospective days (plus the
  // existing post-event restriction window). Older schedule entries in the
  // feed are retained in the raw evidence but never backdated.
  if(scheduledMs!==null&&(scheduledMs<observedAt-POLICY.postMinutes*60000||scheduledMs>observedAt+HORIZON))return;
  if(events.length>=MAX_SELECTED_EVENTS)throw invalid();
  events.push({id:SOURCE+':'+uid.value,title,family:kind,currency:'USD',status:cancelled?'cancelled':'scheduled',
    scheduledAt:scheduledMs===null?null:new Date(scheduledMs).toISOString(),sequence:sequence?Number(sequence.value):null,
    impact:'high',affects_gold:true,source:URL,knownAt:new Date(observedAt).toISOString()});
 };
 for(const line of lines){
  if(line==='BEGIN:VEVENT'){if(current||++total>MAX_EVENT_COUNT)throw invalid();current=new Map();continue;}
  if(line==='END:VEVENT'){if(!current)throw invalid();parseEvent(current);current=null;continue;}
  if(!current)continue;
  const m=/^([A-Z0-9-]+)(;[^:]*)?:(.*)$/.exec(line);
  if(!m)throw invalid();
  if(!['SUMMARY','UID','DTSTART','STATUS','SEQUENCE','RRULE','RDATE','EXDATE','RECURRENCE-ID'].includes(m[1]))continue;
  if(current.has(m[1]))throw invalid();
  current.set(m[1],{params:m[2]||'',value:m[3]});
 }
 if(current||total===0||!seen.size)throw invalid();
 events.sort((a,b)=>String(a.scheduledAt).localeCompare(String(b.scheduledAt))||a.id.localeCompare(b.id));
 const dates=events.filter(e=>e.scheduledAt!==null).map(e=>e.scheduledAt);
 return {version:VERSION,source:SOURCE,sourceUrl:URL,observedAt,bodySha256:hash(Buffer.from(body,'utf8')),
  bodyBytes:Buffer.byteLength(body),selectedFamilies:[...FAMILIES],selectionWindow:{from:observedAt-POLICY.postMinutes*60000,to:observedAt+HORIZON},
  observedEventBounds:dates.length?{first:dates[0],last:dates.at(-1)}:null,
  sourceEventCount:total,sourceSelectedEventCount:seen.size,
  sourceSelectedEventBounds:sourceDates.length?{first:new Date(Math.min(...sourceDates)).toISOString(),last:new Date(Math.max(...sourceDates)).toISOString()}:null,
  selectionStatus:events.some(e=>e.status==='scheduled')?'observation_partielle':'aucun_evenement_prospectif_confirme_dans_le_flux',
  eventCount:events.length,events,policy:POLICY,calendarComplete:false,body};
}
async function boundedBody(response){
 const advertised=Number(response.headers?.get('content-length'));
 if(Number.isFinite(advertised)&&advertised>MAX_BYTES)throw invalid();
 if(!response.body?.getReader)throw invalid();
 const reader=response.body.getReader(),chunks=[];let count=0;
 try{
  while(true){
   const {done,value}=await reader.read();if(done)break;
   if(!(value instanceof Uint8Array)||(count+=value.byteLength)>MAX_BYTES)throw invalid();
   chunks.push(Buffer.from(value));
  }
 }finally{try{await reader.cancel();}catch{}}
 const bytes=Buffer.concat(chunks);
 // Preserve exact UTF-8 bytes including a potential BOM; malformed text
 // is never accepted as a calendar.
 return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
}
async function observe({fetcher=globalThis.fetch,clock=Date.now}={}){
 const response=await fetcher(URL,{redirect:'error',signal:AbortSignal.timeout(8000),headers:{Accept:'text/calendar','Cache-Control':'no-cache'}});
 if(!response?.ok||(response.url&&response.url!==URL))throw Error('Source officielle BLS indisponible.');
 const body=await boundedBody(response),observedAt=clock();
 return parseSnapshot(body,observedAt);
}
function publicSnapshot(snapshot){
 const {body,...proof}=snapshot;return proof;
}
module.exports={URL,SOURCE,VERSION,FAMILIES,POLICY,MAX_BYTES,MAX_EVENT_COUNT,HORIZON,parseSnapshot,observe,publicSnapshot,instant,boundedBody};
