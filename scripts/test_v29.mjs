import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {run} from './memory.mjs';

function scenario(name,fn) {
  test(name,t=>{
    const root=fs.mkdtempSync(path.join(process.cwd(),'.v29-'));
    t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
    const project=path.join(root,'项目');
    fs.mkdirSync(project);
    const file=name=>path.join(project,name);
    const write=(name,value)=>fs.writeFileSync(file(name),typeof value==='string'?value:JSON.stringify(value));
    const call=(command,options={})=>run(command,{project,...options});
    const input=value=>{write('input.json',value);return file('input.json');};
    call('init');
    const lines=['山岚计划','桥西夜游','河港灯会','另一要求'];
    write('source.txt',lines.join('\n'));
    const card=(i,supersedes=[])=>({
      id:'rev'+i,title:lines[i],summary:lines[i],status:'confirmed',cues:[lines[i],'项目名'],
      supersedes,quote:lines[i],source:{path:'source.txt',startLine:i+1,endLine:i+1}
    });
    const remember=(...cards)=>call('remember',{input:input(cards)});
    const pin=task=>call('task-pin',{task,input:input({revision:'r1',sources:['source.txt']})});
    const record=(task,stage,details={})=>call('delegation-record',{task,input:input({revision:'r1',stage,...details})});
    const plan=(task,dependencies=[],writePaths=[task+'.txt'])=>record(task,'planned',{role:'设计',reason:'独立',acceptance:'校对',writePaths,dependencies});
    const deliver=task=>{
      record(task,'spawned',{agent:task});
      write(task+'.txt','结果');
      record(task,'returned',{agent:task,result:'完成'});
      call('task-bind',{task,input:input({artifacts:[task+'.txt'],revision:'r1'})});
    };
    const accept=task=>record(task,'accepted',{review:'通过'});
    fn({root,project,file,write,call,input,card,remember,pin,record,plan,deliver,accept});
  });
}
scenario('old cues reach the latest evidence before limiting and remain searchable historically',({call,input,remember,card,project})=>{
  remember(card(0),card(1,['rev0']),card(2,['rev1']));
  const query='山岚计划';
  assert.equal(call('recall',{query}).hits[0].id,'rev0');
  const hit=call('recall',{query,follow:true,limit:1}).hits[0];
  assert.equal(hit.id,'rev2');
  assert.equal(hit.matchedVia,'rev0');
  assert.equal(hit.source.startLine,3);
  assert.equal(call('recall',{query:'项目名',follow:true}).totalMatches,1);
  assert.match(call('resume',{query}).brief,/河港灯会/);
  const compact=call('resume',{query:query+' '+'长任务'.repeat(180),budget:300});
  assert.match(compact.brief,/河港灯会/);
  assert.ok(compact.brief.length<=300);
  assert.equal(call('recall-eval',{input:input([{name:'旧名',query,follow:true,currentOnly:true,first:'rev2'}])}).ok,true);
  const cli=spawnSync(process.execPath,[fileURLToPath(new URL('./memory.mjs',import.meta.url)),'recall','--project',project,'--follow','--query',query],{encoding:'utf8'});
  assert.equal(cli.status,0,cli.stderr);
  assert.equal(JSON.parse(cli.stdout).hits[0].id,'rev2');
});
scenario('branching corrections never silently select one branch',({call,remember,card})=>{
  remember(card(0),card(1,['rev0']),card(2,['rev0']));
  const result=call('recall',{query:'山岚计划',follow:true});
  assert.equal(result.hits[0].effectiveStatus,'needs-review');
  assert.equal(result.hits[0].review,'multiple-replacements');
  assert.equal(result.warningCount,1);
});
scenario('broken evidence and persisted cycles remain visible',({call,remember,card,write,file})=>{
  remember(card(0),card(1,['rev0']));
  const name='.project-memory/cues/rev0.json';
  const old=JSON.parse(fs.readFileSync(file(name)));
  write(name,{...old,supersedes:['rev1']});
  assert.equal(call('doctor').ok,false);
  const recall=()=>call('recall',{query:'山岚计划',follow:true}).hits[0];
  assert.equal(recall().review,'cycle');
  write(name,old);
  write('source.txt','山岚计划\n内容已改');
  assert.equal(recall().review,'invalid-evidence');
  assert.equal(recall().id,'rev0');
});
scenario('long input and long evidence preserve requirements and next step at minimum budget',({call,write,card,remember})=>{
  remember({...card(0),summary:'🖼'.repeat(390)});
  write('.project-memory/requirements.md','仅内部校对'+'🖼'.repeat(12000));
  write('.project-memory/current.md','准备打样'+'甲'.repeat(20000));
  write('.project-memory/cues/broken.json','{');
  for(const budget of [300,301,499,600,1200,20000]) {
    const result=call('resume',{query:'山岚计划 '+'🖼'.repeat(2000),budget});
    assert.ok(result.brief.length<=budget);
    assert.ok(result.truncated&&result.clipped.includes('有效要求'));
    assert.match(result.brief,/仅内部校对/);
    assert.match(result.brief,/准备打样/);
    assert.match(result.brief,/检索异常/);
    assert.match(result.brief,/rev0/);
    assert.doesNotMatch(result.brief,/[\uD800-\uDBFF]…/);
  }
});
scenario('partial section clipping is reported even if the aggregate is short',({call,write})=>{
  write('.project-memory/current.md','A'.repeat(800));
  assert.deepEqual(call('resume',{query:'项目'}).clipped,['当前进展与下一步']);
});
scenario('the next-step section survives a long checkpoint, and stale INDEX hints are advisory only',({call,write,remember,card,file})=>{
  remember(card(0));
  write('.project-memory/current.md','# 记录\n'+'进展'.repeat(500)+'\n## 相关文件与下一步\n检查印刷样品\n');
  assert.match(call('resume',{query:'山岚计划',budget:300}).brief,/检查印刷样品/);
  assert.deepEqual(call('doctor').advisories,[]);
  const index=file('.project-memory/INDEX.md');
  fs.appendFileSync(index,'尚未导入历史，也未提取旧档特征。');
  const before=fs.readFileSync(index);
  const result=call('doctor');
  assert.equal(result.ok,true);
  assert.equal(result.advisories.length,1);
  assert.deepEqual(fs.readFileSync(index),before);
});
scenario('dependencies must be accepted and unchanged at both dispatch and acceptance',({call,pin,plan,record,deliver,accept,write})=>{
  pin('layout');plan('layout',['copy']);
  const check=()=>call('delegation-check',{task:'layout'});
  assert.equal(check().ok,false);
  pin('copy');plan('copy');deliver('copy');
  assert.throws(()=>record('layout','spawned',{agent:'a'}),/not accepted/);
  accept('copy');
  assert.equal(check().ok,true);
  deliver('layout');
  write('copy.txt','交付已改');
  assert.equal(check().blockers[0].task,'copy');
  assert.throws(()=>accept('layout'),/changed/);
  record('layout','closed',{reason:'修改上游'});
});
scenario('transitive dependency change stops dispatch',({call,pin,plan,deliver,accept,write})=>{
  pin('a');plan('a');deliver('a');accept('a');
  pin('b');plan('b',['a']);deliver('b');accept('b');
  pin('c');plan('c',['b']);
  assert.equal(call('delegation-check',{task:'c'}).ok,true);
  write('a.txt','变更');
  assert.equal(call('delegation-check',{task:'c'}).blockers[0].task,'a');
  assert.equal(call('delegation-health').ok,false);
});
scenario('reject circular plans and overwriting a completed dependency',({pin,plan,deliver,accept})=>{
  pin('a');pin('b');plan('a',['b']);
  assert.throws(()=>plan('b',['a']),/Cyclic/);
  plan('b');deliver('b');accept('b');
  pin('c');
  assert.throws(()=>plan('c',['b'],['b.txt']),/overlaps dependency/);
});
scenario('stale own pin, overlapping inputs and canonical memory cannot be dispatched',({pin,plan,record,write})=>{
  pin('a');
  for(const scope of ['AGENTS.md','.project-memory/cues','.project-memory/tasks/b/out','.project-memory/tasks/a/delegation','source.txt']) {
    assert.throws(()=>plan('a',[],[scope]),/Protected|overlaps/);
  }
  plan('a',[],['.project-memory/tasks/a/out']);
  write('source.txt','新需求');
  assert.throws(()=>record('a','spawned',{agent:'a'}),/Stale/);
  record('a','closed',{reason:'换版'});
});
scenario('doctor diagnoses incomplete delegation history without modifying it',({pin,plan,deliver,accept,call,file})=>{
  pin('a');plan('a');deliver('a');accept('a');
  assert.equal(call('doctor').ok,true);
  const missing=file('.project-memory/tasks/a/delegation/spawned.json');
  fs.unlinkSync(missing);
  assert.equal(call('doctor').health['delegation-health'].ok,false);
  assert.throws(()=>call('delegation-status',{task:'a'}),/history/);
  assert.equal(fs.existsSync(missing),false);
});
scenario('backup verifies, previews and restores into a fresh directory only',({call,root,project,file})=>{
  const backup=path.join(root,'备份'),output=path.join(root,'恢复');
  call('archive',{input:file('source.txt'),kind:'excerpt',source:'试验',coverage:'完整'});
  const saved=call('backup',{output:backup});
  assert.equal(call('backup-verify',{project:backup}).manifestSha256,saved.manifestSha256);
  assert.equal(call('restore',{project:backup,output,'dry-run':true}).dryRun,true);
  assert.equal(fs.existsSync(output),false);
  assert.throws(()=>call('restore',{project:backup,output:project}),/exist/);
  assert.throws(()=>call('restore',{project:backup,output:path.join(backup,'copy')}),/outside/);
  assert.equal(call('restore',{project:backup,output}).doctorOk,true);
  assert.ok(call('search',{project:output,query:'桥西夜游'}).hits.length);
  assert.ok(!fs.existsSync(path.join(output,'backup-manifest.json')));
});
scenario('backup identifies added, modified, missing files and refuses incomplete restores',({root,call})=>{
  const backup=path.join(root,'bak'),output=path.join(root,'restored');
  call('backup',{output:backup});
  fs.writeFileSync(path.join(backup,'other.txt'),'外来文件');
  fs.unlinkSync(path.join(backup,'AGENTS.md'));
  fs.appendFileSync(path.join(backup,'.project-memory/current.md'),'changed');
  assert.equal(call('backup-verify',{project:backup}).failures.length,3);
  assert.throws(()=>call('restore',{project:backup,output}),/failed/);
  assert.ok(!fs.existsSync(output));
  fs.unlinkSync(path.join(backup,'backup-manifest.json'));
  assert.throws(()=>call('restore',{project:backup,output}),/Legacy/);
});
scenario('snapshot integrity is separate from availability of external sources',({call,root,remember,card})=>{
  remember(card(0));
  const backup=path.join(root,'bak'),output=path.join(root,'restored');
  call('backup',{output:backup});
  const result=call('restore',{project:backup,output});
  assert.equal(result.snapshotVerified,true);
  assert.equal(result.doctorOk,false);
  assert.equal(call('recall',{project:output,query:'山岚计划'}).hits[0].sourceState,'unavailable');
});
