'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {buildTwoFactorRequest,parseTwoFactorResult,createTwoFactorVerifier}=require('../src/modules/providers/volc-identity-two-factor');

test('two-factor request uses the approved app and exactly three V2 parameters',()=>{
  const request=buildTwoFactorRequest({name:' Synth Fixture ',idNumber:'00000000000000000x',operateTime:1796688000});
  assert.deepEqual(request,{action:'ElementVerify',version:'2022-04-13',method:'POST',query:{},
    body:{AppId:1094477,Service:'idcard_two_element_verify',Parameters:JSON.stringify({
      idcard_name:'Synth Fixture',idcard_no:'00000000000000000X',operate_time:1796688000,
    })}});
  assert.throws(()=>buildTwoFactorRequest({name:'Synthetic',idNumber:'bad',operateTime:1}),{code:'VOLC_IDENTITY_INPUT_INVALID'});
});

test('two-factor verdict requires a successful official envelope and never returns personal fields',()=>{
  const result=(Status,Code=0)=>({Result:{RequestId:'synthetic-id',Code,Data:{Status,Detail:{idcard_name:'private'}}}});
  assert.deepEqual(parseTwoFactorResult(result(10001)),{outcome:'MATCH',provider_request_id:'synthetic-id'});
  for(const [status,code,outcome] of [[10002,0,'MISMATCH'],[10000,0,'UNKNOWN'],[99999,0,'UNKNOWN'],['10001',0,'UNKNOWN'],[10001,1003,'UNKNOWN']])
    assert.equal(parseTwoFactorResult(result(status,code)).outcome,outcome);
  assert.throws(()=>parseTwoFactorResult({Result:{Code:0,Data:{Status:10001}}}),{code:'VOLC_BUSINESS_SECURITY_RESULT_UNKNOWN'});
  assert.throws(()=>parseTwoFactorResult({...result(10001),ResponseMetadata:{Error:{Code:'LackPolicy'}}}),
    {code:'VOLC_BUSINESS_SECURITY_GATEWAY_ERROR'});
});

test('two-factor verification has no default transport and does not retry a lost response',async ()=>{
  const fixture={name:'Synthetic',idNumber:'00000000000000000X'};
  await assert.rejects(createTwoFactorVerifier()(fixture),{code:'VOLC_IDENTITY_TRANSPORT_NOT_CONFIGURED'});
  let attempts=0;
  const send=async req=>{
    assert.equal(req.action,'ElementVerify');
    attempts++;
    if(attempts===1)throw new Error(fixture.idNumber);
    return {Result:{RequestId:'synthetic-id',Code:0,Data:{Status:10001}}};
  };
  const verify=createTwoFactorVerifier({send,now:()=>1796688000000});
  await assert.rejects(verify(fixture),{code:'PROVIDER_OUTCOME_UNKNOWN',message:'PROVIDER_OUTCOME_UNKNOWN'});
  assert.equal(attempts,1);
  assert.equal((await verify(fixture)).outcome,'MATCH');
});
