import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import {planner} from './planner.mjs';
import {delegation} from './delegation.mjs';
import {run} from './memory.mjs';

test('plan works on a fresh project without creating project memory',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'pc-plan-fresh-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const input=path.join(root,'plan.json');
  fs.writeFileSync(input,JSON.stringify({task:'新项目',streams:[line('ui'),line('qa')]}));
  const result=run('plan',{project:root,input});
  assert.equal(result.mode,'solo');
  assert.deepEqual(fs.readdirSync(root),['plan.json']);
});

const line = (id,props={}) => ({id,role:id,writePaths:['out/'+id],effort:12,...props});
function fixture(t) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(),'pc-plan-'));
  t.after(() => fs.rmSync(temp,{recursive:true,force:true}));
  const root = path.join(temp,'项目');
  fs.mkdirSync(root);
  const input = path.join(temp,'plan.json');
  const run = (cmd,args) => {
    assert.equal(cmd,'delegation-status');
    return delegation(cmd,root,args,run);
  };
  function plan(streams,options={},details=false) {
    fs.writeFileSync(input,'\uFEFF'+JSON.stringify({task:'展陈',authorized:true,hostSupportsAgents:true,
      maxWorkers:3,streams,...options}));
    return planner(root,{input,details},run);
  }
  return {plan,root};
}

test('planner: concurrency, batch barriers, peak slots and no project writes',t => {
  const {plan,root} = fixture(t);
  const streams = [line('art'),line('text'),line('audio'),line('qa',{dependencies:['art','text','audio']})];
  const p = plan(streams);
  assert.equal(p.totalAgents,3);
  assert.deepEqual(p.batches,[{main:'art',workers:['text','audio'],duration:16},{main:'qa',workers:[],duration:12}]);
  assert.deepEqual(p.cost,{serial:48,elapsed:28,handoff:4,effort:52,savedPct:41.7});
  assert.equal(p.comparisons,undefined);
  const single = plan(streams,{maxWorkers:1},true);
  assert.equal(single.workers,1);
  assert.equal(single.comparisons.length,2);
  assert.equal(single.cost.elapsed,38);
  assert.deepEqual(fs.readdirSync(root),[]);
});

test('planner: published example matches the cost comparison',t => {
  const {plan} = fixture(t);
  const doc = fs.readFileSync(new URL('../references/planner.md',import.meta.url),'utf8');
  const example = JSON.parse(doc.split('```json')[1].split('```')[0]);
  const result = plan(example.streams,example,true);
  assert.deepEqual(result.comparisons.map(c => c.elapsed),[48,38,28]);
  assert.equal(result.totalAgents,3);
  assert.equal(result.cost.savedPct,41.7);
});

test('planner: missing permissions, single line, high overhead and thresholds',t => {
  const {plan} = fixture(t);
  for (const opts of [{authorized:undefined},{hostSupportsAgents:false},{maxWorkers:undefined},
    {maxWorkers:0},{handoffCost:12},{minSavingsPct:50}]) {
    assert.equal(plan([line('a'),line('b')],opts).mode,'solo');
  }
  assert.equal(plan([line('a')]).workers,0);
  assert.equal(plan([line('a'),line('b',{effort:undefined,complexity:'small'})]).workers,0);
  assert.equal(plan([line('a'),line('b',{effort:undefined,complexity:'large'})]).workers,1);
});

test('planner: serial chains, protected main and shared folders',t => {
  const {plan} = fixture(t);
  const chain = plan([line('b',{dependencies:['a']}),line('a')]);
  assert.deepEqual(chain.batches.map(b => b.main),['a','b']);
  assert.equal(chain.workers,0);
  const a = line('a'), b = line('b',{writePaths:['OUT/A/test.md']});
  assert.equal(plan([a,b]).workers,0);
  const p = plan([a,b,line('ab')],{},true);
  assert.deepEqual(p.conflicts,[['a','b']]);
  assert.deepEqual(p.batches[0].workers,['ab']);
  assert.equal(plan([a,line('owner',{mainOnly:true})]).batches[0].main,'owner');
  assert.equal(plan([a,line('read',{writePaths:[]})]).batches[0].main,'read');
});

test('planner: reject malformed input, cycles and protected paths',t => {
  const {plan} = fixture(t);
  for (const streams of [[],[line('a'),line('a')],[line('a',{dependencies:['none']})],
    [line('a',{dependencies:['b']}),line('b',{dependencies:['a']})],
    [line('a',{effort:-2})],[line('a',{complexity:'medium'})],[line('a',{dependsOn:[]})]]) {
    assert.throws(() => plan(streams));
  }
  for (const bad of ['../x','/x','C:/x','a\\b','.codex/config','.project-memory/tasks/b/out',
      '.project-memory/tasks/a/delegation','AGENTS.md','x/../z','x/*','con']) {
    assert.throws(() => plan([line('a',{writePaths:[bad]})]));
  }
  assert.throws(() => plan([line('a')],{authorized:'false'}));
  assert.throws(() => plan([line('a')],{maxWorkers:1.2}));
});

test('planner: local delegation history blocks overlap and reused IDs, closed jobs free paths',t => {
  const {plan,root} = fixture(t);
  const dir = path.join(root,'.project-memory/tasks/old/delegation');
  fs.mkdirSync(dir,{recursive:true});
  const log = (file,values) => fs.writeFileSync(path.join(dir,file+'.json'),
    JSON.stringify({task:'old',revision:'v3',stage:file,...values}));
  log('../revision',{});
  log('planned',{role:'a',reason:'b',acceptance:'c',dependencies:[],writePaths:['out/a']});
  assert.equal(plan([line('a')]).mode,'blocked');
  log('spawned',{agent:'test',dispatch:'spawn'});
  assert.equal(plan([line('a')]).ok,false);
  log('returned',{agent:'test',result:'sample'});
  assert.equal(plan([line('a')]).workers,0);
  assert.equal(plan([line('ab')]).ok,true);
  log('closed',{reason:'finished'});
  assert.equal(plan([line('a')]).ok,true);
  assert.equal(plan([line('old')]).ok,false);
  log('bad',{});
  assert.throws(() => plan([line('a')]),/unexpected delegation/i);
});

test('动态释放依赖，主线承担短链，避免重复交接',t=>{
  const {plan}=fixture(t);
  const p=plan([line('c',{effort:20}),line('b',{effort:10,dependencies:['a']}),line('a',{effort:10})],
    {maxWorkers:1,handoffCost:2},true);
  assert.equal(p.cost.elapsed,22);
  assert.equal(p.cost.handoff,2);
  assert.deepEqual(p.timeline.map(e=>[e.id,e.lane,e.start,e.end]),[['a',0,2,12],['c',1,2,22],['b',0,12,22]]);
  assert.deepEqual(p.blocked.map(e=>e.id),['b']);
  assert.equal(p.actual,null);
});

test('主线未结束时 worker 也可接续，独占资源跨时间段互斥',t=>{
  const {plan}=fixture(t);
  const p=plan([line('a',{effort:30,mainOnly:true}),line('b',{resources:['GPU']}),
    line('c',{resources:['gpu']}),line('d',{effort:8,dependencies:['b']})],{handoffCost:1},true);
  assert.equal(p.resourceConflicts.length,1);
  const byId=Object.fromEntries(p.timeline.map(e=>[e.id,e]));
  assert.ok(byId.b.end<=byId.c.start);
  assert.ok(byId.b.end<=byId.d.start && byId.d.start<byId.a.end);
  assert.equal(p.timeline.reduce((n,e)=>Math.max(n,e.end),0),p.cost.elapsed);
  assert.equal(p.batches.reduce((n,e)=>n+e.duration,0),p.cost.elapsed);
  assert.equal(plan([line('b',{resources:['gpu']}),line('c',{resources:['GPU']})]).mode,'solo');
});

test('变更只暂停受影响分支，记录实耗不改变预测和验收',t=>{
  const {plan}=fixture(t);
  const p=plan([line('a',{actual:{elapsed:8,rework:3}}),line('b',{dependencies:['a']}),
    line('c',{dependencies:['b']}),line('d',{actual:{elapsed:6}})],{changed:['a']});
  assert.deepEqual(p.affected,['a','b','c']);
  assert.deepEqual(p.ready,['d']);
  assert.deepEqual(p.accepted,[]);
  assert.equal(p.partial,true);
  assert.equal(p.cost.elapsed,12);
  assert.deepEqual(p.actual,{source:'user-reported',count:2,elapsedSum:14,reworkCount:1,reworkSum:3});
  assert.equal(plan([line('a',{actual:{elapsed:1}})]).actual.reworkSum,null);
  for (const bad of [{actual:{elapsed:-1}},{actual:{elapsed:1,rework:2}},{accepted:true},
    {resources:['x','X']},{resources:['']},{resources:'gpu'},{revision:''}]) {
    assert.throws(()=>plan([line('a',bad)]));
  }
  assert.throws(()=>plan([line('a')],{changed:['other']}));
});

test('复用指定版本的真实验收，已返回未验收、源文件变化及交付变化均不释放下游',t=>{
  const {root}=fixture(t);
  const input=path.join(root,'input.json');
  const call=(cmd,data)=>{
    fs.writeFileSync(input,JSON.stringify(data));
    return run(cmd,{project:root,input,...(cmd==='plan'?{}:{task:'a'})});
  };
  const revision='r1', agent='test';
  const record=(stage,details)=>call('delegation-record',{stage,revision,...details});
  const plan=(rev=revision)=>call('plan',{task:'样例',streams:[line('a',{revision:rev,resources:['camera']}),
    line('b',{dependencies:['a']}),line('c',{dependencies:['b']}),line('d',{resources:['camera']})]});
  const source=path.join(root,'req.txt'),artifact=path.join(root,'out','a');
  fs.writeFileSync(source,'blue');
  fs.mkdirSync(path.dirname(artifact));
  fs.writeFileSync(artifact,'result');
  fs.mkdirSync(path.join(root,'.project-memory'));
  call('task-pin',{revision,sources:['req.txt']});
  record('planned',{role:'a',reason:'独立',acceptance:'blue',dependencies:[],writePaths:['out/a']});
  assert.ok(plan().ready.includes('a'));
  record('spawned',{agent});
  assert.deepEqual(plan().ready,[]);
  record('returned',{agent,result:'done'});
  call('task-bind',{revision,artifacts:['out/a']});
  assert.equal(plan().mode,'blocked');
  record('accepted',{review:'reviewed'});
  assert.deepEqual(plan().accepted,['a']);
  assert.deepEqual(plan().ready,['b','d']);
  assert.deepEqual(plan().blocked.map(r=>r.id),['c']);
  assert.equal(plan('r2').mode,'blocked');
  assert.deepEqual(plan('r2').ready,[]);
  assert.equal(call('plan',{task:'复用',streams:[line('a',{revision})]}).mode,'complete');
  const overlap=call('plan',{task:'冲突',streams:[line('a',{revision}),line('new',{writePaths:['out']})]});
  assert.equal(overlap.mode,'blocked');
  assert.deepEqual(overlap.ready,[]);
  fs.writeFileSync(source,'red');
  assert.deepEqual(plan().affected,['a','b','c']);
  fs.writeFileSync(source,'blue');
  fs.writeFileSync(artifact,'changed');
  assert.deepEqual(plan().ready,['d']);
  assert.deepEqual(plan().affected,['a','b','c']);
  assert.equal(run('delegation-status',{project:root,task:'a'}).state,'accepted');
});

test('64 条混合工作线按先后关系、槽位及多重独占资源执行',t=>{
  const {plan}=fixture(t);
  const streams=Array.from({length:64},(_,i)=>line('j'+i,{
    effort:3+i%8,mainOnly:i%9===0,
    resources:['gpu-'+i%7,'seat-'+i%5],
    dependencies:i<9?[]:['j'+(i-9),'j'+(i-6)]
  }));
  const p=plan(streams,{maxWorkers:64,handoffCost:1},true);
  assert.equal(new Set(p.timeline.map(e=>e.id)).size,64);
  assert.ok(p.workers>=1 && p.workers<=4);
  for(const job of streams) {
    const event=p.timeline.find(e=>e.id===job.id);
    if(job.mainOnly) assert.equal(event.lane,0);
    for(const dep of job.dependencies) assert.ok(p.timeline.find(e=>e.id===dep).end<=event.start);
    for(const other of p.timeline) {
      if(other===event || other.end<=event.start || event.end<=other.start) continue;
      assert.notEqual(other.lane,event.lane);
      assert.ok(!other.resources.some(r=>event.resources.includes(r)));
    }
  }
  for(const [index,c] of p.comparisons.entries()) {
    assert.ok(c.workers<=c.limit);
    if(index) assert.ok(c.elapsed<=p.comparisons[index-1].elapsed);
  }
});
