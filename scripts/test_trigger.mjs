import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {run} from './memory.mjs';

test('empty evaluation is explicitly untested, duplicates and forbidden spawns cannot pass',t=>{
  const project=fs.mkdtempSync(path.join(os.tmpdir(),'pc-metrics-'));
  t.after(()=>fs.rmSync(project,{recursive:true,force:true}));
  const initial=run('trigger-eval',{project,details:true});
  assert.equal(initial.mode,'not-tested');
  assert.equal(initial.missing,120);
  const input=path.join(project,'mock.json');
  function evaluate(rows){
    fs.writeFileSync(input,JSON.stringify(rows));
    return run('trigger-eval',{input,project});
  }
  const mocks=initial.cases.flatMap(({id,group})=>[1,2,3].map(repeat=>{
    const expected=group!=='unrelated';
    return {id,repeat,chat:id+repeat,loaded:expected,evidenceRead:expected,projectCorrect:expected,
      workerSpawned:group==='parallel',delivered:true};
  }));
  assert.equal(evaluate(mocks).ok,true);
  assert.equal(evaluate(mocks.slice(0,2)).ok,false);
  assert.throws(()=>evaluate([mocks[0],mocks[0]]),/duplicate/);
  mocks.find(row=>row.id==='s08').workerSpawned=true;
  assert.deepEqual(evaluate(mocks).issues,[{key:'s08/1',failures:['workerSpawned']}]);
  mocks.at(-1).loaded=null;
  assert.equal(evaluate(mocks).metrics.unrelated.loaded.observed,59);
});
