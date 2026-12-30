const queryOptions='query semantic threshold scope as-of';
const accepted={
  init:'dry-run',doctor:'',verify:'',backup:'output dry-run',restore:'output dry-run','backup-verify':'',
  archive:'input kind source coverage dry-run',search:'query limit',remember:'input',coverage:'','cue-verify':'',
  feedback:'card query actor rating reason input','feedback-resolve':'input','review-skip':'input','memory-health':'',
  'task-pin':'task input','task-check':'task','task-bind':'task input','task-verify':'task','task-health':'',
  'delegation-record':'task input','delegation-check':'task','delegation-status':'task details','delegation-health':'',
  plan:'input details',dashboard:'output details dry-run',impact:'source',trace:'card',
  recall:queryOptions+' limit current-only include-superseded details follow brief eligible-only',
  resume:queryOptions+' budget','recall-eval':'input semantic threshold',
  handoff:'input output dry-run','handoff-verify':'listed-only against',
  'semantic-index':'dry-run rebuild batch-size','semantic-status':'details',
  'import-chat':'input session gap dry-run','import-status':'session details',
  'image-receipt':'input task dry-run','image-verify':'task',
  'trigger-eval':'input details',timeline:'card scope limit',passage:'card budget'
};
const flags=new Set('dry-run details rebuild semantic follow brief current-only include-superseded eligible-only listed-only'.split(' '));
export function checkOptions(cmd,opts) {
  if(!Object.hasOwn(accepted,cmd)) throw Error('Commands: '+Object.keys(accepted).join(', '));
  const keys=new Set(['project',...accepted[cmd].split(' ').filter(Boolean)]);
  for(const [key,value] of Object.entries(opts)){
    if(!keys.has(key)) throw Error(cmd+' does not support --'+key);
    if(value!==undefined&&flags.has(key)&&typeof value!=='boolean') throw Error('Invalid flag: '+key);
  }
}
export function parse(args) {
  const opts=Object.create(null);
  for(let i=0;i<args.length;i++){
    if(!/^--[a-z][a-z-]*$/.test(args[i])) throw Error('Expected --option');
    const key=args[i].slice(2);
    if(Object.hasOwn(opts,key)) throw Error('Duplicate option: '+key);
    if(flags.has(key)) opts[key]=true;
    else {
      const value=args[++i];
      if(!value?.trim()||value.startsWith('--')) throw Error('Missing value for --'+key);
      opts[key]=value;
    }
  }
  return opts;
}
