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
  if(opts['dry-run']) return {ok:true,dryRun:true,cards:docs.length,toEmbed:missing.length,reused};
  const result=infer(missing.map(d=>d.text),cache.model);
  missing.forEach((d,i)=>{
    const encoded=result.vectors[i];
    vector(encoded);
    cache.records.set(d.id,{id:d.id,digest:d.digest,encoded});
  });
  const content={schema,model:result.fingerprint,items:docs.map(d=>cache.records.get(d.id))};
  const data=JSON.stringify({...content,checksum:hash(JSON.stringify(content))});
  if(Buffer.byteLength(data)>maxBytes) throw Error('Semantic index exceeds 128 MiB');
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const temp=file+'.tmp-'+crypto.randomUUID();
  fs.writeFileSync(temp,data,{flag:'wx'});
  fs.renameSync(temp,file);
  return {ok:true,cards:docs.length,embedded:missing.length,reused,dimensions:768,model:result.fingerprint};
}
export function similarities(root,cards,query,warnings) {
  const scores=new Map();
  if(!cards.length) return scores;
  try {
    const cache=readIndex(root);
    const docs=cards.map(document);
    const missing=docs.filter(d=>cache.records.get(d.id)?.digest!==d.digest);
    const fresh=missing.length<=32?missing:[];
    if(fresh.length!==missing.length) {
      warnings.push({file:'semantic',error:missing.length+' uncached cards excluded from semantic lookup. Run semantic-index.'});
      if(missing.length===docs.length) return scores;
    }
    const result=infer(['task: search result | query: '+query.slice(0,2000),...fresh.map(d=>d.text)],cache.model);
    const q=vector(result.vectors[0]);
    fresh.forEach((d,i)=>cache.records.set(d.id,{digest:d.digest,encoded:result.vectors[i+1]}));
    for(const doc of docs) {
      const item=cache.records.get(doc.id);
      if(item?.digest!==doc.digest) continue;
      const v=vector(item.encoded);
      let score=0;
      for(let i=0;i<v.length;i++) score+=q[i]*v[i];
      scores.set(doc.id,Math.max(-1,Math.min(1,score)));
    }
  } catch(e) {
    scores.clear();
    warnings.push({file:'semantic',error:'Using only cue matches. '+e.message});
  }
  return scores;
}
