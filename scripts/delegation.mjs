import fs from 'node:fs';
import path from 'node:path';
import {local} from './reliability.mjs';

const taskId = /^[a-z0-9][a-z0-9_-]{0,79}$/;
const stages = ['planned','spawned','returned','accepted','closed'];
const allowed = {planned:['spawned','closed'],spawned:['returned','closed'],returned:['accepted','closed']};
const text = (value, name) => {
  if (typeof value!=='string'||!value.trim()||value.length>1000) throw Error('Invalid '+name);
  return value;
};
function projectPath(root, value) {
  if(typeof value!=='string'||value.includes('\\')||value.includes(':')||
      value.split('/').some(part=>!part||part==='.'||part==='..')) throw Error('Use canonical project-relative paths');
  return local(root,value);
}
export function delegation(command, root, opts, run) {
  if(!taskId.test(opts.task??'')) throw Error('Invalid task ID');
  const base='.project-memory/tasks/'+opts.task;
  const dir=local(root,base+'/delegation');
  const events=[];
  for(const stage of stages) {
    const file=local(root,base+'/delegation/'+stage+'.json');
    if(fs.existsSync(file)) events.push(JSON.parse(fs.readFileSync(file,'utf8')));
  }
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
  let details;
  if(stage==='planned') {
    const checked=run('task-check',{project:root,task:opts.task});
    if(!checked.ok) throw Error('Task pin is stale');
    if(!Array.isArray(event.writePaths)||!event.writePaths.length) throw Error('Independent write paths required');
    event.writePaths.forEach(value=>projectPath(root,value));
    const normalize = value => process.platform==='win32' ? value.toLowerCase() : value;
    const overlap = (left,right) => {
      const a=normalize(left), b=normalize(right);
      return a===b || a.startsWith(b+'/') || b.startsWith(a+'/');
    };
    for(const other of fs.readdirSync(local(root,'.project-memory/tasks'))) {
      if(other===opts.task||!taskId.test(other)) continue;
      const state=delegation('delegation-status',root,{task:other,details:true},run);
      if(!['planned','spawned','returned'].includes(state.state)) continue;
      if(state.events[0].writePaths.some(a=>event.writePaths.some(b=>overlap(a,b)))) throw Error('Write scope overlaps active task: '+other);
    }
    if(!Array.isArray(event.dependencies)||event.dependencies.some(id=>typeof id!=='string'||!taskId.test(id)||id===opts.task)) throw Error('Invalid dependencies');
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
    if(delivery.artifacts.some(a=>!scopes.some(scope=>a.path===scope||a.path.startsWith(scope+'/')))) throw Error('Delivery outside declared write paths');
    details={review:text(event.review,'review evidence'),artifacts:delivery.artifacts.map(a=>a.path)};
  } else {
    details={reason:text(event.reason,'closure reason')};
  }
  fs.mkdirSync(dir,{recursive:true});
  const record={task:opts.task,revision,stage,...details,recordedAt:new Date().toISOString()};
  fs.writeFileSync(local(root,base+'/delegation/'+stage+'.json'),JSON.stringify(record,null,2)+'\n',{flag:'wx'});
  return record;
}
