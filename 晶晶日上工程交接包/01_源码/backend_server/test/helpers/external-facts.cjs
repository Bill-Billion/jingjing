'use strict';
const assert = require('node:assert/strict');
const {randomUUID:key}=require('node:crypto');
const facts=require('../../src/modules/trade/contract-facts');

// Each event uses different, buyer-owned synthetic evidence, reviewed by finance.
// A verified fact can satisfy the contract but cannot create platform receipts.
function externalFacts(S,order,buyer,reviewer) {
 const read=()=>S.trade.read(buyer.ctx,{party_id:buyer.personal_party_id,record_id:order.id});
 async function record(step) {
  const prior=await read();
  const evidence=await S.assets.upload(buyer.ctx,{party_id:buyer.personal_party_id,purpose:'REVIEW_EVIDENCE',
    media_type:'text/plain',body:Buffer.from('synthetic-'+key()),operation_key:key()});
  const amount=step===null?0:prior.data.quote.installments.find(s=>s.key===step).allocations.reduce((sum,line)=>sum+line.amount_minor,0);
  const input={party_id:buyer.personal_party_id,record_id:prior.id,expected_version:prior.object_version,
    contract_sha256:prior.data.contract.content_sha256,installment_key:step,amount_minor:amount,
    evidence_asset_id:evidence.id,operation_key:key()};
  const submitted=prior.data.contract_facts?.find(x=>x.key===step&&x.status==='SUBMITTED');
  const pending=submitted?prior:await S.trade.submitContractFact(buyer.ctx,input);
  const fact=submitted||pending.data.contract_facts.at(-1);
  assert.equal(fact.status,'SUBMITTED');
  const review={record_id:prior.id,expected_version:pending.object_version,fact_id:fact.id,decision:'VERIFY',reason:'Synthetic independent review',operation_key:key()};
  const approved=await S.trade.reviewContractFact(reviewer.ctx,review);
  assert.deepEqual(await S.trade.reviewContractFact(reviewer.ctx,review),approved);
  assert.equal(approved.data.financial.received_minor,0);
  assert.equal(approved.data.quote.marketplace_finance,undefined);
  assert.equal(step===null?facts.signed(approved):facts.confirmed(approved,step),true);
  return approved;
 }
 return {record,read};
}
module.exports={externalFacts};
