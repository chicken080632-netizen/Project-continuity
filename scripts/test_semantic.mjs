import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import {run} from './memory.mjs';

function fixture(t) {
  const project=fs.mkdtempSync(path.join(os.tmpdir(),'pc-v3-'));
  t.after(()=>fs.rmSync(project,{recursive:true,force:true}));
  const file=name=>path.join(project,name);
  const call=(cmd,params={})=>run(cmd,{project,...params});
  call('init');
  const add=(id,title,summary,supersedes=[])=>{
    fs.writeFileSync(file(id+'.md'),summary);
    const input=file('input.json');
    fs.writeFileSync(input,JSON.stringify({id,title,cues:[title],summary,quote:summary,
      source:{path:id+'.md',startLine:1,endLine:1},supersedes,status:'confirmed'}));
    call('remember',{input});
  };
  add('children','儿童互动区','亲子家庭可在二楼参加趣味游戏');
  add('parking','停车安排','自驾车辆统一驶入地下车库');
  return {call,file,add,index:file('.project-memory/semantic/embeddings.json')};
}

test('missing runtime keeps local cue retrieval available without writing an index',t=>{
  const {call,file,index}=fixture(t);
  const env=process.env.PC_EMBED_RUNTIME;
  t.after(()=>{if(env===undefined) delete process.env.PC_EMBED_RUNTIME;else process.env.PC_EMBED_RUNTIME=env;});
  process.env.PC_EMBED_RUNTIME=file('absent.json');
  const result=call('recall',{semantic:true,query:'停车'});
  assert.equal(result.hits[0].id,'parking');
  assert.equal(result.mode,'local-cue-matching');
  assert.equal(result.warningCount,1);
  assert.equal(call('semantic-status',{details:true}).ok,false);
  assert.equal(call('semantic-index',{'dry-run':true}).toEmbed,2);
  assert.throws(()=>call('semantic-index'),/runtime/);
  assert.ok(!fs.existsSync(index));
  assert.throws(()=>call('recall',{semantic:true,query:'儿童',threshold:2}),/threshold/);
});
test('corrupt cache cannot overrule evidence or break lexical results',t=>{
  const {call,index}=fixture(t);
  fs.mkdirSync(path.dirname(index));
  fs.writeFileSync(index,'{"items":[]}');
  assert.throws(()=>call('semantic-status'),/Invalid semantic/);
  const result=call('recall',{semantic:true,query:'儿童'});
  assert.ok(result.warningCount>0);
  assert.equal(result.hits[0].id,'children');
  assert.equal(call('recall',{query:'儿童'}).warningCount,0);
  assert.equal(fs.readFileSync(index,'utf8'),'{"items":[]}');
});
test('optional real ONNX: paraphrase, stale evidence, incremental cache, following a replacement and rebuilding',t=>{
  const {call,file,add,index}=fixture(t);
  if(!call('semantic-status').configured) return t.skip('Local EmbeddingGemma runtime not configured');
  const query='给小孩玩的地方';
  assert.equal(call('recall',{query}).hits.length,0);
  assert.equal(call('semantic-index').embedded,2);
  const before=fs.readFileSync(index);
  const result=call('recall',{query,semantic:true});
  assert.equal(result.hits[0].id,'children');
  assert.equal(result.hits[0].matchType,'semantic');
  assert.ok(result.hits[0].similarity>=0.32);
  assert.deepEqual(fs.readFileSync(index),before);
  fs.writeFileSync(file('children.md'),'改为其他场地');
  assert.ok(!call('recall',{query,semantic:true}).hits.some(h=>h.id==='children'));
  fs.writeFileSync(file('children.md'),'亲子家庭可在二楼参加趣味游戏');
  add('new','最新安排','移至三层东厅',['children']);
  assert.equal(call('semantic-status').pending,1);
  const update=call('semantic-index');
  assert.equal(update.reused,2);
  assert.equal(update.embedded,1);
  const hit=call('recall',{query,semantic:true,follow:true}).hits[0];
  assert.equal(hit.id,'new');
  assert.equal(hit.matchedVia,'children');
  fs.appendFileSync(index,'bad');
  assert.equal(call('semantic-index',{rebuild:true}).embedded,3);
  assert.equal(call('semantic-status').fresh,3);
});
