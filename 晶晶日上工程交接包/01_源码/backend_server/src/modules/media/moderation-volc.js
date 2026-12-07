'use strict';

const { createHash } = require('node:crypto');
const { digest } = require('../governance/content');
const { assertUsable, descriptor, failure, createReadinessRepository } = require('../providers/readiness');
const { objectKey } = require('../providers/private-storage');
const { appId,modes,readConfig,parseContract,parseApproval,covered,validId,validSha,object } = require('./moderation-volc-contract');
const { createTrialLedger } = require('./moderation-volc-ledger');

const host = 'riskcontrol.volcengineapi.com';
const providerCode = 'volcengine-content-risk';
const mimeModes = Object.freeze({'text/plain':'text','image/jpeg':'image','image/png':'image','audio/mpeg':'audio','audio/wav':'audio','video/mp4':'video'});
const decisions = Object.freeze({PASS:'PASS',REVIEW:'REVIEW',BLOCK:'REJECT'});
const sha = bytes=>createHash('sha256').update(bytes).digest('hex');
const pending = id=>({pending:true,provider_task_id:id});

async function transmit(credentials,{action,version,method,query,body},timeout) {
  const { Signer } = require('@volcengine/openapi');
  const params = {Action:action,Version:version,...query};
  const headers = {host,accept:'application/json'};
  const request = {headers,params,method,pathname:'/',region:'cn-north-1'};
  if(body){
    request.body = JSON.stringify(body);
    headers['content-type']='application/json; charset=utf-8';
  }
  new Signer(request,'BusinessSecurity').addAuthorization(credentials);
  const url = new URL('https://'+host+'/');
  for(const [key,value] of Object.entries(request.params))url.searchParams.set(key,String(value));
  try {
    const response=await fetch(url,{method,headers,body:request.body,redirect:'error',signal:AbortSignal.timeout(timeout)});
    if(!response.ok){
      await response.body?.cancel();
      throw failure(response.status>=500||response.status===408||response.status===429?'PROVIDER_OUTCOME_UNKNOWN':'VOLC_CONTENT_HTTP_FAILED');
    }
    const chunks=[];
    let size=0;
    for await(const chunk of response.body){
      size+=chunk.length;
      if(size>1024*1024)throw failure('VOLC_CONTENT_RESULT_TOO_LARGE');
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }catch(error){
    if(['VOLC_CONTENT_HTTP_FAILED','VOLC_CONTENT_RESULT_TOO_LARGE'].includes(error?.code))throw error;
    // No provider body, credential, signed object URL or media content leaves this boundary.
    throw failure('PROVIDER_OUTCOME_UNKNOWN');
  }
}

function parseReceipt(raw,input,contract,inspection,{query=false}={}) {
  if(!object(raw)||!validId(raw.RequestId))throw failure('MODERATION_RESULT_UNKNOWN');
  if(raw.Data?.DataId!==undefined&&raw.Data.DataId!==input.data_id)throw failure('MODERATION_RESULT_MISMATCH');
  if(query&&contract.pending_codes.includes(raw.Code))return pending(input.data_id);
  if(raw.Code!==contract.success_code)throw failure('MODERATION_RESULT_UNKNOWN');
  if(modes[input.modality].query&&!query)return pending(input.data_id);
  const data=raw.Data;
  if(!object(data)||data.DataId!==input.data_id||!Object.hasOwn(decisions,data.Decision))throw failure('MODERATION_RESULT_MISMATCH');
  const unitNames=modes[input.modality].units;
  const checks=Object.fromEntries(unitNames.map(unit=>[unit,covered(data,contract.coverage[unit])]));
  if(input.modality==='video'&&inspection.has_audio===false)checks.video_audio=null;
  const incomplete=Object.values(checks).includes(false);
  const componentDecisions=[data.Decision,data.VideoResults?.Decision,data.AudioResults?.Decision].filter(v=>v!==undefined);
  const decision=componentDecisions.includes('BLOCK')?'REJECT':
    incomplete||componentDecisions.some(v=>v!=='PASS')?'REVIEW':'PASS';
  const coverage={version:'VOLC_CONTENT_V1',checks,
    ...(input.modality==='video'?{video_has_audio:inspection.has_audio,frame_count:Number.isSafeInteger(data.VideoResults?.ImageSliceCount)?data.VideoResults.ImageSliceCount:null}:{}),
    ...(inspection.duration_ms?{duration_ms:inspection.duration_ms}:{})};
  return {automated:true,decision,provider_request_id:raw.RequestId,
    provider_task_id:query?input.data_id:null,coverage};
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
  if(env.VOLC_CONTENT_TRIAL_ENABLED==='true'&&['development','test'].includes(env.NODE_ENV)&&!env.NODE_DEBUG&&!env.DEBUG){
    try{
      contract=parseContract(readConfig(env.VOLC_CONTENT_CONTRACT_FILE));
      approval=parseApproval(readConfig(env.VOLC_CONTENT_APPROVAL_FILE));
    }catch{ /* Missing or unverified operator configuration keeps transport closed. */ }
  }
  const settings={revision:'volc-content-v1',contract,approval,credentials,ffprobe:env.MEDIA_FFPROBE,
    ...(credentialSource==='app-server'?{credential_source:credentialSource}:{}),
    bucket:env.TOS_BUCKET,region:env.TOS_REGION,storageEndpoint:env.TOS_ENDPOINT};
  const revision=digest(JSON.parse(JSON.stringify(settings)));
  const configured=Boolean(approval&&contract&&credentials.accessKeyId&&credentials.secretKey
    &&env.TOS_BUCKET==='jingjing-private'&&env.TOS_REGION==='cn-shanghai'&&env.TOS_ENVIRONMENT==='SANDBOX'&&env.MEDIA_FFPROBE);
  const ledger=configured?createTrialLedger(db,approval,revision):null;
  const inspect=()=>({implemented:true,configured,config_revision:revision});

  async function check() {
    if(!configured)throw failure('PROVIDER_NOT_CONFIGURED');
    if(now()>=approval.stop_at)throw failure('VOLC_CONTENT_TRIAL_ENDED');
    const row=await repository.read(identity);
    // An approved, quota-bound first trial can collect evidence before SANDBOX_VERIFIED.
    const authorizedTrial=row?.current_status==='CONFIGURED'&&row.config_revision===revision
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
    if(input.modality==='audio'){
      inspection=await require('./moderation-audio').inspectAudio(input.body,{ffprobe,mediaType:input.media_type});
      if(!c.audio_codecs.includes(inspection.audio_codec))throw failure('MODERATION_FORMAT_UNSUPPORTED');
    }
    if(input.modality==='video'){
      const probe=require('./moderation-video');
      inspection=input.verified_local_file?await probe.inspectFile(input.verified_local_file,{ffprobe}):await probe.inspectVideo(input.body,{ffprobe});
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
    const mode=modes[input.modality], c=contract.modes[input.modality];
    const [action,version]=query?mode.query:mode.submit;
    const p=c.parameters;
    const request=query?{action,version,method:'GET',query:{AppId:appId,Service:c.service,DataId:input.data_id}}:
      {action,version,method:'POST',query:input.modality==='text'?{aid:appId}:{},body:{AppId:appId,Service:c.service,
        Parameters:JSON.stringify({...c.fixed_parameters,[p.data_id]:input.data_id,[p.content]:value,...(p.scene?{[p.scene]:mode.scene}:{})})}};
    await check();
    const remaining=approval.stop_at-now();
    if(remaining<1000)throw failure('VOLC_CONTENT_TRIAL_ENDED');
    const raw=await (transport||transmit)(credentials,request,Math.min(10000,remaining));
    const receipt=parseReceipt(raw,input,c,inspection,{query});
    if(!receipt.pending)await ledger.finish(input,receipt);
    return receipt;
  }

  return {identity,inspect,ready:check,
    textSegmentLimit:configured?Math.min(600,contract.modes.text.max_characters,Math.floor(contract.modes.text.max_bytes/4)):undefined,
    async preflight(value) {await check();validateSample(identify(value));},
    async run(value) {
      await check();
      const input=identify(value);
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
