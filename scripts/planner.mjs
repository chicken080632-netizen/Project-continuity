// Read-only estimates. The caller supplies current permissions and free worker slots.
import fs from 'node:fs';
import { local } from './reliability.mjs';

const identifier = /^[a-z0-9][a-z0-9_-]{0,79}$/;
const complexity = {small: 2, medium: 6, large: 12};
const contains = (a,b) => a === b || b.startsWith(a + '/');
const canonical = s => s.normalize('NFC').toLowerCase();
const overlaps = (a,b) => a.some(x => b.some(y => contains(x,y) || contains(y,x)));

function check(condition, message) {
  if (!condition) throw Error(message);
}
function fields(value, keys) {
  check(value && typeof value === 'object' && !Array.isArray(value), 'Expected an object');
  for (const key of Object.keys(value)) check(keys.includes(key), 'Unknown field: ' + key);
}
function integer(n, low, high, key) {
  check(Number.isSafeInteger(n) && low <= n && n <= high, 'Invalid ' + key);
  return n;
}
function scope(root, id, value) {
  check(typeof value === 'string' && value.length <= 1024 &&
    !/[\\:*?"<>|\x00-\x1f]/.test(value) && value.split('/').every(part =>
      part && !/[. ]$/.test(part) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(part)),
    'Invalid write path');
  local(root,value);
  check(!/^(AGENTS\.md|\.git|\.codex|\.agents)(\/|$)/i.test(value), 'Protected write path');
  if (/^\.project-memory(\/|$)/i.test(value)) {
    const prefix = '.project-memory/tasks/' + id + '/';
    check(value.startsWith(prefix) && !/^(revision\.json|delivery\.json|delegation)(\/|$)/i.test(value.slice(prefix.length)),
      'Protected memory path');
  }
  return canonical(value);
}

function parse(root, input) {
  check(typeof input === 'string' && input.trim(), 'Missing --input');
  const stat = fs.statSync(input);
  check(stat.isFile() && stat.size <= 1024 * 1024, 'Expected JSON file up to 1 MiB');
  const data = JSON.parse(fs.readFileSync(input,'utf8').replace(/^\uFEFF/,''));
  fields(data,['task','authorized','hostSupportsAgents','maxWorkers','handoffCost','minSavingsPct','streams']);
  const {task,authorized=false,hostSupportsAgents=false,maxWorkers=0,handoffCost=2,minSavingsPct=15,streams} = data;
  check(typeof task === 'string' && task.trim() && task.length <= 4000, 'Invalid task');
  check(typeof authorized === 'boolean' && typeof hostSupportsAgents === 'boolean', 'Expected boolean permission flags');
  integer(maxWorkers,0,64,'maxWorkers');
  integer(handoffCost,0,1000000,'handoffCost');
  integer(minSavingsPct,0,100,'minSavingsPct');
  check(Array.isArray(streams) && streams.length >= 1 && streams.length <= 64, 'Expected 1-64 streams');
  const jobs = new Map();
  for (const stream of streams) {
    fields(stream,['id','role','effort','complexity','dependencies','writePaths','mainOnly']);
    const {id,role,dependencies=[],writePaths,mainOnly=false} = stream;
    check(typeof id === 'string' && identifier.test(id) && !jobs.has(id), 'Invalid or duplicate stream id');
    check(typeof role === 'string' && role.trim() && role.length <= 120, 'Invalid role');
    check(typeof mainOnly === 'boolean', 'Expected boolean mainOnly');
    check(Array.isArray(dependencies) && new Set(dependencies).size === dependencies.length, 'Invalid dependencies');
    check(Array.isArray(writePaths) && writePaths.length <= 32, 'Expected writePaths array');
    const paths = writePaths.map(p => scope(root,id,p));
    check(new Set(paths).size === paths.length, 'Duplicate write path');
    check(('effort' in stream) !== ('complexity' in stream), 'Specify effort or complexity');
    if ('complexity' in stream) check(typeof stream.complexity === 'string' &&
      Object.hasOwn(complexity,stream.complexity), 'Invalid complexity');
    const effort = 'effort' in stream ? integer(stream.effort,1,1000000,'effort') : complexity[stream.complexity];
    jobs.set(id,{id,role,dependencies,paths,effort,mainOnly: mainOnly || !paths.length,children:[]});
  }
  for (const job of jobs.values()) for (const dep of job.dependencies) {
    check(jobs.has(dep), 'Unknown dependency of ' + job.id);
    jobs.get(dep).children.push(job);
  }
  function rank(job) {
    check(!job.visiting, 'Cyclic dependency: ' + job.id);
    if (job.rank) return job.rank;
    job.visiting = true;
    job.rank = job.effort + Math.max(0,...job.children.map(rank));
    job.visiting = false;
    return job.rank;
  }
  const ordered = [...jobs.values()];
  ordered.forEach(rank);
  ordered.sort((a,b) => b.rank - a.rank || b.effort - a.effort);
  return {task,authorized,hostSupportsAgents,maxWorkers,handoffCost,minSavingsPct,ordered};
}

function registeredConflicts(root, jobs, run) {
  const dir = local(root,'.project-memory/tasks');
  const blockers = [];
  if (!fs.existsSync(dir)) return blockers;
  for (const task of fs.readdirSync(dir).sort()) {
    check(identifier.test(task), 'Unexpected task entry: ' + task);
    const {state,events} = run('delegation-status',{project:root,task,details:true});
    const active = ['planned','spawned','returned'].includes(state);
    const paths = active ? events[0].writePaths.map(canonical) : [];
    for (const job of jobs) {
      if (task === job.id) blockers.push({id:job.id,task,reason:'ID 已占用'});
      else if (overlaps(paths,job.paths)) blockers.push({id:job.id,task,reason:'活动写域重叠'});
    }
  }
  return blockers;
}

// Each batch ends with review before dependents can start. Main runs one job too.
function schedule(jobs, limit, handoff) {
  const done = new Set(), batches = [];
  let elapsed = 0, workerTasks = 0, workers = 0;
  while (done.size < jobs.length) {
    const ready = jobs.filter(j => !done.has(j.id) && j.dependencies.every(dep => done.has(dep)));
    const main = limit ? ready.find(j => j.mainOnly) || ready[0] : ready[0];
    const others = main.effort <= handoff ? [] :
      ready.filter(j => j !== main && !j.mainOnly && j.effort > handoff).slice(0,limit);
    const batch = [main,...others];
    const duration = Math.max(...batch.map(j => j.effort)) + handoff * others.length;
    batches.push({main:main.id,workers:others.map(j => j.id),duration});
    workers = Math.max(workers,others.length);
    workerTasks += others.length;
    elapsed += duration;
    for (const job of batch) done.add(job.id);
  }
  return {workers,workerTasks,elapsed,batches};
}

export function planner(root,opts,run) {
  const {task,authorized,hostSupportsAgents,maxWorkers,handoffCost,minSavingsPct,ordered} = parse(root,opts.input);
  const blockers = registeredConflicts(root,ordered,run);
  if (blockers.length) return {ok:false,mode:'blocked',totalAgents:0,workers:0,batches:[],
    reasons:['先处理登记冲突，再重新规划'],blockerCount:blockers.length,
    blockers:opts.details ? blockers : blockers.slice(0,3)};
  const conflicts = [], reasons = [];
  for (const [i,a] of ordered.entries()) for (const b of ordered.slice(i+1)) {
    if (overlaps(a.paths,b.paths)) {
      conflicts.push([a.id,b.id]);
      a.mainOnly = b.mainOnly = true;
    }
  }
  if (conflicts.length) reasons.push(conflicts.length + ' 对写域重叠，相关工作由主 Agent 顺序执行');
  if (!authorized) reasons.push('未确认委派授权');
  if (!hostSupportsAgents) reasons.push('未确认宿主支持');
  if (!maxWorkers) reasons.push('没有可用 worker 名额');
  const limit = authorized && hostSupportsAgents ? Math.min(maxWorkers,ordered.length-1) : 0;
  const plans = Array.from({length:limit+1},(_,i) => schedule(ordered,i,handoffCost));
  const serial = plans[0].elapsed;
  let best = plans[0];
  for (const plan of plans.slice(1)) {
    if ((serial-plan.elapsed)*100 < serial*minSavingsPct) continue;
    if (plan.elapsed < best.elapsed || (plan.elapsed === best.elapsed && plan.workers < best.workers)) best = plan;
  }
  if (best.workers) reasons.push('计入交接与验收后达到节省门槛，耗时相同时优先人数少的方案');
  else if (ordered.length === 1) reasons.push('只有一条工作线');
  else if (limit) reasons.push(plans.some(p => p.workers) ? '交接后未缩短耗时或节省不足' :
    '依赖、主责限制或交接成本使可并行的工作线不足');
  return {ok:true,mode:best.workers ? 'parallel' : 'solo',totalAgents:best.workers+1,workers:best.workers,
    roles:Object.fromEntries(ordered.map(j => [j.id,j.role])),batches:best.batches,
    cost:{serial,elapsed:best.elapsed,handoff:best.workerTasks*handoffCost,
      effort:serial+best.workerTasks*handoffCost,savedPct:Math.round(1000*(serial-best.elapsed)/serial)/10},
    reasons,...(opts.details ? {task,authorized,hostSupportsAgents,maxWorkers,handoffCost,minSavingsPct,
      conflicts,streams:ordered.map(({id,effort,mainOnly,dependencies,paths}) => ({id,effort,mainOnly,dependencies,normalizedWritePaths:paths})),
      comparisons:plans.map(({workers,workerTasks,elapsed},limit) => ({limit,workers,workerTasks,elapsed}))} : {})};
}
