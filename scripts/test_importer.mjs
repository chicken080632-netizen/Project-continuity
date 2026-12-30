import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {run} from './memory.mjs';
import {importer} from './importer.mjs';

function fixture(fn){
  const tmp=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'pc-chat-'));
  try{
    const root=path.join(tmp,'workspace'), input=path.join(tmp,'visible.json');
    fs.mkdirSync(root);
    run('init',{project:root});
    const save=(data,opts={})=>{
      fs.writeFileSync(input,Buffer.isBuffer(data)?data:JSON.stringify(data));
      return importer('import-chat',root,{input,...opts},run);
    };
    const status=opts=>importer('import-status',root,opts??{},run);
    fn({tmp,root,input,save,status,memory:path.join(root,'.project-memory')});
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
}
const msg=(seq,text,sessionId='演示')=>({sessionId,seq,id:'m'+seq,role:'user',text});

test('dry run, exact evidence locators, overlap, revisions, gap filling and review',()=>fixture(({root,save,status,memory,input})=>{
  const one=msg(1,'第一句\r\n第二句\n'),three=msg(3,'第三句');
  one.timestamp='2025-01-01T08:00:00+08:00';
  const opts={gap:'只导出可见文字'};
  const preview=save([one,three],{...opts,'dry-run':true});
  assert.equal(fs.existsSync(path.join(memory,'archive')),false);
  assert.equal(preview.committed,false);
  assert.deepEqual(status().sessions,[]);
  const first=save([one,three],opts);
  assert.deepEqual(first.sources,preview.sources);
  assert.equal(status({details:true}).sources[0].occurredAt,'2025-01-01T00:00:00.000Z');
  assert.equal(first.added,2);
  assert.deepEqual(first.sessions[0].gaps,[{from:2,to:2}]);
  assert.equal(first.sessions[0].contiguousThrough,1);
  assert.equal(first.sources[0].source.endLine,3);
  assert.equal(first.sources[1].source.startLine,4);
  const old=path.join(root,first.sources[0].source.path);
  assert.equal(fs.readFileSync(old,'utf8'),one.text+'\n'+three.text);
  const two=msg(2,'补充'),correction=msg(3,'第三句更正');
  const next=save([three,two,correction,two]);
  assert.deepEqual([next.added,next.revised,next.skipped],[1,1,2]);
  assert.equal(next.sources[1].revision,2);
  assert.deepEqual(next.sessions[0].gaps,[]);
  assert.equal(next.sessions[0].contiguousThrough,3);
  assert.equal(status().sessions[0].notes[0].gap,opts.gap);
  assert.equal(save([three,correction,two,one]).committed,false);
  assert.equal(status({details:true}).sources.length,4);
  assert.equal(status().batches,2);
  assert.equal(fs.readFileSync(old,'utf8'),one.text+'\n'+three.text);
  assert.deepEqual(run('verify',{project:root}),{ok:true,checked:2,failures:[]});
  fs.writeFileSync(input,JSON.stringify({id:'example',source:first.sources[0].source,
    quote:'第一句\n第二句',title:'导入测试',summary:'合成原文',cues:['测试'],status:'proposed'}));
  assert.deepEqual(run('remember',{project:root,input}).saved,['example']);
  const covered=run('coverage',{project:root}).sources.find(s=>s.path===first.sources[0].source.path);
  assert.deepEqual(covered.pending,[{startLine:4,endLine:4}]);
}));

test('JSONL, explicit session, body aliases, weak identity, project and restore isolation',()=>fixture(({tmp,root,save,status})=>{
  const input=path.join(tmp,'test.jsonl');
  const row={messageId:'a',content:'同文',role:'assistant'};
  fs.writeFileSync(input,'\uFEFF'+[row,{...row,messageId:'b'},row].map(x=>JSON.stringify(x)).join('\r\n'));
  const ingest=(project,session)=>importer('import-chat',project,{input,session},run);
  assert.throws(()=>ingest(root,undefined));
  assert.equal(ingest(root,'s1').added,2);
  assert.equal(ingest(root,'s2').added,2);
  assert.equal(status({session:'s2',details:true}).sources.length,2);
  const weak={role:'user',text:'是'};
  const result=save({sessionId:'s1',messages:[weak,weak,{...weak,seq:9},{...weak,seq:10}]});
  assert.equal(result.sessions[0].fingerprintOnly,1);
  assert.equal(result.added,3);
  assert.deepEqual(result.sessions[0].gaps,[{from:1,to:8}]);
  const separate=path.join(tmp,'separate');
  fs.mkdirSync(separate);
  run('init',{project:separate});
  assert.equal(ingest(separate,'s1').added,2);
  const backup=path.join(tmp,'backup'),restored=path.join(tmp,'restored');
  run('backup',{project:root,output:backup});
  assert.equal(run('backup-verify',{project:backup}).ok,true);
  assert.equal(run('restore',{project:backup,output:restored}).snapshotVerified,true);
  assert.equal(ingest(restored,'s1').skipped,3);
}));

test('bad input, secrets, mixed scopes and identity conflicts fail the whole batch',()=>fixture(({root,input,save,status})=>{
  const first=msg(1,'ok');
  save(first);
  const second=msg(2,'next');
  for(const bad of [{role:'system'},{role:'tool'},{reasoning:'hidden'},{seq:0},{id:'changed'},{id:'m1'},
    {text:'password=fake-value'},{text:'\0'},{text:'\ud800'},{content:'other'},{seq:1},{text:'x'.repeat(16001)}]){
    assert.throws(()=>save([second,{...second,...bad}]));
  }
  assert.throws(()=>save([second],{session:'different'}));
  assert.throws(()=>save([second],{gap:'--dry-run'}));
  assert.throws(()=>save([second],{session:undefined}));
  assert.throws(()=>save([second,msg(3,'other','s2')],{gap:'unclear'}));
  assert.throws(()=>save(Buffer.from([0xff])));
  fs.writeFileSync(input,'{"broken":"no echo in errors"');
  assert.throws(()=>importer('import-chat',root,{input},run),/^Error: Invalid JSON or JSONL\./);
  assert.equal(status().sessions[0].messages,1);
  assert.equal(status().batches,1);
}));

test('interrupted staging never counts, retry is safe, damaged checkpoints block writes',()=>fixture(({root,memory,save,status})=>{
  const first=save([msg(1,'原文')]);
  const stage=path.join(memory,'.import-interrupted');
  fs.mkdirSync(stage);
  fs.writeFileSync(path.join(stage,'payload'),'partial');
  assert.deepEqual(status().staging,['.import-interrupted']);
  const rename=fs.renameSync;
  try{
    fs.renameSync=()=>{throw Error('injected rename error');};
    assert.throws(()=>save(msg(2,'新文')),/injected/);
  }finally{fs.renameSync=rename;}
  assert.equal(status().batches,1);
  assert.deepEqual(status().staging,['.import-interrupted']);
  const second=save([msg(1,'原文'),msg(2,'新文')]);
  assert.equal(second.added,1);
  const meta=path.join(memory,'archive',second.archiveId,'record.json');
  const original=fs.readFileSync(meta,'utf8');
  fs.writeFileSync(meta,original.replace('m2','m3'));
  assert.throws(()=>status(),/integrity/);
  fs.writeFileSync(meta,original);
  fs.writeFileSync(path.join(root,first.sources[0].source.path),'已改');
  assert.throws(()=>save(msg(3,'更多')),/integrity/);
  assert.equal(fs.readdirSync(path.join(memory,'archive')).length,2);
}));

test('documented JSON and JSONL batches round trip without duplicating earlier messages',()=>fixture(({tmp,root,save})=>{
  const docs=fs.readFileSync(new URL('../references/importer.md',import.meta.url),'utf8');
  const [first,second,locator]=[...docs.matchAll(/`{3}jsonl?\r?\n([\s\S]*?)`{3}/g)].map(m=>m[1]);
  const preview=save(JSON.parse(first),{'dry-run':true,gap:'附件未导出'});
  assert.deepEqual(preview.sources[0].source,JSON.parse(locator));
  const inserted=save(JSON.parse(first),{gap:'附件未导出'});
  assert.equal(inserted.added,2);
  const input=path.join(tmp,'more.jsonl');
  fs.writeFileSync(input,second);
  const next=importer('import-chat',root,{input},run);
  assert.deepEqual([next.added,next.revised,next.skipped],[1,1,1]);
  assert.equal(next.sessions[0].contiguousThrough,3);
  assert.equal(importer('import-chat',root,{input},run).skipped,3);
}));

test('doctor checks import metadata even when payload hash is unchanged',()=>fixture(({root,save,memory})=>{
  const result=save([msg(1,'时间测试')]);
  const file=path.join(memory,'archive',result.archiveId,'record.json');
  const data=JSON.parse(fs.readFileSync(file,'utf8'));
  data.entries[0].seq=100;
  fs.writeFileSync(file,JSON.stringify(data));
  const d=run('doctor',{project:root});
  assert.equal(d.health.imports.ok,false);
  assert.equal(d.coreOk,false);
}));

test('another writer winning the same batch number cannot be overwritten',()=>fixture(({root,save,status})=>{
  const rename=fs.renameSync;
  let winner;
  try{
    fs.renameSync=(from,to)=>{
      fs.renameSync=rename;
      winner=save([msg(1,'先提交')]);
      return rename(from,to);
    };
    assert.throws(()=>save([msg(2,'后提交')]));
  }finally{fs.renameSync=rename;}
  assert.equal(status().batches,1);
  assert.deepEqual(status().staging,[]);
  assert.equal(fs.readFileSync(path.join(root,winner.sources[0].source.path),'utf8'),'先提交');
  assert.equal(save([msg(2,'后提交')]).added,1);
  assert.equal(status().sessions[0].contiguousThrough,2);
}));
