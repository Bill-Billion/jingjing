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
const field = value=>typeof value==='string'&&/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(value);
const fixedParameters = value=>object(value)&&Object.entries(value).every(([key,val])=>field(key)
  &&(typeof val==='boolean'||Number.isSafeInteger(val)||validId(val)));
const proof = value=>object(value)&&typeof value.path==='string'&&value.path.split('.').every(field)
  && (['positive_integer','nonempty_array'].includes(value.equals)||(Array.isArray(value.equals)&&value.equals.length>0&&value.equals.every(v=>typeof v==='string'||typeof v==='boolean')));

function readConfig(file) {
  if(typeof file!=='string'||!isAbsolute(file))throw failure('VOLC_CONTENT_CONFIG_REQUIRED');
  return JSON.parse(readFileSync(file,'utf8'));
}

function parseContract(doc) {
  if(doc?.app_id!==appId||!validId(doc.evidence_ref))throw failure('VOLC_CONTENT_CONTRACT_REQUIRED');
  for(const [modality,mode] of Object.entries(modes)){
    const c=doc.modes?.[modality];
    if(!c||![mode.service,mode.scene].includes(c.service)||c.scene!==mode.scene||!Number.isSafeInteger(c.success_code)
      ||!object(c.parameters)||!field(c.parameters.content)||!field(c.parameters.data_id)
      ||(c.service!==mode.scene&&!field(c.parameters.scene))
      ||(c.parameters.scene!==undefined&&!field(c.parameters.scene))
      ||new Set(Object.values(c.parameters)).size!==Object.keys(c.parameters).length
      ||(c.fixed_parameters!==undefined&&(!fixedParameters(c.fixed_parameters)
        ||Object.values(c.parameters).some(key=>Object.hasOwn(c.fixed_parameters,key))))
      ||!int(c.max_bytes)||!mode.units.every(unit=>proof(c.coverage?.[unit])))
      throw failure('VOLC_CONTENT_CONTRACT_REQUIRED');
    if(modality==='text'&&!int(c.max_characters))throw failure('VOLC_CONTENT_CONTRACT_REQUIRED');
    if(mode.query&&(!int(c.max_duration_ms)||!Array.isArray(c.pending_codes)||!c.pending_codes.length
      ||!c.pending_codes.every(code=>Number.isSafeInteger(code)&&code!==c.success_code)||!Array.isArray(c.audio_codecs)||!c.audio_codecs.length
      ||!c.audio_codecs.every(validId)))throw failure('VOLC_CONTENT_CONTRACT_REQUIRED');
    if(modality==='video'&&(!int(c.max_width)||!int(c.max_height)||!Array.isArray(c.video_codecs)
      ||!c.video_codecs.length||!c.video_codecs.every(validId)))throw failure('VOLC_CONTENT_CONTRACT_REQUIRED');
  }
  if(!int(doc.fetch_ttl_seconds)||doc.fetch_ttl_seconds>900)throw failure('VOLC_CONTENT_CONTRACT_REQUIRED');
  return doc;
}

function parseApproval(doc) {
  if(doc?.app_id!==appId||!validId(doc.id)||!validId(doc.evidence_ref)||doc.query_costs_included!==true||!Array.isArray(doc.samples)
    ||!validId(doc.database?.name)||!/^[0-9a-f-]{36}$/i.test(doc.database?.server_uuid||'')
    ||doc.samples.length<1||doc.samples.length>11||!object(doc.quota)||!object(doc.package_ends_at))
    throw failure('VOLC_CONTENT_APPROVAL_REQUIRED');
  const ends=units.map(unit=>Date.parse(doc.package_ends_at[unit]));
  const expires=Date.parse(doc.expires_at);
  if(!Number.isFinite(expires)||!ends.every(Number.isFinite)||!units.every(unit=>int(doc.quota[unit],0)))
    throw failure('VOLC_CONTENT_APPROVAL_REQUIRED');
  const seen=new Set();
  for(const sample of doc.samples){
    const mode=modes[sample?.modality],key=sample?.modality+':'+sample?.sha256;
    if(!mode||!validSha(sample.sha256)||seen.has(key)||!mode.units.every(unit=>int(sample.debits?.[unit])))
      throw failure('VOLC_CONTENT_APPROVAL_REQUIRED');
    seen.add(key);
  }
  return {...doc,stop_at:Math.min(hardStop,expires,...ends.map(end=>end-86400000))};
}

function covered(data,check) {
  const value=check.path.split('.').reduce((current,key)=>object(current)&&Object.hasOwn(current,key)?current[key]:undefined,data);
  if(check.equals==='positive_integer')return int(value);
  if(check.equals==='nonempty_array')return Array.isArray(value)&&value.length>0;
  return check.equals.includes(value);
}

module.exports={appId,modes,units,readConfig,parseContract,parseApproval,covered,validId,validSha,object};
