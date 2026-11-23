import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {run} from './memory.mjs';

test('fresh-project handoff workflow exercises all five capabilities', () => {
  const root=fs.mkdtempSync(path.join(process.cwd(),'.continuity-v26-'));
  const project=path.join(root,'origin'), target=path.join(root,'recipient');
  fs.mkdirSync(project);
  const call=(name,opts={})=>run(name,{project,...opts});
  const put=(file,data)=>fs.writeFileSync(path.join(project,file),data);
  const input=value=>{put('cli.json',JSON.stringify(value));return path.join(project,'cli.json');};
  try {
    call('init');
    put('source.txt','旧约定：屋顶红色\n最新约定：屋顶蓝色\n');
    put('result.txt','蓝色设计');
    put('.project-memory/requirements.md','屋顶必须蓝色');
    put('.project-memory/current.md','下一步：确认样品');
    const source=line=>({path:'source.txt',startLine:line,endLine:line});
    call('remember',{input:input([
      {id:'old',title:'旧屋顶',summary:'红色方案',status:'confirmed',cues:['屋顶'],aliases:['屋面'],quote:'屋顶红色',source:source(1)},
      {id:'new',title:'新屋顶',summary:'蓝色要求',status:'confirmed',cues:['屋顶'],aliases:['屋面'],quote:'屋顶蓝色',source:source(2),supersedes:['old']}
    ])});
    const resumed=call('resume',{query:'继续处理之前的屋面设计'});
    assert.match(resumed.brief,/屋顶必须蓝色/);
    assert.match(resumed.brief,/确认样品/);
    assert.match(resumed.brief,/source.txt:2-2/);
    assert.ok(call('resume',{query:'屋面'.repeat(300),budget:300}).brief.length<=300);
    const cases=[
      {name:'别名与替代',query:'屋面',expected:['new'],forbidden:['old'],first:'new',currentOnly:true},
      {name:'无关对象',query:'不存在的对象',noHits:true}
    ];
    assert.equal(call('recall-eval',{input:input(cases)}).passed,2);
    const bad=call('recall-eval',{input:input([{name:'should fail',query:'屋面',expected:['missing']}])});
    assert.equal(bad.ok,false);
    assert.deepEqual(bad.results[0].missing,['missing']);
    assert.equal(call('trace',{card:'old'}).lineage[0].id,'new');
    call('task-pin',{task:'roof',input:input({revision:'r2',sources:['source.txt']})});
    call('task-bind',{task:'roof',input:input({revision:'r2',artifacts:['result.txt']})});
    const impact=call('impact',{source:'source.txt'});
    assert.equal(impact.tasks[0].verification.ok,true);
    assert.deepEqual(impact.tasks[0].artifacts,['result.txt']);
    assert.equal(impact.cards.length,2);
    const select=input({task:'roof',files:['.project-memory/cues/old.json','.project-memory/cues/new.json','.project-memory/requirements.md','.project-memory/current.md']});
    assert.ok(call('handoff',{input:select,'dry-run':true}).files.some(f=>f.path==='result.txt'));
    assert.ok(!fs.existsSync(target));
    call('handoff',{input:select,output:target});
    assert.equal(run('handoff-verify',{project:target}).ok,true);
    assert.equal(run('task-verify',{project:target,task:'roof'}).ok,true);
    assert.match(run('resume',{project:target,query:'屋面'}).brief,/屋顶必须蓝色/);
    assert.throws(()=>call('handoff',{input:select,output:target}),/EEXIST/);
    fs.writeFileSync(path.join(target,'result.txt'),'modified');
    assert.equal(run('handoff-verify',{project:target}).ok,false);
    assert.throws(()=>call('handoff',{input:input({files:['../outside']}),'dry-run':true}),/escapes/);
    put('source.txt','需求已改变');
    assert.equal(call('impact',{source:'source.txt'}).tasks[0].verification.ok,false);
    assert.throws(()=>call('handoff',{input:input({task:'roof',files:[]}),'dry-run':true}),/changed/);
  } finally {
    fs.rmSync(root,{recursive:true,force:true});
  }
});
