import fs from 'node:fs';
import {local} from './reliability.mjs';

const taskId = /^[a-z0-9][a-z0-9_-]{0,79}$/;
const stages = ['planned','spawned','returned','accepted','closed'];
const allowed = {planned:['spawned','closed'],spawned:['returned','closed'],returned:['accepted','closed']};
const text = (value, name) => {
  if (typeof value!=='string'||!value.trim()||value.length>1000) throw Error('Invalid '+name);
  return value;
};
function measured(value){
  if(!value||Object.keys(value).some(k=>!['elapsed','rework'].includes(k))||
    !Number.isInteger(value.elapsed)||value.elapsed<0||value.elapsed>1e9||
    (value.rework!==undefined&&(!Number.isInteger(value.rework)||value.rework<0||value.rework>value.elapsed)))throw Error('Invalid actual elapsed or rework');
  return value;
}
function projectPath(root, value) {
  if(typeof value!=='string'||value.includes('\\')||value.includes(':')||
      value.split('/').some(part=>!part||/[. ]$/.test(part))) throw Error('Use canonical project-relative paths');
  return local(root,value);
}
const normalize = value => process.platform==='win32' ? value.toLowerCase() : value;
const contains = (dir,file) => normalize(dir)===normalize(file)||normalize(file).startsWith(normalize(dir)+'/');
const overlap = (a,b) => contains(a,b)||contains(b,a);
function validatePlan(root,task,plan) {
  for(const key of ['role','reason','acceptance']) text(plan[key],key);
  if(!Array.isArray(plan.writePaths)||!plan.writePaths.length) throw Error('Independent write paths required');
  for(const value of plan.writePaths) {
    projectPath(root,value);
    if(/^(AGENTS\.md|\.git|\.codex|\.agents)(\/|$)/i.test(value)) throw Error('Protected write path');
    if(/^\.project-memory(\/|$)/i.test(value)) {
      const base='.project-memory/tasks/'+task+'/';
      if(!value.startsWith(base)||/^(revision\.json|delivery\.json|image-receipt\.json|delegation)(\/|$)/i.test(value.slice(base.length))) throw Error('Protected memory path');
    }
  }
  const deps=plan.dependencies;
  if(!Array.isArray(deps)||new Set(deps).size!==deps.length||deps.some(id=>typeof id!=='string'||!taskId.test(id)||id===task)) throw Error('Invalid dependencies');
}
export function history(root,task) {
  const base='.project-memory/tasks/'+task;
  const dir=local(root,base+'/delegation');
  const events=[];
  if(!fs.existsSync(dir)) return events;
  const files=fs.readdirSync(dir);
  if(!files.length||files.some(name=>!stages.some(stage=>name===stage+'.json'))) throw Error('Incomplete or unexpected delegation record');
  const pin=JSON.parse(fs.readFileSync(local(root,base+'/revision.json'),'utf8'));
  for(const stage of stages) {
    if(!files.includes(stage+'.json')) continue;
    const event=JSON.parse(fs.readFileSync(local(root,base+'/delegation/'+stage+'.json'),'utf8'));
    const prior=events.at(-1);
    if(event.stage!==stage||event.task!==task||text(event.revision,'revision')!==pin.revision||
       !(prior?allowed[prior.stage]?.includes(stage):stage==='planned')) throw Error('Invalid delegation history: '+task+'/'+stage);
    if(event.actual!==undefined) measured(event.actual);
    if(stage==='planned') validatePlan(root,task,event);
    if(stage==='spawned') {
      text(event.agent,'agent');
      if(!['spawn','follow-up'].includes(event.dispatch)) throw Error('Invalid dispatch mode');
    }
    if(stage==='returned') {
      if(event.agent!==prior.agent) throw Error('Agent ID mismatch');
      text(event.result,'result');
    }
    if(stage==='accepted') {
      text(event.review,'review');
      const delivery=JSON.parse(fs.readFileSync(local(root,base+'/delivery.json'),'utf8'));
      if(JSON.stringify(event.artifacts)!==JSON.stringify(delivery.artifacts.map(a=>a.path))||
        event.artifacts.some(file=>!events[0].writePaths.some(scope=>contains(scope,file)))) throw Error('Accepted artifacts mismatch');
    }
    if(stage==='closed') text(event.reason,'reason');
    events.push(event);
  }
  return events;
}
function readiness(root,task,events,run) {
  const state=events.at(-1)?.stage??'unrecorded';
  const blockers=[],visited=new Set([task]);
  if(state==='closed'||state==='unrecorded') return {ok:false,task,state,blockers:[{task,error:'No active plan'}]};
  const pending=[task];
  while(pending.length) {
    const id=pending.pop();
    try {
      const log=id===task?events:history(root,id);
      const accepted=log.at(-1)?.stage==='accepted';
      if(id!==task&&!accepted) throw Error('Dependency not accepted');
      const result=run(accepted?'task-verify':'task-check',{project:root,task:id});
      if(!result.ok) throw Error('Stale revision or changed delivery');
      for(const dep of log[0].dependencies) {
        if(dep===task) throw Error('Cyclic dependency');
        if(!visited.has(dep)) {visited.add(dep);pending.push(dep);}
      }
    } catch(e) {blockers.push({task:id,error:e.message});}
  }
  return {ok:!blockers.length,task,state,blockers};
}
export function delegation(command, root, opts, run) {
  if(command==='delegation-health') {
    const dir=local(root,'.project-memory/tasks'),findings=[];
    let checked=0;
    if(fs.existsSync(dir)) for(const task of fs.readdirSync(dir)) {
      try {
        if(!taskId.test(task)) continue;
        const log=history(root,task);
        if(!log.length) continue;
        checked++;
        if(log.at(-1).stage==='accepted') {
          const result=readiness(root,task,log,run);
          if(!result.ok) findings.push({task,blockers:result.blockers});
          if(log.at(-1).imageVerified||fs.existsSync(local(root,'.project-memory/tasks/'+task+'/image-receipt.json'))) run('image-verify',{project:root,task});
        }
      } catch(e) {findings.push({task,error:e.message});}
    }
    return {ok:!findings.length,checked,findings};
  }
  if(!taskId.test(opts.task??'')) throw Error('Invalid task ID');
  const base='.project-memory/tasks/'+opts.task;
  const dir=local(root,base+'/delegation');
  const events=history(root,opts.task);
  if(command==='delegation-check') return readiness(root,opts.task,events,run);
  if(command==='delegation-status') {
    const latest=events.at(-1);
    return {task:opts.task,state:latest?.stage??'unrecorded',revision:latest?.revision,eventCount:events.length,...(opts.details?{events}:{})};
  }
  const event=JSON.parse(fs.readFileSync(text(opts.input,'--input'),'utf8').replace(/^\uFEFF/,''));
  const stage=event.stage, prior=events.at(-1);
  if(!(prior?allowed[prior.stage]?.includes(stage):stage==='planned')) throw Error('Invalid delegation transition');
  const revision=text(event.revision,'revision');
  if(prior&&prior.revision!==revision) throw Error('Revision mismatch');
  const pin=JSON.parse(fs.readFileSync(local(root,base+'/revision.json'),'utf8'));
  if(pin.revision!==revision) throw Error('Pin revision mismatch');
  if(stage==='spawned'||stage==='accepted') {
    const result=readiness(root,opts.task,events,run);
    if(!result.ok) throw Error(result.blockers.map(b=>b.task+': '+b.error).join(', '));
  }
  let details;
  if(stage==='planned') {
    const checked=run('task-check',{project:root,task:opts.task});
    if(!checked.ok) throw Error('Task pin is stale');
    validatePlan(root,opts.task,event);
    if(pin.sources.some(s=>event.writePaths.some(p=>overlap(s.path,p)))) throw Error('Write scope overlaps pinned input');
    const pending=[...event.dependencies],seen=new Set();
    while(pending.length) {
      const id=pending.pop();
      if(id===opts.task) throw Error('Cyclic dependency');
      if(seen.has(id)) continue;
      seen.add(id);
      const upstream=history(root,id);
      if(!upstream.length) continue; // Allow planning before other tasks are registered.
      if(upstream[0].writePaths.some(a=>event.writePaths.some(b=>overlap(a,b)))) throw Error('Write scope overlaps dependency: '+id);
      pending.push(...upstream[0].dependencies);
    }
    for(const other of fs.readdirSync(local(root,'.project-memory/tasks'))) {
      if(other===opts.task||!taskId.test(other)) continue;
      const state=delegation('delegation-status',root,{task:other,details:true},run);
      if(!['planned','spawned','returned'].includes(state.state)) continue;
      if(state.events[0].writePaths.some(a=>event.writePaths.some(b=>overlap(a,b)))) throw Error('Write scope overlaps active task: '+other);
    }
    details={role:text(event.role,'role'),reason:text(event.reason,'reason'),acceptance:text(event.acceptance,'acceptance'),writePaths:event.writePaths,dependencies:event.dependencies};
  } else if(stage==='spawned') {
    const dispatch=event.dispatch??'spawn';
    if(!['spawn','follow-up'].includes(dispatch)) throw Error('Invalid dispatch mode');
    details={agent:text(event.agent,'native agent ID'),dispatch};
  } else if(stage==='returned') {
    if(event.agent!==events.find(e=>e.stage==='spawned').agent) throw Error('Agent ID mismatch');
    details={agent:event.agent,result:text(event.result,'worker result')};
  } else if(stage==='accepted') {
    const checked=run('task-verify',{project:root,task:opts.task});
    if(!checked.ok) throw Error('Stale revision or changed delivery');
    const delivery=JSON.parse(fs.readFileSync(local(root,base+'/delivery.json'),'utf8'));
    const scopes=events[0].writePaths;
    if(delivery.artifacts.some(a=>!scopes.some(scope=>contains(scope,a.path)))) throw Error('Delivery outside declared write paths');
    details={review:text(event.review,'review evidence'),artifacts:delivery.artifacts.map(a=>a.path)};
    if(fs.existsSync(local(root,base+'/image-receipt.json'))) {
      if(!run('image-verify',{project:root,task:opts.task}).verified) throw Error('Image verification failed');
      details.imageVerified=true;
    }
  } else {
    details={reason:text(event.reason,'closure reason')};
  }
  if(event.actual!==undefined){
    if(!['accepted','closed'].includes(stage))throw Error('Record actual only on acceptance or closure');
    details.actual=measured(event.actual);
  }
  fs.mkdirSync(dir,{recursive:true});
  const record={task:opts.task,revision,stage,...details,recordedAt:new Date().toISOString()};
  fs.writeFileSync(local(root,base+'/delegation/'+stage+'.json'),JSON.stringify(record,null,2)+'\n',{flag:'wx'});
  return record;
}
