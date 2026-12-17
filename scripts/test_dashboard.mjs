import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {dashboard} from './dashboard.mjs';
import {run} from './memory.mjs';

function fixture(fn){
  const project=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'pc-dashboard-')));
  const file=name=>path.join(project,name);
  const put=(name,body)=>{fs.writeFileSync(file(name),body);return file(name);};
  const call=(command,opts={})=>run(command,{project,...opts});
  const input=obj=>put('in.json',JSON.stringify(obj));
  const make=(name,details=false)=>{
    const report=dashboard(project,{output:file(name),details},run);
    const html=fs.readFileSync(report.path,'utf8');
    const data=JSON.parse(html.split('id="snapshot">')[1].split('</script>')[0]);
    new vm.Script(html.split('<script>')[1].split('</script>')[0]);
    return {report,data,html};
  };
  try{call('init');fn({call,input,make,file,put,project});}
  finally{fs.rmSync(project,{recursive:true,force:true});}
}

test('dashboard is exclusive, offline and outside memory',()=>fixture(({make,file})=>{
  const {report,html,data}=make('empty.html');
  assert.equal(report.ok,true);
  assert.deepEqual(data.cards,[]);
  assert.match(html,/default-src 'none'/);
  assert.doesNotMatch(html,/<(?:script|img|iframe|link)\b[^>]*\b(?:src|href)=/i);
  assert.throws(()=>make('empty.html'),/exists/);
  assert.equal(fs.readFileSync(file('empty.html'),'utf8'),html);
  assert.throws(()=>make('file.txt'),/html/);
  assert.throws(()=>make('AGENTS.md:file.html'));
  assert.throws(()=>make('.project-memory/report.html'),/inside memory/);
  assert.equal(fs.existsSync(file('.project-memory/report.html')),false);
}));

test('dashboard projects safe card, revision, coverage and delegation fields',()=>fixture(({call,input,make,file,put,project})=>{
  const archive=call('archive',{kind:'transcript',coverage:'whole',source:'private-session',
    input:put('history.txt','private-quote\nsecond-quote\n\nskip-quote\npending-quote')});
  const src=n=>({path:'.project-memory/archive/'+archive.id+'/payload',startLine:n,endLine:n});
  const base={id:'first',title:'初稿',summary:'private-summary',status:'confirmed',source:src(1),quote:'private-quote',cues:['private-key']};
  const next={...base,id:'next',title:'<img onerror=bad> $&',source:src(2),quote:'second-quote',supersedes:['first']};
  const extra={...base,id:'extra',title:'C:\\sensitive\\file',summary:'</script><script>bad()',related:['first']};
  call('remember',{input:input([base,next,extra])});
  call('review-skip',{input:input({source:src(4),quote:'skip-quote',reason:'private-reason'})});
  const task='build',revision='rev1';
  call('task-pin',{task,input:input({revision,sources:['history.txt']})});
  call('delegation-record',{task,input:input({stage:'planned',revision,role:'private-role',reason:'private-reason',
    acceptance:'private-criteria',dependencies:[],writePaths:['art']})});
  call('delegation-record',{task,input:input({stage:'spawned',revision,agent:'private-agent'})});
  const a=make('simple.html'),b=make('detail.html',true);
  assert.equal(a.report.ok,true);
  assert.equal(a.report.revisions,1);
  assert.equal(a.data.cards.find(c=>c.id==='first').status,'superseded');
  assert.equal(a.data.cards.find(c=>c.id==='next').title,next.title);
  assert.equal(a.data.tasks[0].status,'spawned');
  assert.equal(a.data.tasks[0].events.length,2);
  assert.deepEqual(a.data.archives[0],{id:'A001',total:4,covered:2,skipped:1,pending:1,stale:0,ranges:[[5,5]],status:'pending'});
  for(const {html} of [a,b]){
    assert.doesNotMatch(html,/private-(quote|agent|role|session|reason|criteria|key)|second-quote|skip-quote|pending-quote|sensitive|<img onerror|<script>bad/);
    assert.equal(html.includes(project),false);
  }
  assert.equal(a.html.includes('private-summary'),false);
  assert.equal(a.html.includes(archive.id),false);
  assert.equal(b.html.includes('private-summary'),true);
  assert.equal(b.data.archives[0].source,src(1).path);
  assert.equal(b.data.cards.find(c=>c.id==='first').source,src(1).path+'#L1–1');
  fs.writeFileSync(file(src(1).path),'different');
  const bad=make('invalid.html');
  assert.equal(bad.report.ok,false);
  assert.ok(bad.report.warnings.includes('verify'));
  assert.ok(bad.report.warnings.includes('cue-verify'));
  assert.equal(bad.data.cards.find(c=>c.id==='first').status,'review');
}));

test('competing replacements flag earlier revisions independently of ID order',()=>fixture(({call,input,make,put})=>{
  put('source.md','secret');
  const card=(id,old)=>({
    id,title:id,summary:id,cues:[id],quote:'secret',status:'confirmed',
    supersedes:old?[old]:[],source:{path:'source.md',startLine:1,endLine:1}
  });
  call('remember',{input:input([card('origin'),card('a','origin'),card('x','a'),card('y','a')])});
  const {report,data}=make('branch.html');
  assert.equal(report.ok,false);
  assert.ok(report.warnings.includes('revision-review'));
  assert.deepEqual(data.cards.filter(c=>c.status==='review').map(c=>c.id).sort(),['a','origin']);
}));
