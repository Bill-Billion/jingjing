'use strict';

const fs=require('node:fs/promises');
const {createWriteStream}=require('node:fs');
const {createHash}=require('node:crypto');
const os=require('node:os');
const path=require('node:path');
const {pipeline}=require('node:stream/promises');
const {Writable}=require('node:stream');
const {error}=require('../party/policy');

async function disposable(work) {
  const parent=path.resolve(os.tmpdir());
  const dir=await fs.mkdtemp(path.join(parent,'jx-phase3-processing-'));
  try { return await work(dir); }
  finally {
    if (path.dirname(dir)===parent&&path.basename(dir).startsWith('jx-phase3-processing-'))
      await fs.rm(dir,{recursive:true,force:true});
  }
}

async function verify(stream,data,file) {
  const hash=createHash('sha256');
  let bytes=0;
  const output=file?createWriteStream(file,{flags:'wx'}):new Writable({write(_chunk,_encoding,done){done();}});
  async function* validate(input) {
    for await (const chunk of input) {
      bytes+=chunk.length;
      if (bytes>data.byte_size) throw error('PRIVATE_CONTENT_MISMATCH',503);
      hash.update(chunk);
      yield chunk;
    }
  }
  await pipeline(stream,validate,output,{signal:AbortSignal.timeout(180000)});
  if (bytes!==data.byte_size||hash.digest('hex')!==data.content_sha256) throw error('PRIVATE_CONTENT_MISMATCH',503);
}

module.exports={disposable,verify};
