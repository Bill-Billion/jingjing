'use strict';
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {run}=require('./marking'),{videoInfo}=require('./video-preview'),{error}=require('../party/policy');
async function inspectVideo(body,{ffprobe,maxDurationSeconds}={}) {
 if(!Buffer.isBuffer(body)||!body.length||body.length>50*1024*1024)throw error('MEDIA_INPUT_INVALID',400);
 if(typeof ffprobe!=='string'||!path.isAbsolute(ffprobe))throw error('MEDIA_PROCESS_NOT_CONFIGURED',503);
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'jx-moderation-video-'));
 try{
  await fs.writeFile(path.join(dir,'source.mp4'),body,{flag:'wx'});
  return await inspectFile(path.join(dir,'source.mp4'),{ffprobe,maxDurationSeconds});
 }finally{if(path.dirname(dir)===path.resolve(os.tmpdir())&&path.basename(dir).startsWith('jx-moderation-video-'))await fs.rm(dir,{recursive:true,force:true});}
}
async function inspectFile(file,{ffprobe,maxDurationSeconds}={}){
 if(typeof ffprobe!=='string'||!path.isAbsolute(ffprobe))throw error('MEDIA_PROCESS_NOT_CONFIGURED',503);
  const probe=JSON.parse((await run(ffprobe,['-v','error','-protocol_whitelist','file,pipe','-format_whitelist','mov','-enable_drefs','0','-show_streams','-show_format','-of','json',file],{timeout:30000})).toString('utf8'));
  const info=videoInfo(probe,{maxDurationSeconds}),video=probe.streams.find(s=>s.codec_type==='video');
  const audio=probe.streams.filter(s=>s.codec_type==='audio');
  return {has_audio:audio.length>0,duration_ms:info.duration_ms,width:video.width,height:video.height,
    video_codec:video.codec_name,audio_codecs:audio.map(s=>s.codec_name)};
}
module.exports={inspectVideo,inspectFile};
