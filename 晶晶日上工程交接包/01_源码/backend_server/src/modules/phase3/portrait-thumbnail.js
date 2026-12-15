'use strict';

const fs=require('node:fs/promises');
const path=require('node:path');
const {sha}=require('../artists/context');
const {error}=require('../party/policy');
const {run}=require('../media/marking');
const {disposable}=require('./media-spool');
const {jpegDimensions}=require('./portrait-provider');
const {isGeneratedPortrait}=require('./portrait-access');

const maxSourceBytes=16*1024*1024;
const maxPreviewBytes=2*1024*1024;

function validPreview(bytes,edge) {
  if (!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>maxPreviewBytes) return false;
  const size=jpegDimensions(bytes);
  return size&&Math.max(...size)===edge&&size.every(side=>side>0);
}

async function render(bytes,edge,ffmpeg) {
  const sourceSize=jpegDimensions(bytes);
  if (!sourceSize||Math.max(...sourceSize)<edge||sourceSize.some(side=>side<2||side>4096))
    throw error('PORTRAIT_PREVIEW_SOURCE_INVALID',409);
  if (!ffmpeg||!path.isAbsolute(ffmpeg)) throw error('MEDIA_PROCESS_NOT_CONFIGURED',503);
  const scale=sourceSize[0]>=sourceSize[1]?`${edge}:-2`:`-2:${edge}`;
  return disposable(async dir=>{
    await fs.writeFile(path.join(dir,'source.jpg'),bytes,{flag:'wx'});
    await run(ffmpeg,['-nostdin','-v','error','-protocol_whitelist','file','-f','mjpeg','-threads','1',
      '-i','source.jpg','-frames:v','1','-map_metadata','-1','-filter_threads','1','-vf','scale='+scale,
      '-threads','1','-q:v','4','-fs',String(maxPreviewBytes),'preview.jpg'],{cwd:dir,timeout:15000});
    const preview=await fs.readFile(path.join(dir,'preview.jpg'));
    if (!validPreview(preview,edge)) throw error('MEDIA_OUTPUT_NOT_VERIFIED',503);
    return preview;
  });
}

function createPortraitThumbnails(storage,ffmpeg) {
  const pending=new Map(),waiting=[];
  let active=0;

  async function processNext(work) {
    if (active>=2) await new Promise(resolve=>waiting.push(resolve));
    else active++;
    try { return await work(); }
    finally {
      const next=waiting.shift();
      if (next) next();
      else active--;
    }
  }


  async function generate(key,asset,edge) {
    const original=await storage.buffer(asset.object_key);
    if (!Buffer.isBuffer(original)||original.length!==asset.byte_size||sha(original)!==asset.content_sha256)
      throw error('PRIVATE_CONTENT_MISMATCH',503);
    const preview=await render(original,edge,ffmpeg);
    try {
      const saved=await storage.put(key,preview,'image/jpeg');
      if (saved.key!==key||saved.size!==preview.length||saved.sha256!==sha(preview))
        throw error('PRIVATE_CONTENT_MISMATCH',503);
    } catch (e) {
      // A different worker can publish the same immutable derivation first.
      const stored=await storage.bufferIfExists(key);
      if (!validPreview(stored,edge)||!stored.equals(preview)) throw e;
    }
    return preview;
  }
  return {
    async read(asset,edge) {
      if (!isGeneratedPortrait(asset?.object_key)||asset.media_type!=='image/jpeg')
        throw error('PORTRAIT_PREVIEW_NOT_FOUND',404);
      if (![640,1280].includes(edge)) throw error('INVALID_PORTRAIT_PREVIEW_SIZE',400);
      if (!/^[a-f0-9]{64}$/.test(asset.content_sha256)||asset.byte_size<1||asset.byte_size>maxSourceBytes)
        throw error('PORTRAIT_PREVIEW_SOURCE_INVALID',409);
      const key=`private/phase3/portrait-previews/v1/${asset.id}/${asset.content_sha256}/${edge}.jpg`;
      const stored=await storage.bufferIfExists(key);
      if (stored!=null) {
        if (!validPreview(stored,edge)) throw error('PRIVATE_CONTENT_MISMATCH',503);
        return stored;
      }
      if (pending.has(key)) return pending.get(key);
      if (pending.size>=24) throw error('MEDIA_PROCESS_BUSY',503);
      const job=processNext(()=>generate(key,asset,edge));
      pending.set(key,job);
      try { return await job; } finally { pending.delete(key); }
    },
  };
}
module.exports={createPortraitThumbnails};
