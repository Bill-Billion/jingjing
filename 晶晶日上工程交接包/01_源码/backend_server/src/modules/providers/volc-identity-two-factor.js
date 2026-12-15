'use strict';

const { failure } = require('./readiness');
const { unpackResult } = require('./volc-business-security');

const AppId = 1094477;
const Service = 'idcard_two_element_verify';

function buildTwoFactorRequest({name,idNumber,operateTime}) {
  if(typeof name!=='string'||!name.trim()||/[\x00-\x1f\x7f]/.test(name)
    ||typeof idNumber!=='string'||!/^\d{17}[0-9Xx]$/.test(idNumber)
    ||!Number.isSafeInteger(operateTime)||operateTime<1)throw failure('VOLC_IDENTITY_INPUT_INVALID');
  return {action:'ElementVerify',version:'2022-04-13',method:'POST',query:{},
    body:{AppId,Service,Parameters:JSON.stringify({
      idcard_name:name.trim(),idcard_no:idNumber.toUpperCase(),operate_time:operateTime,
    })}};
}

function parseTwoFactorResult(raw) {
  const {Code,Data,RequestId}=unpackResult(raw);
  let outcome='UNKNOWN';
  if(Code===0){
    if(Data?.Status===10001)outcome='MATCH';
    if(Data?.Status===10002)outcome='MISMATCH';
  }
  return {outcome,provider_request_id:RequestId};
}

// The ordinary identity workflow will supply its separately authorized transport.
function createTwoFactorVerifier({send,now=Date.now}={}) {
  return async ({name,idNumber})=>{
    if(typeof send!=='function')throw failure('VOLC_IDENTITY_TRANSPORT_NOT_CONFIGURED');
    const request=buildTwoFactorRequest({name,idNumber,operateTime:Math.floor(now()/1000)});
    let raw;
    try { raw=await send(request); }
    catch { throw failure('PROVIDER_OUTCOME_UNKNOWN'); }
    return parseTwoFactorResult(raw);
  };
}

module.exports={buildTwoFactorRequest,parseTwoFactorResult,createTwoFactorVerifier};
