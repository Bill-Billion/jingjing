 'use strict';
const {randomUUID}=require('node:crypto');
const {id,ref,shape,label,error}=require('../party/policy');
const {instant}=require('../trade/policy');
const {digest}=require('../governance/content');
const A=require('../artists/context'),C=require('./context'),P=require('./policy'),E=require('./earnings');
function createWalletRepository(db,{resolvePrincipal=async()=>null}={}){
 const actor=A.createActor(resolvePrincipal),run=(ctx,fn)=>db.withTransaction(async tx=>fn(tx,await actor(tx,ctx)));
 const api={
 async rules(ctx){return run(ctx,async tx=>({items:(await tx.execute("SELECT * FROM wallet_records WHERE kind='RULE' AND current_status='EFFECTIVE' ORDER BY id"))[0].map(C.checked).map(r=>({id:r.id,content_sha256:r.content_sha256,rule:r.data.rule}))}));},
 async createRule(ctx,i){shape(i,['rule','operation_key']);const rule=P.rule(i.rule);return run(ctx,async(tx,a)=>{await C.operator(tx,a,'WALLET_RULE_REVIEW');return C.command(tx,a,'RULE',i,()=>C.insert(tx,a,'RULE',null,null,'IN_REVIEW',{rule,review:null}));});},
 async reviewRule(ctx,i){shape(i,['record_id','expected_version','decision','reason','operation_key']);if(!['APPROVE','REJECT'].includes(i.decision))throw error('INVALID_REVIEW',400);label(i.reason,2000);return run(ctx,async(tx,a)=>{const r=await C.load(tx,i.record_id,'RULE');await C.operator(tx,a,'WALLET_RULE_REVIEW',r);return C.command(tx,a,'REVIEW_RULE',i,async()=>{A.match(r,i.expected_version);if(r.current_status!=='IN_REVIEW')throw error('REVIEW_NOT_PENDING',409);return C.save(tx,a,r,i.decision==='APPROVE'?'EFFECTIVE':'REJECTED',{...r.data,review:{by:a.id,reason:i.reason,at:await A.now(tx)}},'RULE_REVIEWED');});});},
 async open(ctx,i){shape(i,['party_id','rule_id','rule_sha256','operation_key']);return run(ctx,async(tx,a)=>{await C.owner(tx,a,i.party_id,true);const rule=await C.liveRule(tx,i.rule_id);if(i.rule_sha256!==rule.content_sha256)throw error('WALLET_RULE_CHANGED',409);return C.command(tx,a,'OPEN',i,async()=>{const account=await C.insert(tx,a,'ACCOUNT',i.party_id,rule.id,'ACTIVE',{rule_id:rule.id,rule_sha256:rule.content_sha256,rule:rule.data.rule,opened_at:await A.now(tx)},i.party_id);await require('./jobs').schedule(tx,account,await A.now(tx));await require('./rewards').registration(tx,a,account);return account;});});},
 async summary(ctx,{party_id}){return run(ctx,async(tx,a)=>{await C.owner(tx,a,party_id);const account=await C.account(tx,party_id),now=await A.now(tx),earnings=await C.rows(tx,party_id,'EARNING'),holds=await C.rows(tx,party_id,'POINT_HOLD'),topups=await C.rows(tx,party_id,'RECHARGE');
  const lots=earnings.filter(r=>['ISSUED','REVERSAL_PENDING'].includes(r.current_status)).map(r=>({id:r.id,...r.data}));
  const blocked=lots.some(l=>l.pending_shortfall>0),points=P.sum(P.available(lots,holds.map(h=>({...h.data,status:h.current_status})),now).map(l=>l.available));
  const qualifications=await C.rows(tx,party_id,'LEVEL_REVIEW'),six=qualifications.find(r=>r.current_status==='APPROVED'&&r.data.valid_from<=now&&now<r.data.valid_until);
  const membership=P.membership(account.data.rule,topups.filter(r=>r.current_status==='SUCCEEDED').map(r=>({id:r.id,...r.data})),P.growth(lots),now,six?{...six.data,status:six.current_status}:null);
  let adultVerified=true;try{await A.verifiedAdultParty(tx,party_id);}catch(e){if(e.code!=='VERIFIED_ADULT_REQUIRED')throw e;adultVerified=false;membership.active=false;membership.level=0;membership.reason='VERIFIED_ADULT_REQUIRED';}
  const commerce=require('../trade/commerce'),merchant=commerce.principal(db);
  const balances=await require('./cash').overview(tx,party_id,merchant);
  const prepaidEnabled=!!commerce.prepaid(db)&&adultVerified&&require('./policy').scoutRule(account.data.rule);
  const prepaid={enabled:prepaidEnabled,merchant_party_id:merchant,simulation:!!commerce.prepaid(db),
   reason:prepaidEnabled?null:!adultVerified?'VERIFIED_ADULT_REQUIRED':'PREPAID_NOT_APPROVED'};
  const voting=!!await A.one(tx,"SELECT id FROM engagement_records WHERE kind='COMPETITION' AND current_status='PUBLISHED' AND JSON_UNQUOTE(JSON_EXTRACT(data_json,'$.starts_at'))<=? AND JSON_UNQUOTE(JSON_EXTRACT(data_json,'$.ends_at'))>? LIMIT 1",[now,now]),voteEnabled=voting&&!blocked&&adultVerified;
  const exchange=adultVerified&&!blocked&&(await require('../redemption/repository').availableStock(tx,db,true)).length>0;
  return {account_id:account.id,rule_id:account.data.rule_id,currency:'CNY',...balances,prepaid,available_points:points,cumulative_points:require('./totals').cumulative(earnings),points_pending_reversal:P.sum(lots.map(l=>l.pending_shortfall)),points_actions_enabled:voteEnabled||exchange,points_block_reason:blocked?'POINTS_REVERSAL_PENDING':!adultVerified?'VERIFIED_ADULT_REQUIRED':voting||exchange?null:'POINTS_USES_NOT_CONNECTED',point_uses:{vote_enabled:voteEnabled,redemption_enabled:exchange,lottery_enabled:false},qualifying_growth:P.growth(lots),membership,custody:{enabled:false,reason:'CUSTODY_PROVIDER_NOT_CONNECTED'},spending:{enabled:prepaid.enabled,reason:prepaid.reason},withdrawal_enabled:false,transfer_enabled:false};
 });},
 async records(ctx,{party_id,kind,after='',limit=20}){if(!['RECHARGE','EARNING','POINT_HOLD','LEVEL_REVIEW','CASH_SPEND','CASH_REFUND','CASH_RECONCILIATION'].includes(kind)||!Number.isInteger(limit)||limit<1||limit>100)throw error('INVALID_LIST',400);if(after)id(after);return run(ctx,async(tx,a)=>{await C.owner(tx,a,party_id);const rows=(await tx.execute('SELECT * FROM wallet_records WHERE owner_party_id=? AND kind=? AND id>? ORDER BY id LIMIT ?',[party_id,kind,after,limit+1]))[0];return {items:rows.slice(0,limit).map(C.checked),next_cursor:rows.length>limit?rows[limit-1].id:null};});},
 async syncOrder(ctx,i){shape(i,['party_id','order_id','operation_key']);return run(ctx,async(tx,a)=>{
  await C.owner(tx,a,i.party_id,true);const raw=await A.one(tx,"SELECT * FROM trade_records WHERE id=? AND kind='ORDER' FOR UPDATE",[id(i.order_id)]),order=E.checked(raw);if(!order||order.buyer_party_id!==i.party_id)throw error('WALLET_NOT_FOUND',404);
  await C.account(tx,i.party_id);const row=await A.one(tx,"SELECT * FROM wallet_records WHERE kind='EARNING' AND source_key=? FOR UPDATE",[digest(['EARNING',order.id])]);if(!row)throw error('WALLET_ORDER_PROMISE_MISSING',409);
  return C.command(tx,a,'SYNC_ORDER',i,async()=>{await E.financial(tx,order);return E.issue(tx,a,order,await C.load(tx,row.id,'EARNING'),await A.now(tx));});
 });},
 async applyLevelSix(ctx,i){shape(i,['party_id','evidence_asset_ids','valid_from','valid_until','terms','operation_key']);instant(i.valid_from);instant(i.valid_until);label(i.terms,4000);if(i.valid_from>=i.valid_until||!Array.isArray(i.evidence_asset_ids)||!i.evidence_asset_ids.length||i.evidence_asset_ids.length>10)throw error('WALLET_QUALIFICATION_INVALID',400);return run(ctx,async(tx,a)=>{await C.owner(tx,a,i.party_id,true);await C.account(tx,i.party_id);await A.assets(tx,i.evidence_asset_ids,i.party_id,['RIGHTS_EVIDENCE','REVIEW_EVIDENCE']);if(i.valid_until<=await A.now(tx))throw error('WALLET_QUALIFICATION_EXPIRED',409);return C.command(tx,a,'LEVEL_SIX',i,()=>C.insert(tx,a,'LEVEL_REVIEW',i.party_id,null,'IN_REVIEW',{valid_from:i.valid_from,valid_until:i.valid_until,terms:i.terms,evidence_asset_ids:i.evidence_asset_ids,review:null}));});},
 async reviewLevelSix(ctx,i){shape(i,['record_id','expected_version','decision','reason','operation_key']);if(!['APPROVE','REJECT'].includes(i.decision))throw error('INVALID_REVIEW',400);label(i.reason,2000);return run(ctx,async(tx,a)=>{const hint=await C.load(tx,i.record_id,'LEVEL_REVIEW','');await C.account(tx,hint.owner_party_id);const r=await C.load(tx,i.record_id,'LEVEL_REVIEW');await C.operator(tx,a,'WALLET_QUALIFICATION_REVIEW',r);return C.command(tx,a,'REVIEW_LEVEL_SIX',i,async()=>{A.match(r,i.expected_version);if(r.current_status!=='IN_REVIEW')throw error('REVIEW_NOT_PENDING',409);if(i.decision==='APPROVE'){await A.verifiedAdultParty(tx,r.owner_party_id);if(r.data.valid_until<=await A.now(tx))throw error('WALLET_QUALIFICATION_EXPIRED',409);await A.assets(tx,r.data.evidence_asset_ids,r.owner_party_id,['RIGHTS_EVIDENCE','REVIEW_EVIDENCE']);}return C.save(tx,a,r,i.decision==='APPROVE'?'APPROVED':'REJECTED',{...r.data,review:{by:a.id,reason:i.reason,at:await A.now(tx)}},'LEVEL_SIX_REVIEWED');});});},
 async checkIn(ctx,i){shape(i,['party_id','operation_key']);return run(ctx,async(tx,a)=>{await C.owner(tx,a,i.party_id,true);const account=await C.account(tx,i.party_id);return C.command(tx,a,'CHECK_IN',i,()=>require('./rewards').checkIn(tx,a,account));});},
 async recharge(ctx,i){shape(i,['party_id','amount_minor','operation_key']);P.integer(i.amount_minor,1);
  const commerce=require('../trade/commerce'),binding=commerce.prepaid(db),ledger=require('./custody').createCustodyLedger(db);
  const recharge=await run(ctx,async(tx,a)=>{
   await C.owner(tx,a,i.party_id,true);
   const account=await C.account(tx,i.party_id);
   if(!binding)throw error('CUSTODY_PROVIDER_NOT_CONNECTED',503);
   if(!P.scoutRule(account.data.rule))throw error('WALLET_RULE_CHANGED',409);
   await A.activeParty(tx,commerce.principal(db));
   return ledger.prepare(tx,a,i,binding);
  });
  // A duplicate command stores its original PENDING receipt. Always consult the live lot.
  const r=await run(ctx,async(tx,a)=>{
   await C.owner(tx,a,i.party_id);
   const lot=await C.load(tx,recharge.id,'RECHARGE');
   if(lot.owner_party_id!==i.party_id||lot.data.funding!=='SELF_PREPAID'||lot.data.merchant_party_id!==commerce.principal(db))throw error('PREPAID_SOURCE_CHANGED',409);
   return lot;
  });
  if(r.current_status!=='PENDING')return r;
  // Only the sandbox can issue this synthetic observation, never a client or a provider callback.
  if(binding.environment!=='SANDBOX'||binding.provider!=='SIMULATED_PREPAID')throw error('PREPAID_NOT_APPROVED',409);
  return ledger.applyVerifiedReceipt({...binding,record_id:r.id,currency:'CNY',amount_minor:r.data.amount_minor,
   transaction_id:'sim-prepaid:'+r.id,occurred_at:r.data.created_at,status:'SUCCEEDED'});
 },
 };
 return api;
}
module.exports={createWalletRepository};
