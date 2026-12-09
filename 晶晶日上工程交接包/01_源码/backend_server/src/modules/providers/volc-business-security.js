'use strict';

const { failure } = require('./readiness');

const host = 'riskcontrol.volcengineapi.com';
const validRequestId = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/.test(value);

function unpackResult(raw) {
  const metadata = raw?.ResponseMetadata;
  if(metadata?.Error !== undefined && metadata.Error !== null){
    if(['InternalError','FailToConnect','InternalServiceTimeout','FlowLimitExceeded','ServiceUnavailableTemp']
      .includes(metadata.Error?.Code))throw failure('PROVIDER_OUTCOME_UNKNOWN');
    throw failure('VOLC_BUSINESS_SECURITY_GATEWAY_ERROR');
  }
  const result = raw?.Result;
  if(!validRequestId(result?.RequestId)||!Number.isSafeInteger(result.Code))
    throw failure('VOLC_BUSINESS_SECURITY_RESULT_UNKNOWN');
  return result;
}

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
    if(response.status>=500||response.status===408||response.status===429){
      await response.body?.cancel();
      throw failure('PROVIDER_OUTCOME_UNKNOWN');
    }
    const chunks=[];
    let size=0;
    for await(const chunk of response.body){
      size+=chunk.length;
      if(size>1024*1024)throw failure('VOLC_BUSINESS_SECURITY_RESULT_TOO_LARGE');
      chunks.push(chunk);
    }
    const raw=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if(!response.ok&&!raw?.ResponseMetadata?.Error)throw failure('VOLC_BUSINESS_SECURITY_HTTP_FAILED');
    return raw;
  }catch(error){
    if(['VOLC_BUSINESS_SECURITY_HTTP_FAILED','VOLC_BUSINESS_SECURITY_RESULT_TOO_LARGE'].includes(error?.code))throw error;
    // No provider body, credential, signed object URL or media content leaves this boundary.
    throw failure('PROVIDER_OUTCOME_UNKNOWN');
  }
}

module.exports={transmit,unpackResult};
