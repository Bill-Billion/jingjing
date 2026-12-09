'use strict';

const {createHash}=require('node:crypto');
const {createWriteStream}=require('node:fs');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {pipeline}=require('node:stream/promises');
const {Transform}=require('node:stream');
const {error}=require('../party/policy');

const MiB=1024*1024;
const PART=8*MiB;
const policies={
  ARTIST_PHOTO:['ARTIST',20*MiB,['image/jpeg','image/png','image/heic','image/heif','image/webp']],
  ARTIST_VOICE:['ARTIST',25*MiB,['audio/wav','audio/mpeg','audio/mp4','audio/x-m4a']],
  ARTIST_CARD:['ARTIST',20*MiB,['application/pdf']],
  ARTIST_SHOWREEL:['ARTIST',200000000,['video/mp4']],
  AUDITION_VIDEO:['ARTIST',200000000,['video/mp4']],
  PROJECT_PREVIEW:['PRODUCTION',500000000,['video/mp4']],
  PROJECT_FINAL:['PRODUCTION',2000000000,['video/mp4']],
  PROJECT_DOCUMENT:['PRODUCTION',20*MiB,['application/pdf','text/plain','application/vnd.openxmlformats-officedocument.wordprocessingml.document']],
};

function checkInput(input) {
  const rule=Object.hasOwn(policies,input.purpose)?policies[input.purpose]:null;
  if (!rule||input.target_kind!==rule[0]||!rule[2].includes(input.media_type)||
      !Number.isSafeInteger(input.byte_size)||input.byte_size<1||input.byte_size>rule[1]||
      typeof input.content_sha256!=='string'||!(/^[0-9a-f]{64}$/.test(input.content_sha256)))
    throw error('INVALID_PHASE3_MEDIA',400);
}

function expectedPart(size,n) {
  if (!Number.isInteger(n)||n<1||n>Math.ceil(size/PART)) throw error('INVALID_PART_NUMBER',400);
  return Math.min(PART,size-(n-1)*PART);
}

function normalizedParts(parts,size) {
  if (!Array.isArray(parts)) throw error('PRIVATE_CONTENT_MISMATCH',503);
  const byNumber=new Set(),result=[];
  for (const p of parts) {
    const number=Number(p.PartNumber),bytes=Number(p.Size);
    if (byNumber.has(number)||bytes!==expectedPart(size,number)||typeof p.ETag!=='string'||!/^(?:"[a-fA-F0-9]{32}"|[a-fA-F0-9]{32})$/.test(p.ETag))
      throw error('INVALID_TRANSFER_PART_SIZE',409);
    byNumber.add(number);
    result.push({number,bytes,etag:p.ETag.startsWith('"')?p.ETag:'"'+p.ETag+'"'});
  }
  return result.sort((a,b)=>a.number-b.number);
}

async function verifyDocument(file,type,head,ascii) {
  if (type==='application/pdf'&&ascii.startsWith('%PDF-')) return;
  if (type==='text/plain') {
    let bytes;
    try { bytes=new TextDecoder('utf-8',{fatal:true}).decode(await fs.readFile(file)); }
    catch { throw error('UNRECOGNIZED_TRANSFER_FORMAT',409); }
    if (!bytes.includes('\u0000')) return;
  }
  // ZIP signature alone cannot establish that an upload is a DOCX document.
  if (type.includes('wordprocessingml')&&head[0]===80&&head[1]===75) {
    const {execFile}=require('node:child_process'),{promisify}=require('node:util');
    try {
      const list=(await promisify(execFile)('tar',['-tf',file],{timeout:10000,maxBuffer:256*1024})).stdout.split(/\r?\n/);
      if (list.includes('[Content_Types].xml')&&list.includes('word/document.xml')&&!list.some(x=>x.startsWith('/')||x.split('/').includes('..'))) return;
    } catch { /* reject unrecognized archive */ }
  }
  throw error('UNRECOGNIZED_TRANSFER_FORMAT',409);
}

async function verifyFormat(file,head,input,ffprobe) {
  const ascii=head.toString('ascii'),type=input.media_type;
  const signatures={
    'image/jpeg':head[0]===255&&head[1]===216&&head[2]===255,
    'image/png':head.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')),
    'image/webp':ascii.startsWith('RIFF')&&ascii.slice(8,12)==='WEBP',
    'image/heic':ascii.slice(4,8)==='ftyp'&&/heic|heix|hevc/.test(ascii.slice(8,64)),
    'image/heif':ascii.slice(4,8)==='ftyp'&&/mif1|msf1|heic/.test(ascii.slice(8,64)),
  };
  if (Object.hasOwn(signatures,type)) {
    if (!signatures[type]) throw error('UNRECOGNIZED_TRANSFER_FORMAT',409);
    return;
  }
  if (!type.startsWith('video/')&&!type.startsWith('audio/')) return verifyDocument(file,type,head,ascii);
  const {execFile}=require('node:child_process'),{promisify}=require('node:util');
  const formats={'video/mp4':'mov','audio/mp4':'mov','audio/x-m4a':'mov','audio/wav':'wav','audio/mpeg':'mp3'};
  const mode=formats[type];
  const args=['-v','error','-protocol_whitelist','file,pipe','-format_whitelist',mode];
  if (mode==='mov') args.push('-enable_drefs','0');
  args.push('-show_format','-show_streams','-of','json',file);
  let probe;
  try {
    const {stdout}=await promisify(execFile)(ffprobe||'ffprobe',args,{timeout:25000,maxBuffer:256*1024});
    probe=JSON.parse(stdout);
  } catch { throw error('UNRECOGNIZED_TRANSFER_FORMAT',409); }
  const duration=Number(probe.format?.duration),streams=probe.streams||[];
  if (!Number.isFinite(duration)||duration<=0) throw error('UNRECOGNIZED_TRANSFER_FORMAT',409);
  if (type==='video/mp4'&&(!streams.some(s=>s.codec_type==='video')||!probe.format.format_name.split(',').includes('mp4')))
    throw error('UNRECOGNIZED_TRANSFER_FORMAT',409);
  if (type.startsWith('audio/')&&(streams.length!==1||streams[0].codec_type!=='audio'||duration<10||duration>120))
    throw error('INVALID_VOICE_DURATION',409);
}

async function verifyStream(stream,input,{ffprobe}={}) {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'jx-p3-media-')),file=path.join(dir,'original');
  const hash=createHash('sha256');
  let bytes=0,head=Buffer.alloc(0);
  const counter=new Transform({transform(chunk,_enc,done) {
    bytes+=chunk.length;
    if (bytes>input.byte_size) return done(error('PRIVATE_CONTENT_MISMATCH',409));
    hash.update(chunk);
    if (head.length<128) head=Buffer.concat([head,chunk.subarray(0,128-head.length)]);
    done(null,chunk);
  }});
  try {
    // Large MP4s are reread once for integrity. Allow 4 MiB/s with setup margin.
    const timeout=Math.max(180000,25000+Math.ceil(input.byte_size/(4*MiB))*1000);
    await pipeline(stream,counter,createWriteStream(file,{flags:'wx'}),{signal:AbortSignal.timeout(timeout)});
    if (bytes!==input.byte_size||hash.digest('hex')!==input.content_sha256) throw error('PRIVATE_CONTENT_MISMATCH',409);
    await verifyFormat(file,head,input,ffprobe);
  } finally {
    await fs.unlink(file).catch(e=>{if(e.code!=='ENOENT')throw e;});
    await fs.rmdir(dir);
  }
}

module.exports={checkInput,expectedPart,normalizedParts,verifyStream,PART};
