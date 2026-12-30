import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import {run} from './memory.mjs';

function chunk(type, data = Buffer.alloc(0)) {
  const bytes = Buffer.concat([Buffer.from(type),data]);
  let crc = 0xffffffff;
  for (const b of bytes) {
    crc ^= b;
    for (let i=0; i<8; i++) crc = (crc >>> 1) ^ ((crc & 1) * 0xedb88320);
  }
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length);
  bytes.copy(out,4);
  out.writeUInt32BE((~crc) >>> 0,out.length-4);
  return out;
}
function png(scanline, type=6, extra=[], height=1) {
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a','hex'),
    chunk('IHDR', Buffer.from([0,0,0,2,0,0,0,height,8,type,0,0,0])),
    ...extra, chunk('IDAT',deflateSync(Buffer.from(scanline))), chunk('IEND')
  ]);
}
// Sub-filter reconstructs alpha [255,0]. A stored zero delta would instead be opaque.
const transparent = png([1,1,2,3,255,3,2,1,1]);
const opaque = png([1,1,2,3,255,3,2,1,0]);
const final = {path:'art/f.png',width:2,height:1,ratio:'2:1',transparent:true};
const brief = {revision:'r1',references:[{path:'ref.png',role:'style'}],finals:[final],process:'art/log.md'};

function fixture(t, spec=brief, pixels=transparent, bound=['art/f.png','art/log.md']) {
  const project = fs.mkdtempSync(path.join(process.cwd(),'.image-test-'));
  t.after(() => fs.rmSync(project,{recursive:true,force:true}));
  const file = name => path.join(project,name);
  const put = (name,data) => { fs.writeFileSync(file(name),data); return file(name); };
  run('init',{project});
  const opts = {project,task:'poster'};
  const call = (cmd,value) => run(cmd,{...opts,input:put('in.json',JSON.stringify({revision:'r1',...value}))});
  const record = (stage,extra) => call('delegation-record',{stage,...extra});
  const image = (cmd,extra={}) => run(cmd,{...opts,...extra});
  const input = put('brief.json',JSON.stringify(spec));
  put('ref.png',opaque);
  call('task-pin',{sources:['brief.json','ref.png']});
  record('planned',{role:'visual',reason:'test',acceptance:'poster',dependencies:[],writePaths:['art']});
  record('spawned',{agent:'offline-fixture'});
  fs.mkdirSync(file('art'));
  put('art/f.png',pixels);
  put('art/log.md','LOCAL PROMPT ONLY');
  put('external.png',pixels);
  record('returned',{agent:'offline-fixture',result:'done'});
  if (bound) call('task-bind',{artifacts:bound});
  return {project,put,file,record,create:(dry=false)=>image('image-receipt',{input,'dry-run':dry}),
    verify:()=>image('image-verify'),other:()=>image('image-receipt',{input:file('in.json')})};
}

test('dry run, minimal output, pinned references, accepted recheck and changed pixels',t=>{
  const {project,file,put,record,create,verify,other} = fixture(t);
  assert.throws(other,/pinned/);
  const preview = create(true);
  assert.equal(preview.dryRun,true);
  assert.equal(fs.existsSync(preview.receipt),false);
  const result = create();
  assert.deepEqual(result.finals,[file('art/f.png')]);
  assert.equal(result.verified,false);
  assert.doesNotMatch(JSON.stringify(result),/LOCAL PROMPT|ref.png|log.md/);
  const saved = JSON.parse(fs.readFileSync(result.receipt));
  assert.equal(saved.references[0].role,'style');
  assert.equal(saved.finals[0].minAlpha,0);
  assert.equal(saved.finals[0].maxAlpha,255);
  assert.match(saved.finals[0].sha256,/^[0-9a-f]{64}$/);
  assert.throws(()=>create(),/already exists/);
  assert.equal(verify().verified,true);
  assert.equal(record('accepted',{review:'fixture reviewed',actual:{elapsed:10,rework:2}}).imageVerified,true);
  const plan={task:'poster review',streams:[{id:'poster',role:'visual',effort:8,revision:'r1',writePaths:['art']}]};
  assert.equal(run('plan',{project,input:put('plan.json',JSON.stringify(plan))}).actual.reworkSum,2);
  assert.equal(run('delegation-health',{project}).ok,true);
  assert.equal(verify().ok,true);
  put('art/f.png',opaque);
  assert.throws(verify,/Stale/);
});

test('changed receipt, process, reference and closed task cannot be verified',t=>{
  const {put,create,verify,record} = fixture(t);
  const {receipt} = create();
  const original = fs.readFileSync(receipt);
  const changed = JSON.parse(original);
  changed.finals[0].width = 20;
  fs.writeFileSync(receipt,JSON.stringify(changed));
  assert.throws(verify,/receipt mismatch/);
  assert.throws(()=>record('accepted',{review:'bad receipt'}),/receipt mismatch/);
  fs.writeFileSync(receipt,original);
  put('art/log.md','revised'); assert.throws(verify,/verification failed/);
  put('art/log.md','LOCAL PROMPT ONLY');
  put('ref.png',transparent); assert.throws(verify,/Stale/);
  put('ref.png',opaque);
  record('closed',{reason:'cancelled'}); assert.throws(verify,/returned/);
});

test('indexed PNG transparency, ratio only, no process or reference',t=>{
  const indexed = png([0,1,0],3,[chunk('PLTE',Buffer.from([0,0,0,0,0,255])),chunk('tRNS',Buffer.from([128]))]);
  const spec = {revision:'r1',references:[],finals:[{path:final.path,ratio:'2:1',transparent:true}]};
  const {create,verify} = fixture(t,spec,indexed,[final.path]);
  const {receipt} = create();
  assert.equal(JSON.parse(fs.readFileSync(receipt)).finals[0].minAlpha,128);
  assert.equal(verify().ok,true);
});

test('all five PNG filters reconstruct opaque grayscale-alpha rows',t=>{
  const pixels = png([
    0,21,255,22,255,
    1,21,255,1,0,
    2,0,0,0,0,
    3,11,128,1,0,
    4,0,0,0,0
  ],4,[],5);
  const spec = {...brief,finals:[{path:final.path,width:2,height:5,transparent:false}]};
  const {create,verify} = fixture(t,spec,pixels);
  create();
  assert.equal(verify().ok,true);
});

for (const [name,edit,pattern,pixels,bound] of [
  ['revision',{revision:'r0'},/Revision/],
  ['reference role',{references:[{path:'ref.png'}]},/reference/],
  ['unfixed reference',{references:[{path:'external.png',role:'style'}]},/reference/],
  ['scope',{finals:[{...final,path:'external.png'}]},/scope/,transparent,['external.png','art/log.md']],
  ['noncanonical path',{finals:[{...final,path:'art/../external.png'}]},/canonical/],
  ['missing process',{},/not bound/,transparent,[final.path]],
  ['extra delivery',{},/Unexpected bound/,transparent,[final.path,'art/log.md','external.png']],
  ['missing binding',{},/ENOENT|delivery/i,transparent,null],
  ['dimensions',{finals:[{...final,height:2}]},/Dimension/],
  ['ratio',{finals:[{...final,ratio:'1:1'}]},/Ratio/],
  ['opaque alpha',{},/Transparency/,opaque],
  ['invisible image',{},/invisible/,png([0,0,0,0,0,0,0,0,0])],
  ['corrupt CRC',{},/CRC/,Buffer.concat([transparent.subarray(0,-1),Buffer.from([0])])],
  ['invalid filter',{},/filter/,png([5,0,0,0,255,0,0,0,0])],
  ['unsupported format',{},/Unverified/,Buffer.from('other image')]
]) test('reject '+name,t=>{
  const {create} = fixture(t,{...brief,...edit},pixels,bound);
  assert.throws(()=>create(),pattern);
});
