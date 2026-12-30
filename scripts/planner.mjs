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
    check(value.startsWith(prefix) && !/^(revision\.json|delivery\.json|image-receipt\.json|delegation)(\/|$)/i.test(value.slice(prefix.length)),
      'Protected memory path');
  }
  return canonical(value);
}

function parse(root, input) {
  check(typeof input === 'string' && input.trim(), 'Missing --input');
  const stat = fs.statSync(input);
  check(stat.isFile() && stat.size <= 1024 * 1024, 'Expected JSON file up to 1 MiB');
  const data = JSON.parse(fs.readFileSync(input,'utf8').replace(/^\uFEFF/,''));
  fields(data,['task','authorized','hostSupportsAgents','maxWorkers','handoffCost','minSavingsPct','streams','changed']);
  const {task,authorized=false,hostSupportsAgents=false,maxWorkers=0,handoffCost=2,minSavingsPct=15,streams} = data;
  check(typeof task === 'string' && task.trim() && task.length <= 4000, 'Invalid task');
  check(typeof authorized === 'boolean' && typeof hostSupportsAgents === 'boolean', 'Expected boolean permission flags');
  integer(maxWorkers,0,64,'maxWorkers');
  integer(handoffCost,0,1000000,'handoffCost');
  integer(minSavingsPct,0,100,'minSavingsPct');
  check(Array.isArray(streams) && streams.length >= 1 && streams.length <= 64, 'Expected 1-64 streams');
  const jobs = new Map();
  for (const stream of streams) {
    fields(stream,['id','role','effort','complexity','dependencies','writePaths','mainOnly','resources','revision','actual']);
    const {resources=[],revision,actual} = stream;
    check(Array.isArray(resources) && resources.length<=32 && resources.every(r =>
      typeof r==='string' && r.trim()===r && r && r.length<=120 && !/[\x00-\x1f]/.test(r)) &&
      new Set(resources.map(canonical)).size===resources.length, 'Invalid resources');
    if (revision!==undefined) check(typeof revision==='string' && revision.trim() && revision.length<=1000,'Invalid revision');
    if (actual!==undefined) {
      fields(actual,['elapsed','rework']);
      integer(actual.elapsed,0,1000000000,'actual.elapsed');
      if (actual.rework!==undefined) integer(actual.rework,0,actual.elapsed,'actual.rework');
    }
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
    jobs.set(id,{id,role,dependencies,paths,effort,mainOnly: mainOnly || !paths.length,children:[],
      resources:resources.map(canonical),revision,actual});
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
  const {changed=[]} = data;
  check(Array.isArray(changed) && changed.every(id=>jobs.has(id)) && new Set(changed).size===changed.length,'Invalid changed');
  return {task,authorized,hostSupportsAgents,maxWorkers,handoffCost,minSavingsPct,ordered,changed};
}

// Only explicitly versioned work can reuse a local registration.
function readiness(root, jobs, changed, run) {
  const dir = local(root,'.project-memory/tasks');
  const blockers = [], invalid = new Set(changed), verified = new Set(), held = new Map();
  const same = (a,b) => a.length===b.length && a.every(v=>b.includes(v));
  for (const task of fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []) {
    check(identifier.test(task), 'Unexpected task entry: ' + task);
    const {state,events,revision} = run('delegation-status',{project:root,task,details:true});
    const active = ['planned','spawned','returned'].includes(state);
    const paths = events[0]?.writePaths.map(canonical) ?? [];
    for (const job of jobs) {
      const {id} = job;
      if (id!==task) {
        if (active && overlaps(paths,job.paths)) blockers.push({id,task,reason:'活动写域重叠'});
        continue;
      }
      if (!job.revision || state==='closed' || state==='unrecorded' || revision!==job.revision ||
          !same(paths,job.paths) || !same(events[0].dependencies,job.dependencies) || events[0].role!==job.role) {
        blockers.push({id,task,reason:'ID 已占用或登记与计划不符'});
        invalid.add(id);
        continue;
      }
      const args={project:root,task};
      if (state==='accepted') {
        const checked=run('delegation-check',args);
        if (checked.ok && checked.state==='accepted') {
          verified.add(id);
          const saved=events.at(-1).actual;
          if(saved){
            if(job.actual&&(job.actual.elapsed!==saved.elapsed||job.actual.rework!==saved.rework))throw Error('Actual disagrees with acceptance: '+id);
            job.actual=saved;
          }
        }
        else invalid.add(id);
      } else {
        const checked=run('task-check',args);
        if (!checked.ok || checked.revision!==revision) invalid.add(id);
        if (state!=='planned') held.set(id,state);
      }
    }
  }
  // Longest remaining path strictly decreases on each edge, so parents precede children.
  const affected=[], accepted=[], ready=[], blocked=[], pending=[], excluded=new Set();
  const busy = new Set(jobs.filter(j=>held.has(j.id)).flatMap(j=>j.resources));
  for (const job of jobs) {
    const {id,dependencies} = job;
    if (dependencies.some(dep=>invalid.has(dep))) invalid.add(id);
    if (invalid.has(id)) affected.push(id);
    const waiting = dependencies.filter(dep=>!accepted.includes(dep));
    let reason;
    if (invalid.has(id)) reason='变更或校验失败，需复核';
    else if (verified.has(id) && !waiting.length) {
      accepted.push(id);
      continue;
    } else if (held.has(id)) reason=held.get(id);
    else if (job.resources.some(r=>busy.has(r))) reason='资源占用';
    else if (dependencies.some(dep=>excluded.has(dep))) reason='上游暂停';
    if (reason) excluded.add(id);
    else pending.push(job);
    if (reason || waiting.length) blocked.push({id,reason:reason || '等待验收',waiting});
    else ready.push(id);
  }
  // Reusing accepted evidence and overwriting it in the same proposal would
  // invalidate the very check which released its dependents.
  for (const source of jobs.filter(j=>accepted.includes(j.id))) {
    for (const job of pending) if (overlaps(source.paths,job.paths)) {
      blockers.push({id:job.id,task:source.id,reason:'写域覆盖本计划复用的已验收成果'});
    }
  }
  if (blockers.length) {
    for (const id of ready) blocked.push({id,reason:'登记冲突，计划暂停',waiting:[]});
    ready.length=0;
  }
  return {blockers,pending,ready,blocked,accepted,affected};
}

function summarize(jobs) {
  const rows=jobs.map(j=>j.actual).filter(Boolean);
  if (!rows.length) return null;
  const reworked=rows.filter(r=>r.rework!==undefined);
  return {source:'user-reported',count:rows.length,elapsedSum:rows.reduce((s,r)=>s+r.elapsed,0),
    reworkCount:reworked.length,reworkSum:reworked.length ? reworked.reduce((s,r)=>s+r.rework,0) : null};
}

// Each handoff is conservatively charged as non-overlappable time. Only the next
// finish advances the simulation. Running jobs keep their lane and resources.
function simulate(jobs, done, limit, handoff, choose) {
  const remaining=new Set(jobs), active=[], timeline=[], batches=[];
  let elapsed=0, workerTasks=0, workers=0;
  while (remaining.size || active.length) {
    const occupied=new Set(active.map(e=>e.lane));
    const busy=new Set(active.flatMap(e=>e.resources));
    const available=j=>!j.resources.some(r=>busy.has(r));
    const ready=[...remaining].filter(j=>j.dependencies.every(d=>done.has(d)) && available(j));
    const main=!occupied.has(0) && ready.length ? choose(ready) : null;
    const starting=[];
    function start(job,lane) {
      remaining.delete(job);
      for (const r of job.resources) busy.add(r);
      starting.push({id:job.id,lane,resources:job.resources,effort:job.effort});
    }
    if (main) start(main,0);
    if (limit) {
      let lane=1;
      for (const job of ready) {
        while (occupied.has(lane)) lane++;
        if (lane>limit) break;
        if (job!==main && !job.mainOnly && job.effort>handoff && available(job)) start(job,lane++);
      }
    }
    if (starting.length) {
      const ids=starting.filter(e=>e.lane).map(e=>e.id);
      const delay=ids.length*handoff;
      workerTasks+=ids.length;
      for (const e of active) e.end+=delay;
      for (const e of starting) {
        e.start=elapsed+delay;
        e.end=e.start+e.effort;
        active.push(e);
        timeline.push(e);
      }
      workers=Math.max(workers,active.filter(e=>e.lane).length);
      batches.push({main:main?.id ?? null,workers:ids,duration:0});
    }
    check(active.length,'No schedulable work');
    const next=Math.min(...active.map(e=>e.end));
    batches.at(-1).duration+=next-elapsed;
    elapsed=next;
    for (let i=active.length-1;i>=0;i--) if (active[i].end===next) {
      done.add(active[i].id);
      active.splice(i,1);
    }
  }
  return {workers,workerTasks,elapsed,batches,timeline};
}

function better(a,b) {
  return a.elapsed<b.elapsed || (a.elapsed===b.elapsed && (a.workers<b.workers ||
    (a.workers===b.workers && a.workerTasks<b.workerTasks)));
}
function schedule(jobs, accepted, limit, handoff) {
  const strategies=[
    ready=>ready.find(j=>j.mainOnly) || ready[0],
    ready=>ready[0],
    ready=>ready.reduce((a,b)=>a.effort>=b.effort?a:b),
    ready=>ready.reduce((a,b)=>a.effort<=b.effort?a:b),
    ready=>ready.reduce((a,b)=>a.rank-a.effort>=b.rank-b.effort?a:b)
  ];
  let best;
  for (const choose of strategies) {
    const plan=simulate(jobs,new Set(accepted),limit,handoff,choose);
    if (!best || better(plan,best)) best=plan;
    if (!limit) break;
  }
  return best;
}

export function planner(root,opts,run) {
  const {task,authorized,hostSupportsAgents,maxWorkers,handoffCost,minSavingsPct,ordered,changed} = parse(root,opts.input);
  const {blockers,pending,ready,blocked,accepted,affected}=readiness(root,ordered,changed,run);
  const status={ready,blocked,accepted,affected,actual:summarize(ordered),estimated:true};
  if (blockers.length) return {...status,ok:false,mode:'blocked',totalAgents:0,workers:0,batches:[],timeline:[],
    reasons:['先处理登记冲突，再重新规划'],blockerCount:blockers.length,
    blockers:opts.details ? blockers : blockers.slice(0,3)};
  const conflicts = [], resourceConflicts=[], reasons = [];
  for (const [i,a] of pending.entries()) for (const b of pending.slice(i+1)) {
    if (overlaps(a.paths,b.paths)) {
      conflicts.push([a.id,b.id]);
      a.mainOnly = b.mainOnly = true;
    }
    const shared=a.resources.filter(r=>b.resources.includes(r));
    if (shared.length) resourceConflicts.push({ids:[a.id,b.id],resources:shared});
  }
  if (conflicts.length) reasons.push(conflicts.length + ' 对写域重叠，相关工作由主 Agent 顺序执行');
  if (resourceConflicts.length) reasons.push(resourceConflicts.length+' 对独占资源冲突，错开执行');
  const partial=pending.length+accepted.length<ordered.length;
  if (partial) reasons.push('排程排除暂停项及其下游，复核后须重算');
  if (!pending.length) return {...status,partial,ok:!partial,mode:partial?'blocked':'complete',
    totalAgents:0,workers:0,timeline:[],batches:[],reasons};
  if (!authorized) reasons.push('未确认委派授权');
  if (!hostSupportsAgents) reasons.push('未确认宿主支持');
  if (!maxWorkers) reasons.push('没有可用 worker 名额');
  const limit = authorized && hostSupportsAgents ? Math.min(maxWorkers,pending.length-1) : 0;
  const plans = Array.from({length:limit+1},(_,i) => schedule(pending,accepted,i,handoffCost));
  const serial = plans[0].elapsed;
  let best = plans[0];
  for (let i=1;i<plans.length;i++) {
    if (better(plans[i-1],plans[i])) plans[i]=plans[i-1];
    const plan=plans[i];
    if ((serial-plan.elapsed)*100 < serial*minSavingsPct) continue;
    if (better(plan,best)) best=plan;
  }
  if (best.workers) reasons.push('计入交接与验收后达到节省门槛，耗时相同时优先人数少的方案');
  else if (pending.length === 1) reasons.push('只有一条可排程工作线');
  else if (limit) reasons.push('依赖、独占资源、主责限制或开销使并行节省不足');
  return {...status,partial,ok:true,mode:best.workers ? 'parallel' : 'solo',totalAgents:best.workers+1,workers:best.workers,
    roles:Object.fromEntries(ordered.map(j => [j.id,j.role])),batches:best.batches,timeline:best.timeline,
    cost:{serial,elapsed:best.elapsed,handoff:best.workerTasks*handoffCost,
      effort:serial+best.workerTasks*handoffCost,savedPct:Math.round(1000*(serial-best.elapsed)/serial)/10},
    reasons,...(opts.details ? {task,authorized,hostSupportsAgents,maxWorkers,handoffCost,minSavingsPct,
      conflicts,resourceConflicts,streams:ordered.map(({id,effort,mainOnly,dependencies,paths,resources,revision}) =>
        ({id,effort,mainOnly,dependencies,normalizedWritePaths:paths,resources,revision})),
      comparisons:plans.map(({workers,workerTasks,elapsed},limit) => ({limit,workers,workerTasks,elapsed}))} : {})};
}
