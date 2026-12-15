"use strict";
const {completeMarkingReceipt}=require('./marking-receipt');
const {randomUUID,createHash}=require('node:crypto');
const {id,ref,error}=require('../party/policy'),{digest}=require('../governance/content'),P=require('./policy');
const parse=v=>typeof v==='string'?JSON.parse(v):v,sha=b=>createHash('sha256').update(b).digest('hex');
function checked(v,h){const d=parse(v);if(digest(d)!==h)throw error('STORED_CONTENT_MISMATCH',503);return d;}
function createMediaService(db,{resolvePrincipal=async()=>null,env={},storageFactory,moderationFactory,marking}={}){
 const supply=require('../works/repository').createSupplyRepository(db,{resolvePrincipal,maxAssetBytes:50*1024*1024}),production=require('../production/repository').createProductionRepository(db,{resolvePrincipal});
 const caps=new WeakMap(),storage=storageFactory?storageFactory():require('../providers/private-storage').createPrivateStorage({env,repository:require('../providers/readiness').createReadinessRepository(db),authorize:async({operation,key,context})=>caps.get(context)?.operation===operation&&caps.get(context)?.key===key});
 const spool=require('../phase3/media-spool');
 const isStreamed=file=>file.media_type==='video/mp4'&&(!!file.phase3_transfer_id||file.byte_size>50*1024*1024);
 async function verifyRemote(file,destination){
  const {stream}=await call('stream',file.object_key,c=>storage.stream(file.object_key,undefined,c));
  return spool.verify(stream,file,destination);
 }
 const moderator=moderationFactory?moderationFactory():require('./moderation-provider').createModerationProvider(db,env),jobs=require('../../infrastructure/jobs/repository').createJobRepository(db);
 const moderationProvider=moderator.identity?.provider_code||'aliyun-green';
 const usesTrialProvider=typeof moderator.resume==='function';
 async function actor(ctx){const principal=await resolvePrincipal(ctx);if(!principal)throw error('AUTHENTICATION_REQUIRED',401);const [[a]]=await db.execute("SELECT * FROM identity_accounts WHERE subject_ref=? AND current_status='ACTIVE'",[ref(principal.subject_ref)]);if(!a)throw error('ACCOUNT_NOT_ACTIVE',403);return a;}
 async function source(ctx,i){let r;
  if(i.source_kind==='SUPPLY_ASSET'){r=await supply.assetAccess(ctx,id(i.source_id),id(i.party_id));if(r.owner_party_id!==i.party_id||!['AVATAR_MATERIAL','WORK_CONTENT'].includes(r.purpose))throw error('MEDIA_SOURCE_FORBIDDEN',403);}
  else if(['PRODUCTION_VERSION','PRODUCTION_FILE'].includes(i.source_kind)){const file=await production.processingFile(ctx,{record_id:id(i.source_id),party_id:id(i.party_id),variant:i.variant,source_kind:i.source_kind});r={id:file.id,project_id:file.project_id,...file.data};}
  else throw error('MEDIA_SOURCE_INVALID',400);
  await db.withTransaction(tx=>require('../privacy/restrictions').assertUnrestricted(tx,'ASSET',r.id));return r;
 }
 async function storageDescriptor(){const info=await storage.inspect?.();if(!info?.configured||!info.implemented||!storage.identity)throw error('MEDIA_STORAGE_NOT_CONFIGURED',503);return {identity:storage.identity,config_revision:info.config_revision};}
 async function descriptor(kind){return {storage:await storageDescriptor(),processor:kind==='MODERATE_FILE'?{...await moderator.inspect(),...(usesTrialProvider?{provider_code:moderationProvider}:{})}:{processor:'ffmpeg-drawtext-v1',revision:env.MEDIA_PROCESSOR_REVISION||null,ffmpeg:env.MEDIA_FFMPEG||null,ffprobe:env.MEDIA_FFPROBE||null,font:env.MEDIA_FONT_FILE||null}};}
 async function call(operation,key,fn){const c={};caps.set(c,{operation,key});try{return await fn(c);}finally{caps.delete(c);}}
 async function readBody(file){const b=await call('get',file.object_key,c=>storage.getBuffer(file.object_key,c));if(!Buffer.isBuffer(b)||b.length!==file.byte_size||sha(b)!==file.content_sha256)throw error('PRIVATE_CONTENT_MISMATCH',503);return b;}
 async function dto(r,tx){const j=tx?(await tx.execute('SELECT status FROM platform_jobs WHERE id=?',[r.job_id]))[0][0]:await jobs.get(r.job_id);return {id:r.id,task_kind:r.task_kind,source_kind:r.source_kind,source_id:r.source_id,current_status:r.current_status,job_status:j?.status||null,result_sha256:r.result_sha256||null,result:r.result_json?checked(r.result_json,r.result_sha256):null};}
 return {
 async create(ctx,i){
  if(!['MARK_VIDEO','MODERATE_FILE'].includes(i.task_kind)||!['preview','final'].includes(i.variant))throw error('MEDIA_ACTION_INVALID',400);
  const a=await actor(ctx),f=await source(ctx,i),rule=await db.withTransaction(tx=>P.load(tx,i.policy_rule_id));
  if(i.task_kind==='MARK_VIDEO'&&f.media_type!=='video/mp4')throw error('MEDIA_FORMAT_UNSUPPORTED',409);
  const config=await descriptor(i.task_kind);if(i.task_kind==='MARK_VIDEO'&&(!config.processor.revision||!config.processor.ffmpeg||!config.processor.ffprobe||!config.processor.font))throw error('MEDIA_PROCESS_NOT_CONFIGURED',503);
  if(i.task_kind==='MODERATE_FILE'&&(!config.processor.implemented||!config.processor.configured||rule.rules.provider_code!==moderationProvider))throw error('MODERATION_NOT_ENABLED',503);
  const input={...i,account_id:a.id,source_file_id:f.id,source_sha256:f.content_sha256,source_bytes:f.byte_size,policy:rule,config};delete input.operation_key;
  return db.withTransaction(async tx=>{
   const [[active]]=await tx.execute("SELECT id FROM identity_accounts WHERE id=? AND current_status='ACTIVE' FOR UPDATE",[a.id]);if(!active)throw error('ACCOUNT_NOT_ACTIVE',403);
   const cmd=digest([a.id,'MEDIA',ref(i.operation_key)]);const [[old]]=await tx.execute('SELECT * FROM media_tasks WHERE command_key=? FOR UPDATE',[cmd]);if(old){if(old.request_sha256!==digest(input))throw error('IDEMPOTENCY_CONFLICT',409);return dto(old,tx);}
   const key=randomUUID(),job=await jobs.enqueue({task_type:'MEDIA_FILE_PROCESS',business_key:key,payload_ref:key,provider:i.task_kind==='MODERATE_FILE'?moderationProvider:null,max_attempts:120},tx);
   await tx.execute('INSERT INTO media_tasks(id,command_key,account_id,party_id,task_kind,source_kind,source_id,request_json,request_sha256,job_id) VALUES (?,?,?,?,?,?,?,?,?,?)',[key,cmd,a.id,i.party_id,i.task_kind,i.source_kind,i.source_id,JSON.stringify(input),digest(input),job.id]);
   return {id:key,task_kind:i.task_kind,source_kind:i.source_kind,source_id:i.source_id,current_status:'QUEUED',job_status:'PENDING',result_sha256:null,result:null};
  });
 },
 async read(ctx,key){const a=await actor(ctx),[[r]]=await db.execute('SELECT * FROM media_tasks WHERE id=? AND account_id=?',[id(key),a.id]);if(!r)throw error('MEDIA_TASK_NOT_FOUND',404);return dto(r);},
 async review(ctx,i){
  const a=await actor(ctx);if(!['APPROVE','REJECT'].includes(i.decision)||typeof i.reason!=='string'||!i.reason.trim()||i.reason.length>1000)throw error('MEDIA_REVIEW_INVALID',400);
  return db.withTransaction(async tx=>{
   const [[r]]=await tx.execute('SELECT * FROM media_tasks WHERE id=? FOR UPDATE',[id(i.task_id)]);if(!r)throw error('MEDIA_TASK_NOT_FOUND',404);
   const grant=r.source_kind==='SUPPLY_ASSET'?'SUPPLY_REVIEW_CONTENT':'PRODUCTION_REVIEW';
   if(!await require('../governance/operator-access').authorizeOperator(tx,{account_id:a.id,action:grant}))throw error('MEDIA_REVIEW_FORBIDDEN',403);
   const [[member]]=await tx.execute("SELECT id FROM party_memberships WHERE account_id=? AND party_id=? AND current_status='ACTIVE' FOR SHARE",[a.id,r.party_id]);if(a.id===r.account_id||member)throw error('SELF_REVIEW_FORBIDDEN',403);
   if(r.task_kind!=='MODERATE_FILE'||r.current_status!=='EXECUTED'||!r.result_json)throw error('MODERATION_RESULT_REQUIRED',409);
   const result=checked(r.result_json,r.result_sha256),request=checked(r.request_json,r.request_sha256),operation=ref(i.operation_key);
   if(result.manual_review?.operation_key===operation){if(result.manual_review.account_id!==a.id||result.manual_review.decision!==i.decision||result.manual_review.reason!==i.reason)throw error('IDEMPOTENCY_CONFLICT',409);return dto(r,tx);}
   if(r.result_sha256!==i.result_sha256)throw error('CONFIRMATION_VERSION_MISMATCH',409);
   if(result.decision!=='REVIEW'||typeof result.manual_review!=='string')throw error('MEDIA_REVIEW_NOT_PENDING',409);
   const rule=await P.load(tx,request.policy.id);if(rule.sha256!==result.policy_sha256)throw error('MEDIA_CONFIGURATION_CHANGED',409);
   const [[owner]]=await tx.execute("SELECT id,subject_ref FROM identity_accounts WHERE id=? AND current_status='ACTIVE' FOR SHARE",[r.account_id]);if(!owner)throw error('ACCOUNT_NOT_ACTIVE',403);
   {
    // Reuse the original actor's current business permissions inside this same transaction.
    // The private context cannot be supplied by a request or grant authority to the reviewer.
    const ownerContext={},resolveOwner=async ctx=>ctx===ownerContext?{subject_ref:owner.subject_ref}:null;
    let current,metadata;
    if(r.source_kind==='SUPPLY_ASSET'){
     current=await require('../works/repository').createSupplyRepository(db,{resolvePrincipal:resolveOwner}).assetAccess(ownerContext,r.source_id,r.party_id,tx);metadata=current;
     if(current.owner_party_id!==r.party_id||!['AVATAR_MATERIAL','WORK_CONTENT'].includes(current.purpose))throw error('MEDIA_SOURCE_CHANGED',409);
    }else{
     current=await require('../production/repository').createProductionRepository(db,{resolvePrincipal:resolveOwner}).processingFile(ownerContext,{record_id:r.source_id,party_id:r.party_id,variant:request.variant,source_kind:r.source_kind},tx);metadata=current.data;
    }
    if(current.id!==result.file_id||metadata.content_sha256!==result.output_sha256||metadata.content_sha256!==request.source_sha256||metadata.byte_size!==request.source_bytes)throw error('MEDIA_SOURCE_CHANGED',409);
   }
   const [[file]]=await tx.execute('SELECT * FROM '+(r.source_kind==='SUPPLY_ASSET'?'supply_assets':'production_records')+' WHERE id=? FOR SHARE',[result.file_id]);if(!file||file.current_status!=='READY'||(r.source_kind==='SUPPLY_ASSET'?file.content_sha256:checked(file.data_json,file.data_sha256).content_sha256)!==result.output_sha256)throw error('MEDIA_SOURCE_CHANGED',409);
   await require('../privacy/restrictions').assertUnrestricted(tx,'ASSET',file.id);
   const reviewFile=r.source_kind==='SUPPLY_ASSET'?file:{id:file.id,...checked(file.data_json,file.data_sha256)};
   if(isStreamed(reviewFile))await verifyRemote(reviewFile);else await readBody(reviewFile);
   const next={...result,automated_decision:'REVIEW',decision:i.decision==='APPROVE'?'PASS':'REJECT',manual_review:{account_id:a.id,decision:i.decision,reason:i.reason,operation_key:operation}};
   await tx.execute('UPDATE media_tasks SET result_json=?,result_sha256=? WHERE id=?',[JSON.stringify(next),digest(next),r.id]);return dto({...r,result_json:next,result_sha256:digest(next)},tx);
  });
 },
 async readForReview(ctx,key){const a=await actor(ctx);return db.withTransaction(async tx=>{const [[r]]=await tx.execute('SELECT * FROM media_tasks WHERE id=?',[id(key)]);if(!r)throw error('MEDIA_TASK_NOT_FOUND',404);const grant=r.source_kind==='SUPPLY_ASSET'?'SUPPLY_REVIEW_CONTENT':'PRODUCTION_REVIEW';if(!await require('../governance/operator-access').authorizeOperator(tx,{account_id:a.id,action:grant}))throw error('MEDIA_REVIEW_FORBIDDEN',403);return dto(r,tx);});},
 async run(job){
  let r;
  async function fenced(tx){const [[lease]]=await tx.execute("SELECT id FROM platform_jobs WHERE id=? AND status='RUNNING' AND lease_token=? AND lease_owner=? AND lease_until>CURRENT_TIMESTAMP(6) FOR UPDATE",[job.id,job.lease_token,job.lease_owner]);if(!lease)throw error('LEASE_LOST',409);const [[row]]=await tx.execute('SELECT * FROM media_tasks WHERE id=? AND job_id=? FOR UPDATE',[job.payload_ref,job.id]);if(!row)throw error('MEDIA_TASK_NOT_FOUND',404);return row;}
  try{
   r=await db.withTransaction(fenced);if(r.current_status==='EXECUTED')return {status:'SUCCEEDED',result_ref:r.id};const i=checked(r.request_json,r.request_sha256);
   // A restarted moderation task with unknown submission outcome must not submit again.
   const textCheckpoint=r.output_checkpoint_json?checked(r.output_checkpoint_json,r.output_checkpoint_sha256):null;
   const textProcessing=require('./moderation-text'),resumingText=textCheckpoint?.version===textProcessing.VERSION;
   if(r.task_kind==='MODERATE_FILE'&&job.provider!==moderationProvider)throw error('MEDIA_CONFIGURATION_CHANGED',409);
   if(r.task_kind==='MODERATE_FILE'&&!usesTrialProvider&&job.attempts>1&&!job.provider_task_id&&!resumingText)throw error('MODERATION_SUBMISSION_NEEDS_REVIEW',409);
   const ctx={media_worker_account:r.account_id},a=await actor(ctx);if(a.id!==r.account_id)throw error('MEDIA_ACTOR_MISMATCH',403);
   const f=await source(ctx,i),policy=await db.withTransaction(tx=>P.load(tx,i.policy.id));if(policy.sha256!==i.policy.sha256||f.id!==i.source_file_id||f.content_sha256!==i.source_sha256||f.byte_size!==i.source_bytes)throw error('MEDIA_SOURCE_CHANGED',409);
   if(digest(await descriptor(r.task_kind))!==digest(i.config))throw error('MEDIA_CONFIGURATION_CHANGED',409);
   const streamed=isStreamed(f);
   let body,result;
   if(r.task_kind==='MODERATE_FILE'){
    const input={media_type:f.media_type,object_key:f.object_key,data_id:r.id,account_id:r.account_id,provider_task_id:job.provider_task_id,
      source_sha256:f.content_sha256,source_bytes:f.byte_size,
      sign_private:async expires=>{
       await jobs.heartbeat(job,60000);
       const current=await source(ctx,i);
       if(current.id!==f.id||current.object_key!==f.object_key||current.content_sha256!==f.content_sha256)
        throw error('MEDIA_SOURCE_CHANGED',409);
       return call('sign',f.object_key,c=>storage.signedUrl(f.object_key,{expires},c));
      }};
    let reply=usesTrialProvider&&!resumingText?await moderator.resume(input):null;
    if(!reply){
     if(usesTrialProvider&&f.media_type!=='text/plain')await moderator.preflight(input);
     body=streamed?null:await readBody(f);
     const textPlan=f.media_type==='text/plain'?textProcessing.plan(body,moderator.textSegmentLimit):null;
     if(resumingText&&!textPlan)throw error('MODERATION_TEXT_CHECKPOINT_MISMATCH',409);
     reply=textPlan?await textProcessing.execute({plan:textPlan,checkpoint:textCheckpoint,requestHash:r.request_sha256,sourceHash:f.content_sha256,taskId:r.id,
      recover:usesTrialProvider?segment=>moderator.resume(segment):undefined,
      save:async checkpoint=>db.withTransaction(async tx=>{await fenced(tx);await tx.execute('UPDATE media_tasks SET output_checkpoint_json=?,output_checkpoint_sha256=? WHERE id=?',[JSON.stringify(checkpoint),digest(checkpoint),r.id]);}),
      recheck:async()=>{await jobs.heartbeat(job,60000);const current=await source(ctx,i);if(current.content_sha256!==f.content_sha256||current.byte_size!==f.byte_size)throw error('MEDIA_SOURCE_CHANGED',409);const rule=await db.withTransaction(tx=>P.load(tx,i.policy.id));if(rule.sha256!==policy.sha256||digest(await descriptor(r.task_kind))!==digest(i.config))throw error('MEDIA_CONFIGURATION_CHANGED',409);},
      inspect:async segment=>usesTrialProvider?(await moderator.resume(segment))||moderator.run({...segment,account_id:r.account_id}):moderator.run(segment)
     }):await (streamed?spool.disposable(async dir=>{
      const file=require('node:path').join(dir,'source.mp4');
      await verifyRemote(f,file);
      return moderator.run({...input,verified_local_file:file});
     }):moderator.run({...input,body}));
    }
    if(reply.pending===true){if(!reply.provider_task_id)throw error('MODERATION_RESULT_UNKNOWN',503);await jobs.saveProviderTask(job,reply.provider_task_id);return {status:'RETRY',error_code:'MODERATION_PENDING'};}
    if(reply.automated!==true||!['PASS','REVIEW','REJECT'].includes(reply.decision)||!reply.provider_request_id)throw error('MODERATION_RESULT_UNKNOWN',503);
    result={file_id:f.id,output_sha256:f.content_sha256,policy_sha256:policy.sha256,decision:reply.decision,provider_request_id:reply.provider_request_id,manual_review:'STILL_REQUIRED',...(reply.coverage?{coverage:reply.coverage}:{})};
   }else{
    body=streamed?null:await readBody(f);
    let checkpoint=r.output_checkpoint_json?checked(r.output_checkpoint_json,r.output_checkpoint_sha256):null;
    if(!checkpoint){
     if(job.attempts>1)throw error('MEDIA_OUTPUT_RECONCILIATION_REQUIRED',409);
     const options={ffmpeg:env.MEDIA_FFMPEG,ffprobe:env.MEDIA_FFPROBE,fontFile:env.MEDIA_FONT_FILE,ai_label:policy.rules.ai_label,preview_label:policy.rules.preview_label,variant:i.variant,policy_sha256:policy.sha256};
     if(streamed){
      if(r.source_kind==='SUPPLY_ASSET')throw error('MEDIA_LARGE_ASSET_MARKING_UNSUPPORTED',409);
      checkpoint=await spool.disposable(async dir=>{
       await verifyRemote(f,require('node:path').join(dir,'source.mp4'));
       const processed=await require('./marking').processFile(dir,{...options,limit:i.variant==='preview'?500000000:2000000000,timeout:1200000});
       const receipt=processed.receipt;
       if(!completeMarkingReceipt(receipt,i.variant,receipt.output_bytes)||receipt.source_sha256!==f.content_sha256)
        throw error('MEDIA_OUTPUT_NOT_VERIFIED',503);
       await source(ctx,i);await db.withTransaction(fenced);
       const record=await production.reserveProcessedFile(ctx,{party_id:i.party_id,project_id:f.project_id,source_file_id:f.id,
        byte_size:receipt.output_bytes,content_sha256:receipt.output_sha256,variant:i.variant,operation_key:r.id});
       if(record.current_status!=='UPLOADING')throw error('MEDIA_OUTPUT_RECONCILIATION_REQUIRED',409);
       const output={request_sha256:r.request_sha256,file_id:record.id,object_key:record.data.object_key,byte_size:receipt.output_bytes,receipt};
       await db.withTransaction(async tx=>{const live=await fenced(tx);if(live.output_checkpoint_json)throw error('MEDIA_OUTPUT_RECONCILIATION_REQUIRED',409);await tx.execute('UPDATE media_tasks SET output_checkpoint_json=?,output_checkpoint_sha256=? WHERE id=?',[JSON.stringify(output),digest(output),r.id]);});
       const saved=await call('putFile',output.object_key,c=>storage.putFile(output.object_key,processed.file,'video/mp4',c));
       if(saved.key!==output.object_key||saved.size!==output.byte_size)throw error('PRIVATE_CONTENT_MISMATCH',503);
       return output;
      });
     }else{
     const processed=await (marking||require('./marking').markVideo)(body,options);
     if(!Buffer.isBuffer(processed.body)||!completeMarkingReceipt(processed.receipt,i.variant,processed.body.length)||processed.receipt?.output_sha256!==sha(processed.body)||processed.receipt?.source_sha256!==sha(body)||processed.receipt?.policy_sha256!==policy.sha256||processed.receipt?.variant!==i.variant)throw error('MEDIA_OUTPUT_NOT_VERIFIED',503);
     await source(ctx,i);await db.withTransaction(fenced);
     const reserved=r.source_kind==='SUPPLY_ASSET'
      ?await supply.reserveAsset(ctx,{party_id:i.party_id,purpose:f.purpose,media_type:'video/mp4',body:processed.body,operation_key:r.id})
      :await production.reserveFile(ctx,{party_id:i.party_id,project_id:f.project_id,media_type:'video/mp4',body:processed.body,operation_key:r.id});
     const record=reserved.asset||reserved.record,out=record.data||record;
     if(record.current_status!=='UPLOADING')throw error('MEDIA_OUTPUT_RECONCILIATION_REQUIRED',409);
     checkpoint={request_sha256:r.request_sha256,file_id:record.id,object_key:out.object_key,byte_size:processed.body.length,receipt:processed.receipt};
     // Save exact expected output before any upload. Recovery only reads this object.
     await db.withTransaction(async tx=>{const live=await fenced(tx);if(live.output_checkpoint_json)throw error('MEDIA_OUTPUT_RECONCILIATION_REQUIRED',409);await tx.execute('UPDATE media_tasks SET output_checkpoint_json=?,output_checkpoint_sha256=? WHERE id=?',[JSON.stringify(checkpoint),digest(checkpoint),r.id]);});
     const saved=await call('put',out.object_key,c=>storage.put({key:out.object_key,body:processed.body,contentType:'video/mp4',isPrivate:true},c));
     if(saved.key!==out.object_key||saved.sha256!==sha(processed.body)||saved.size!==processed.body.length)throw error('PRIVATE_CONTENT_MISMATCH',503);
     }
    }
    if(!completeMarkingReceipt(checkpoint.receipt,i.variant,checkpoint.byte_size)||checkpoint.request_sha256!==r.request_sha256||checkpoint.receipt.source_sha256!==f.content_sha256||checkpoint.receipt.policy_sha256!==policy.sha256||checkpoint.receipt.variant!==i.variant)throw error('MEDIA_OUTPUT_NOT_VERIFIED',503);
    const [[record]]=await db.execute('SELECT * FROM '+(r.source_kind==='SUPPLY_ASSET'?'supply_assets':'production_records')+' WHERE id=?',[checkpoint.file_id]);
    if(!record||!['UPLOADING','READY'].includes(record.current_status))throw error('MEDIA_OUTPUT_RECONCILIATION_REQUIRED',409);
    const out=r.source_kind==='SUPPLY_ASSET'?record:checked(record.data_json,record.data_sha256);
    if(out.object_key!==checkpoint.object_key||out.content_sha256!==checkpoint.receipt.output_sha256||out.byte_size!==checkpoint.byte_size||(r.source_kind==='SUPPLY_ASSET'?record.owner_party_id!==i.party_id:record.project_id!==f.project_id))throw error('MEDIA_OUTPUT_NOT_VERIFIED',503);
    if(streamed)await verifyRemote(out);else {
     const stored=await call('get',checkpoint.object_key,c=>storage.getBuffer(checkpoint.object_key,c));
     if(!Buffer.isBuffer(stored)||stored.length!==checkpoint.byte_size||sha(stored)!==checkpoint.receipt.output_sha256)throw error('PRIVATE_CONTENT_MISMATCH',503);
    }
    await source(ctx,i);await db.withTransaction(fenced);
    if(record.current_status==='UPLOADING'){
     if(r.source_kind==='SUPPLY_ASSET')await supply.finishAsset(ctx,record.id,true);
     else await production.finishFile(ctx,{record_id:record.id,party_id:i.party_id,success:true});
    }
    result={...checkpoint.receipt,file_id:record.id};
   }
   const current=await source(ctx,i);if(current.id!==f.id||current.content_sha256!==f.content_sha256)throw error('MEDIA_SOURCE_CHANGED',409);
   if(r.task_kind==='MODERATE_FILE'&&f.media_type==='text/plain')await readBody(current);
   await db.withTransaction(async tx=>{await fenced(tx);const [[active]]=await tx.execute("SELECT id FROM identity_accounts WHERE id=? AND current_status='ACTIVE' FOR SHARE",[r.account_id]);if(!active)throw error('ACCOUNT_NOT_ACTIVE',403);const livePolicy=await P.load(tx,i.policy.id);if(livePolicy.sha256!==i.policy.sha256)throw error('MEDIA_CONFIGURATION_CHANGED',409);await tx.execute("UPDATE media_tasks SET current_status='EXECUTED',result_json=?,result_sha256=? WHERE id=?",[JSON.stringify(result),digest(result),r.id]);});
   return {status:'SUCCEEDED',result_ref:r.id};
  }catch(e){if(e.code==='LEASE_LOST')throw e;return {status:'BLOCKED',error_code:/^(MEDIA_|MODERATION_|PRIVATE_|PROVIDER_|VOLC_CONTENT_|CONTENT_|ACCOUNT_)[A-Z_]+$/.test(e.code||'')?e.code:'MEDIA_PROCESS_NEEDS_REVIEW'};}
 }
 };
}
function createMediaHandlers(db,options={}){
 const resolvePrincipal=async ctx=>{const [[a]]=await db.execute("SELECT subject_ref FROM identity_accounts WHERE id=? AND current_status='ACTIVE'",[ctx.media_worker_account]);return a?{subject_ref:a.subject_ref}:null;};
 const service=createMediaService(db,{...options,resolvePrincipal});return new Map([['MEDIA_FILE_PROCESS',{execute:service.run,recover:service.run}]]);
}
module.exports={createMediaService,createMediaHandlers};
