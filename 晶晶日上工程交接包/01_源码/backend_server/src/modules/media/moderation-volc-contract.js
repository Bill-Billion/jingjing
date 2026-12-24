'use strict';

const { readFileSync } = require('node:fs');
const { isAbsolute } = require('node:path');
const { failure } = require('../providers/readiness');

const appId = 1094477;
const hardStop = Date.parse('2026-12-18T16:00:00Z');
const modes = Object.freeze({
  text:{scene:'jingjing_text',service:'text_risk',submit:['TextSliceRisk','2022-11-07'],units:['text'],cap:4},
  image:{scene:'jingjing_image',service:'image_content_risk',submit:['ImageContentRiskV2','2021-11-29'],units:['image','image_ocr'],cap:3},
  audio:{scene:'jingjing_audio',service:'audio_risk',submit:['AsyncAudioRisk','2022-04-01'],query:['GetAudioResult','2022-04-01'],units:['audio'],cap:2},
  video:{scene:'jingjing_video',service:'video_risk',submit:['AsyncVideoRisk','2021-11-29'],query:['VideoResult','2021-11-29'],units:['video_frames','video_ocr','video_audio'],cap:2},
});
const units = Object.freeze(Object.values(modes).flatMap(mode=>mode.units));
const validId = value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/.test(value);
const validSha = value=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value);
const object = value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const int = (value,min=1)=>Number.isSafeInteger(value)&&value>=min;
function readConfig(file) {
  if(typeof file!=='string'||!isAbsolute(file))throw failure('VOLC_CONTENT_CONFIG_REQUIRED');
  return JSON.parse(readFileSync(file,'utf8'));
}

const maxBytes = Object.freeze({text:24000,image:20000000,audio:512000000,video:2000000000});

function parseContract(doc) {
  if(doc?.app_id!==appId||doc.contract_version!=='supplier-v2'||!validId(doc.evidence_ref)
    ||!int(doc.fetch_ttl_seconds)||doc.fetch_ttl_seconds>900)
    throw failure('VOLC_CONTENT_CONTRACT_REQUIRED');
  for(const [modality,mode] of Object.entries(modes)){
    const c=doc.modes?.[modality];
    if(!c||!int(c.max_bytes)||c.max_bytes>maxBytes[modality])
      throw failure('VOLC_CONTENT_CONTRACT_REQUIRED');
    if(modality==='text'&&(!int(c.max_characters)||c.max_characters>6000))
      throw failure('VOLC_CONTENT_CONTRACT_REQUIRED');
    if(mode.query&&(!int(c.max_duration_ms)||!Array.isArray(c.audio_codecs)
      ||!c.audio_codecs.length||!c.audio_codecs.every(validId)))throw failure('VOLC_CONTENT_CONTRACT_REQUIRED');
    if(modality==='audio'&&c.max_duration_ms>18000000)
      throw failure('VOLC_CONTENT_CONTRACT_REQUIRED');
    if(modality==='video'&&(!int(c.max_width)||!int(c.max_height)||!Array.isArray(c.video_codecs)
      ||!c.video_codecs.length||!c.video_codecs.every(validId)))throw failure('VOLC_CONTENT_CONTRACT_REQUIRED');
  }
  return doc;
}

const {approvalId,validationDatabase}=require('../providers/volc-controlled');
function parseProductionApproval(doc) {
  if(doc?.environment!=='PRODUCTION'||doc.status!=='AUTHORIZED'||!approvalId(doc.id)
    ||doc.database?.name!==validationDatabase||doc.limits?.once_per_sample!==true
    ||!/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(doc.expires_at||''))
    throw failure('VOLC_CONTENT_APPROVAL_REQUIRED');
  // Operating approval and supplier entitlement are independent. Never
  // infer postpaid service from the legacy trial package timestamps.
  const billing=doc.billing;
  if(!object(billing)||!validId(billing.basis_ref)
    ||!['FREE_PACKAGE','POSTPAID'].includes(billing.mode))
    throw failure('VOLC_CONTENT_APPROVAL_REQUIRED');
  const postpaid=billing.mode==='POSTPAID';
  if(postpaid && (billing.service_status!=='ACTIVE'||!int(billing.budget_fen)
      ||Object.hasOwn(doc,'package_ends_at')))
    throw failure('VOLC_CONTENT_APPROVAL_REQUIRED');
  if(!postpaid && (billing.budget_fen!==0||Object.hasOwn(billing,'service_status')))
    throw failure('VOLC_CONTENT_APPROVAL_REQUIRED');
  return parseLimits(doc, Date.parse(doc.expires_at), postpaid);
}
function parseApproval(doc) {
  if(doc?.environment==='PRODUCTION'||doc?.billing!==undefined||approvalId(doc?.id))throw failure('VOLC_CONTENT_APPROVAL_REQUIRED');
  return parseLimits(doc, hardStop);
}
function parseLimits(doc, deadline, postpaid=false) {
  if(doc?.app_id!==appId||!validId(doc.id)||!validId(doc.evidence_ref)||doc.query_costs_included!==true
    ||(doc.status!==undefined&&doc.status!=='AUTHORIZED')||!Array.isArray(doc.samples)
    ||!validId(doc.database?.name)||!/^[0-9a-f-]{36}$/i.test(doc.database?.server_uuid||'')
    ||doc.samples.length<1||doc.samples.length>11||!object(doc.quota)||(!postpaid&&!object(doc.package_ends_at)))
    throw failure('VOLC_CONTENT_APPROVAL_REQUIRED');
  const limits=doc.limits??{submissions:11,queries_per_item:8,once_per_sample:false};
  if(!int(limits.submissions)||limits.submissions>11||!int(limits.queries_per_item,0)
    ||limits.queries_per_item>8||typeof limits.once_per_sample!=='boolean'
    ||(limits.modality_caps!==undefined&&(!object(limits.modality_caps)
      ||Object.entries(limits.modality_caps).some(([modality,cap])=>!Object.hasOwn(modes,modality)||!int(cap)
        ||cap>Math.min(limits.submissions,modes[modality].cap+(modality==='image'?1:0))))))
    throw failure('VOLC_CONTENT_APPROVAL_REQUIRED');
  const ends=postpaid?[]:units.map(unit=>Date.parse(doc.package_ends_at[unit]));
  const expires=Date.parse(doc.expires_at);
  if(!Number.isFinite(expires)||!ends.every(Number.isFinite)||!units.every(unit=>int(doc.quota[unit],0)))
    throw failure('VOLC_CONTENT_APPROVAL_REQUIRED');
  const seen=new Set();
  for(const sample of doc.samples){
    const mode=modes[sample?.modality],key=sample?.modality+':'+sample?.sha256;
    if(!Object.hasOwn(modes,sample?.modality)||!validSha(sample.sha256)||seen.has(key)
      ||(postpaid&&(!int(sample.max_cost_fen)||sample.max_cost_fen>doc.billing.budget_fen))
      ||!mode.units.every(unit=>int(sample.debits?.[unit])))
      throw failure('VOLC_CONTENT_APPROVAL_REQUIRED');
    seen.add(key);
  }
  return {...doc,limits,stop_at:Math.min(deadline,expires,...ends.map(end=>end-86400000))};
}

module.exports={appId,modes,units,readConfig,parseContract,parseApproval,parseProductionApproval,validId,validSha,object};
