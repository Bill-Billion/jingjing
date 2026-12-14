"use strict";
const {randomUUID}=require('node:crypto');
const {shape,id,label,error}=require('../party/policy'),{digest}=require('../governance/content');
const S=require('./customization-state'),P=require('./customization-policy'),A=require('../artists/context'),Calendar=require('./working-calendar');
function createCustomizationWorkflow(C){
 const {db,actor,locked,project,access,reviewer,load,save,insert,command,match,usable,deliveryFile}=C;
 async function requireFlow(tx,p){const d=await S.get(tx,p);if(!d)throw error('CUSTOMIZATION_FULFILLMENT_NOT_FOUND',404);return d;}
 async function cases(tx,p){const [rows]=await tx.execute('SELECT * FROM production_fulfillment_cases WHERE project_id=? ORDER BY created_at,id',[p.id]);return rows.map(r=>({id:r.id,current_status:r.current_status,created_by:r.created_by,change_order_id:r.change_order_id,data:S.decode(r)}));}
 async function view(tx,p){const d=await requireFlow(tx,p);return {project_id:p.id,order_id:p.order_id,object_version:p.object_version,...d,cases:await cases(tx,p)};}
 async function mutate(ctx,input,op,role,fn){return db.withTransaction(async tx=>{const a=await actor(tx,ctx),p=await locked(tx,input.record_id,'PROJECT');if(role==='reviewer')await reviewer(tx,a,p);else await access(tx,a,p,input.party_id,role);await command(tx,a,op,input,async()=>{match(p,input.expected_version);const d=await requireFlow(tx,p);await fn(tx,a,p,d,input);return load(tx,p.id,'PROJECT');});return view(tx,await load(tx,p.id,'PROJECT'));});}
 async function changed(tx,a,p,d,event){await S.put(tx,p,d);return save(tx,a,p,p.current_status,p.data,event);}
 async function lineMoney(tx,p,order){
  const facts=require('../trade/contract-facts');
  if(facts.external(order)){
   // Documentary amounts inform the parties' case only. Never post a channel receipt
   // or infer that an external refund has been paid from a platform journal.
   const evidence=order.data.contract_facts||[];
   if(evidence.some(f=>f.status==='SUBMITTED'))
    throw error('EXTERNAL_CONTRACT_REVIEW_REQUIRED',409);
   let received=0;
   for(const f of evidence.filter(f=>f.key!==null&&f.status==='VERIFIED')){
    const step=order.data.quote.installments.find(x=>x.key===f.key);
    if(!step||!facts.confirmed(order,f.key)||step.allocations.reduce((n,a)=>n+a.amount_minor,0)!==f.amount_minor)
     throw error('CUSTOMIZATION_REFUND_RECONCILIATION_REQUIRED',409);
    for(const a of step.allocations)if(a.line_id===p.data.line_id)received+=a.amount_minor;
   }
   return {received,refunded:0};
  }
  const [rows]=await tx.execute('SELECT r.*,j.direction FROM trade_journal j JOIN trade_records r ON r.id=j.source_id WHERE j.order_id=?',[p.order_id]);let received=0,refunded=0;for(const r of rows){const d=S.decode(r),n=d.allocations.filter(a=>a.line_id===p.data.line_id).reduce((s,a)=>s+a.amount_minor,0);if(r.direction==='RECEIPT')received+=n;else refunded+=n;}return {received,refunded};}
 async function caseEvidence(tx,p,party,ids){for(const key of ids){const r=await A.one(tx,"SELECT * FROM supply_assets WHERE id=? AND current_status='READY' FOR SHARE",[key]);if(!r||r.owner_party_id!==party||!['REVIEW_EVIDENCE','RIGHTS_EVIDENCE'].includes(r.purpose))throw error('EVIDENCE_NOT_READY',409);}}
 async function storySource(tx,a,p,party){
  if(!party){await reviewer(tx,a,p);if(!await require('../governance/operator-access').authorizeOperator(tx,{account_id:a.id,action:'CUSTOMIZATION_INTAKE'}))throw error('CUSTOMIZATION_FORBIDDEN',403);}
  else await access(tx,a,p,party,party===p.data.buyer_party_id?'buyer':a.id===p.data.assignee_account_id?'producer':'merchant');
  const d=await requireFlow(tx,p);
  if(party===p.data.buyer_party_id){
   const m=await A.one(tx,'SELECT role_code FROM party_memberships WHERE party_id=? AND account_id=? FOR SHARE',[party,a.id]);
   const r=await A.one(tx,'SELECT created_by FROM customization_requests WHERE id=? FOR SHARE',[d.source.request_id]);
   // Order delegation permits fulfillment, not another member's private source story.
   // Preserve pre-existing owner access to the immutable contracted submission.
   if(m?.role_code!=='OWNER'&&r?.created_by!==a.id)throw error('CUSTOMIZATION_NOT_FOUND',404);
  }
  return require('../customization/trade-context').orderedSubmission(tx,d.source,p.data.buyer_party_id,p.order_id);
 }
 const api={
 async customizationCaseEvidence(ctx,i){shape(i,['record_id','case_id','asset_id','party_id']);return db.withTransaction(async tx=>{const a=await actor(tx,ctx),p=await locked(tx,i.record_id,'PROJECT');const c=(await cases(tx,p)).find(c=>c.id===id(i.case_id));if(!c||!c.data.evidence_asset_ids.includes(id(i.asset_id)))throw error('EVIDENCE_NOT_READY',404);if(i.party_id){await access(tx,a,p,i.party_id,'read');if(i.party_id!==c.data.opened_by_party_id)throw error('EVIDENCE_NOT_READY',404);}else await reviewer(tx,a,p);const asset=await A.one(tx,"SELECT * FROM supply_assets WHERE id=? AND current_status='READY' FOR SHARE",[i.asset_id]);if(!asset||asset.owner_party_id!==c.data.opened_by_party_id)throw error('EVIDENCE_NOT_READY',404);return asset;});},

 async customizationStory(ctx,i){shape(i,['record_id','party_id']);return db.withTransaction(async tx=>{const a=await actor(tx,ctx),p=await locked(tx,i.record_id,'PROJECT');return storySource(tx,a,p,i.party_id);});},
 async customizationStoryAttachment(ctx,i){shape(i,['record_id','asset_id','party_id']);return db.withTransaction(async tx=>{const a=await actor(tx,ctx),p=await locked(tx,i.record_id,'PROJECT'),source=await storySource(tx,a,p,i.party_id);if(!require('../customization/attachments').references(source.template_snapshot,source.answers).includes(id(i.asset_id)))throw error('CUSTOMIZATION_ATTACHMENT_NOT_FOUND',404);const f=await A.one(tx,'SELECT f.* FROM customization_attachments f JOIN customization_requests r ON r.id=f.request_id WHERE f.id=? AND f.request_id=? AND f.created_by=r.created_by FOR SHARE',[i.asset_id,source.request_id]);if(!f)throw error('CUSTOMIZATION_ATTACHMENT_NOT_FOUND',404);if(f.current_status!=='READY')throw error('CUSTOMIZATION_ATTACHMENT_NOT_READY',409);return f;});},

 async fulfillment(ctx,i){shape(i,['record_id','party_id']);return db.withTransaction(async tx=>{const a=await actor(tx,ctx),p=await locked(tx,i.record_id,'PROJECT');await access(tx,a,p,i.party_id);return view(tx,p);});},
 async startCustomization(ctx,i){shape(i,['record_id','party_id','expected_version','operation_key']);return mutate(ctx,i,'CUSTOMIZATION_START','producer',async(tx,a,p,d)=>{if(d.state!=='PLANNED')throw error('CUSTOMIZATION_ALREADY_STARTED',409);const order=await usable(tx,p,{paid:false});if(!await S.paidStep(tx,order,'ORDER_ACCEPTED'))throw error('PRODUCTION_PAYMENT_REQUIRED',409);await require('../redemption/checkout').start(tx,a,order);d.state='STARTED';d.started_at=await S.now(tx);await changed(tx,a,p,d,'CUSTOMIZATION_STARTED');});},
 async openCustomizationCase(ctx,i){shape(i,['record_id','party_id','expected_version','kind','reason','evidence_asset_ids','operation_key']);P.caseInput({kind:i.kind,reason:i.reason,evidence_asset_ids:i.evidence_asset_ids});return mutate(ctx,i,'CUSTOMIZATION_CASE','read',async(tx,a,p,d)=>{
  const buyer=i.party_id===p.data.buyer_party_id;await access(tx,a,p,i.party_id,buyer?'buyer':'merchant');if(d.cancellation||['REFUNDED','CANCELLED'].includes(d.state))throw error('CUSTOMIZATION_CANCELLED',409);if((await cases(tx,p)).some(c=>c.current_status==='OPEN'))throw error('CUSTOMIZATION_CASE_ALREADY_OPEN',409);await caseEvidence(tx,p,i.party_id,i.evidence_asset_ids);
  const data={kind:i.kind,reason:i.reason,evidence_asset_ids:i.evidence_asset_ids,opened_at:await S.now(tx),opened_by_party_id:i.party_id,resolution:null,...(d.terms.acceptance_working_days!==undefined&&d.receipt?{interrupted_receipt:structuredClone(d.receipt)}:{})},cid=randomUUID();await tx.execute('INSERT INTO production_fulfillment_cases(id,project_id,created_by,current_status,data_json,data_sha256) VALUES (?,?,?,?,?,?)',[cid,p.id,a.id,'OPEN',JSON.stringify(data),digest(data)]);d.state='PAUSED';d.receipt=null;await changed(tx,a,p,d,'CUSTOMIZATION_CASE_OPENED');
 });},
 async resolveCustomizationCase(ctx,i){shape(i,['record_id','expected_version','case_id','decision','retained_minor','change_order_id','reason','operation_key']);label(i.reason,4000);if(!['RESUME','CANCEL','CHANGE_ORDER'].includes(i.decision))throw error('INVALID_CASE_DECISION',400);return mutate(ctx,i,'CUSTOMIZATION_CASE_RESOLVE','reviewer',async(tx,a,p,d)=>{
  const c=(await cases(tx,p)).find(c=>c.id===id(i.case_id));if(!c||c.current_status!=='OPEN'||c.created_by===a.id)throw error('CUSTOMIZATION_CASE_NOT_REVIEWABLE',409);const at=await S.now(tx),resolution={decision:i.decision,reason:i.reason,reviewer:a.id,at,retained_minor:i.retained_minor,change_order_id:i.change_order_id};
  if(i.decision==='CANCEL'){
   if(i.change_order_id!==null)throw error('INVALID_CASE_DECISION',400);const order=await loadOrder(tx,p),money=await lineMoney(tx,p,order);let confirmed=0;const map={ORDER_ACCEPTED:'SCRIPT',CUSTOMIZATION_INTERIM_CONFIRMED:'SAMPLE',CUSTOMIZATION_SCRIPT_CONFIRMED:'SCRIPT',FINAL_ACCEPTED:'FINAL'};for(const step of order.data.quote.installments){const stage=map[step.trigger];if(p.data.accepted[stage]&&p.data.accepted[stage]===p.data.current[stage])confirmed+=step.allocations.filter(a=>a.line_id===p.data.line_id).reduce((s,a)=>s+a.amount_minor,0);}
   const refund=P.refundAllowance({kind:c.data.kind,started:!!d.started_at,received:money.received,confirmed,retained:i.retained_minor});if(money.refunded>refund)throw error('CUSTOMIZATION_REFUND_RECONCILIATION_REQUIRED',409);d.cancellation={case_id:c.id,retained_minor:i.retained_minor,refund_minor:refund,received_minor:money.received,approved_at:at,reviewer:a.id,actual_refunded_minor:money.refunded};d.state=refund===0?'CANCELLED':'REFUND_REQUIRED';if(!d.started_at&&order.data.quote.discount?.coverage==='FULL')await require('../redemption/checkout').cancel(tx,a,order);
  }else{
   if(i.retained_minor!==null)throw error('INVALID_CASE_DECISION',400);
   if(i.decision==='CHANGE_ORDER'){if(c.data.kind!=='CREATIVE_CHANGE')throw error('INVALID_CASE_DECISION',400);const order=await A.one(tx,"SELECT * FROM trade_records WHERE id=? AND kind='ORDER' FOR SHARE",[id(i.change_order_id)]),data=S.decode(order);if(!order||order.id===p.order_id||order.current_status!=='PAID'||data.financial.refunded_minor!==0||order.buyer_party_id!==p.data.buyer_party_id||order.merchant_party_id!==p.data.merchant_party_id||!data.quote.customization||data.quote.customization_change?.project_id!==p.id||data.quote.customization_change?.case_id!==c.id||data.quote.customization_change?.case_content_sha256!==digest(c.data)||data.quote.lines.some(l=>l.product_profile?.type!==(d.manual_sample?'MANUAL_SAMPLE':'PRIVATE_CUSTOMIZATION')))throw error('CUSTOMIZATION_CHANGE_ORDER_REQUIRED',409);d.additional_creative_changes+=data.quote.lines[0].specification.revision_limit;
   }else if(i.change_order_id!==null||c.data.kind==='CREATIVE_CHANGE')throw error('CUSTOMIZATION_CHANGE_ORDER_REQUIRED',409);
   d.state=d.started_at?'STARTED':'PLANNED';d.receipt=null;
  }
  // Cancellation does not approve an amendment, but must retain its existing order link for money reconciliation.
  const linkedOrder=i.decision==='CANCEL'?c.change_order_id:i.change_order_id;
  const next={...c.data,resolution};try{await tx.execute("UPDATE production_fulfillment_cases SET current_status='RESOLVED',change_order_id=?,data_json=?,data_sha256=? WHERE id=?",[linkedOrder,JSON.stringify(next),digest(next),c.id]);}catch(e){if(e.code==='ER_DUP_ENTRY')throw error('CUSTOMIZATION_CHANGE_ORDER_ALREADY_USED',409);throw e;}await changed(tx,a,p,d,i.decision==='CANCEL'?'CUSTOMIZATION_CANCELLATION_APPROVED':'CUSTOMIZATION_CASE_RESOLVED');
 });},
 async syncCustomizationRefund(ctx,i){shape(i,['record_id','party_id','expected_version','operation_key']);return mutate(ctx,i,'CUSTOMIZATION_REFUND_SYNC','read',async(tx,a,p,d)=>{if(!d.cancellation)throw error('CUSTOMIZATION_CANCELLATION_REVIEW_REQUIRED',409);const money=await lineMoney(tx,p,await loadOrder(tx,p));if(money.received<d.cancellation.received_minor||money.refunded>money.received-d.cancellation.retained_minor)throw error('CUSTOMIZATION_REFUND_RECONCILIATION_REQUIRED',409);if(d.state==='REFUNDED'&&money.received===d.cancellation.received_minor)return;d.cancellation.received_minor=money.received;d.cancellation.refund_minor=money.received-d.cancellation.retained_minor;d.cancellation.actual_refunded_minor=money.refunded;d.state=d.cancellation.refund_minor>0?'REFUND_REQUIRED':'CANCELLED';if(d.cancellation.refund_minor>0&&money.refunded===d.cancellation.refund_minor)d.state='REFUNDED';await changed(tx,a,p,d,d.state==='REFUNDED'?'CUSTOMIZATION_REFUND_RESOLVED':'CUSTOMIZATION_REFUND_CHECKED');});},
 async acknowledgeCustomizationDelivery(ctx,i){
  shape(i,['record_id','party_id','expected_version','operation_key']);
  return mutate(ctx,i,'CUSTOMIZATION_DELIVERY_RECEIPT','buyer',async(tx,a,p,d)=>{
   await usable(tx,p);const r=d.receipt;
   const viewed=await require('./delivery-views').viewed(tx,p,r,a.id,r?.version_id);
   if(!viewed)throw error('CUSTOMIZATION_PREVIEW_NOT_VIEWED',409);
   const v=await load(tx,r.version_id,'VERSION');if(v.current_status!=='APPROVED'||p.data.current[v.data.stage]!==v.id)throw error('CURRENT_APPROVED_VERSION_REQUIRED',409);
   await deliveryFile(tx,p,v,'preview');await deliveryFile(tx,p,v,'final');
   if(!await A.one(tx,'SELECT event_id FROM ops_reads WHERE event_id=? AND account_id=? AND party_id=?',[r.notification_event_id,a.id,i.party_id]))throw error('CUSTOMIZATION_NOTIFICATION_NOT_RECEIVED',409);
   if(!r.notified_at){
    r.buyer_account_id=a.id;r.view_observed_at=viewed;r.notified_at=await S.now(tx);r.started_at=r.notified_at;Object.assign(r,Calendar.deadline(d.terms,v.data.stage,r.started_at));
    if(!r.deadline_at){r.started_at=null;await changed(tx,a,p,d,'CUSTOMIZATION_RECEIPT_RECORDED');return;}
    const job=await require('../../infrastructure/jobs/repository').createJobRepository(db).enqueue({task_type:'CUSTOMIZATION_ACCEPTANCE',business_key:r.delivery_id,payload_ref:p.id,max_attempts:20},tx);r.job_id=job.id;
    await tx.execute('UPDATE platform_jobs SET next_run_at=? WHERE id=?',[r.deadline_at.slice(0,23).replace('T',' '),job.id]);await changed(tx,a,p,d,'CUSTOMIZATION_ACCEPTANCE_CLOCK_STARTED');
   }
  });
 },
 async reissueCustomizationDelivery(ctx,i){shape(i,['record_id','party_id','expected_version','version_id','reason','operation_key']);label(i.reason,2000);return mutate(ctx,i,'CUSTOMIZATION_REISSUE','producer',async(tx,a,p,d)=>{await usable(tx,p);const v=await load(tx,id(i.version_id),'VERSION');if(v.project_id!==p.id||v.current_status!=='APPROVED'||p.data.current[v.data.stage]!==v.id||p.data.accepted[v.data.stage]===v.id)throw error('CURRENT_APPROVED_VERSION_REQUIRED',409);await formalDelivery(tx,a,p,v);await save(tx,a,p,p.current_status,p.data,'CUSTOMIZATION_DELIVERY_REISSUED');});},
 // Called by the binary route only after bytes/hash and a second permissions check.
 async observeCustomizationContent(ctx,i){return db.withTransaction(async tx=>{const a=await actor(tx,ctx),v=await locked(tx,i.record_id,'VERSION'),p=await project(tx,v);if(i.party_id!==p.data.buyer_party_id)return;await access(tx,a,p,i.party_id,'buyer');const d=await S.get(tx,p);if(!d)return;await usable(tx,p);if(v.current_status!=='APPROVED'||p.data.current[v.data.stage]!==v.id)throw error('CURRENT_APPROVED_VERSION_REQUIRED',409);
  await deliveryFile(tx,p,v,i.variant);
  if(i.variant==='preview'&&d.receipt?.version_id===v.id){const at=await S.now(tx);await require('./delivery-views').observe(tx,p,d.receipt,a.id,at);if(!d.receipt.view_observed_at){d.receipt.view_observed_at=at;d.receipt.buyer_account_id=a.id;await S.put(tx,p,d);}}
  if(i.variant==='final'&&v.data.stage==='FINAL'&&!d.completion){const order=await loadOrder(tx,p);if((order.current_status!=='PAID'&&!require('../trade/contract-facts').complete(order)&&!await require('../redemption/checkout').covered(tx,order))||p.data.accepted.FINAL!==v.id)throw error('FINAL_DELIVERY_NOT_READY',409);d.completion={version_id:v.id,at:await S.now(tx),buyer_account_id:a.id};d.state='DELIVERED';await changed(tx,a,p,d,'CUSTOMIZATION_FULFILLED');}
 });},
 async customizationAcceptanceContext(job){return db.withTransaction(async tx=>{const p=await locked(tx,job.payload_ref,'PROJECT'),d=await requireFlow(tx,p);if(!d.receipt||d.receipt.job_id!==job.id||d.state!=='STARTED')return null;const v=await load(tx,d.receipt.version_id,'VERSION');if(p.data.current[v.data.stage]!==v.id||p.data.accepted[v.data.stage]===v.id)return null;Calendar.verifyReceipt(d.terms,v.data.stage,d.receipt);await usable(tx,p);return {file:await deliveryFile(tx,p,v,'preview'),delivery_id:d.receipt.delivery_id};});},
 async finishCustomizationAcceptance(job,{available,delivery_id}){return db.withTransaction(async tx=>{const p=await locked(tx,job.payload_ref,'PROJECT'),d=await requireFlow(tx,p);if(!await A.one(tx,"SELECT id FROM platform_jobs WHERE id=? AND status='RUNNING' AND lease_owner=? AND lease_token=? AND lease_until>CURRENT_TIMESTAMP(6) FOR SHARE",[job.id,job.lease_owner,job.lease_token]))throw error('LEASE_LOST',409);const r=d.receipt;if(!r||r.job_id!==job.id||r.delivery_id!==delivery_id||d.state!=='STARTED')return;const v=await load(tx,r.version_id,'VERSION');if(p.data.current[v.data.stage]!==v.id||p.data.accepted[v.data.stage]===v.id)return;Calendar.verifyReceipt(d.terms,v.data.stage,r);const a={id:null,request_id:randomUUID()};if(!available){d.state='PAUSED';d.receipt=null;await changed(tx,a,p,d,'CUSTOMIZATION_FILE_UNAVAILABLE');return;}await usable(tx,p);await deliveryFile(tx,p,v,'preview');await deliveryFile(tx,p,v,'final');if(!r.started_at||!r.notified_at||!r.view_observed_at||r.deadline_at>await S.now(tx))throw error('CUSTOMIZATION_ACCEPTANCE_NOT_DUE',409);require('./policy').predecessor(p.data.current,p.data.accepted,v.data.stage);const accepted={...p.data.accepted,[v.data.stage]:v.id};await insert(tx,a,'FEEDBACK',p.id,p.order_id,'RECORDED',{version_id:v.id,stage:v.data.stage,decision:'ACCEPT',note:'Formal version available, buyer receipt recorded, agreed period elapsed',checklist:null,acceptance_method:'AGREED_TIMEOUT',...(d.terms.acceptance_working_days!==undefined?{acceptance_receipt:structuredClone(r)}:{})});d.receipt=null;await S.put(tx,p,d);await save(tx,a,p,accepted.FINAL?'ACCEPTED':'IN_PROGRESS',{...p.data,accepted},'CUSTOMIZATION_AUTO_ACCEPTED');});}
 };
 async function loadOrder(tx,p){const row=await A.one(tx,"SELECT * FROM trade_records WHERE id=? AND kind='ORDER' FOR SHARE",[p.order_id]);return {...row,data:S.decode(row)};}
 async function formalDelivery(tx,a,p,v){const d=await S.get(tx,p);if(!d)return;await deliveryFile(tx,p,v,'preview');await deliveryFile(tx,p,v,'final');const eventId=await require('../operations/events').publishEvent(tx,{domain:'PRODUCTION',record_id:v.id,event_id:randomUUID(),event_code:'CUSTOMIZATION_FORMAL_DELIVERY',object_version:v.object_version,actor_account_id:a.id});d.receipt={delivery_id:randomUUID(),version_id:v.id,notification_event_id:eventId,view_observed_at:null,buyer_account_id:null,notified_at:null,started_at:null,deadline_at:null,job_id:null};await S.put(tx,p,d);}
 return {api,formalDelivery};
}
module.exports={createCustomizationWorkflow};
