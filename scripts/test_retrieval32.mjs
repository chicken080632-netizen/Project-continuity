import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {run} from './memory.mjs';

function make(t) {
  const project=fs.mkdtempSync(path.join(os.tmpdir(),'pc-recall-'));
  t.after(()=>fs.rmSync(project,{recursive:true,force:true}));
  const file=s=>path.join(project,s);
  const call=(op,opts={})=>run(op,{project,...opts});
  const input=o=>{fs.writeFileSync(file('in.json'),JSON.stringify(o));return file('in.json')};
  call('init');
  const add=(id,title,summary,meta={})=>{
    fs.writeFileSync(file(id+'.txt'),summary);
    return call('remember',{input:input({id,title,summary,cues:[title],status:'confirmed',quote:summary,
      source:{path:id+'.txt',startLine:1,endLine:1},...meta})});
  };
  return {file,call,add,input};
}
test('historical queries use explicit time, track scope and distinguish approved facts from proposals',t=>{
  const {add,call,file,input}=make(t);
  const old={scope:'A',occurredAt:'2024-02-02T02:00:00Z',revision:'r1'};
  add('old','初名','蓝色背景',old);
  add('new','终版','改为橙色',{...old,occurredAt:'2025-05-05T00:00:00Z',revision:'r2',supersedes:['old']});
  add('other','初名','其他项目',{...old,scope:'B'});
  assert.throws(()=>add('cross','跨域','B',{scope:'B',supersedes:['old']}),/scope/);
  add('draft','初名','草案',{...old,status:'proposed'});
  const opts={query:'初名',scope:'A',follow:true,'eligible-only':true};
  assert.deepEqual(call('recall',opts).hits.map(h=>h.id),['new']);
  const then=call('recall',{...opts,'as-of':'2024-12-31T00:00:00Z'});
  assert.deepEqual(then.hits.map(h=>h.id),['old']);
  assert.equal(then.hits[0].revision,'r1');
  const guard=call('recall-eval',{input:input([{name:'no draft',query:'初名',scope:'A',first:'new',follow:true,eligibleOnly:true,forbidden:['old','draft','other']}])});
  assert.ok(guard.ok);
  assert.equal(guard.metrics.guarded,1);
  assert.equal(guard.metrics.forbiddenTop1,0);
  assert.equal(call('timeline',{card:'new',scope:'A'}).events.at(-1).id,'new');
  const brief=call('recall',{...opts,brief:true}).hits[0];
  assert.ok(!brief.summary&&!brief.feedback);
  assert.equal(call('passage',{card:'new'}).text,'改为橙色');
  fs.writeFileSync(file('new.txt'),'changed');
  assert.deepEqual(call('recall',opts).hits,[]);
  assert.equal(call('recall',{query:'终版'}).hits[0].effectiveStatus,'needs-review');
  assert.throws(()=>call('passage',{card:'new'}),/changed/);
  assert.throws(()=>add('bad','错误','不合法时间',{occurredAt:'2024-02-31T00:00:00Z'}),/time/);
});
test('ambiguous branches cannot be treated as eligible through a direct match',t=>{
  const {add,call}=make(t);
  add('parent','原始','原始状态');
  add('a','方案','A',{supersedes:['parent']});
  add('b','方案','B',{supersedes:['parent']});
  add('c','方案','C',{supersedes:['a']});
  assert.equal(call('recall',{query:'方案','eligible-only':true}).hits.length,0);
});
test('no matching cue can locate raw archived evidence without claiming a fact',t=>{
  const {call,file}=make(t);
  fs.writeFileSync(file('text'),'此处有琥珀色备选');
  call('archive',{input:file('text'),coverage:'all',source:'demo',kind:'excerpt'});
  const r=call('resume',{query:'琥珀色'});
  assert.match(r.brief,/原文线索/);
  assert.ok(r.brief.includes('payload:1'));
  assert.ok(!r.brief.includes('琥珀色备选'));
});
test('real embeddings: noisy prefix, batch indexing, 33 uncached and no-op verification',t=>{
  const {add,call,input,file}=make(t);
  if(!call('semantic-status').configured)return t.skip('local runtime unavailable');
  add('kids','儿童互动区','亲子家庭可在二楼参加趣味游戏');
  add('entry','入场指引','观众从东侧大门进入展馆');
  for(let i=0;i<31;i++)add('x'+i,'资料'+i,'条目'+i);
  const query='展馆 给小孩玩的地方';
  const r=call('recall',{query,semantic:true});
  assert.equal(r.hits[0]?.id,'kids');
  assert.equal(r.semanticCoverage.fresh,33);
  assert.equal(call('semantic-index',{'batch-size':5}).pending,28);
  assert.equal(call('semantic-index').reused,5);
  const name=file('.project-memory/semantic/embeddings.json');
  const before=fs.statSync(name).mtimeMs;
  assert.equal(call('semantic-index').unchanged,true);
  assert.equal(fs.statSync(name).mtimeMs,before);
  const cases=[{name:'mixed',query,first:'kids'},{name:'glued',query:'展馆给小孩玩的地方',first:'kids'},{name:'exact',query:'入场指引',first:'entry'}];
  const result=call('recall-eval',{semantic:true,input:input(cases)});
  assert.equal(result.passed,3,JSON.stringify(result));
  assert.equal(result.metrics.top3,3);
});
