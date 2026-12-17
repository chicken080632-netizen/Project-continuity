import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { local, load, evidence } from './reliability.mjs';

export const continuityCommands = ['resume', 'impact', 'trace', 'recall-eval', 'handoff', 'handoff-verify'];
const memory = '.project-memory';
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const required = (value, name) => {
  if (typeof value !== 'string' || !value.trim()) throw Error('Missing or invalid ' + name);
  return value;
};
function relative(root, name) {
  required(name, 'path');
  if (path.win32.isAbsolute(name) || name.includes(':')) throw Error('Expected project-relative path');
  const canonical = path.relative(root, local(root, name)).split(path.sep).join('/');
  if (canonical.split('/').some(part => /^\.(git|aws|codex|agents)$/i.test(part) || /^\.env(?:\.|$)/i.test(part))) throw Error('Excluded path: ' + canonical);
  return canonical;
}
function read(root, name, cap = 16 * 1024 * 1024) {
  const file = local(root, relative(root, name));
  const info = fs.statSync(file);
  if (!info.isFile() || info.size > cap) throw Error('Expected a regular file within size limit: ' + name);
  return fs.readFileSync(file);
}
const input = opts => JSON.parse(fs.readFileSync(required(opts.input, '--input'), 'utf8').replace(/^\uFEFF/, ''));
function status(root, source) {
  try { return evidence(root, source).sha256 === source.sha256 ? 'unchanged' : 'changed'; }
  catch { return 'unavailable'; }
}
function listTasks(root, warnings) {
  const dir = local(root, memory + '/tasks');
  if (!fs.existsSync(dir)) return [];
  const tasks = [];
  for (const id of fs.readdirSync(dir).sort()) {
    try {
      if (!/^[a-z0-9][a-z0-9_-]{0,79}$/.test(id)) throw Error('Invalid task ID');
      const base = memory + '/tasks/' + id;
      if (!fs.existsSync(local(root, base + '/revision.json'))) continue;
      const pin = JSON.parse(read(root, base + '/revision.json'));
      if (!Array.isArray(pin.sources) || !pin.sources.length) throw Error('Missing pinned sources');
      const deliveryPath = base + '/delivery.json';
      const delivery = fs.existsSync(local(root, deliveryPath)) ? JSON.parse(read(root, deliveryPath)) : null;
      tasks.push({id, base, pin, delivery});
    } catch (e) { warnings.push({task:id, error:e.message}); }
  }
  return tasks;
}
export function continuity(command, root, opts, run) {
  const invoke = (name, options = {}) => run(name, {...options, project:root});
  const warnings = [];
  if (command === 'resume') {
    const query = required(opts.query, '--query');
    const budget = Number(opts.budget ?? 1200);
    if (!Number.isInteger(budget) || budget < 300 || budget > 20000) throw Error('Budget must be 300..20000 characters');
    const sections = [];
    let recalled = invoke('recall', {query, limit:5, follow:true,semantic:opts.semantic,threshold:opts.threshold});
    const semanticMode=opts.semantic?recalled.mode:undefined;
    if (!recalled.hits.length) {
      const words = [...new Intl.Segmenter('zh', {granularity:'word'}).segment(query)]
        .filter(part=>part.isWordLike && part.segment.length>=2)
        .map(part=>part.segment);
      if (words.length && words.join(' ')!==query) {
        const segmented=invoke('recall',{query:words.slice(0,20).join(' '),limit:5,follow:true});
        if(segmented.hits.length) recalled={...segmented,warningCount:Math.max(recalled.warningCount,segmented.warningCount)};
      }
    }
    const clipped=[];
    function add(label, body, max) {
      if(body.length>max) {
        clipped.push(label);
        body=body.slice(0,max-1).replace(/[\uD800-\uDBFF]$/,'')+'…';
      }
      sections.push(label+'\n'+body);
    }
    add('接续任务',query,Math.floor(budget*0.1));
    if(recalled.warningCount) sections.push('检索异常 '+recalled.warningCount+' 条，需复核');
    const remaining=budget-sections.join('\n\n').length-50;
    const cardBudget=Math.floor(remaining*0.46);
    const entries=recalled.hits.map(h => {
      const conflicts = [...h.replacedBy, ...h.replacementNeedsReview];
      const source=h.source.path + ':' + h.source.startLine + '-' + h.source.endLine;
      const header=[h.effectiveStatus,h.sourceState,h.id,h.matchedVia?'经 '+h.matchedVia:'',h.matchType==='semantic'?'语义候选':''].filter(Boolean);
      if(header.join(' | ').length+source.length+30>cardBudget) {
        if(!clipped.includes('原文定位')) clipped.push('原文定位');
        return [...header,h.summary].join(' | ');
      }
      return [...header,source,conflicts.length ? '替代关系 '+conflicts.join(', ') : '',h.summary].filter(Boolean).join(' | ');
    });
    if(recalled.totalMatches>entries.length) clipped.push('候选数量');
    add('相关记忆',entries.join('\n')||'无卡片命中，换特征词或 search 查原文。',cardBudget);
    for (const [file,label] of [['requirements.md','有效要求'],['current.md','当前进展与下一步']]) {
      const max=Math.floor(remaining*0.27);
      try {
        let body=read(root, memory + '/' + file).toString('utf8').trim();
        if(file==='current.md'&&body.length>max) {
          const heading=/^#{1,4}\s*[^\r\n]*(?:下一步|next steps?)[^\r\n]*$/im.exec(body);
          if(heading&&heading.index>0) {
            const next=body.slice(heading.index+heading[0].length).trimStart().split(/^#{1,4}\s/m)[0].trim();
            if(next) body='下一步 '+next+'\n'+body.slice(0,heading.index).trimEnd();
            if(next&&!clipped.includes(label)&&body.length<=max) clipped.push(label);
          }
        }
        add(label,body,max);
      }
      catch(e) { add(label,'读取失败 '+e.message,max); }
    }
    sections.push('请核对最新需求与原文。');
    return {brief:sections.join('\n\n'),budget,truncated:clipped.length>0,clipped,...(semanticMode?{mode:semanticMode}:{})};
  }
  if (command === 'impact') {
    const source = relative(root, opts.source);
    const same = name => {
      const normalized = relative(root, name);
      return process.platform === 'win32' ? normalized.toLowerCase() === source.toLowerCase() : normalized === source;
    };
    const tasks = [];
    for (const task of listTasks(root,warnings)) {
      try {
        if (!task.pin.sources.some(s=>same(s.path))) continue;
        tasks.push({task:task.id, revision:task.pin.revision, artifacts:(task.delivery?.artifacts??[]).map(a=>a.path), verification:invoke(task.delivery?'task-verify':'task-check',{task:task.id})});
      } catch(e) { warnings.push({task:task.id,error:e.message}); }
    }
    const cards = load(root,'cues',warnings);
    const direct = cards.filter(c=>{
      try { return same(c.source.path); }
      catch(e) { warnings.push({card:c.id,error:e.message}); return false; }
    });
    const ids = new Set(direct.map(c=>c.id));
    const indirect = new Set(direct.flatMap(c=>[...c.related,...c.supersedes]));
    for (const card of cards) if ([...card.related,...card.supersedes].some(id=>ids.has(id))) indirect.add(card.id);
    return {source, tasks, cards:direct.map(c=>({id:c.id,state:status(root,c.source)})), reviewCardIds:[...indirect].filter(id=>!ids.has(id)), warnings, note:'Direct matches are file references. Review indirect effects and dependencies absent from the records.'};
  }
  if (command === 'trace') {
    const id = required(opts.card,'--card');
    const cards = load(root,'cues',warnings);
    const card = cards.find(c=>c.id===id);
    if (!card) throw Error('Unknown card: ' + id);
    const visited = new Set([id]), queue = [id], lineage = [];
    while(queue.length && lineage.length < 30) {
      const current = queue.shift();
      const node = cards.find(c=>c.id===current);
      const neighbors = [...(node?.supersedes??[]),...cards.filter(c=>c.supersedes.includes(current)).map(c=>c.id)];
      for (const next of neighbors) {
        if (visited.has(next)) continue;
        if (lineage.length===30) break;
        visited.add(next); queue.push(next);
        const linked = cards.find(c=>c.id===next);
        lineage.push(linked ? {id:next,title:linked.title,source:linked.source,sourceState:status(root,linked.source),supersedes:linked.supersedes} : {id:next,sourceState:'missing-card'});
      }
    }
    const byTime = (a,b)=>a.createdAt.localeCompare(b.createdAt)||a.id.localeCompare(b.id);
    const feedback = load(root,'feedback',warnings).filter(f=>f.card===id).sort(byTime);
    const resolutions = load(root,'resolutions',warnings).sort(byTime);
    return {card, sourceState:status(root,card.source), related:card.related, lineage, lineageLimitReached:lineage.length===30,
      feedback:feedback.slice(-20).map(f=>({...f,sourceState:status(root,f.source), resolutions:resolutions.filter(r=>r.feedback===f.id).slice(-20).map(r=>({...r,sourceState:status(root,r.source)}))})), feedbackTotal:feedback.length,warnings};
  }
  if (command === 'recall-eval') {
    const cases = input(opts);
    if (!Array.isArray(cases) || !cases.length || cases.length > 500) throw Error('Expected 1..500 evaluation cases');
    const names = new Set();
    const results = cases.map(test=>{
      const name = required(test.name,'case name');
      if (names.has(name)) throw Error('Duplicate case name: ' + name);
      names.add(name);
      const expected = test.expected ?? [], forbidden = test.forbidden ?? [];
      if (![expected,forbidden].every(xs=>Array.isArray(xs)&&xs.every(s=>typeof s==='string'&&s.trim()))) throw Error('Expected card ID arrays');
      if (test.first!==undefined) required(test.first,'first card ID');
      if (!expected.length && !forbidden.length && test.noHits!==true && !test.first) throw Error('Case needs an expectation: ' + name);
      const recall = invoke('recall',{query:required(test.query,'query'),limit:test.limit??5,'current-only':test.currentOnly===true,follow:test.follow===true,semantic:test.semantic??opts.semantic,threshold:test.threshold??opts.threshold});
      const actual = recall.hits.map(h=>h.id);
      const missing = expected.filter(id=>!actual.includes(id));
      const unexpected = forbidden.filter(id=>actual.includes(id));
      const firstMismatch = test.first!==undefined && actual[0]!==test.first;
      return {name, actual, missing, unexpected, firstMismatch, warnings:recall.warnings, ok:!missing.length&&!unexpected.length&&!firstMismatch&&!recall.warnings.length&&(!test.noHits||!actual.length)};
    });
    return {ok:results.every(r=>r.ok), passed:results.filter(r=>r.ok).length,total:results.length,results};
  }
  if (command === 'handoff') {
    const selection = input(opts);
    if (!Array.isArray(selection.files) || selection.files.length > 200 || (!selection.files.length&&!selection.task)) throw Error('Select files or a pinned task');
    const files = new Set(selection.files.map(p=>relative(root,p)));
    if (selection.task) {
      const task = listTasks(root,warnings).find(t=>t.id===selection.task);
      if (!task) throw Error('Unknown pinned task');
      const verified = invoke(task.delivery?'task-verify':'task-check',{task:task.id});
      if (!verified.ok) throw Error('Task sources or delivery changed; verify before packaging');
      files.add(task.base+'/revision.json');
      if (task.delivery) files.add(task.base+'/delivery.json');
      for(const entry of [...task.pin.sources,...(task.delivery?.artifacts??[])]) files.add(relative(root,entry.path));
    }
    if (files.has('handoff-manifest.json')) throw Error('Reserved manifest path');
    const entries = [];
    let totalBytes = 0;
    for (const file of files) {
      const bytes = read(root,file);
      totalBytes += bytes.length;
      if(totalBytes > 64*1024*1024 || entries.length >= 200) throw Error('Package exceeds 64 MiB or 200 files');
      entries.push({path:file,bytes:bytes.length,sha256:hash(bytes)});
    }
    const manifest = {schema:'project-continuity/handoff/1', task:selection.task??null, files:entries, totalBytes};
    if (opts['dry-run']) return {dryRun:true,...manifest,warnings};
    const requested = path.resolve(required(opts.output,'--output'));
    const output = path.join(fs.realpathSync(path.dirname(requested)),path.basename(requested));
    const memRoot = local(root,memory);
    const rel = path.relative(memRoot,output);
    if (!rel || (!path.isAbsolute(rel) && rel!=='..' && !rel.startsWith('..'+path.sep))) throw Error('Output must be outside project memory');
    fs.mkdirSync(output);
    for(const entry of entries) {
      const bytes=read(root,entry.path);
      if(bytes.length!==entry.bytes||hash(bytes)!==entry.sha256) throw Error('Source changed while packaging: '+entry.path);
      const dest=local(output,entry.path);
      fs.mkdirSync(path.dirname(dest),{recursive:true});
      fs.writeFileSync(dest,bytes,{flag:'wx'});
    }
    if (selection.task) {
      const verified = run(fs.existsSync(local(output,memory+'/tasks/'+selection.task+'/delivery.json'))?'task-verify':'task-check',{project:output,task:selection.task});
      if (!verified.ok) throw Error('Packaged task failed verification');
    }
    fs.writeFileSync(path.join(output,'handoff-manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
    return {output,...manifest,warnings};
  }
  const manifest = JSON.parse(read(root,'handoff-manifest.json'));
  if(manifest.schema!=='project-continuity/handoff/1'||!Array.isArray(manifest.files)||!manifest.files.length||manifest.files.length>200) throw Error('Invalid handoff manifest');
  const failures = [], seen=new Set();
  let checkedBytes=0;
  for(const item of manifest.files) {
    try {
      const name=relative(root,item.path);
      if(seen.has(name)||name==='handoff-manifest.json') throw Error('Duplicate or reserved path');
      seen.add(name);
      const bytes=read(root,name);
      checkedBytes+=bytes.length;
      if(bytes.length!==item.bytes||hash(bytes)!==item.sha256) throw Error('Hash or size mismatch');
    } catch(e) {failures.push({path:item?.path,error:e.message});}
  }
  if(checkedBytes!==manifest.totalBytes||checkedBytes>64*1024*1024) failures.push({error:'Package size mismatch'});
  return {ok:!failures.length,checked:manifest.files.length,failures};
}
