 'use strict';
const {id,shape,error}=require('../party/policy'),{digest}=require('../governance/content'),A=require('../artists/context'),C=require('./context'),F=require('./facts');
async function* clicksWithinWindow(tx,buyer,since){
 let cursor=null;
 for(;;){
  // The batch size is not an attribution limit: unrelated or excluded visits
  // must not hide an eligible click elsewhere in the same seven-day window.
  let sql="SELECT *,DATE_FORMAT(created_at,'%Y-%m-%d %H:%i:%s.%f') AS referral_cursor_at FROM engagement_records WHERE kind='REFERRAL_CLICK' AND owner_party_id=? AND current_status='VALID' AND JSON_UNQUOTE(JSON_EXTRACT(data_json,'$.at'))>=?";
  const args=[buyer,since];
  if(cursor){sql+=' AND (created_at<? OR (created_at=? AND id<?))';args.push(cursor.at,cursor.at,cursor.id);}
  const rows=(await tx.execute(sql+' ORDER BY created_at DESC,id DESC LIMIT 100',args))[0];
  for(const click of rows.map(C.checked))yield click;
  if(rows.length<100)return;
  const last=rows[rows.length-1];
  // Keep all six stored timestamp decimals. JavaScript Date would lose the
  // microseconds and skip remaining rows when a page ends within one millisecond.
  cursor={at:last.referral_cursor_at,id:last.id};
 }
}
// Attribution in sealed historical contracts remains readable. Never originate commissions.
async function capture(tx,q){return q;}
async function bind(tx,o){if(o.data.quote.referral)throw error('NEW_REFERRAL_DISABLED',409);}
async function riskExcluded(tx,o){
 const rows=(await tx.execute("SELECT * FROM engagement_records WHERE kind='RISK_ORDER' AND parent_id=? AND current_status='EXCLUDED' FOR SHARE",[o.id]))[0];
 return rows.map(C.checked).length>0;
}
async function assertNotExcluded(tx,o){if(o.data.quote.referral&&await riskExcluded(tx,o))throw error('REFERRAL_AFTERCARE_NOT_READY',409);}
// A verified full refund extinguishes the original obligation even when the service never took place.
// Zero unpaid orders, partial/requested refunds and payment-review states must still wait.
function fullyRefunded(o,facts){return o.current_status==='REFUNDED'&&facts.environment==='PRODUCTION'&&facts.received_minor>0&&facts.refunded_minor===facts.received_minor&&facts.net_minor===0;}
async function sync(tx,a,o){const raw=await A.one(tx,"SELECT * FROM engagement_records WHERE kind='REFERRAL_COMMISSION' AND source_key=? FOR UPDATE",[digest(['REFERRAL_COMMISSION',o.id])]);if(!raw)return null;const r=C.checked(raw);if(!await require('../trade/commerce').legacy(tx,o.id)||!['ACCRUED','REVERSED'].includes(r.current_status))return r;const s=r.data.attribution,now=await A.now(tx),rule=s.rule_snapshot.data.rule;let status='PENDING',amount=0;const facts=await require('../gigs/settlement').financialFacts(tx,o);if(o.current_status==='CANCELLED')status='REVERSED';else if(fullyRefunded(o,facts))status='REVERSED';else if(s.rate_bps===null)status='RULE_REVIEW_REQUIRED';else if(facts.environment&&facts.environment!=='PRODUCTION')status='SIMULATION_EXCLUDED';else if(await riskExcluded(tx,o))status='PENDING';else{const f=await F.fact(tx,o,rule,now,{allowRefund:true,allowResolvedCustomizationRefund:true});if(f){const requested=o.data.quote.marketplace_finance?.allocation.referrer_party_id?require('../settlement/marketplace-policy').split(f.net_minor,o.data.quote.marketplace_finance.allocation).entries.find(x=>x.role==='REFERRER').amount_minor:Number(BigInt(f.net_minor)*BigInt(s.rate_bps)/10000n);let budget=0;if(o.data.quote.marketplace_finance){const allocation=o.data.quote.marketplace_finance.allocation;budget=Number(BigInt(f.net_minor)*BigInt(allocation.platform_bps)/10000n);}else if(o.data.quote.customization_finance){const quote=o.data.quote,finance=quote.customization_finance,source=require('../settlement/source'),g={data:{source_type:'ORDER',source_id:o.id,source_sha256:digest(o.data.contract),environment:'PRODUCTION',rule_id:quote.rule_id,rules:finance.rules,parties:[...new Set(finance.rules.lines.flatMap(l=>l.shares.map(p=>p.party_id)))]}},facts=await source.facts(tx,g,{includeAdjustments:false});facts.info.record={...facts.info.record,data:{...facts.info.record.data,quote:{...quote,referral:null}}};budget=source.targets(g,facts)[finance.platform_party_id]||0;}else if(o.data.quote.commercial)budget=Number(BigInt(f.net_minor)*BigInt(o.data.quote.commercial.commission.platform_bps-o.data.quote.commercial.commission.mcn_bps)/10000n);if(requested>budget)status='PLATFORM_BUDGET_REVIEW_REQUIRED';else{amount=requested;status=amount?'ACCRUED':'REVERSED';}}}
 if(amount>r.data.amount_minor||status==='PENDING')return r;
 const data={...r.data,amount_minor:amount,delta_minor:amount-r.data.amount_minor,financial:facts,as_of:now};if(r.current_status===status&&r.data.amount_minor===amount&&digest(r.data.financial||null)===digest(facts))return r;return C.save(tx,a,r,status,data,'REFERRAL_RECONCILED');}
function methods({db,actor}){return {
 async referralLink(ctx,i){shape(i,['party_id','target_party_id','category','rule_id','operation_key']);if(!['STOCK','AUDITION','CUSTOMIZATION','COMMERCIAL'].includes(i.category))throw error('INVALID_REFERRAL_CATEGORY',400);return db.withTransaction(async tx=>{const a=await actor(tx,ctx);await C.owner(tx,a,i.party_id,true);await A.activeParty(tx,id(i.target_party_id));const rule=await C.liveRule(tx,i.rule_id);return C.command(tx,a,'REFERRAL_LINK',i,()=>C.insert(tx,a,'REFERRAL_LINK',i.party_id,null,'ACTIVE',{target_party_id:i.target_party_id,category:i.category,rule_id:rule.id}));});},
 async referralClick(ctx,i){shape(i,['party_id','link_id','operation_key']);return db.withTransaction(async tx=>{const a=await actor(tx,ctx);await A.owner(tx,a,i.party_id);const link=await C.load(tx,i.link_id,'REFERRAL_LINK','FOR SHARE');if(link.current_status!=='ACTIVE')throw error('REFERRAL_LINK_INACTIVE',409);if(link.owner_party_id===i.party_id)throw error('REFERRAL_SELF_PURCHASE',409);return C.command(tx,a,'REFERRAL_CLICK',i,()=>C.insert(tx,a,'REFERRAL_CLICK',i.party_id,link.id,'VALID',{at: new Date().toISOString(),source:'AUTHENTICATED_LINK_VISIT',referrer_party_id:link.owner_party_id}));});},
 async referralSync(ctx,i){shape(i,['party_id','order_id','operation_key']);return db.withTransaction(async tx=>{const a=await actor(tx,ctx),o=await F.order(tx,i.order_id);if(i.party_id){await A.owner(tx,a,i.party_id);if(![o.buyer_party_id,o.merchant_party_id,o.data.quote.referral?.referrer_party_id].includes(i.party_id))throw error('ENGAGEMENT_NOT_FOUND',404);}else await C.operator(tx,a,'ENGAGEMENT_REVIEW');return C.command(tx,a,'REFERRAL_SYNC',i,async()=>{const r=await sync(tx,a,o);if(!r)throw error('REFERRAL_NOT_ATTRIBUTED',409);return r;});});},
 async referralRecords(ctx,i){return db.withTransaction(async tx=>{const a=await actor(tx,ctx);await A.owner(tx,a,i.party_id);return {items:await C.rows(tx,i.party_id,'REFERRAL_COMMISSION')};});}
};}
function adjustTargets(totals,quote,net,environment){const r=quote.referral;if(!r||environment!=='PRODUCTION')return totals;if(r.status!=='ATTRIBUTED'||!Number.isInteger(r.rate_bps))throw error('REFERRAL_RULE_REVIEW_REQUIRED',409);const source=r.rule_snapshot;if(digest(source.data)!==source.content_sha256||source.data.rule.referral_bps[r.category]!==r.rate_bps)throw error('STORED_CONTENT_MISMATCH',503);if(quote.marketplace_finance?.allocation.referrer_party_id===r.referrer_party_id)return totals;const platform=quote.customization_finance?.platform_party_id||quote.marketplace_finance?.allocation.platform_party_id;if(!platform)throw error('REFERRAL_PLATFORM_ALLOCATION_REQUIRED',409);if(platform===r.referrer_party_id||!(r.referrer_party_id in totals))throw error('REFERRAL_FINANCE_PARTY_REQUIRED',409);const value=Number(BigInt(net)*BigInt(r.rate_bps)/10000n);if(totals[platform]<value)throw error('REFERRAL_PLATFORM_BUDGET_EXCEEDED',409);return {...totals,[platform]:totals[platform]-value,[r.referrer_party_id]:totals[r.referrer_party_id]+value};}
async function settlementReady(tx,o){if(!o.data.quote.referral)return;const r=await sync(tx,null,o);if(!r||!['ACCRUED','REVERSED','SIMULATION_EXCLUDED'].includes(r.current_status))throw error('REFERRAL_AFTERCARE_NOT_READY',409);}
module.exports={capture,bind,sync,methods,adjustTargets,settlementReady,assertNotExcluded};
