'use strict';

const { createHash } = require('node:crypto');
const { digest } = require('../governance/content');
const { assertUsable, descriptor, failure, createReadinessRepository } = require('../providers/readiness');
const { objectKey } = require('../providers/private-storage');
const { appId,modes,readConfig,parseContract,parseApproval,parseProductionApproval,validId,validSha,object } = require('./moderation-volc-contract');
const { createTrialLedger } = require('./moderation-volc-ledger');
const { jpegDimensions, pngDimensions } = require('./image-dimensions');

const { transmit, unpackResult } = require('../providers/volc-business-security');
const providerCode = 'volcengine-content-risk';
const mimeModes = Object.freeze({'text/plain':'text','image/jpeg':'image','image/png':'image','audio/mpeg':'audio','audio/wav':'audio','video/mp4':'video'});
const decisions = Object.freeze({PASS:'PASS',REVIEW:'REVIEW',BLOCK:'REJECT'});
const sha = bytes=>createHash('sha256').update(bytes).digest('hex');
const pending = id=>({pending:true,provider_task_id:id});

const providerDataId = input => sha(input.data_id);
const positiveInt = value => Number.isSafeInteger(value)&&value>0;
const hasText = value => typeof value==='string'&&value.trim().length>0;
const entries = value => Array.isArray(value)?value:[];
const knownDecision = value => typeof value==='string'&&Object.hasOwn(decisions,value);
const audioDecisions = details => entries(details).flatMap(slice=>[
  ...(slice?.Decision===undefined?[]:[slice.Decision]),
  ...entries(slice?.FrameResults).map(part=>typeof part?.Decision==='string'?part.Decision.toUpperCase():null),
]);
const fetchErrors = new Set(['url resource not found','url resource forbidden','url resource download failed']);

function parseReceipt(raw,input,inspection,{query=false}={}) {
  let result;
  try{result=unpackResult(raw);}
  catch(error){
    if(error.code==='VOLC_BUSINESS_SECURITY_RESULT_UNKNOWN')throw failure('MODERATION_RESULT_UNKNOWN');
    throw error;
  }
  const {Code,Data,Message,RequestId}=result, asyncMode=modes[input.modality].query;
  // TextSliceRisk does not send a media DataId. Its synchronous response may carry a provider-side ID.
  if(input.modality!=='text'&&Data?.DataId!==undefined&&Data.DataId!==providerDataId(input))
    throw failure('MODERATION_RESULT_MISMATCH');
  if(asyncMode&&(query?Code===1006:Code===1008))return pending(input.data_id);
  if(Code===2000||query&&input.modality==='audio'&&Code===1004)throw failure('PROVIDER_OUTCOME_UNKNOWN');
  if(asyncMode&&Code===1001&&fetchErrors.has(Message))throw failure('VOLC_CONTENT_PRIVATE_FETCH_FAILED');
  if(Code===1005)throw failure('VOLC_CONTENT_PROVIDER_QUOTA_EXHAUSTED');
  if(Code!==0)throw failure('VOLC_CONTENT_REQUEST_REJECTED');
  if(asyncMode&&!query)return pending(input.data_id);
  if(!object(Data)||!knownDecision(Data.Decision))throw failure('MODERATION_RESULT_UNKNOWN');
  if(input.modality!=='text'&&Data.DataId!==providerDataId(input))throw failure('MODERATION_RESULT_MISMATCH');

  const checks={};
  const observed=[Data.Decision];
  if(input.modality==='text')checks.text=positiveInt(Data.TextCount);
  if(input.modality==='image'){
    checks.image=true;
    checks.image_ocr=typeof Data.OcrText==='string'||entries(Data.OcrDetails).some(part=>hasText(part?.OcrFrameText));
  }
  if(input.modality==='audio'){
    checks.audio=true; // A linked, terminal GetAudioResult carries the audio Decision.
    observed.push(...audioDecisions(Data.Details));
  }
  const frameCount=Data.VideoResults?.ImageSliceCount;
  if(input.modality==='video'){
    const frames=entries(Data.VideoResults?.Frames);
    const videoDecision=Data.VideoResults?.Decision;
    const audioDecision=Data.AudioResults?.Decision;
    checks.video_frames=knownDecision(videoDecision)&&positiveInt(frameCount);
    checks.video_ocr=checks.video_frames&&(frames.some(frame=>hasText(frame?.Text))
      ||(frames.length===frameCount&&frames.every(frame=>typeof frame?.Text==='string')));
    checks.video_audio=inspection.has_audio===false?null:knownDecision(audioDecision);
    if(videoDecision!==undefined)observed.push(videoDecision);
    observed.push(...frames.map(frame=>frame?.Decision));
    if(audioDecision!==undefined)observed.push(audioDecision);
    observed.push(...audioDecisions(Data.AudioResults?.Details));
  }
  const decision=observed.includes('BLOCK')?'REJECT':
    Object.values(checks).includes(false)||observed.some(value=>value!=='PASS')?'REVIEW':'PASS';
  const coverage={version:'VOLC_CONTENT_V2',checks,
    ...(input.modality==='text'?{text_count:positiveInt(Data.TextCount)?Data.TextCount:null}:{}),
    ...(input.modality==='video'?{video_has_audio:inspection.has_audio,frame_count:positiveInt(frameCount)?frameCount:null}:{}),
    ...(inspection.duration_ms?{duration_ms:inspection.duration_ms}:{})};
  return {automated:true,decision,provider_request_id:RequestId,provider_task_id:query?input.data_id:null,coverage};
}

function createVolcModeration(db,env,{transport,repository=createReadinessRepository(db),now=Date.now}={}) {
  const identity=descriptor({provider_kind:'ModerationProvider',provider_code:providerCode,capability_code:'file_review',
    environment:env.NODE_ENV==='production'?'PRODUCTION':'SANDBOX'});
  const credentialSource=env.VOLC_CONTENT_CREDENTIAL_SOURCE||'dedicated';
  let credentials={};
  if(credentialSource==='app-server'){
    credentials={accessKeyId:env.VOLC_ACCESS_KEY_ID?.trim(),secretKey:env.VOLC_SECRET_ACCESS_KEY?.trim()};
  }else if(credentialSource==='dedicated'){
    credentials={accessKeyId:env.VOLC_CONTENT_ACCESS_KEY_ID?.trim(),secretKey:env.VOLC_CONTENT_ACCESS_KEY_SECRET?.trim(),
      sessionToken:env.VOLC_CONTENT_STS_TOKEN?.trim()||undefined};
  }
  let contract,approval;
  const production=require('../providers/volc-controlled').controlled(env,db)
    &&env.VOLC_CONTENT_PRODUCTION_ENABLED==='true'&&env.VOLC_CONTENT_TRIAL_ENABLED!=='true'
    &&!env.VOLC_CONTENT_APPROVAL_FILE&&env.MEDIA_MODERATION_PROVIDER===providerCode
    &&(!env.TOS_ENDPOINT||['tos-cn-shanghai.volces.com','tos-cn-shanghai.ivolces.com'].includes(env.TOS_ENDPOINT));
  const trial=env.VOLC_CONTENT_TRIAL_ENABLED==='true'&&['development','test'].includes(env.NODE_ENV)&&!env.NODE_DEBUG&&!env.DEBUG;
  if(production||trial){
    try{
      contract=parseContract(readConfig(env.VOLC_CONTENT_CONTRACT_FILE));
      approval=production?parseProductionApproval(readConfig(env.VOLC_CONTENT_PRODUCTION_APPROVAL_FILE))
        :parseApproval(readConfig(env.VOLC_CONTENT_APPROVAL_FILE));
    }catch{ /* Missing or unverified operator configuration keeps transport closed. */ }
  }
  const settings={revision:'volc-content-v2',contract,approval,credentials,ffprobe:env.MEDIA_FFPROBE,
    ...(credentialSource==='app-server'?{credential_source:credentialSource}:{}),
    bucket:env.TOS_BUCKET,region:env.TOS_REGION,storageEndpoint:env.TOS_ENDPOINT};
  const revision=digest(JSON.parse(JSON.stringify(settings)));
  const configured=Boolean(approval&&contract&&credentials.accessKeyId&&credentials.secretKey
    &&env.TOS_BUCKET==='jingjing-private'&&env.TOS_REGION==='cn-shanghai'&&env.TOS_ENVIRONMENT===identity.environment&&env.MEDIA_FFPROBE);
  const ledger=configured?createTrialLedger(db,approval,revision):null;
  const inspect=()=>({implemented:true,configured,config_revision:revision});

  async function check() {
    if(!configured)throw failure('PROVIDER_NOT_CONFIGURED');
    if(now()>=approval.stop_at)throw failure('VOLC_CONTENT_TRIAL_ENDED');
    const row=await repository.read(identity);
    // An approved, quota-bound first trial can collect evidence before SANDBOX_VERIFIED.
    const authorizedTrial=trial&&identity.environment==='SANDBOX'&&row?.current_status==='CONFIGURED'&&row.config_revision===revision
      &&row.reason_code==='APPROVED_TRIAL';
    if(!authorizedTrial)await assertUsable({read:async()=>row},identity,inspect());
  }

  function identify(input) {
    const modality=mimeModes[input.media_type];
    if(!modality||!validId(input.data_id)||!validSha(input.source_sha256))throw failure('MODERATION_FORMAT_UNSUPPORTED');
    return {...input,modality};
  }

  function validateSample(input) {
    const sample=approval.samples.find(x=>x.modality===input.modality&&x.sha256===input.source_sha256);
    if(!sample)throw failure('VOLC_CONTENT_SAMPLE_NOT_APPROVED');
    if(!Number.isSafeInteger(input.source_bytes)||input.source_bytes<1||input.source_bytes>contract.modes[input.modality].max_bytes)
      throw failure('MODERATION_FILE_LIMIT');
    return sample;
  }

  async function prepared(input,c) {
    if(!(input.modality==='video'&&input.verified_local_file)||input.body!==undefined){
      if(!Buffer.isBuffer(input.body)||input.body.length!==input.source_bytes||sha(input.body)!==input.source_sha256)
        throw failure('PRIVATE_CONTENT_MISMATCH');
    }
    if(input.modality==='text'){
      const text=new TextDecoder('utf-8',{fatal:true}).decode(input.body);
      if(!text||[...text].length>c.max_characters)throw failure('MODERATION_TEXT_SCOPE_UNSUPPORTED');
      return {inspection:{},text};
    }
    const ffprobe=env.MEDIA_FFPROBE;
    let inspection={};
    if(input.modality==='image'){
      const dimensions=input.media_type==='image/jpeg'?jpegDimensions(input.body):pngDimensions(input.body);
      if(!dimensions||dimensions.some(value=>value<256))throw failure('MODERATION_FORMAT_UNSUPPORTED');
    }
    if(input.modality==='audio'){
      inspection=await require('./moderation-audio').inspectAudio(input.body,{ffprobe,mediaType:input.media_type});
      if(!c.audio_codecs.includes(inspection.audio_codec))throw failure('MODERATION_FORMAT_UNSUPPORTED');
    }
    if(input.modality==='video'){
      const probe=require('./moderation-video');
      const options={ffprobe,maxDurationSeconds:c.max_duration_ms/1000};
      inspection=input.verified_local_file?await probe.inspectFile(input.verified_local_file,options):await probe.inspectVideo(input.body,options);
      if(!Number.isSafeInteger(inspection.width)||!Number.isSafeInteger(inspection.height)
        ||inspection.width>c.max_width||inspection.height>c.max_height||!c.video_codecs.includes(inspection.video_codec)
        ||!inspection.audio_codecs.every(codec=>c.audio_codecs.includes(codec)))throw failure('MODERATION_FORMAT_UNSUPPORTED');
    }
    if(modes[input.modality].query&&inspection.duration_ms>c.max_duration_ms)throw failure('MODERATION_FILE_LIMIT');
    const key=objectKey(input.object_key);
    const seconds=Math.min(contract.fetch_ttl_seconds,Math.floor((approval.stop_at-now())/1000));
    if(seconds<1||typeof input.sign_private!=='function')throw failure('VOLC_CONTENT_PRIVATE_FETCH_REQUIRED');
    const signed=new URL((await input.sign_private(seconds)).url);
    if(signed.protocol!=='https:'||signed.host!==env.TOS_BUCKET+'.tos-'+env.TOS_REGION+'.volces.com'
      ||signed.username||signed.password||signed.hash||decodeURIComponent(signed.pathname)!=='/'+key
      ||!/^([0-9a-f]{64})$/.test(signed.searchParams.get('X-Tos-Signature')||'')
      ||signed.searchParams.get('X-Tos-Expires')!==String(seconds)
      ||signed.searchParams.has('uploadId')||signed.searchParams.has('partNumber'))throw failure('VOLC_CONTENT_PRIVATE_FETCH_REQUIRED');
    return {inspection,text:signed.href};
  }

  async function dispatch(input,inspection,value,query=false) {
    const mode=modes[input.modality];
    const [action,version]=query?mode.query:mode.submit;
    const dataId=providerDataId(input);
    let request;
    if(query){
      request={action,version,method:'GET',query:{AppId:appId,Service:mode.service,DataId:dataId}};
    }else{
      const parameters={biztype:mode.scene,account_id:input.account_id,operate_time:Math.floor(now()/1000)};
      if(input.modality==='text')parameters.text=value;
      else Object.assign(parameters,{data_id:dataId,url:value});
      if(input.modality==='video')parameters.result_type=1;
      request={action,version,method:'POST',query:input.modality==='text'?{aid:appId}:{},
        body:{AppId:appId,Service:mode.service,Parameters:JSON.stringify(parameters)}};
    }
    await check();
    const remaining=approval.stop_at-now();
    if(remaining<1000)throw failure('VOLC_CONTENT_TRIAL_ENDED');
    const raw=await (transport||transmit)(credentials,request,Math.min(10000,remaining));
    const receipt=parseReceipt(raw,input,inspection,{query});
    if(!receipt.pending)await ledger.finish(input,receipt);
    return receipt;
  }

  return {identity,inspect,ready:check,
    textSegmentLimit:configured?Math.min(600,contract.modes.text.max_characters,Math.floor(contract.modes.text.max_bytes/4)):undefined,
    async preflight(value) {await check();validateSample(identify(value));},
    async run(value) {
      await check();
      const input=identify(value);
      if(!validId(input.account_id))throw failure('VOLC_CONTENT_ACCOUNT_REQUIRED');
      const sample=validateSample(input);
      const {inspection,text}=await prepared(input,contract.modes[input.modality]);
      await check();
      await ledger.start(input,sample,inspection);
      try{return await dispatch(input,inspection,text);}
      catch(e){
        if(modes[input.modality].query&&['PROVIDER_OUTCOME_UNKNOWN','MODERATION_RESULT_UNKNOWN'].includes(e.code))return pending(input.data_id);
        throw e;
      }
    },
    async resume(value) {
      await check();
      const input=identify(value);
      const state=await ledger.resume(input);
      if(!state)return null;
      if(state.receipt)return state.receipt;
      if(state.waiting)return pending(input.data_id);
      try{return await dispatch(input,state.inspection,undefined,true);}
      catch(e){if(e.code==='PROVIDER_OUTCOME_UNKNOWN')return pending(input.data_id);throw e;}
    },
  };
}

module.exports={createVolcModeration,parseReceipt,providerCode};
