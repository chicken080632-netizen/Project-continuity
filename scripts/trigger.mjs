import fs from 'node:fs';
const read=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const signals=['loaded','projectCorrect','evidenceRead','workerSpawned','delivered'];
export function triggerEval(opts) {
  const cases=read(new URL('../assets/trigger-cases.json',import.meta.url));
  const expected=cases.length*3;
  const rows=opts.input===undefined?[]:read(opts.input);
  if(!Array.isArray(rows)||rows.length>expected)throw Error('Invalid observations');
  const seen=new Set(),chats=new Set(),issues=[];
  const group=()=>({runs:0,passed:0,charsMeasured:0,mainChars:0,...Object.fromEntries(signals.map(k=>[k,{observed:0,yes:0}]))});
  const metrics={parallel:group(),solo:group(),unrelated:group()};
  for(const r of rows) {
    const rule=cases.find(c=>c.id===r?.id);
    const key=r?.id+'/'+r?.repeat;
    if(!rule||![1,2,3].includes(r.repeat)||seen.has(key)||typeof r.chat!=='string'||!r.chat.trim()||chats.has(r.chat.trim()))throw Error('Unknown case, invalid repeat or duplicate chat');
    seen.add(key);chats.add(r.chat.trim());
    const g=metrics[rule.group];
    g.runs++;
    const failures=[];
    for(const k of signals){
      if(r[k]===null) {
        if(rule.group!=='unrelated'||!['projectCorrect','evidenceRead'].includes(k))failures.push(k+' unknown');
        continue;
      }
      if(typeof r[k]!=='boolean')throw Error('Expected boolean or null for '+k);
      g[k].observed++;if(r[k])g[k].yes++;
      const wanted=k==='workerSpawned'?rule.group==='parallel':k==='delivered'||rule.group!=='unrelated';
      if(r[k]!==wanted)failures.push(k);
    }
    if(r.mainChars!=null){
      if(!Number.isSafeInteger(r.mainChars)||r.mainChars<0)throw Error('Invalid mainChars');
      g.charsMeasured++;g.mainChars+=r.mainChars;
    }
    if(failures.length)issues.push({key,failures});else g.passed++;
  }
  const complete=seen.size===expected;
  return {ok:opts.input===undefined||complete&&!issues.length,mode:!seen.size?'not-tested':complete?'complete':'partial',
    expected,observed:seen.size,missing:expected-seen.size,metrics,issues,
    ...(opts.details?{cases,remaining:cases.flatMap(c=>[1,2,3].map(n=>c.id+'/'+n)).filter(key=>!seen.has(key))}:{}),
    note:'User-supplied independent observations. Does not start chats or verify host logs.'};
}
