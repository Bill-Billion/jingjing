'use strict';
// Independent, private documentary review. Nothing here posts to trade_journal or wallet_records.
const {randomUUID}=require('node:crypto');
const {shape,id,ref,error,label}=require('../party/policy');
const {digest}=require('../governance/content');
const A=require('../artists/context');
const external=o=>o.data.quote.commerce?.mode==='EXTERNAL_CONTRACT';
const facts=o=>o.data.contract_facts||[];
const approved=(o,key)=>facts(o).some(f=>f.key===key&&f.status==='VERIFIED'&&
 f.contract_sha256===o.data.contract.content_sha256&&f.payer_party_id===o.buyer_party_id&&f.payee_party_id===o.merchant_party_id);
const signed=o=>approved(o,null);
function confirmed(o,key){
 return external(o)&&o.current_status==='OPEN'&&signed(o)&&approved(o,key);
}
function complete(o){
 return external(o)&&o.current_status==='OPEN'&&signed(o)&&o.data.quote.installments.every(s=>confirmed(o,s.key));
}
function verifiedMinor(o){
 return facts(o).filter(f=>f.key!==null&&confirmed(o,f.key)&&f.status==='VERIFIED').reduce((sum,f)=>sum+f.amount_minor,0);
}
function eligible(o){
 if(o.kind!=='ORDER'||!external(o)||o.current_status!=='OPEN')throw error('EXTERNAL_CONTRACT_REQUIRED',409);
}
async function evidence(tx,assetId,party){
 const row=await A.one(tx,"SELECT * FROM supply_assets WHERE id=? AND current_status='READY' FOR SHARE",[id(assetId)]);
 if(!row||row.owner_party_id!==party||!['REVIEW_EVIDENCE','RIGHTS_EVIDENCE'].includes(row.purpose))throw error('EVIDENCE_NOT_READY',409);
 await require('../privacy/restrictions').assertUnrestricted(tx,'ASSET',assetId);
 return row;
}
function methods({change,owner,reviewer,save,fulfillmentGate}){
 return {
  async submitContractFact(ctx,i){
   shape(i,['record_id','party_id','expected_version','contract_sha256','installment_key','amount_minor','evidence_asset_id','operation_key']);
   return change(ctx,i,'CONTRACT_FACT',async(tx,a,o)=>{
    await owner(tx,a,i.party_id);await A.verifiedAdultActor(tx,a);
    if(o.buyer_party_id!==i.party_id)throw error('TRADE_PARTY_FORBIDDEN',403);
   },async(tx,a,o)=>{
    eligible(o);
    if(i.contract_sha256!==o.data.contract.content_sha256)throw error('CONFIRMATION_VERSION_MISMATCH',409);
    const key=i.installment_key;
    let amount=0;
    if(key!==null){
     ref(key);
     const step=o.data.quote.installments.find(s=>s.key===key);
     if(!step||!signed(o))throw error('SIGNED_CONTRACT_REQUIRED',409);
     amount=require('./policy').sum(step.allocations.map(x=>x.amount_minor));
    }
    if(i.amount_minor!==amount)throw error('CONTRACT_AMOUNT_MISMATCH',409);
    const asset=await evidence(tx,i.evidence_asset_id,i.party_id);
    if(facts(o).some(f=>f.key===key&&f.status!=='REJECTED'))throw error('CONTRACT_FACT_EXISTS',409);
    const entry={id:randomUUID(),key,contract_sha256:i.contract_sha256,payer_party_id:o.buyer_party_id,
     payee_party_id:o.merchant_party_id,amount_minor:amount,currency:'CNY',status:'SUBMITTED',
     evidence_asset_id:asset.id,evidence_sha256:asset.content_sha256,submitted_by:a.id,submitted_at:await A.now(tx)};
    return save(tx,a,o,o.current_status,{...o.data,contract_facts:[...facts(o),entry]},'CONTRACT_FACT_SUBMITTED');
   });
  },
  async reviewContractFact(ctx,i){
   shape(i,['record_id','expected_version','fact_id','decision','reason','operation_key']);
   label(i.reason,2000);
   if(!['VERIFY','REJECT'].includes(i.decision))throw error('INVALID_REVIEW',400);
   return change(ctx,i,'CONTRACT_FACT_REVIEW',(tx,a,o)=>reviewer(tx,a,o,'FINANCE_REVIEW'),async(tx,a,o)=>{
    eligible(o);
    const f=facts(o).find(x=>x.id===id(i.fact_id));
    if(!f||f.status!=='SUBMITTED')throw error('REVIEW_NOT_PENDING',409);
    if(a.id===f.submitted_by)throw error('SELF_REVIEW_FORBIDDEN',403);
    if(i.decision==='VERIFY'){
     const asset=await evidence(tx,f.evidence_asset_id,o.buyer_party_id);
     if(f.evidence_sha256!==asset.content_sha256||f.contract_sha256!==o.data.contract.content_sha256)
      throw error('CONTRACT_EVIDENCE_CHANGED',409);
     if(f.key!==null){
      const step=o.data.quote.installments.find(s=>s.key===f.key);
      if(!signed(o)||!step||step.trigger!=='ORDER_ACCEPTED'&&!await fulfillmentGate(tx,{order:o,trigger:step.trigger}))
       throw error('PAYMENT_MILESTONE_NOT_MET',409);
      await require('../projects/participation-state').payment(tx,o,f.key);
      await require('../production/customization-state').guardPayment(tx,o);
     }
     try{
      await tx.execute('INSERT INTO trade_verified_evidence(content_sha256,order_id,fact_id) VALUES (?,?,?)',[f.evidence_sha256,o.id,f.id]);
     }catch(e){if(e.code==='ER_DUP_ENTRY')throw error('CONTRACT_EVIDENCE_REUSED',409);throw e;}
    }
    const result={...f,status:i.decision==='VERIFY'?'VERIFIED':'REJECTED',reviewed_by:a.id,reviewed_at:await A.now(tx),reason:i.reason};
    return save(tx,a,o,o.current_status,{...o.data,contract_facts:facts(o).map(item=>item.id===f.id?result:item)},'CONTRACT_FACT_REVIEWED');
   });
  }
 };
}
module.exports={external,confirmed,signed,complete,verifiedMinor,evidence,methods};
