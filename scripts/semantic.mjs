import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {load,local} from './reliability.mjs';

const schema='project-continuity/embeddinggemma/1';
const hash=data=>crypto.createHash('sha256').update(data).digest('hex');
const indexPath=root=>local(root,'.project-memory/semantic/embeddings.json');
const runtimePath=()=>process.env.PC_EMBED_RUNTIME || path.join(process.env.CODEX_HOME||path.join(os.homedir(),'.codex'),'project-continuity','runtime.json');
const worker=fileURLToPath(new URL('./embedding.py',import.meta.url));
const maxBytes=128*1024*1024;
function runtime() {
  const file=runtimePath();
  if(!path.isAbsolute(file)||!fs.existsSync(file)) throw Error('No local embedding runtime. See references/semantic.md');
  const cfg=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
  for(const key of ['python','model',...(cfg.packages?['packages']:[])]) {
    if(typeof cfg[key]!=='string'||!path.isAbsolute(cfg[key])||!fs.existsSync(cfg[key])) throw Error('Invalid runtime path: '+key);
  }
  return {python:cfg.python,model:cfg.model,packages:cfg.packages};
}
function vector(encoded) {
  if(typeof encoded!=='string'||encoded.length!==4096) throw Error('Invalid embedding length');
  const b=Buffer.from(encoded,'base64');
  if(b.length!==3072) throw Error('Invalid embedding bytes');
  const v=new Float32Array(768);
  let norm=0;
  for(let i=0;i<v.length;i++) {v[i]=b.readFloatLE(i*4);norm+=v[i]*v[i];}
  if(!Number.isFinite(norm)||Math.abs(norm-1)>0.001) throw Error('Invalid embedding norm');
  return v;
}
function infer(texts,expected) {
  const {python,model,packages}=runtime();
  const result=spawnSync(python,['-I','-B','-X','utf8',worker],{
    input:JSON.stringify({model,packages,texts,expected}),encoding:'utf8',windowsHide:true,
    maxBuffer:maxBytes,timeout:Math.min(900000,60000+texts.length*1500)
  });
  if(result.error) throw result.error;
  if(result.status!==0) throw Error('Local inference failed: '+result.stderr.trim().slice(-300));
  const out=JSON.parse(result.stdout);
  if(!/^[a-f0-9]{64}$/.test(out.fingerprint)||out.vectors?.length!==texts.length) throw Error('Invalid local embedding response');
  return out;
}
function document(card) {
  const fields=[...new Set([...card.cues,...card.aliases,...card.entities,...card.context])];
  const text='title: '+card.title+' | text: '+fields.join(' ').slice(0,600)+' '+card.summary;
  return {id:card.id,text,digest:hash(text)};
}
function readIndex(root) {
  const file=indexPath(root);
  if(!fs.existsSync(file)) return {records:new Map()};
  if(fs.statSync(file).size>maxBytes) throw Error('Semantic index exceeds 128 MiB');
  const {checksum,...content}=JSON.parse(fs.readFileSync(file,'utf8'));
  if(content.schema!==schema||hash(JSON.stringify(content))!==checksum||
     !Array.isArray(content.items)||!/^[a-f0-9]{64}$/.test(content.model)) throw Error('Invalid semantic index. Run semantic-index --rebuild');
  const records=new Map();
  for(const item of content.items) {
    if(records.has(item.id)||!/^[a-f0-9]{64}$/.test(item.digest)) throw Error('Invalid semantic entry');
    records.set(item.id,item);
  }
  return {model:content.model,records};
}
export function semanticCommand(command,root,opts) {
  const warnings=[],docs=load(root,'cues',warnings).map(document);
  const file=indexPath(root);
  const cache=opts.rebuild&&command==='semantic-index'?{records:new Map()}:readIndex(root);
  const missing=docs.filter(d=>cache.records.get(d.id)?.digest!==d.digest);
  const reused=docs.length-missing.length;
  if(command==='semantic-status') {
    let configured=true;
    try {runtime();} catch {configured=false;}
    let probe;
    if(opts.details) {
      try {probe=infer([],cache.model).fingerprint;}
      catch(e) {warnings.push({file:'semantic',error:e.message});}
    }
    return {ok:!warnings.length,configured,indexed:!!cache.model,cards:docs.length,fresh:reused,
      pending:missing.length,obsolete:cache.records.size-reused,...(probe?{model:probe}:{}),warnings};
  }
  if(warnings.length) return {ok:false,warnings,note:'Repair cue records before indexing. Existing cache unchanged.'};
  if(docs.length>30000) throw Error('Index limit is 30000 cards');
  const batch=Number(opts['batch-size']??30000);
  if(!Number.isInteger(batch)||batch<1||batch>30000) throw Error('batch-size must be 1..30000');
  const work=missing.slice(0,batch),pending=missing.length-work.length;
  if(opts['dry-run']) return {ok:true,dryRun:true,cards:docs.length,toEmbed:work.length,reused,pending};
  if(cache.model&&!work.length&&cache.records.size===reused)
    return {ok:true,unchanged:true,cards:docs.length,embedded:0,reused,pending,dimensions:768,model:cache.model};
  const result=work.length||!cache.model?infer(work.map(d=>d.text),cache.model):{fingerprint:cache.model};
  work.forEach((d,i)=>{
    const encoded=result.vectors[i];
    vector(encoded);
    cache.records.set(d.id,{id:d.id,digest:d.digest,encoded});
  });
  const content={schema,model:result.fingerprint,items:docs.filter(d=>cache.records.get(d.id)?.digest===d.digest).map(d=>cache.records.get(d.id))};
  const data=JSON.stringify({...content,checksum:hash(JSON.stringify(content))});
  if(Buffer.byteLength(data)>maxBytes) throw Error('Semantic index exceeds 128 MiB');
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const temp=file+'.tmp-'+crypto.randomUUID();
  fs.writeFileSync(temp,data,{flag:'wx'});
  fs.renameSync(temp,file);
  return {ok:true,cards:docs.length,embedded:work.length,reused,pending,dimensions:768,model:result.fingerprint};
}
// Always encode the original. A second view of a long question can separate
// a short incidental context term from its subject. Keep explicit identifiers.
function views(raw,cards) {
  const full=raw.trim().slice(0,2000);
  const split=full.match(/^([\p{Script=Han}]{2,5})[ ，、,]+(.{5,})$/u);
  const candidates=split?[split[1]]:[5,4,3,2].map(n=>full.slice(0,n));
  for(const prefix of candidates) {
    if(!/^[\p{Script=Han}]{2,5}$/u.test(prefix)||/[无不非别未拒勿禁没否]/u.test(prefix)) continue;
    const topic=split?split[2]:full.slice(prefix.length);
    if(topic.length<5||!cards.some(c=>c.summary.includes(prefix)))continue;
    if(cards.some(c=>[c.title,...c.cues,...c.aliases,...c.entities].some(term=>term.includes(prefix))))continue;
    return [full,topic];
  }
  return [full];
}
export const batchKey=Symbol('local-query-batch');
export function prepareQueries(root,cards,queries) {
  const warnings=[],dict=new Map(),docs=cards.map(document);
  const coverage={total:docs.length,cached:0,temporary:0,fresh:0,pending:docs.length};
  try {
    if(docs.length&&queries.length) {
      const cache=readIndex(root);
      const missing=docs.filter(d=>cache.records.get(d.id)?.digest!==d.digest);
      coverage.cached=docs.length-missing.length;
      // Avoid unbounded query-time indexing. Never silently omit all new cards.
      const fresh=missing.slice(0,128);
      if(fresh.length<missing.length) warnings.push({file:'semantic',error:(missing.length-fresh.length)+' uncached cards pending. Run semantic-index --batch-size 128.'});
      const jobs=new Map([...new Set(queries)].map(q=>[q,views(q,cards)]));
      const strings=[...new Set([...jobs.values()].flat())];
      const result=infer([...strings.map(s=>'task: search result | query: '+s),...fresh.map(d=>d.text)],cache.model);
      const qv=new Map(strings.map((s,i)=>[s,vector(result.vectors[i])]));
      for(const [q,parts] of jobs)dict.set(q,parts.map(s=>qv.get(s)));
      fresh.forEach((d,i)=>cache.records.set(d.id,{digest:d.digest,encoded:result.vectors[strings.length+i]}));
      for(const doc of docs) {
        const item=cache.records.get(doc.id);
        if(item?.digest===doc.digest) doc.v=vector(item.encoded);
      }
      coverage.temporary=fresh.length;
      coverage.fresh=coverage.cached+fresh.length;
      coverage.pending=docs.length-coverage.fresh;
    }
  } catch(e) {
    dict.clear();
    warnings.push({file:'semantic',error:'Using only cue matches. '+e.message});
  }
  return (query,issues)=>{
    issues.push(...warnings);
    const scores=new Map(),parts=dict.get(query);
    if(parts) for(const d of docs) {
      if(!d.v)continue;
      const sims=parts.map(q=>{
        let dot=0;
        for(let i=0;i<d.v.length;i++)dot+=q[i]*d.v[i];
        return Math.max(-1,Math.min(1,dot));
      });
      // Keep the full-query contribution, but favour the question over a generic prefix.
      scores.set(d.id,sims.length===1?sims[0]:0.2*sims[0]+0.8*sims[1]);
    }
    return {scores,coverage};
  };
}
