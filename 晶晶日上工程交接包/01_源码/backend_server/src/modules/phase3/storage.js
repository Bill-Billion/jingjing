'use strict';

const {Readable}=require('node:stream');
const {createHash}=require('node:crypto');
const {pipeline}=require('node:stream/promises');
const {createPrivateStorage}=require('../providers/private-storage');
const {createReadinessRepository,assertUsable}=require('../providers/readiness');
const {error}=require('../party/policy');

function createStorage(db,env,storageFactory) {
  const caps=new WeakMap(),repo=createReadinessRepository(db);
  const store=storageFactory?storageFactory():createPrivateStorage({env,repository:repo,
    authorize:async ({operation,key,context})=>caps.get(context)?.operation===operation&&caps.get(context)?.key===key});
  async function withAccess(operation,key,work) {
    const ctx={};caps.set(ctx,{operation,key});
    try { return await work(ctx); } finally { caps.delete(ctx); }
  }
  return {
    async state(approved) {
      if (typeof store.inspect!=='function'||typeof store.begin!=='function'||!store.inspect().configured) return 'NOT_CONFIGURED';
      if (!approved) return 'WAITING_APPROVAL';
      try { await assertUsable(repo,store.identity,store.inspect());return 'VERIFIED'; }
      catch (e) {
        if (['PROVIDER_NOT_VERIFIED','PROVIDER_CONFIGURATION_CHANGED','VERIFICATION_EVIDENCE_REQUIRED'].includes(e.code))
          return 'APPROVED_NOT_VERIFIED';
        throw e;
      }
    },
    begin:(key,mime)=>withAccess('begin',key,c=>store.begin(key,mime,c)),
    parts:(key,upload)=>withAccess('parts',key,c=>store.parts(key,upload,c)),
    signPart:(key,upload,n,size,deadline)=>withAccess('signPart',key,c=>store.signPart(key,upload,n,size,deadline,c)),
    complete:(key,upload,parts)=>withAccess('complete',key,c=>store.complete(key,upload,parts.map(p=>({number:p.number,etag:p.etag})),c)),
    abort:(key,upload)=>withAccess('abort',key,c=>store.abort(key,upload,c)),
    async streamWithHeaders(data,range) {
      if (typeof store.stream==='function') return withAccess('stream',data.object_key,c=>store.stream(data.object_key,range?.range,c));
      if (data.byte_size>50*1024*1024) throw error('PRIVATE_STREAM_REQUIRED',503);
      const bytes=await withAccess('get',data.object_key,c=>store.getBuffer(data.object_key,c));
      if (!Buffer.isBuffer(bytes)||bytes.length!==data.byte_size||createHash('sha256').update(bytes).digest('hex')!==data.content_sha256)
        throw error('PRIVATE_CONTENT_MISMATCH',503);
      const body=range?bytes.subarray(range.start,range.end+1):bytes;
      return {stream:Readable.from([body]),headers:{'content-length':body.length,...(range?{'content-range':range.content}:{})}};
    },
    stream:async key=>(await withAccess('stream',key,c=>store.stream(key,undefined,c))).stream,
    buffer:key=>withAccess('get',key,c=>store.getBuffer(key,c)),
    sign:(key,expires)=>withAccess('sign',key,c=>store.signedUrl(key,{expires},c)),
    bufferIfExists:key=>withAccess('get',key,c=>typeof store.getBufferIfExists==='function'?
      store.getBufferIfExists(key,c):store.getBuffer(key,c)),
    put:(key,body,contentType)=>withAccess('put',key,c=>store.put({key,body,contentType,isPrivate:true},c)),
  };
}

function readRange(raw,len) {
  if (!raw) return null;
  const m=/^bytes=(\d*)-(\d*)$/.exec(raw);
  if (!m||!m[1]&&!m[2]) throw error('INVALID_RANGE',416);
  const suffix=!m[1],start=suffix?Math.max(0,len-Number(m[2])):Number(m[1]);
  const end=suffix?len-1:m[2]?Math.min(Number(m[2]),len-1):len-1;
  if (!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>=len||start>end||start<0) throw error('INVALID_RANGE',416);
  return {start,end,range:'bytes='+start+'-'+end,content:'bytes '+start+'-'+end+'/'+len};
}

async function sendPrivate(req,res,storage,file,recheck) {
  const data=file.data||file;
  let range;
  try { range=readRange(req.get('Range'),data.byte_size); }
  catch (e) {
    if (e.status===416) res.set('Content-Range','bytes */'+data.byte_size);
    throw e;
  }
  const result=await storage.streamWithHeaders(data,range);
  try {
    const received=await recheck(),verified=received.data||received;
    if (data.object_key!==verified.object_key||data.byte_size!==verified.byte_size||data.content_sha256!==verified.content_sha256)
      throw error('PRIVATE_CONTENT_MISMATCH',503);
    const size=range?range.end-range.start+1:data.byte_size;
    if (Number(result.headers['content-length'])!==size||range&&range.content!==result.headers['content-range'])
      throw error('PRIVATE_CONTENT_MISMATCH',503);
    res.status(range?206:200).set({'Cache-Control':'no-store','Content-Type':data.media_type,
      'Content-Length':String(size),'Accept-Ranges':'bytes','Content-Disposition':'attachment',
      'X-Content-Type-Options':'nosniff'});
    if (range) res.set('Content-Range',range.content);
    await pipeline(result.stream,res);
  } finally { result.stream.destroy(); }
}

module.exports={createStorage,readRange,sendPrivate};
