import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {run} from './memory.mjs';

function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'pc-safety-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const file=name=>path.join(root,name);
  const put=(name,text)=>fs.writeFileSync(file(name),text);
  const input=obj=>{put('input.json',JSON.stringify(obj));return file('input.json')};
  const c=(command,opts={})=>run(command,{project:root,...opts});
  c('init');put('req.txt','original');
  return {root,c,file,put,input};
}
test('unsupported flags never execute a write, valid previews leave no changes',t=>{
  const {root,c,file,input}=fixture(t);
  const cli=fileURLToPath(new URL('memory.mjs',import.meta.url));
  const exec=(...args)=>spawnSync(process.execPath,[cli,...args,'--project',root],{encoding:'utf8'});
  const args=['archive','--input',file('req.txt'),'--source','test','--kind','report','--coverage','test'];
  const before=fs.readdirSync(file('.project-memory'));
  const r=exec(...args,'--dry-run');
  assert.equal(r.status,0,r.stderr);
  assert.equal(JSON.parse(r.stdout).dryRun,true);
  assert.notEqual(exec(...args,'--dryrun','yes').status,0);
  assert.notEqual(exec('task-pin','--task','demo','--input',input({revision:'r1',sources:['req.txt']}),'--dry-run').status,0);
  for(const cmd of ['remember','task-pin','task-bind','delegation-record','feedback','feedback-resolve','review-skip']){
    assert.throws(()=>c(cmd,{'dry-run':true}),/dry-run/);
  }
  assert.deepEqual(fs.readdirSync(file('.project-memory')),before);
});
test('unlisted files fail handoff by default; drift against current project is distinct',t=>{
  const {file,c,input,put}=fixture(t);
  const output=file('bundle');
  c('handoff',{output,input:input({files:['req.txt']})});
  const verify=opts=>run('handoff-verify',{project:output,...opts});
  assert.ok(verify().ok);
  put('bundle/unlisted.txt','unexpected');
  assert.equal(verify().ok,false);
  assert.equal(verify({'listed-only':true}).ok,true);
  put('req.txt','changed');
  const result=verify({'listed-only':true,against:path.dirname(output)});
  assert.equal(result.integrityOk,true);
  assert.equal(result.freshness.ok,false);
  assert.equal(result.ok,false);
});
test('health separates closed history from active issues and detects corrupt vector files',t=>{
  const {file,c,input,put}=fixture(t);
  const task='old',revision='r1';
  c('task-pin',{task,input:input({revision,sources:['req.txt']})});
  const record=(stage,data)=>c('delegation-record',{task,input:input({stage,revision,...data})});
  record('planned',{role:'art',reason:'demo',acceptance:'OK',writePaths:['out'],dependencies:[]});
  put('req.txt','changed');
  assert.equal(c('doctor').ok,false);
  record('closed',{reason:'new requirements'});
  const result=c('doctor');
  assert.ok(result.ok);
  assert.equal(result.health['task-health'].historical[0].task,task);
  assert.equal(c('task-check',{task}).ok,false);
  fs.mkdirSync(file('.project-memory/semantic'));
  put('.project-memory/semantic/embeddings.json','bad');
  const broken=c('doctor');
  assert.equal(broken.ok,false);
  assert.equal(broken.health.semantic.ok,false);
  assert.equal(broken.coreOk,true);
});
test('prioritize restrictions at the end and report when a review is necessary',t=>{
  const {put,c}=fixture(t);
  const query='发布';
  put('.project-memory/requirements.md','说明内容。'.repeat(250)+'最终约束：不得对外发布。');
  for(const budget of [300,1200]) {
    const r=c('resume',{query,budget});
    assert.match(r.brief,/不得对外发布/);
    assert.equal(r.requirementsReview,true);
    assert.ok(r.brief.length<=budget);
  }
  put('.project-memory/requirements.md','[MUST] 授权仅供内部审阅\n'+'实际规范'.repeat(110)+'\n[MUST] 请先完成校对');
  const r=c('resume',{query});
  assert.match(r.brief,/请先完成校对/);
  assert.equal(r.requirementsReview,false);
});
