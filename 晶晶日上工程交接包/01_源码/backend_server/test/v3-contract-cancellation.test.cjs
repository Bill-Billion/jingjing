'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID:id}=require('node:crypto');
const {digest}=require('../src/modules/governance/content');
const {createCustomizationWorkflow}=require('../src/modules/production/customization-workflow');

function externalCase(status='VERIFIED'){
 const project={id:id(),order_id:id(),object_version:3,data:{accepted:{},current:{},line_id:'film'}};
 const c={id:id(),created_by:id(),current_status:'OPEN',change_order_id:null};
 const order={id:project.order_id,buyer_party_id:id(),merchant_party_id:id(),current_status:'OPEN'};
 const common={payer_party_id:order.buyer_party_id,payee_party_id:order.merchant_party_id,
  contract_sha256:'a'.repeat(64),status:'VERIFIED'};
 const row=data=>({data_json:JSON.stringify(data),data_sha256:digest(data)});
 const payload={contract:{content_sha256:common.contract_sha256},quote:{commerce:{mode:'EXTERNAL_CONTRACT'},
  installments:[{key:'deposit',trigger:'ORDER_ACCEPTED',allocations:[{line_id:'film',amount_minor:3000},{line_id:'other',amount_minor:150}]}]},
  contract_facts:[{...common,key:null,amount_minor:0},{...common,key:'deposit',status,amount_minor:3150}]};
 let flow=row({state:'PAUSED',started_at:null});
 const tx={async execute(sql,args){
  if(sql.startsWith('SELECT ROUND'))return [[{ms:Date.now()}]];
  if(sql.startsWith('SELECT * FROM production_fulfillments'))return [[flow]];
  if(sql.startsWith('SELECT * FROM production_fulfillment_cases'))return [[{...c,...row({kind:'PRODUCTION_FAILED'})}]];
  if(sql.startsWith('SELECT * FROM trade_records'))return [[{...order,...row(payload)}]];
  if(sql.includes('FROM trade_journal'))return [[]];
  if(sql.startsWith('UPDATE production_fulfillments ')){flow=row(JSON.parse(args[0]));return [{}];}
  if(sql.startsWith('UPDATE production_fulfillment_cases ')){c.current_status='RESOLVED';return [{}];}
  assert.fail('unexpected side effect '+sql.slice(0,48));
 }};
 const context={db:{withTransaction:fn=>fn(tx)},actor:async()=>({id:id()}),locked:async()=>project,
  load:async()=>project,save:async()=>project,reviewer:async()=>{},access:async()=>{},
  match:(p,v)=>assert.equal(v,p.object_version),command:(_,a,op,i,fn)=>fn()};
 const {api}=createCustomizationWorkflow(context);
 const input={record_id:project.id,expected_version:3,operation_key:id()};
 return {cancel:()=>api.resolveCustomizationCase({}, {...input,case_id:c.id,decision:'CANCEL',
  retained_minor:0,change_order_id:null,reason:'independent review'}),
  sync:()=>api.syncCustomizationRefund({}, {...input,party_id:order.buyer_party_id,operation_key:id()})};
}
test('external cancellation counts verified allocation only, and never fabricates a channel refund',async()=>{
 const p=externalCase();const result=await p.cancel();
 assert.equal(result.state,'REFUND_REQUIRED');
 assert.equal(result.cancellation.received_minor,3000);
 assert.equal(result.cancellation.refund_minor,3000);
 assert.equal(result.cancellation.actual_refunded_minor,0);
 const fresh=await p.sync();
 assert.equal(fresh.state,'REFUND_REQUIRED');
 assert.deepEqual(fresh.cancellation,result.cancellation);
});
test('a pending external payment cannot be resolved as zero received',async()=>{
 await assert.rejects(externalCase('SUBMITTED').cancel(),{code:'EXTERNAL_CONTRACT_REVIEW_REQUIRED'});
 assert.equal((await externalCase('REJECTED').cancel()).state,'CANCELLED');
});

test('review does not open manual payment for new orders, mismatched agreements or automatic payouts',async()=>{
 const {methods,CHECKS}=require('../src/modules/settlement/review');
 const agreement={id:id(),data:{source_type:'ORDER',source_id:id()}};
 const input={record_id:id(),expected_version:1,decision:'APPROVED',reason:'review',operation_key:id(),
  verification:Object.fromEntries(CHECKS.map(k=>[k,true]))};
 for (const [method,agreementId,historical] of [
   ['EXTERNAL_MANUAL_PAYMENT',agreement.id,false],
   ['AUTOMATIC',agreement.id,true],
   ['EXTERNAL_MANUAL_PAYMENT',id(),true],
 ]){
  const tx={async execute(sql,params){
   assert.match(sql,/FROM v3_legacy_orders/);
   assert.deepEqual(params,[agreement.data.source_id]);
   return [historical?[{order_id:params[0]}]:[]];
  }};
  const review=methods({mutate:async(ctx,i,op,auth,run)=>run(tx,{id:id()},agreement,
    {kind:'PAYOUT',current_status:'REQUESTED',agreement_id:agreementId,data:{method}})});
  await assert.rejects(review.review({},input),{code:'NEW_SETTLEMENT_DISABLED'});
 }
});
