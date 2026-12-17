import fs from 'node:fs';
import path from 'node:path';
import {load} from './reliability.mjs';

function destination(output) {
  if(typeof output!=='string'||!/\.html$/i.test(output)||/[:]/.test(path.basename(output)))
    throw Error('Use --output <new-file.html>');
  const target=path.resolve(output);
  const file=path.join(fs.realpathSync(path.dirname(target)),path.basename(target));
  for(const value of [target,file]){
    if(value.split(/[\\/]/).some(part=>/^\.project-memory[ .]*$/i.test(part)))
      throw Error('Dashboard cannot be inside memory');
  }
  if(fs.existsSync(file)) throw Error('Dashboard output already exists');
  return file;
}
const validId=id=>typeof id==='string'&&/^[a-z0-9][a-z0-9_-]{0,79}$/.test(id);
const date=value=>typeof value==='string'&&Number.isFinite(Date.parse(value))?new Date(value).toISOString():null;
function caption(text,quote) {
  // Drop a whole field rather than guessing the end of an embedded local path.
  if(/[/\\]/.test(text)||text.includes(quote)) return '〔内容已隐藏〕';
  return text;
}
function relative(value){
  const name=value.replaceAll('\\','/');
  if(path.posix.isAbsolute(name)||name.includes(':')||name.split('/').includes('..')) return undefined;
  return name;
}
export function dashboard(root,opts,run) {
  const file=destination(opts.output);
  if(opts['dry-run']) return {ok:true,dryRun:true,path:file,details:opts.details===true};
  const details=opts.details===true, warnings=[];
  const call=(cmd,params={})=>run(cmd,{project:root,...params});
  const check=cmd=>{
    const result=call(cmd);
    if(!result.ok) warnings.push(cmd);
    return result;
  };
  check('verify');
  check('memory-health');
  const verification=check('cue-verify');
  const failed=new Set(verification.failures.map(f=>f.id));
  const errors=[];
  const records=load(root,'cues',errors);
  if(errors.length) warnings.push('cues');
  const cards=[],byId=new Map();
  for(const c of records){
    if(!validId(c.id)){warnings.push('cue-id');continue;}
    const created=date(c.createdAt);
    if(!created) warnings.push('cue-date');
    const card={id:c.id,title:caption(c.title,c.quote),created,status:c.status,
      related:c.related.filter(validId),supersedes:c.supersedes.filter(validId)};
    if(failed.has(c.id)) card.status='review';
    if(details){
      card.summary=caption(c.summary,c.quote);
      const source=relative(c.source.path);
      if(source) card.source=source+'#L'+c.source.startLine+'–'+c.source.endLine;
    }
    cards.push(card);
    byId.set(c.id,card);
  }
  const replaced=new Map();
  for(const card of cards) for(const id of card.supersedes){
    if(!replaced.has(id)) replaced.set(id,[]);
    replaced.get(id).push(card);
  }
  // Propagate ambiguous or invalid replacements back to all earlier revisions.
  const disputed=[...cards.filter(c=>c.status==='review')];
  for(const [id,next] of replaced){
    const old=byId.get(id);
    if(!old||old.status==='review') continue;
    if(next.length!==1||failed.has(next[0].id)){
      old.status='review';
      disputed.push(old);
      warnings.push('revision-review');
    }else old.status='superseded';
  }
  while(disputed.length){
    for(const id of disputed.pop().supersedes){
      const old=byId.get(id);
      if(!old||old.status==='review') continue;
      old.status='review';
      disputed.push(old);
      warnings.push('revision-review');
    }
  }
  cards.sort((a,b)=>(b.created??'').localeCompare(a.created??''));
  const coverage=call('coverage');
  if(coverage.warnings.length) warnings.push('coverage');
  const archives=coverage.sources.map((s,i)=>{
    const item={id:'A'+String(i+1).padStart(3,'0')};
    if(details) item.source=relative(s.path);
    if(s.error){warnings.push('coverage');return {...item,status:'error'};}
    const total=s.nonemptyLines,covered=s.coveredLines,skipped=s.reviewedSkippedLines;
    const stale=s.stale.length;
    if(stale) warnings.push('coverage-stale');
    const pending=total-covered-skipped;
    return {...item,total,covered,skipped,pending,stale,
      ranges:s.pending.map(r=>[r.startLine,r.endLine]),status:stale?'review':pending?'pending':total?'done':'empty'};
  });
  const health=check('task-health');
  const delegation=check('delegation-health');
  const tasks=[];
  for(const item of health.tasks){
    const id=item.task;
    if(!validId(id)){warnings.push('task-id');continue;}
    const task={id,status:'unrecorded',pinned:item.pinned!==false,events:[],dependencies:[]};
    if(item.ok===false) task.issue=true;
    try{
      const state=call('delegation-status',{task:id,details:true});
      task.status=state.state;
      task.dependencies=state.events[0]?.dependencies.filter(validId)??[];
      task.events=state.events.map(e=>({stage:e.stage,date:date(e.recordedAt)}));
      if(!['closed','unrecorded'].includes(state.state)){
        const result=call('delegation-check',{task:id});
        if(!result.ok) task.blocked=result.blockers.length;
      }
    }catch(e){
      if(!delegation.findings.some(f=>f.task===id&&f.error)) throw e;
      task.status='error';
    }
    tasks.push(task);
  }
  const data={created:new Date().toISOString(),details,cards,archives,tasks,warnings:[...new Set(warnings)]};
  const template=fs.readFileSync(new URL('../assets/dashboard.html',import.meta.url),'utf8');
  if(template.split('@@SNAPSHOT@@').length!==2) throw Error('Invalid dashboard template');
  const json=JSON.stringify(data).replace(/[<>&\u2028\u2029]/g,s=>'\\u'+s.charCodeAt(0).toString(16).padStart(4,'0'));
  fs.writeFileSync(file,template.replace('@@SNAPSHOT@@',()=>json),{flag:'wx',mode:0o600});
  return {ok:!warnings.length,path:file,details,cards:cards.length,
    revisions:cards.filter(c=>c.supersedes.length).length,archives:archives.length,tasks:tasks.length,warnings:data.warnings};
}
