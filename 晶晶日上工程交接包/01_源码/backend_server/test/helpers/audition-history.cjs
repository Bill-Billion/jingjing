'use strict';
const {randomUUID:key}=require('node:crypto');
const assert=require('node:assert/strict');

// Produce paid or outstanding orders before the write drain. The current
// service can only read, fulfil or refund these, not collect new payments.
function auditionHistory(history,S){
 const {buyer,reviewer}=S;
 const options={resolvePrincipal:S.resolvePrincipal};
 const old=history.writer('auditions/repository','createAuditionsRepository',options);
 const trade=history.writer('trade/repository','createTradeRepository',options);
 return async function book(offer,{channel='ALIPAY',paid=true,appointment=S.appointment}={}) {
  let r=await old.book(buyer.ctx,{party_id:buyer.personal_party_id,offer_id:offer.id,offer_sha256:offer.content_sha256,appointment,operation_key:key()});
  r=await old.reviewBooking(reviewer.ctx,{record_id:r.id,expected_version:r.object_version,decision:'APPROVE',
   checks:{purpose_verified:true,venue_verified:true,adult_parties_verified:true},reason:'synthetic independent',operation_key:key()});
  assert.equal(r.current_status,'READY_TO_PAY');
  const o=await trade.auditionCheckout(buyer.ctx,{party_id:buyer.personal_party_id,booking_id:r.id,booking_sha256:r.content_sha256,channel,operation_key:key()});
  let p;
  if(paid){
   const payment=await trade.preparePayment(buyer.ctx,{party_id:buyer.personal_party_id,order_id:o.id,installment_key:'audition',operation_key:key()},S.config);
   const proof={...S.config,payment_id:payment.id,currency:'CNY',amount_minor:10000,transaction_id:'synthetic.'+payment.id,status:'SUCCEEDED',product_id:null,app_account_token:null};
   await trade.applyPayment(proof);
   p={payment,proof};
  }
  return {r:await old.read(buyer.ctx,{record_id:r.id,party_id:buyer.personal_party_id}),o,p};
 };
}
module.exports={auditionHistory};
