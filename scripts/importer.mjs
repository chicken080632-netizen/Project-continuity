// Local visible text only. Each committed archive is also an immutable checkpoint.
import {attributes} from './context.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {local} from './reliability.mjs';

const prefix='chat-v32-', folder='.project-memory/archive';
const archiveId=n=>prefix+String(n).padStart(10,'0');
const hash=data=>createHash('sha256').update(data).digest('hex');
const digest=data=>hash(JSON.stringify(data));
const limit=16*1024*1024;
function check(ok,msg){if(!ok)throw Error(msg);}
function read(file,max=limit){
  const stat=fs.lstatSync(file);
  check(stat.isFile() && stat.size<=max,'Expected a regular, unlinked file within size limit');
  const data=fs.readFileSync(file);
  check(data.length<=max,'File exceeds size limit');
  return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(data);
}
function clean(str){
  check(typeof str==='string' && str.trim() && !str.includes('\0') &&
    Buffer.from(str).toString()===str,'Invalid or empty visible text');
  check(!/-----BEGIN [A-Z ]*PRIVATE KEY-----|\bBearer\s+\S{8,}|\bsk-[\w-]{16,}|\b(?:password|api[_-]?key|access[_-]?token)\s*[:=]\s*\S/i.test(str),
    'Possible credential. Redact the selected export before import.');
  return str;
}
function token(value){
  const str=clean(Number.isSafeInteger(value)?String(value):value);
  check(str.length<=200 && !/[\x00-\x1f]/.test(str) && str===str.trim(),'Invalid identifier or gap');
  return str;
}
function shape(obj,fields){
  check(obj && typeof obj==='object' && !Array.isArray(obj) &&
    Object.keys(obj).every(key=>fields.includes(key)),'Unsupported fields. Supply only visible message data.');
}
function parseExport(opts){
  check(typeof opts.input==='string' && opts.input.trim(),'Missing --input');
  const file=path.resolve(opts.input);
  check(!/^[\\/]{2}/.test(file),'Network paths refused');
  local(path.parse(file).root,path.relative(path.parse(file).root,file));
  const raw=read(file,32*1024*1024).replace(/^\uFEFF/,'');
  let data;
  try{
    data=/\.jsonl$/i.test(file)?raw.split(/\r?\n/).filter(x=>x.trim()).map(x=>JSON.parse(x)):JSON.parse(raw);
  }catch{throw Error('Invalid JSON or JSONL. Use .jsonl for one message per line.');}
  let session=opts.session===undefined?undefined:token(opts.session);
  if(data?.messages!==undefined){
    shape(data,['messages','sessionId']);
    if(data.sessionId!==undefined){
      const id=token(data.sessionId);
      check(!session || session===id,'Session mismatch');
      session=id;
    }
    data=data.messages;
  }else if(!Array.isArray(data))data=[data];
  check(Array.isArray(data)&&data.length>0,'No messages');
  return data.map(row=>{
    shape(row,['sessionId','messageId','id','role','content','text','seq','timestamp']);
    check(!(Object.hasOwn(row,'messageId')&&Object.hasOwn(row,'id')) &&
      !(Object.hasOwn(row,'content')&&Object.hasOwn(row,'text')),'Ambiguous message fields');
    const {role,seq}=row;
    const sessionId=row.sessionId===undefined?session:token(row.sessionId);
    check(sessionId && (!session || session===sessionId),'Missing or mismatched sessionId. Check --session');
    check(['user','assistant'].includes(role),'Only visible user and assistant text accepted');
    check(seq===undefined || (Number.isSafeInteger(seq)&&seq>0),'seq must be a positive safe integer');
    const text=clean(row.text??row.content);
    check(!text.startsWith('\uFEFF') && !/\r(?!\n)/.test(text),'Use LF or CRLF and no message BOM');
    check(text.split(/\r?\n/).every(l=>l.length<=16000),'Split lines longer than 16000 characters before import');
    const id=Object.hasOwn(row,'messageId')?row.messageId:row.id;
    return {sessionId,messageId:id===undefined?null:token(id),seq:seq??null,role,text,...attributes({occurredAt:row.timestamp})};
  });
}
function register(state,entry,history=false){
  const {sessionId,messageId,seq,fingerprint,role}=entry;
  if(!state.has(sessionId)) state.set(sessionId,{messages:new Map(),seqs:new Map(),notes:[],revisions:0,weak:0});
  const s=state.get(sessionId);
  const key=messageId!==null?'id:'+messageId:seq!==null?'seq:'+seq:'hash:'+fingerprint;
  const prev=s.messages.get(key);
  if(seq!==null){
    check(!s.seqs.has(seq)||s.seqs.get(seq)===key,'Conflicting identities for one sequence number');
    s.seqs.set(seq,key);
  }
  check(!prev || (prev.seq===seq && prev.role===role),'Changed sequence or role for existing message');
  if(prev?.seen.has(fingerprint)){
    check(!history,'Duplicate checkpoint entry');
    return false;
  }
  if(history)check(entry.revision===(prev?.seen.size??0)+1,'Invalid revision chain');
  entry.revision=(prev?.seen.size??0)+1;
  if(prev){
    s.revisions++;
    prev.seen.add(fingerprint);
  }else{
    if(messageId===null&&seq===null)s.weak++;
    s.messages.set(key,{seq,role,seen:new Set([fingerprint])});
  }
  return true;
}
function summary(state,session){
  const result=[];
  for(const [sessionId,s] of state){
    if(session!==undefined&&sessionId!==session)continue;
    let lastSeq=0;
    const gaps=[];
    for(const seq of [...s.seqs.keys()].sort((a,b)=>a-b)){
      if(seq>lastSeq+1)gaps.push({from:lastSeq+1,to:seq-1});
      lastSeq=seq;
    }
    result.push({sessionId,messages:s.messages.size,revisions:s.revisions,
      lastSeq:lastSeq||null,contiguousThrough:gaps.length?gaps[0].from-1:lastSeq,
      gaps,unsequenced:s.messages.size-s.seqs.size,fingerprintOnly:s.weak,notes:s.notes});
  }
  return result;
}
function restore(root,dir,state,opts){
  const names=fs.existsSync(dir)?fs.readdirSync(dir).filter(n=>n.startsWith(prefix)).sort():[];
  const sources=[];
  for(const [i,id] of names.entries()){
    check(id===archiveId(i+1),'Missing or unexpected import checkpoint');
    const file=name=>local(root,folder+'/'+id+'/'+name);
    const metadata=read(file('record.json'));
    let parsed;
    try{parsed=JSON.parse(metadata);}catch{throw Error('Invalid import checkpoint metadata: '+id);}
    const {checksum,...record}=parsed;
    const payload=read(file('payload'));
    check(digest(record)===checksum && record.schema==='project-continuity/archive/1' &&
      record.id===id && record.kind==='transcript' && record.bytes===Buffer.byteLength(payload)
      && record.sha256===hash(payload) && record.entries?.length,'Import checkpoint integrity failure');
    const lines=payload.split('\n');
    let line=1;
    for(const entry of record.entries){
      const {startLine,endLine,path:rel}=entry.source;
      check(rel===folder+'/'+id+'/payload' && startLine===line && endLine>=line &&
        endLine<=lines.length && digest([entry.role,lines.slice(line-1,endLine).join('\n')])===entry.fingerprint,
        'Invalid import locator or fingerprint');
      register(state,entry,true);
      line=endLine+1;
      if(opts.details && (opts.session===undefined||entry.sessionId===opts.session))sources.push(entry);
    }
    check(line===lines.length+1,'Incomplete locator table');
    if(record.gap)state.get(record.entries[0].sessionId).notes.push({id,gap:record.gap});
  }
  return {batches:names.length,sources};
}
function commit(root,dir,id,payload,record){
  const dest=local(root,folder+'/'+id);
  const stage=local(root,'.project-memory/.import-'+randomUUID());
  fs.mkdirSync(dir,{recursive:true});
  fs.mkdirSync(stage,{mode:0o700});
  const written=[];
  try{
    for(const [name,data] of [['payload',payload],['record.json',record]]){
      const file=path.join(stage,name);
      const fd=fs.openSync(file,'wx',0o600);
      written.push(file);
      try{fs.writeFileSync(fd,data);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
    }
    check(!fs.existsSync(dest),'Concurrent import. Retry the same export.');
    fs.renameSync(stage,dest); // Same batch number cannot replace a non-empty committed directory.
  }catch(error){
    for(const file of written)fs.unlinkSync(file);
    fs.rmdirSync(stage);
    throw error;
  }
}
export function importer(command,root,opts,run){
  check(['import-chat','import-status'].includes(command),'Unknown import command');
  const allowed=command==='import-chat'?['input','dry-run','gap','session','project']:['details','session','project'];
  check(Object.keys(opts).every(k=>allowed.includes(k)),'Unsupported import option');
  // Guard against a missing CLI argument consuming a following --dry-run flag.
  for(const k of ['session','gap','input'])if(Object.hasOwn(opts,k))
    check(opts[k]!==undefined&&!String(opts[k]).startsWith('--'),'Missing --'+k+' value');
  if(opts.session!==undefined)opts={...opts,session:token(opts.session)};
  const memory=local(root,'.project-memory');
  check(fs.statSync(memory).isDirectory(),'Initialize memory first');
  const dir=local(root,folder),state=new Map();
  const {batches,sources}=restore(root,dir,state,opts);
  const staging=fs.readdirSync(memory).filter(n=>n.startsWith('.import-'));
  const scope='Only selected visible text. Sequence gaps exclude unknown tails and unnumbered messages.';
  if(command==='import-status')return {ok:true,batches,sessions:summary(state,opts.session),staging,scope,
    ...(opts.details?{sources}:{})};
  const rows=parseExport(opts),id=archiveId(batches+1);
  const parts=[],sessionsSeen=new Set();
  const dryRun=!!opts['dry-run'];
  let line=1,revised=0;
  for(const {text,...row} of rows){
    sessionsSeen.add(row.sessionId);
    const endLine=line+text.split('\n').length-1;
    const entry={...row,fingerprint:digest([row.role,text]),source:{path:folder+'/'+id+'/payload',startLine:line,endLine}};
    if(!register(state,entry))continue;
    if(entry.revision>1)revised++;
    parts.push(text);
    sources.push(entry);
    line=endLine+1;
  }
  const gap=opts.gap===undefined?null:token(opts.gap);
  check(!gap||sessionsSeen.size===1,'--gap applies to a single session only');
  if(sources.length){
    const payload=parts.join('\n');
    const record={schema:'project-continuity/archive/1',id,kind:'transcript',
      source:'Explicit local visible chat export',coverage:'Incremental excerpts only. See entries and import-status.',
      importedAt:new Date().toISOString(),originalName:'visible-chat.txt',
      bytes:Buffer.byteLength(payload),sha256:hash(payload),gap,entries:sources};
    const metadata=JSON.stringify({...record,checksum:digest(record)})+'\n';
    check(record.bytes<=limit && Buffer.byteLength(metadata)<=limit,'Split export into smaller batches');
    if(gap)state.get(sources[0].sessionId).notes.push({id,gap});
    if(!dryRun)commit(root,dir,id,payload,metadata);
  }
  return {ok:true,dryRun,archiveId:sources.length?id:null,committed:!!sources.length&&!dryRun,
    added:sources.length-revised,revised,skipped:rows.length-sources.length,sources,
    sessions:summary(state).filter(s=>sessionsSeen.has(s.sessionId)),staging,scope};
}
