'use strict';

const {digest}=require('../governance/content');
const {createReadinessRepository,assertUsable,failure}=require('../providers/readiness');
const {createAdapter}=require('../providers/adapter');
const {id}=require('../party/policy');
const {jpegDimensions}=require('../media/image-dimensions');

const sizes={FRONT_HALF:'1776x2368',FRONT_FULL:'1664x2496',SIDE_HEAD:'1776x2368'};
const prompts={
  FRONT_HALF:'正面自然站立，头顶至腰部，3:4 构图。',
  FRONT_FULL:'正面自然站立，头顶至鞋底均完整，2:3 构图。',
  SIDE_HEAD:'90°侧面头肩，清晰展示侧脸轮廓，3:4 构图。',
};
const endpoint='https://ark.cn-beijing.volces.com/api/v3/images/generations';

async function boundedJson(response,limit) {
  const chunks=[];let n=0;
  if (!response.body) throw failure('PORTRAIT_PROVIDER_RESPONSE_INVALID');
  for await (const part of response.body) {
    n+=part.length;
    if (n>limit) throw failure('PORTRAIT_PROVIDER_RESPONSE_INVALID');
    chunks.push(part);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
function createPortraitProvider(db,env={}) {
  const environment=env.NODE_ENV==='production'?'PRODUCTION':'SANDBOX';
  const model=env.PM04_SEEDREAM_MODEL,apiKey=env.PM04_SEEDREAM_API_KEY,party=env.PM04_PORTRAIT_PARTY_ID;
  const approvedId=env.PM04_PORTRAIT_BUDGET_ID,limit=Number(env.PM04_PORTRAIT_BUDGET_ATTEMPTS);
  const explicit=env.PM04_PORTRAIT_PROVIDER_APPROVED==='true'&&env.PM04_PORTRAIT_WORKER_ENABLED==='true';
  const trialUntil=Date.parse(env.PM04_PORTRAIT_TRIAL_EXPIRES_AT||'');
  const trialDatabase=env.PM04_PORTRAIT_TRIAL_DATABASE;
  const isTrial=env.NODE_ENV==='test'&&env.PM04_PORTRAIT_TRIAL==='true'
    &&/^jx_test_[a-z0-9_]+$/.test(trialDatabase||'')&&Number.isFinite(trialUntil);
  let partyOk=false;
  try { id(party);partyOk=true; } catch { /* configuration stays closed */ }
  const configured=partyOk&&typeof apiKey==='string'&&!!apiKey&&
    /^(?:doubao-seedream-5-0-flash-[0-9]{6}|ep-[a-z0-9-]+)$/.test(model||'')&&
    typeof approvedId==='string'&&/^[A-Za-z0-9._:-]{1,100}$/.test(approvedId)&&Number.isSafeInteger(limit)&&limit>0;
  const inspection={implemented:true,configured:explicit&&configured,config_revision:digest({environment,model:model||null,
    secret_fingerprint:apiKey?digest(apiKey):null,party:party||null,approvedId:approvedId||null,limit:Number.isFinite(limit)?limit:null,template:'STUDIO_V1',...(isTrial?{trialDatabase,trialUntil}:{})})};
  const repo=createReadinessRepository(db);
  const descriptor={provider_kind:'DigitalHumanProvider',provider_code:'volcengine-ark',capability_code:'seedream_portrait',environment};
  async function ready() {
    if(isTrial&&inspection.configured){
      if(Date.now()>=trialUntil)throw failure('PROVIDER_NOT_VERIFIED');
      const [[where]]=await db.execute('SELECT DATABASE() AS db_name');
      if(where?.db_name!==trialDatabase)throw failure('PROVIDER_NOT_VERIFIED');
      const row=await repo.read(descriptor);
      if(row?.config_revision===inspection.config_revision&&row.current_status==='CONFIGURED'&&row.reason_code==='APPROVED_TRIAL')
        return 'APPROVED_TRIAL';
    }
    await assertUsable(repo,descriptor,inspection);
    return 'VERIFIED';
  }
  const adapter=createAdapter({provider:descriptor,repository:repo,inspect:()=>inspection,checkReadiness:ready,timeoutMs:90000,operations:{
    async submit({position,reference},context) {
      if (!Object.hasOwn(sizes,position)) throw failure('PORTRAIT_POSITION_INVALID');
      const dimensions=Buffer.isBuffer(reference)?jpegDimensions(reference):null;
      if (!dimensions||dimensions.some(n=>n<1||n>3072)||reference.length>8388608) throw failure('PORTRAIT_REFERENCE_INVALID');
      const body={model,prompt:'基于已授权的同一人物生成标准棚拍定妆照，保留真实五官、年龄、发型和体型，衣着自然整洁，浅灰色背景和统一柔光。'+prompts[position],
        size:sizes[position],image:'data:image/jpeg;base64,'+reference.toString('base64'),response_format:'b64_json',output_format:'jpeg',watermark:true};
      const response=await fetch(endpoint,{method:'POST',redirect:'error',signal:context.signal,
        headers:{authorization:'Bearer '+apiKey,'content-type':'application/json'},body:JSON.stringify(body)});
      const requestId=response.headers.get('x-request-id')||response.headers.get('x-tt-logid');
      if ([400,429].includes(response.status)) {
        const rejected=await boundedJson(response,65536).catch(()=>null);
        if(response.status===400&&rejected?.error?.code==='InvalidParameter')
          return {rejected_code:'PORTRAIT_PROVIDER_PARAMETER_REJECTED',provider_request_id:requestId};
        if(response.status===429&&rejected?.error?.code==='SetLimitExceeded')
          return {rejected_code:'PORTRAIT_PROVIDER_MODEL_LIMIT',provider_request_id:requestId};
      }
      if (!response.ok) throw failure('PROVIDER_OUTCOME_UNKNOWN');
      const result=await boundedJson(response,24*1024*1024);
      if (result.error||result.data?.length!==1||typeof result.data[0]?.b64_json!=='string')
        throw failure('PORTRAIT_PROVIDER_RESPONSE_INVALID');
      const bytes=Buffer.from(result.data[0].b64_json,'base64'),dims=jpegDimensions(bytes);
      if (!dims||dims.join('x')!==sizes[position]) return {invalid_output:true,provider_request_id:requestId};
      return {body:bytes,provider_request_id:requestId};
    },
  }});
  return {
    party,approvedId,limit,ready,identity:adapter.identity,inspect:()=>inspection,
    async state() {
      if (!configured) return 'NOT_CONFIGURED';
      if (!explicit) return 'WAITING_APPROVAL';
      try { return await ready(); }
      catch (e) {
        if (['PROVIDER_NOT_VERIFIED','PROVIDER_CONFIGURATION_CHANGED','VERIFICATION_EVIDENCE_REQUIRED'].includes(e.code))
          return 'APPROVED_NOT_VERIFIED';
        throw e;
      }
    },
    submit:(position,reference)=>adapter.call('submit',{position,reference}),
  };
}
module.exports={createPortraitProvider,jpegDimensions};
