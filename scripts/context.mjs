import {evidence,load} from './reliability.mjs';

function instant(s) {
  if(typeof s!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(s)||
     !Number.isFinite(Date.parse(s))||new Date(s.slice(0,10)+'T00:00:00Z').toISOString().slice(0,10)!==s.slice(0,10)) throw Error('Invalid time; supply ISO 8601 with a timezone');
  return new Date(s).toISOString();
}
export function attributes(raw){
  const result={};
  for(const k of ['revision','scope']) if(raw[k]!==undefined) {
    if(typeof raw[k]!=='string'||!raw[k].trim()||raw[k].length>160) throw Error('Invalid '+k);
    result[k]=raw[k].trim();
  }
  if(raw.occurredAt!==undefined)result.occurredAt=instant(raw.occurredAt);
  return result;
}
export function filterCards(cards,opts,warnings) {
  const limit=opts['as-of']===undefined?null:instant(opts['as-of']);
  return cards.filter(c=>{
    try {
      const meta=attributes(c);
      if(opts.scope!==undefined&&opts.scope!==meta.scope)return false;
      if(!limit)return true;
      return (meta.occurredAt??instant(c.createdAt))<=limit;
    } catch(e){warnings.push({card:c.id,error:e.message});return false;}
  });
}
export function contextCommand(cmd,root,opts) {
  const warnings=[],cards=filterCards(load(root,'cues',warnings),opts,warnings);
  const card=cards.find(c=>c.id===opts.card);
  if(!card)throw Error('Unknown --card');
  if(cmd==='passage'){
    const budget=Number(opts.budget??1200);
    if(!Number.isInteger(budget)||budget<100||budget>16000)throw Error('budget must be 100..16000');
    const ev=evidence(root,card.source);
    if(ev.sha256!==card.source.sha256||!ev.text.includes(card.quote))throw Error('Evidence changed, run cue-verify');
    const start=Math.max(0,Math.min(ev.text.indexOf(card.quote)-80,ev.text.length-budget));
    const text=ev.text.slice(start,start+budget).replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g,'');
    return {id:card.id,source:card.source,text,truncated:text.length!==ev.text.length,warningCount:warnings.length};
  }
  const limit=Number(opts.limit??5);
  if(!Number.isInteger(limit)||limit<1||limit>30)throw Error('limit must be 1..30');
  const sorted=cards.filter(c=>c.scope===card.scope).sort((a,b)=>Date.parse(a.occurredAt??a.createdAt)-Date.parse(b.occurredAt??b.createdAt)||a.id.localeCompare(b.id));
  const i=sorted.indexOf(card),start=Math.max(0,Math.min(i-Math.floor(limit/2),sorted.length-limit));
  const events=sorted.slice(start,start+limit).map(c=>{
    let sourceState='unavailable';
    try {const ev=evidence(root,c.source);sourceState=ev.sha256===c.source.sha256&&ev.text.includes(c.quote)?'unchanged':'changed';}catch{}
    return {id:c.id,title:c.title,time:c.occurredAt??c.createdAt,timeBasis:c.occurredAt?'event':'recorded',status:c.status,revision:c.revision,sourceState,supersedes:c.supersedes};
  });
  return {anchor:card.id,scope:card.scope,events,more:sorted.length>events.length,warningCount:warnings.length};
}
