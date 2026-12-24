'use strict';
const {id,shape,label,error}=require('../party/policy');
const A=require('../artists/context'),G=require('./context'),P=require('../auditions/policy'),Risk=require('../operations/message-risk');
function methods({db,actor,owner,operator,insert,save,command}) {
 // The existing conversation URI also accepts a mutual case key. No order or paid state is fabricated.
 async function caseScope(tx,a,i,{write,join}){
  const N=require('../notices/context');
  const c=await N.load(tx,i.order_id,'CASE','FOR UPDATE');
  // Verify access before disclosing closure. Keep the historical conversation intact.
  await N.access(tx,a,c,i.party_id);
  if(c.data.cooperation!=='MUTUAL_V3')throw error('COMMERCIAL_ACCEPTANCE_REQUIRED',409);
  if(c.current_status==='CLOSED')throw error('COMMERCIAL_CASE_CLOSED',409);
  const source=await N.load(tx,c.parent_id,'SUBMISSION','FOR SHARE');
  if(source.current_status!=='INTERESTED'||source.data.case_id!==c.id||
     source.owner_party_id!==c.owner_party_id||source.counterparty_id!==c.counterparty_id)
    throw error('COMMERCIAL_ACCEPTANCE_REQUIRED',409);
  await N.currentSubmission(tx,source);
  if(i.party_id)await A.verifiedAdultActor(tx,a);else await operator(tx,a);
  const link=await A.one(tx,'SELECT record_id FROM notice_case_conversations WHERE case_id=?',[c.id]);
  let r;
  if(link)r=await G.load(tx,link.record_id,'CONVERSATION');
  else {
   r=await insert(tx,a,'CONVERSATION',c.owner_party_id,c.counterparty_id,null,'OPEN',
    {case_id:c.id,support_requested:false,support_account_id:null,frozen:false,archived:false,contacts:{},reads:{}});
   await tx.execute('INSERT INTO notice_case_conversations(case_id,record_id) VALUES (?,?)',[c.id,r.id]);
  }
  if(!i.party_id&&!join&&r.data.support_account_id!==a.id)throw error('COMMERCIAL_SUPPORT_NOT_ASSIGNED',403);
  const status=r.data.archived?'ARCHIVED':r.data.frozen?'FROZEN':'OPEN';
  if(write&&status!=='OPEN')throw error('COMMERCIAL_CONVERSATION_'+status,409);
  return {o:{id:c.id,buyer_party_id:c.owner_party_id,merchant_party_id:c.counterparty_id},r,status,settlementArchive:null};
 }
 async function scope(tx,a,i,{write=false,join=false}={}) {
  const raw=await A.one(tx,"SELECT * FROM trade_records WHERE id=? AND kind='ORDER' FOR UPDATE",[id(i.order_id)]);
  if(!raw)return caseScope(tx,a,i,{write,join});
  const o=G.checked(raw);
  const c=o.data.quote.commercial;if(!c)throw error('COMMERCIAL_ORDER_REQUIRED',409);
  if(i.party_id){
   if(![o.buyer_party_id,o.merchant_party_id,c.relation?.mcn_party_id].includes(i.party_id))throw error('GIG_NOT_FOUND',404);
   if(i.party_id===c.relation?.mcn_party_id){
    const rel=await G.load(tx,c.relation.id,'RELATION','FOR SHARE');
    if(rel.current_status==='ENDED')await require('./handover').permit(tx,a,i.party_id,o);
    else {const person=await A.one(tx,'SELECT person_id FROM artist_avatar_links WHERE avatar_id=?',[c.avatar_id]);if(person)await require('../engagement/mcn').delegated(tx,a,i.party_id,person.person_id,'COMMERCIAL_MESSAGES');else {await owner(tx,a,i.party_id);await require('../engagement/mcn').member(tx,a,i.party_id,null,'READ_INCOME');}
     const at=await A.now(tx);if(rel.current_status!=='ACTIVE'||rel.data.valid_from>at||rel.data.valid_until<=at)throw error('RELATION_NOT_APPLICABLE',403);}
   }else if(i.party_id===o.buyer_party_id)await require('../party/representatives').authority(tx,a,i.party_id,'TRADE','GIG_PARTY_FORBIDDEN');else await owner(tx,a,i.party_id);
  }else await operator(tx,a);
  if(!await A.one(tx,'SELECT order_id FROM gig_orders WHERE order_id=?',[o.id]))throw error('COMMERCIAL_ORDER_REQUIRED',409);
  const accepted=await G.load(tx,c.offer_id,'OFFER','FOR SHARE');if(accepted.current_status!=='ACCEPTED'||!accepted.data.buyer_accepted_by)throw error('COMMERCIAL_ACCEPTANCE_REQUIRED',409);
  const payments=(await tx.execute("SELECT id FROM trade_records WHERE order_id=? AND kind='REFUND' AND current_status NOT IN ('FAILED','REJECTED','SUCCEEDED')",[o.id]))[0];
  const settlementArchive=await require('./settlement-archive').read(tx,o.id);
  const state=settlementArchive||['CANCELLED','REFUNDED'].includes(o.current_status)?'ARCHIVED':o.current_status==='PAYMENT_REVIEW_REQUIRED'||payments.length?'FROZEN':o.data.financial.received_minor>0||o.data.quote.commerce?.mode==='EXTERNAL_CONTRACT'?'OPEN':'AWAITING_PAYMENT';
  if(state==='AWAITING_PAYMENT'||write&&state!=='OPEN')throw error('COMMERCIAL_CONVERSATION_'+state,409);
  if(write||o.data.quote.commerce?.mode==='EXTERNAL_CONTRACT'&&state==='OPEN')await G.checkOrder(tx,o);
  const link=await A.one(tx,'SELECT record_id FROM gig_conversations WHERE order_id=?',[o.id]);let r;
  if(link)r=await G.load(tx,link.record_id,'CONVERSATION');
  else {r=await insert(tx,a,'CONVERSATION',o.buyer_party_id,o.merchant_party_id,c.offer_id,'OPEN',{order_id:o.id,support_requested:false,support_account_id:null,frozen:false,archived:false,contacts:{},reads:{}});await tx.execute('INSERT INTO gig_conversations(order_id,record_id) VALUES (?,?)',[o.id,r.id]);}
  if(!i.party_id&&!join&&r.data.support_account_id!==a.id)throw error('COMMERCIAL_SUPPORT_NOT_ASSIGNED',403);
  const status=r.data.archived||settlementArchive?'ARCHIVED':r.data.frozen?'FROZEN':state;
  if(write&&status!=='OPEN')throw error('COMMERCIAL_CONVERSATION_'+status,409);
  return {o,r,status,settlementArchive};
 }
 return {
 async commercialMessages(ctx,i){return db.withTransaction(async tx=>{const a=await actor(tx,ctx),{o,r,status}=await scope(tx,a,i),limit=i.limit??30;if(!Number.isInteger(limit)||limit<1||limit>100)throw error('INVALID_LIMIT',400);let cursor=null;if(i.after){cursor=await G.load(tx,i.after,'COMMERCIAL_MESSAGE','FOR SHARE');if(cursor.parent_id!==r.id)throw error('GIG_NOT_FOUND',404);}const [rows]=await tx.execute("SELECT * FROM gig_records WHERE parent_id=? AND kind='COMMERCIAL_MESSAGE' "+(cursor?"AND (created_at>(SELECT created_at FROM gig_records WHERE id=?) OR (created_at=(SELECT created_at FROM gig_records WHERE id=?) AND id>?)) ":'')+'ORDER BY created_at,id LIMIT ?',[r.id,...(cursor?[cursor.id,cursor.id,cursor.id]:[]),limit+1]);return {order_id:o.id,conversation_id:r.id,object_version:r.object_version,status,support_requested:r.data.support_requested,support_joined:!!r.data.support_account_id,read_until:r.data.reads[a.id+'|'+(i.party_id||'OPERATOR')]||null,items:rows.slice(0,limit).map(G.dto).map(m=>m.current_status==='HIDDEN'?{...m,data:{kind:m.data.kind,body:null,hidden:true,at:m.data.at}}:m),next_cursor:rows.length>limit?rows[limit-1].id:null};});},
 async commercialMessage(ctx,i){shape(i,['order_id','party_id','kind','body','asset_id','operation_key']);if(!['TEXT','ORDER_CARD','MEDIA'].includes(i.kind))throw error('INVALID_MESSAGE_KIND',400);const body=i.kind==='TEXT'?(label(i.body,4000),i.body):null;if(i.kind!=='TEXT'&&i.body||i.kind!=='MEDIA'&&i.asset_id)throw error('INVALID_INPUT',400);return db.withTransaction(async tx=>{const a=await actor(tx,ctx),{o,r}=await scope(tx,a,i,{write:true});let asset=null;if(i.kind==='MEDIA'){if(!i.party_id)throw error('COMMERCIAL_MEDIA_PARTY_REQUIRED',403);await A.assets(tx,[id(i.asset_id)],i.party_id,['WORK_CONTENT','REVIEW_EVIDENCE']);const f=await A.one(tx,'SELECT * FROM supply_assets WHERE id=?',[i.asset_id]);asset={id:f.id,sha256:f.content_sha256,media_type:f.media_type};}if(await Risk.admit(tx,'COMMERCIAL',a,o.id,i,i.kind==='TEXT'&&Risk.rejected(body))==='REJECTED')return {message_rejected:true};return command(tx,a,'COMMERCIAL_MESSAGE',i,()=>insert(tx,a,'COMMERCIAL_MESSAGE',i.party_id||o.buyer_party_id,null,r.id,'SENT',{kind:i.kind,body,asset,order_id:o.id,account_id:a.id,at:new Date().toISOString()}));}).then(Risk.result);},
 async commercialRiskEvents(ctx,i){shape(i,['order_id','after','limit']);return db.withTransaction(async tx=>{const a=await actor(tx,ctx),{o,r}=await scope(tx,a,{order_id:i.order_id,party_id:null},{join:true});await operator(tx,a,r,true);if(o.data?.quote?.commercial?.relation&&await A.one(tx,"SELECT id FROM party_memberships WHERE account_id=? AND party_id=? AND current_status='ACTIVE' FOR SHARE",[a.id,o.data.quote.commercial.relation.mcn_party_id]))throw error('SELF_REVIEW_FORBIDDEN',403);return Risk.page(tx,'COMMERCIAL',o.id,i);});},
 async commercialControl(ctx,i){shape(i,['order_id','party_id','expected_version','action','reason','operation_key']);label(i.reason,2000);return db.withTransaction(async tx=>{const a=await actor(tx,ctx),{r,settlementArchive}=await scope(tx,a,i,{join:true});const result=await command(tx,a,'COMMERCIAL_CONTROL',i,async()=>{A.match(r,i.expected_version);const d={...r.data};if(i.action==='REQUEST_SUPPORT'&&i.party_id)d.support_requested=true;else {if(i.party_id)throw error('GIG_REVIEW_FORBIDDEN',403);await operator(tx,a,r,true);if(i.action==='JOIN'&&d.support_requested&&!d.support_account_id)d.support_account_id=a.id;else if(i.action==='LEAVE'&&d.support_account_id===a.id)d.support_account_id=null;else if(i.action==='FREEZE')d.frozen=true;else if(i.action==='RESUME'&&!d.archived&&!settlementArchive)d.frozen=false;else if(i.action==='ARCHIVE')d.archived=true;else throw error('COMMERCIAL_CONTROL_NOT_ALLOWED',409);}d.last_action={action:i.action,reason:i.reason,account_id:a.id};const n=await save(tx,a,r,r.current_status,d,'COMMERCIAL_CONVERSATION_CONTROLLED');return {...n,data:{order_id:i.order_id,support_requested:d.support_requested,support_joined:!!d.support_account_id,frozen:d.frozen,archived:d.archived}};});return {...result,data:{order_id:i.order_id,support_requested:result.data.support_requested,support_joined:result.data.support_joined??!!result.data.support_account_id,frozen:result.data.frozen,archived:result.data.archived}};});},
 async commercialContact(ctx,i){shape(i,['order_id','party_id','expected_version','name','phone','consent','operation_key']);if(!i.party_id||typeof i.consent!=='boolean'||i.consent&&!/^1[3-9]\d{9}$/.test(i.phone))throw error('CONTACT_CONSENT_REQUIRED',400);label(i.name,100);return db.withTransaction(async tx=>{const a=await actor(tx,ctx),{o,r}=await scope(tx,a,i,{write:true});const result=await command(tx,a,'COMMERCIAL_CONTACT',i,async()=>{A.match(r,i.expected_version);const contacts={...r.data.contacts};if(i.consent)contacts[i.party_id]={name:i.name,phone:i.phone,by:a.id};else delete contacts[i.party_id];const n=await save(tx,a,r,r.current_status,{...r.data,contacts},'COMMERCIAL_CONTACT_UPDATED');return {...n,data:{order_id:o.id,consent:i.consent}};});return {...result,data:{order_id:i.order_id,consent:i.consent}};});},
 async commercialMedia(ctx,i){return db.withTransaction(async tx=>{const a=await actor(tx,ctx),{r}=await scope(tx,a,i),m=await G.load(tx,i.message_id,'COMMERCIAL_MESSAGE','FOR SHARE');if(m.parent_id!==r.id||m.current_status==='HIDDEN'||m.data.kind!=='MEDIA')throw error('GIG_NOT_FOUND',404);await require('../privacy/restrictions').assertUnrestricted(tx,'ASSET',m.data.asset.id);const f=await A.one(tx,"SELECT * FROM supply_assets WHERE id=? AND current_status='READY' FOR SHARE",[m.data.asset.id]);if(!f||f.content_sha256!==m.data.asset.sha256)throw error('PRIVATE_MATERIAL_NOT_READY',409);return f;});},
 async commercialContacts(ctx,i){return db.withTransaction(async tx=>{const a=await actor(tx,ctx),{r,status}=await scope(tx,a,i,{write:true});return {order_id:i.order_id,status,contacts:Object.fromEntries(Object.entries(r.data.contacts).map(([k,v])=>[k,{name:v.name,phone:v.phone}]))};});},
 async commercialRead(ctx,i){shape(i,['order_id','party_id','message_id','operation_key']);return db.withTransaction(async tx=>{const a=await actor(tx,ctx),{r}=await scope(tx,a,i),m=await G.load(tx,i.message_id,'COMMERCIAL_MESSAGE','FOR SHARE');if(m.parent_id!==r.id)throw error('GIG_NOT_FOUND',404);const readKey=a.id+'|'+(i.party_id||'OPERATOR'),old=r.data.reads[readKey];if(old){const [[later]]=await tx.execute('SELECT id FROM gig_records WHERE id=? AND (created_at>(SELECT created_at FROM gig_records WHERE id=?) OR (created_at=(SELECT created_at FROM gig_records WHERE id=?) AND id>=?))',[old,m.id,m.id,m.id]);if(later)return {order_id:i.order_id,read_until:old};}await save(tx,a,r,r.current_status,{...r.data,reads:{...r.data.reads,[readKey]:m.id}},'COMMERCIAL_MESSAGE_READ');const [seen]=await tx.execute("SELECT id FROM gig_records WHERE parent_id=? AND kind='COMMERCIAL_MESSAGE' AND (created_at<(SELECT created_at FROM gig_records WHERE id=?) OR (created_at=(SELECT created_at FROM gig_records WHERE id=?) AND id<=?))",[r.id,m.id,m.id,m.id]);await require('../operations/unread').markSourceRead(tx,a.id,i.party_id,'GIG_MESSAGE',seen.map(x=>x.id));return {order_id:i.order_id,read_until:m.id};});},
 async commercialModerate(ctx,i){shape(i,['order_id','message_id','reason','operation_key']);label(i.reason,2000);return db.withTransaction(async tx=>{const a=await actor(tx,ctx),{r}=await scope(tx,a,{...i,party_id:null},{join:true});await operator(tx,a,r,true);const m=await G.load(tx,i.message_id,'COMMERCIAL_MESSAGE');if(m.parent_id!==r.id)throw error('GIG_NOT_FOUND',404);return command(tx,a,'COMMERCIAL_MODERATE',i,()=>save(tx,a,m,'HIDDEN',{...m.data,moderation:{reason:i.reason,by:a.id}},'COMMERCIAL_MESSAGE_HIDDEN'));});}
 };
}
module.exports={methods};
