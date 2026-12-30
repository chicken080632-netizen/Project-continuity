import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {run} from './memory.mjs';

test('delegation records enforce scope, revision, worker identity and acceptance sequence',()=>{
  const project=fs.mkdtempSync(path.join(process.cwd(),'.delegation-test-'));
  const put=(name,value)=>fs.writeFileSync(path.join(project,name),value);
  const input=value=>{put('input.json',JSON.stringify(value));return path.join(project,'input.json');};
  const call=(command,opts={})=>run(command,{project,...opts});
  const record=(task,stage,details={})=>call('delegation-record',{task,input:input({stage,revision:'r1',...details})});
  const plan={role:'visual',reason:'independent output',acceptance:'blue',dependencies:[],writePaths:['art']};
  try {
    call('init');put('req.txt','blue');
    fs.mkdirSync(path.join(project,'art'));put('art/result.md','blue');put('external.md','blue');
    for(const task of ['art','overlap','out-of-scope']) call('task-pin',{task,input:input({revision:'r1',sources:['req.txt']})});
    assert.throws(()=>record('art','spawned',{agent:'a'}),/transition/);
    record('art','planned',plan);
    assert.throws(()=>record('overlap','planned',{...plan,writePaths:['art/result.md']}),/overlaps/);
    record('art','spawned',{agent:'a'});
    assert.throws(()=>record('art','returned',{agent:'b',result:'done'}),/mismatch/);
    record('art','returned',{agent:'a',result:'done'});
    call('task-bind',{task:'art',input:input({revision:'r1',artifacts:['art/result.md']})});
    record('out-of-scope','planned',{...plan,writePaths:['other']});
    record('out-of-scope','spawned',{agent:'b'});
    record('out-of-scope','returned',{agent:'b',result:'done'});
    call('task-bind',{task:'out-of-scope',input:input({revision:'r1',artifacts:['external.md']})});
    assert.throws(()=>record('out-of-scope','accepted',{review:'reviewed'}),/outside/);
    put('req.txt','red');
    assert.throws(()=>record('art','accepted',{review:'reviewed'}),/Stale/);
    assert.equal(call('delegation-status',{task:'art'}).state,'returned');
    assert.throws(()=>record('art','closed',{reason:'superseded',actual:{elapsed:5,rework:7}}),/actual/);
    record('art','closed',{reason:'superseded',actual:{elapsed:5,rework:3}});
    assert.equal(call('delegation-status',{task:'art',details:true}).events.at(-1).actual.rework,3);
    assert.equal(call('delegation-status',{task:'art'}).state,'closed');
  } finally {fs.rmSync(project,{recursive:true,force:true});}
});
