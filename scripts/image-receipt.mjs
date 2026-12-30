import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { isDeepStrictEqual } from 'node:util';
import { local } from './reliability.mjs';

const digest = data => createHash('sha256').update(data).digest('hex');
const canonical = value => process.platform === 'win32' ? value.toLowerCase() : value;
function check(ok, message) { if (!ok) throw Error(message); }
function filePath(root, name) {
  check(typeof name === 'string' && !/[\\:\x00-\x1f]/.test(name) &&
    !name.split('/').some(part => !part || /[. ]$/.test(part)), 'Use canonical project-relative paths');
  return local(root, name);
}
function read(root, name, limit = 1024 * 1024) {
  const file = filePath(root, name), stat = fs.statSync(file);
  check(stat.isFile() && stat.size > 0 && stat.size <= limit, 'Expected nonempty regular file within size limit');
  return fs.readFileSync(file);
}
function json(data) {
  try { return JSON.parse(data.toString('utf8').replace(/^\uFEFF/, '')); }
  catch { throw Error('Invalid image metadata JSON'); }
}

// Decode a deliberately limited PNG subset. Never infer transparency from IHDR alone.
const table = Uint32Array.from({length:256}, (_, i) => {
  for (let n = 0; n < 8; n++) i = i & 1 ? (i >>> 1) ^ 0xedb88320 : i >>> 1;
  return i;
});
function crc(bytes) {
  let c = -1;
  for (const byte of bytes) c = (c >>> 8) ^ table[(c ^ byte) & 255];
  return (~c) >>> 0;
}
function paeth(a,b,c) {
  const p = a+b-c, x = Math.abs(p-a), y = Math.abs(p-b), z = Math.abs(p-c);
  return x <= y && x <= z ? a : y <= z ? b : c;
}
function png(bytes) {
  check(bytes.subarray(0,8).toString('hex') === '89504e470d0a1a0a', 'Unverified format: PNG required');
  let width, height, channels, type, palette, key, ended, gap;
  const parts = [];
  for (let i = 8; i < bytes.length;) {
    check(i + 12 <= bytes.length, 'Truncated PNG');
    const length = bytes.readUInt32BE(i), end = i + 8 + length;
    const tag = bytes.toString('latin1', i+4, i+8);
    check(end+4 <= bytes.length && /^[a-zA-Z]{2}[A-Z][a-zA-Z]$/.test(tag) &&
      crc(bytes.subarray(i+4,end)) === bytes.readUInt32BE(end), 'Invalid PNG chunk or CRC');
    const data = bytes.subarray(i+8,end);
    check(width || tag === 'IHDR', 'Missing IHDR');
    if (parts.length && tag !== 'IDAT') gap = true;
    if (tag === 'IHDR') {
      check(!width && length === 13, 'Invalid IHDR');
      width = data.readUInt32BE(0); height = data.readUInt32BE(4); type = data[9];
      channels = ({0:1,2:3,3:1,4:2,6:4})[type];
      check(width && height && width*height <= 32*1024*1024 && channels &&
        data[8] === 8 && !data[10] && !data[11] && !data[12], 'Unverified PNG size, depth, color type or interlace');
    } else if (tag === 'PLTE') {
      check(!palette && !key && !parts.length && [2,3,6].includes(type) &&
        length && length <= 768 && !(length%3), 'Invalid PLTE');
      palette = length / 3;
    } else if (tag === 'tRNS') {
      check(!key && !parts.length && (type === 3 ? length && length <= palette :
        (type === 0 || type === 2) && length === channels*2 && data.every((v,j) => j%2 || !v)), 'Invalid tRNS');
      key = data;
    } else if (tag === 'IDAT') {
      check(!gap && parts.length < 65536 && (type !== 3 || palette), 'Invalid IDAT');
      parts.push(data);
    } else if (tag === 'IEND') {
      check(!length && end+4 === bytes.length && parts.length, 'Invalid IEND');
      ended = true;
    } else check(/^[a-z]/.test(tag) && !['acTL','fcTL','fdAT'].includes(tag), 'Unverified PNG extension');
    i = end + 4;
  }
  check(ended, 'Missing IEND');
  const stride = width * channels + 1, expected = height * stride, compressed = Buffer.concat(parts);
  const {buffer:raw, engine} = inflateSync(compressed, {maxOutputLength:expected, info:true});
  check(raw.length === expected && engine.bytesWritten === compressed.length, 'Invalid PNG data length');
  let minAlpha = 255, maxAlpha = 0;
  for (let row = 0; row < expected; row += stride) {
    const filter = raw[row];
    check(filter <= 4, 'Invalid PNG filter');
    for (let i = row+1; i < row+stride; i++) {
      const left = i > row+channels ? raw[i-channels] : 0, up = row ? raw[i-stride] : 0;
      const diag = row && i > row+channels ? raw[i-stride-channels] : 0;
      raw[i] += filter === 0 ? 0 : filter === 1 ? left : filter === 2 ? up :
        filter === 3 ? (left+up) >>> 1 : paeth(left,up,diag);
    }
    for (let i = row+1; i < row+stride; i += channels) {
      let alpha = 255;
      if (type === 4 || type === 6) alpha = raw[i+channels-1];
      else if (type === 3) {
        check(raw[i] < palette, 'Palette index out of range');
        alpha = key?.[raw[i]] ?? 255;
      } else if (key && raw[i] === key[1] &&
        (type === 0 || raw[i+1] === key[3] && raw[i+2] === key[5])) alpha = 0;
      minAlpha = Math.min(alpha,minAlpha); maxAlpha = Math.max(alpha,maxAlpha);
    }
  }
  check(maxAlpha > 0, 'Entire image is invisible');
  return {width,height,minAlpha,maxAlpha,transparent:minAlpha < 255};
}

function inspect(root, spec, expectedHash) {
  check(Object.keys(spec).every(k => ['path','width','height','ratio','transparent'].includes(k)),
    'Unknown final constraint');
  const bytes = read(root, spec.path, 64*1024*1024);
  check(digest(bytes) === expectedHash, 'Final hash changed');
  const actual = png(bytes);
  const requiredSize = spec.width !== undefined || spec.height !== undefined;
  check(requiredSize || spec.ratio !== undefined, 'Specify dimensions or ratio');
  if (requiredSize) check(actual.width === spec.width && actual.height === spec.height, 'Dimension mismatch');
  if (spec.ratio !== undefined) {
    check(typeof spec.ratio === 'string' && /^[1-9]\d{0,7}:[1-9]\d{0,7}$/.test(spec.ratio), 'Invalid ratio');
    const [a,b] = spec.ratio.split(':').map(Number);
    check(actual.width*b === actual.height*a, 'Ratio mismatch');
  }
  if (spec.transparent !== undefined) check(actual.transparent === spec.transparent, 'Transparency mismatch');
  return {path:spec.path, sha256:expectedHash, ...actual};
}

export function imageReceipt(command, root, opts, run) {
  const {task} = opts, verify = command === 'image-verify', dryRun = !!opts['dry-run'];
  check(verify || command === 'image-receipt', 'Unknown image command');
  check(typeof task === 'string' && /^[a-z0-9][a-z0-9_-]{0,79}$/.test(task), 'Invalid task ID');
  const base = '.project-memory/tasks/'+task, receipt = base+'/image-receipt.json';
  const options = {project:root,task};
  const {state,revision,events} = run('delegation-status',{...options,details:true});
  check(state === 'returned' || verify && state === 'accepted', 'Expected returned image task');
  check(run('delegation-check',options).ok, 'Stale task or dependency');
  check(run('task-verify',options).ok, 'Task verification failed');
  const pin = json(read(root,base+'/revision.json'));
  const delivery = json(read(root,base+'/delivery.json'));
  const previous = verify && json(read(root,receipt));
  check(verify || typeof opts.input === 'string' && opts.input.length, 'Missing --input');
  const brief = verify ? previous.brief : path.relative(root,path.resolve(opts.input)).split(path.sep).join('/');
  const source = pin.sources.find(s => s.path === brief);
  check(source, 'Brief must be pinned as a task source');
  const data = read(root,brief);
  check(digest(data) === source.sha256, 'Brief changed');
  const spec = json(data);
  check(spec.revision === revision && revision === delivery.revision, 'Revision mismatch');
  check(Array.isArray(spec.references) && Array.isArray(spec.finals) && spec.finals.length, 'Expected references and finals');
  const seen = new Set([canonical(brief)]);
  function unique(name) {
    filePath(root,name);
    check(!seen.has(canonical(name)), 'Duplicate image path');
    seen.add(canonical(name));
  }
  const references = spec.references.map(({path:name,role}) => {
    unique(name);
    const ref = pin.sources.find(s => s.path === name);
    check(ref && typeof role === 'string' && role.trim() && role.length <= 100, 'Pinned reference and role required');
    return {path:name,role,sha256:ref.sha256};
  });
  const scopes = events[0].writePaths.map(canonical);
  function artifact(name) {
    unique(name);
    const key = canonical(name);
    check(key !== canonical(receipt) && scopes.some(s => key === s || key.startsWith(s+'/')), 'Outside declared write scope');
    check(!pin.sources.some(s => canonical(s.path) === key), 'Cannot reuse pinned source as output');
    const item = delivery.artifacts.find(a => a.path === name);
    check(item, 'Required output not bound');
    return item;
  }
  const finals = spec.finals.map(item => inspect(root,item,artifact(item.path).sha256));
  const report = spec.process === undefined ? null : artifact(spec.process);
  check(delivery.artifacts.length === finals.length + Number(!!report), 'Unexpected bound output');
  const record = {schema:'project-continuity/image/1',task,revision,brief,briefSha256:source.sha256,
    manifestSha256:delivery.manifestSha256,planSha256:digest(JSON.stringify(events[0])),
    references,finals,process:report && {path:report.path,sha256:report.sha256}};
  const file = filePath(root,receipt);
  if (verify) check(isDeepStrictEqual(previous,record), 'Image receipt mismatch');
  else {
    const body = JSON.stringify(record,null,2)+'\n';
    check(Buffer.byteLength(body) <= 1024*1024, 'Image receipt too large');
    check(!fs.existsSync(file), 'Image receipt already exists');
    if (!dryRun) fs.writeFileSync(file,body,{flag:'wx'});
  }
  return {ok:true,task,revision,receipt:file,dryRun,verified:verify,
    finals:finals.map(item => path.resolve(root,item.path)),
    manualReview:['subject and text','reference use and style','background and edges','tool provenance and rights']};
}
