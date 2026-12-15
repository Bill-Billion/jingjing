"use strict";
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),{randomUUID:key,randomBytes}=require('node:crypto'),mysql=require('mysql2/promise');
const {openDatabase}=require('../src/infrastructure/database'),{migrate}=require('../src/infrastructure/database/migrator');
const {createRuleContent,digest}=require('../src/modules/governance/content');
test('reviewed privacy execution changes actual records and preserves unresolved boundaries',{skip:!process.env.JX_MYSQL_TEST_ENV_FILE},async t=>{
 const env=JSON.parse(await fs.readFile(process.env.JX_MYSQL_TEST_ENV_FILE,'utf8'));assert.equal(env.NODE_ENV,'test');assert.equal(env.MYSQL_HOST,'127.0.0.1');assert.equal(env.MYSQL_DATABASE,'jx_dev');
 const name=`jx_test_${process.pid}_${randomBytes(6).toString('hex')}`,control=await mysql.createConnection({host:env.MYSQL_HOST,port:Number(env.MYSQL_PORT),user:env.MYSQL_USER,password:env.MYSQL_PASSWORD,database:env.MYSQL_DATABASE});let db;
 try{await control.query('CREATE DATABASE '+mysql.escapeId(name)+' CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin');db=await openDatabase({...env,MYSQL_DATABASE:name});await migrate(db);
 const S=await require('./support/customization-delivery.cjs').seed(db),{buyer,producer,reviewer,outsider}=S.people;
 for(const p of [producer,reviewer])for(const action of ['PRIVACY_HANDLE','PRIVACY_REVIEW'])await S.grant(p,action);
 let config='synthetic-original',eraseFail=false,eraseCalls=0,eraseAfterDeleteFail=false;
 const storageFactory=()=>({...S.storageFactory(),identity:{provider_code:'volcengine-tos',environment:'SANDBOX'},inspect:()=>({implemented:true,configured:true,config_revision:config}),async eraseCurrent(k,h){eraseCalls++;if(eraseFail)throw Error('synthetic unavailable');const b=S.files.get(k);if(b)assert.equal(require('node:crypto').createHash('sha256').update(b).digest('hex'),h);S.files.delete(k);if(eraseAfterDeleteFail)throw Error('synthetic deleted but response lost');return {key:k,current_object_absent:true,scope:'CURRENT_OBJECT_ONLY'};}});
 const repo=require('../src/modules/privacy/repository').createPrivacyRepository(db,{resolvePrincipal:S.resolvePrincipal,storageFactory});
 async function rule(rule_key,terms){const id=key(),c=createRuleContent({id,rule_key,version:id,terms});await db.execute('INSERT INTO governance_rules(id,rule_key,version_label,content_json,effective_at,created_by,current_status) VALUES (?,?,?,?,?,?,?)',[id,rule_key,id,JSON.stringify(c),'2020-01-01 00:00:00',producer.account_id,'EFFECTIVE']);return id;}
 const retention=await rule('privacy.retention',{privacy_retention:{categories:[{scope:'TRANSACTIONS',basis:'synthetic reviewed retention',max_review_days:30}]}});
 const pol=await rule('privacy.execution',{privacy_execution:{actions:['PROFILE_CORRECTION','FILE_ERASURE','ACCOUNT_CLOSURE','RESTRICT_CONTENT','RELEASE_CONTENT'],basis:'synthetic reviewed policy, not formal authority',contact_reference:'synthetic:contact',backup_strategy:'REAPPLY_ERASURE_REGISTER_BEFORE_ACCESS',retention_rule_id:retention}});
 const req=(who,type,scopes)=>repo.create(who.ctx,{request:{type,scopes,details:'Synthetic privacy request'},operation_key:key()});
 const propose=(who,r,action,target,details={},operations=false)=>repo.proposeExecution(who.ctx,{request_id:r.id,expected_version:r.object_version,action,target_id:target,details:{reason:'Synthetic specific action',...details},policy_rule_id:pol,operations,operation_key:key()});
 const approve=(who,e)=>repo.reviewExecution(who.ctx,{request_id:e.request_id,execution_id:e.id,expected_version:e.object_version,proposal_sha256:e.proposal_sha256,decision:'APPROVE',reason:'Synthetic independent verified scope',scope_verified:true,retention_verified:true,operation_key:key()});
 const apply=(who,e,operations=false)=>repo.execute(who.ctx,{request_id:e.request_id,execution_id:e.id,expected_version:e.object_version,confirmed:true,operations,operation_key:key()});
 const bad=(p,code)=>assert.rejects(p,e=>e.code===code);
 await t.test('copy only returns own explicitly requested profile and cannot enumerate another account',async()=>{const r=await req(buyer,'COPY',['PROFILE']);const d=await repo.exportData(buyer.ctx,{request_id:r.id,category:'PROFILE',limit:20});assert.equal(d.items[0].account_id,buyer.account_id);assert.ok(!JSON.stringify(d).includes('subject_ref'));await bad(repo.exportData(outsider.ctx,{request_id:r.id,category:'PROFILE',limit:20}),'PRIVACY_REQUEST_NOT_FOUND');await bad(repo.exportData(buyer.ctx,{request_id:r.id,category:'ARTIST_MATERIALS',limit:20}),'PRIVACY_ACTION_SCOPE_MISMATCH');});
 await t.test('personal copy includes own stories and buyer order index without exposing another person or contract body',async()=>{
  const mine=await S.newOrder(),other=await S.newOrder({commissioner:outsider});const r=await req(buyer,'COPY',['PRIVATE_STORY','TRANSACTIONS','CONTENT']);
  const stories=await repo.exportData(buyer.ctx,{request_id:r.id,category:'PRIVATE_STORY',limit:100});assert.ok(stories.items.some(x=>x.id===mine.story.id&&x.answers.story));assert.ok(!stories.items.some(x=>x.id===other.story.id));
  const orders=await repo.exportData(buyer.ctx,{request_id:r.id,category:'TRANSACTIONS',limit:100});assert.ok(orders.items.some(x=>x.id===mine.order.id));assert.ok(!orders.items.some(x=>x.id===other.order.id));assert.ok(orders.items.every(x=>Object.keys(x).sort().join(',')==='current_status,id,kind,object_version'));
  const file=await S.upload(buyer,'WORK_CONTENT');await S.upload(outsider,'WORK_CONTENT');const own=await repo.exportData(buyer.ctx,{request_id:r.id,category:'CONTENT',limit:1});assert.equal(own.items[0].id,file.id);assert.ok(!JSON.stringify(own).includes('object_key'));
  await bad(repo.exportData(outsider.ctx,{request_id:r.id,category:'PRIVATE_STORY',limit:20}),'PRIVACY_REQUEST_NOT_FOUND');
 });
 await t.test('paid history allows only proven completed buyer work and rejects incomplete work or pending refund',async()=>{
  const u=await S.registerActor('completed-history'),q=await S.newOrder({commissioner:u});
  const obligations=()=>db.withTransaction(tx=>require('../src/modules/privacy/closure').hasTradeObligations(tx,u.personal_party_id));assert.equal(await obligations(),true);
  const production=require('../src/modules/production/repository').createProductionRepository(db,{resolvePrincipal:S.resolvePrincipal});
  const project=await production.create(producer.ctx,{party_id:producer.acting_party_id,order_id:q.order.id,line_id:'film',script_version_id:S.work.id,license_project_id:null,assignee_account_id:producer.account_id,purpose:'PRIVATE',territory:'CN',consent_ids:[],evidence_asset_id:S.proof.id,fulfillment:{uses_identifiable_people:false,cast:[]},operation_key:key()});
  // Adversarial persisted-state fixtures: payment alone never proves delivery.
  await db.execute("UPDATE trade_records SET current_status='PAID' WHERE id=?",[q.order.id]);assert.equal(await obligations(),true);
  const [[row]]=await db.execute('SELECT * FROM production_fulfillments WHERE project_id=?',[project.id]);const flow=typeof row.data_json==='string'?JSON.parse(row.data_json):row.data_json;flow.state='DELIVERED';flow.completion={version_id:key(),at:'2026-10-21T00:00:00Z'};
  await db.execute('UPDATE production_fulfillments SET data_json=?,data_sha256=? WHERE project_id=?',[JSON.stringify(flow),digest(flow),project.id]);assert.equal(await obligations(),false);
  const refund=key(),data={synthetic:true};await db.execute("INSERT INTO trade_records(id,kind,buyer_party_id,merchant_party_id,order_id,current_status,data_json,data_sha256) VALUES (?,'REFUND',?,?,?,'PENDING',?,?)",[refund,u.personal_party_id,producer.acting_party_id,q.order.id,JSON.stringify(data),digest(data)]);assert.equal(await obligations(),true);
  await db.execute("UPDATE trade_records SET current_status='FAILED' WHERE id=?",[refund]);assert.equal(await obligations(),false);
  const r=await req(u,'CLOSE_ACCOUNT',['ALL']);let e=await propose(u,r,'ACCOUNT_CLOSURE',u.account_id);e=await approve(reviewer,e);assert.equal((await apply(u,e)).result.effect,'ACCOUNT_ACCESS_CLOSED');
  assert.equal((await db.execute('SELECT COUNT(*) n FROM trade_records WHERE id=?',[q.order.id]))[0][0].n,'1');
 });
 await t.test('correction requires independent approval and actually updates profile',async()=>{const r=await req(buyer,'CORRECT',['PROFILE']);let e=await propose(buyer,r,'PROFILE_CORRECTION',buyer.account_id,{display_name:'Corrected synthetic name'});assert.deepEqual(e.proposed_change,{display_name:'Corrected synthetic name'});assert.ok(!JSON.stringify(e).includes('payload_json'));await bad(apply(buyer,e),'PRIVACY_EXECUTION_NOT_APPROVED');await bad(approve(buyer,e),'PRIVACY_FORBIDDEN');e=await approve(reviewer,e);const done=await apply(buyer,e);assert.equal(done.current_status,'EXECUTED');assert.equal((await db.execute('SELECT display_name FROM identity_accounts WHERE id=?',[buyer.account_id]))[0][0].display_name,'Corrected synthetic name');assert.equal(done.request_completion,'NOT_CONFIRMED');});
 await t.test('deletion lists readable own materials and reviewed policies; referenced files require review',async()=>{
  const applicant=await S.registerActor('privacy files'),cast=await S.actorCast(applicant),linked=cast.look.data.material_asset_ids[0];
  const artistFiles=require('../src/modules/works/assets').createSupplyAssets({db,repository:require('../src/modules/artists/assets').createArtistAssetsRepository(db,{resolvePrincipal:S.resolvePrincipal}),storageFactory});
  const free=await artistFiles.upload(applicant.ctx,{person_id:cast.person.id,party_id:applicant.personal_party_id,purpose:'AVATAR_MATERIAL',media_type:'text/plain',body:Buffer.from('Synthetic unused material'),operation_key:key()}),other=await S.upload(outsider,'AVATAR_MATERIAL'),r=await req(applicant,'DELETE',['ARTIST_MATERIALS']);
  const input={request_id:r.id,kind:'FILE',limit:100},d=await repo.fileOptions(applicant.ctx,input);
  assert(d.items.some(x=>x.id===free.id&&x.disposition==='READY_FOR_REVIEW'&&x.label.includes('本人原始素材')));assert(!d.items.some(x=>x.id===other.id));assert(!JSON.stringify(d).includes('object_key'));
  const used=d.items.find(x=>x.id===linked);assert.equal(used.disposition,'DEPENDENCY_REVIEW');assert(used.dependencies.some(x=>x.code==='ARTIST_ARCHIVE'));
  await bad(propose(applicant,r,'FILE_ERASURE',linked),'PRIVACY_FILE_RETENTION_REVIEW_REQUIRED');
  const rules=await repo.fileOptions(applicant.ctx,{...input,kind:'POLICY'});assert(rules.items.some(x=>x.id===pol&&x.basis.includes('synthetic')));
  await bad(repo.fileOptions(outsider.ctx,input),'PRIVACY_REQUEST_NOT_FOUND');await bad(repo.filePreview(applicant.ctx,{request_id:r.id,asset_id:other.id}),'PRIVACY_TARGET_NOT_FOUND');
  const query=await req(applicant,'COPY',['ARTIST_MATERIALS']);await bad(repo.fileOptions(applicant.ctx,{...input,request_id:query.id}),'PRIVACY_ACTION_SCOPE_MISMATCH');
  let e=await propose(applicant,r,'FILE_ERASURE',free.id);assert.equal(e.target_summary.id,free.id);assert.equal(e.target_summary.content_sha256,free.content_sha256);e=await approve(reviewer,e);
  const restriction=key();await db.execute('INSERT INTO content_restrictions(id,target_kind,target_id,execution_id) VALUES (?,?,?,?)',[restriction,'ASSET',free.id,e.id]);
  await bad(apply(applicant,e),'PRIVACY_FILE_RETENTION_REVIEW_REQUIRED');assert.equal((await repo.executions(applicant.ctx,{request_id:r.id,limit:100})).items[0].current_status,'APPROVED');
 });
 await t.test('missing effective policy cannot authorize deletion',async()=>{const r=await req(buyer,'DELETE',['ARTIST_MATERIALS']);await bad(repo.proposeExecution(buyer.ctx,{request_id:r.id,expected_version:1,action:'FILE_ERASURE',target_id:key(),details:{reason:'Synthetic'},policy_rule_id:key(),operation_key:key()}),'PRIVACY_EXECUTION_POLICY_REQUIRED');});
 let material,execution,oldBackup;
 await t.test('file removal is bound to owner and exact storage configuration',async()=>{material=await S.upload(buyer,'AVATAR_MATERIAL');oldBackup=await require('../src/operations/backup').backup(db,{source_ref:'synthetic:before-erasure'});const r=await req(buyer,'DELETE',['ARTIST_MATERIALS']);execution=await propose(buyer,r,'FILE_ERASURE',material.id);execution=await approve(reviewer,execution);config='synthetic-changed';await bad(apply(buyer,execution),'PRIVACY_STORAGE_CONFIGURATION_CHANGED');config='synthetic-original';execution=await apply(buyer,execution);assert.equal(execution.current_status,'QUEUED');assert.equal((await db.execute('SELECT provider FROM platform_jobs WHERE business_key=? AND task_type=?',[execution.id,'PRIVACY_FILE_ERASURE']))[0][0].provider,'volcengine-tos');await assert.rejects(S.assets.download(buyer.ctx,material.id,buyer.acting_party_id));assert.equal((await db.execute('SELECT current_status FROM supply_assets WHERE id=?',[material.id]))[0][0].current_status,'ERASURE_PENDING');});
 await t.test('unknown deletion result remains pending; retry checks same object and records current-object-only result',async()=>{const jobs=require('../src/infrastructure/jobs/repository').createJobRepository(db),handler=require('../src/modules/privacy/erasure').createPrivacyHandlers(db,{storageFactory}).get('PRIVACY_FILE_ERASURE');let j=await jobs.claim('synthetic-privacy-worker',60000);assert.equal(j.task_type,'PRIVACY_FILE_ERASURE');eraseFail=true;const blocked=await handler.execute(j);assert.equal(blocked.status,'BLOCKED');await jobs.finish(j,blocked);eraseFail=false;await jobs.manualRetry(j.id,{actor_ref:'synthetic-reviewer',reason_ref:'synthetic:retry',additional_attempts:1});j=await jobs.claim('synthetic-privacy-worker',60000);const done=await handler.recover(j);assert.equal(done.status,'SUCCEEDED');await jobs.finish(j,done);assert.equal((await db.execute('SELECT current_status FROM supply_assets WHERE id=?',[material.id]))[0][0].current_status,'ERASED');const d=(await repo.executions(buyer.ctx,{request_id:execution.request_id,limit:20})).items[0];assert.equal(d.result.versions_and_backups,'REVIEW_REQUIRED');assert.equal(d.result.request_completion,'NOT_CONFIRMED');});
 await t.test('queued erasure rechecks changed target before any storage call, then recovers the same approved object',async()=>{
  for(const changed of ['status','key','hash']){
   const f=await S.upload(buyer,'AVATAR_MATERIAL'),request=await req(buyer,'DELETE',['ARTIST_MATERIALS']);
   let e=await propose(buyer,request,'FILE_ERASURE',f.id);e=await approve(reviewer,e);e=await apply(buyer,e);
   const [[original]]=await db.execute('SELECT * FROM supply_assets WHERE id=?',[f.id]);
   const jobs=require('../src/infrastructure/jobs/repository').createJobRepository(db),handler=require('../src/modules/privacy/erasure').createPrivacyHandlers(db,{storageFactory}).get('PRIVACY_FILE_ERASURE');
   let j=await jobs.claim('synthetic-target-recheck',60000);assert.equal(j.payload_ref,e.id);
   if(changed==='status')await db.execute("UPDATE supply_assets SET current_status='READY' WHERE id=?",[f.id]);
   if(changed==='key')await db.execute('UPDATE supply_assets SET object_key=? WHERE id=?',[original.object_key+'.replacement',f.id]);
   if(changed==='hash')await db.execute('UPDATE supply_assets SET content_sha256=? WHERE id=?',['0'.repeat(64),f.id]);
   const before=eraseCalls;
   try{const blocked=await handler.execute(j);assert.equal(blocked.status,'BLOCKED');assert.equal(blocked.error_code,'PRIVACY_TARGET_CHANGED');assert.equal(eraseCalls,before);assert.ok(S.files.has(original.object_key));await jobs.finish(j,blocked);}
   finally{await db.execute('UPDATE supply_assets SET current_status=?,object_key=?,content_sha256=? WHERE id=?',[original.current_status,original.object_key,original.content_sha256,f.id]);}
   await jobs.manualRetry(j.id,{actor_ref:'synthetic-independent-reviewer',reason_ref:'synthetic:target-restored',additional_attempts:1});j=await jobs.claim('synthetic-target-recheck',60000);
   const done=await handler.recover(j);assert.equal(done.status,'SUCCEEDED');await jobs.finish(j,done);assert.equal(eraseCalls,before+1);
   const current=(await repo.executions(buyer.ctx,{request_id:request.id,limit:20})).items[0];assert.equal(current.current_status,'EXECUTED');assert.equal(current.result.versions_and_backups,'REVIEW_REQUIRED');assert.equal(current.request_completion,'NOT_CONFIRMED');
  }
 });
 await t.test('lost provider reply after deletion recovers once without claiming backups or request completion',async()=>{
  const f=await S.upload(buyer,'AVATAR_MATERIAL'),request=await req(buyer,'DELETE',['ARTIST_MATERIALS']);let e=await propose(buyer,request,'FILE_ERASURE',f.id);e=await approve(reviewer,e);e=await apply(buyer,e);
  const [[asset]]=await db.execute('SELECT * FROM supply_assets WHERE id=?',[f.id]),jobs=require('../src/infrastructure/jobs/repository').createJobRepository(db),handler=require('../src/modules/privacy/erasure').createPrivacyHandlers(db,{storageFactory}).get('PRIVACY_FILE_ERASURE');
  let j=await jobs.claim('synthetic-erasure-reply-loss',60000);assert.equal(j.payload_ref,e.id);eraseAfterDeleteFail=true;
  try{const result=await handler.execute(j);assert.equal(result.status,'BLOCKED');await jobs.finish(j,result);}finally{eraseAfterDeleteFail=false;}
  assert.equal(S.files.has(asset.object_key),false);assert.equal((await repo.executions(buyer.ctx,{request_id:request.id,limit:20})).items[0].current_status,'QUEUED');
  assert.equal((await db.execute('SELECT current_status FROM supply_assets WHERE id=?',[f.id]))[0][0].current_status,'ERASURE_PENDING');
  await jobs.manualRetry(j.id,{actor_ref:'synthetic-independent-reviewer',reason_ref:'synthetic:reconcile-missing-object',additional_attempts:1});j=await jobs.claim('synthetic-erasure-reply-loss',60000);
  const result=await handler.recover(j);assert.equal(result.status,'SUCCEEDED');const calls=eraseCalls;assert.deepEqual(await handler.recover(j),result);assert.equal(eraseCalls,calls);await jobs.finish(j,result);
  const current=(await repo.executions(buyer.ctx,{request_id:request.id,limit:20})).items[0];assert.equal(current.current_status,'EXECUTED');assert.equal(current.result.versions_and_backups,'REVIEW_REQUIRED');assert.equal(current.request_completion,'NOT_CONFIRMED');
  assert.equal((await db.execute("SELECT COUNT(*) n FROM privacy_events WHERE request_id=? AND event_code='CURRENT_OBJECT_ERASED'",[request.id]))[0][0].n,'1');
 });
 await t.test('complaint restricts actual download and approved release restores only that restriction',async()=>{const f=await S.upload(buyer,'AVATAR_MATERIAL');let r=await req(outsider,'COMPLAINT',['CONTENT']);let e=await propose(producer,r,'RESTRICT_CONTENT',f.id,{target_kind:'ASSET'},true);await bad(approve(producer,e),'SELF_REVIEW_FORBIDDEN');e=await approve(reviewer,e);const done=await apply(producer,e,true);await bad(S.assets.download(buyer.ctx,f.id,buyer.acting_party_id),'CONTENT_RESTRICTED');r=await repo.read(outsider.ctx,{request_id:r.id});let release=await propose(producer,r,'RELEASE_CONTENT',done.result.restriction_id,{},true);release=await approve(reviewer,release);await apply(producer,release,true);assert.ok((await S.assets.download(buyer.ctx,f.id,buyer.acting_party_id)).body.length);});
 await t.test('closing sole organization owner is blocked and leaves login intact',async()=>{const r=await req(producer,'CLOSE_ACCOUNT',['ALL']);let e=await propose(producer,r,'ACCOUNT_CLOSURE',producer.account_id);e=await approve(reviewer,e);await bad(apply(producer,e),'ORGANIZATION_OWNER_TRANSFER_REQUIRED');assert.equal((await db.execute('SELECT current_status FROM identity_accounts WHERE id=?',[producer.account_id]))[0][0].current_status,'ACTIVE');});
 await t.test('zero remaining wallet balance cannot hide an unresolved original recharge refund case during closure',async()=>{
  const u=await S.registerActor('pending-recharge-refund-closure'),C=require('../src/modules/wallet/context');
  // Isolated unresolved-case fixture: no balance and no paid refund is fabricated.
  const pending=await db.withTransaction(tx=>C.insert(tx,{id:u.account_id},'RECHARGE_REFUND',u.personal_party_id,null,'IN_REVIEW',{requested_minor:100,amount_minor:0,reason:'synthetic funding/eligibility still under review'}));
  const r=await req(u,'CLOSE_ACCOUNT',['ALL']);let e=await propose(u,r,'ACCOUNT_CLOSURE',u.account_id);e=await approve(reviewer,e);
  await bad(apply(u,e),'WALLET_SETTLEMENT_REVIEW_REQUIRED');assert.equal((await db.execute('SELECT current_status FROM identity_accounts WHERE id=?',[u.account_id]))[0][0].current_status,'ACTIVE');
  await db.withTransaction(tx=>C.save(tx,{id:reviewer.account_id},pending,'REJECTED',{...pending.data,review:{reason:'synthetic independently resolved case'}},'SYNTHETIC_CASE_RESOLVED'));
  assert.equal((await apply(u,e)).result.effect,'ACCOUNT_ACCESS_CLOSED');
 });
 await t.test('account closure revokes old sessions and personal identity while retaining request evidence',async()=>{const u=await S.registerActor('closure');await repo.savePreferences(u.ctx,{preferences:{personalization:false,marketing:false,rest_reminder_minutes:15},expected_version:0,operation_key:key()});await repo.usagePulse(u.ctx);assert.equal((await db.execute('SELECT * FROM privacy_usage_state WHERE account_id=?',[u.account_id]))[0].length,1);const r=await req(u,'CLOSE_ACCOUNT',['ALL']);let e=await propose(u,r,'ACCOUNT_CLOSURE',u.account_id);e=await approve(reviewer,e);const done=await apply(u,e);assert.equal(done.result.data_erasure,'NOT_CONFIRMED');assert.equal((await db.execute('SELECT * FROM privacy_usage_state WHERE account_id=?',[u.account_id]))[0].length,0);assert.equal((await db.execute('SELECT current_status FROM identity_accounts WHERE id=?',[u.account_id]))[0][0].current_status,'CLOSED');assert.equal((await db.execute('SELECT revoked FROM auth_sessions WHERE account_id=?',[u.account_id]))[0][0].revoked,1);await bad(repo.read(u.ctx,{request_id:r.id}),'ACCOUNT_NOT_ACTIVE');assert.equal((await repo.read(producer.ctx,{request_id:r.id,operations:true})).account_id,u.account_id);});
 await t.test('lost closure response keeps sessions closed and operators can reconcile the single executed request',async()=>{
  const u=await S.registerActor('lost-closure-response'),r=await req(u,'CLOSE_ACCOUNT',['ALL']);let e=await propose(u,r,'ACCOUNT_CLOSURE',u.account_id);e=await approve(reviewer,e);
  const requestKey=key(),route='/api/v1/privacy/requests/'+r.id+'/executions/'+e.id+'/execute';let dropped=false;
  const app=require('../src/http/account-api').createAccountApi({db,secret:S.secret,supplyStorageFactory:storageFactory});
  const server=require('node:http').createServer((request,response)=>{
   if(request.method==='POST'&&request.url===route&&!dropped){response.end=function(){dropped=true;response.destroy();return this;};}
   app(request,response);
  }).listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  const base='http://127.0.0.1:'+server.address().port,headers={Authorization:'Bearer '+u.token,'Content-Type':'application/json','Idempotency-Key':requestKey,'If-Match':'"'+e.object_version+'"'};
  try{
   await assert.rejects(async()=>{const res=await fetch(base+route,{method:'POST',headers,body:JSON.stringify({confirmed:true})});await res.json();});assert.equal(dropped,true);
   for(const [method,url,body] of [['GET','/api/v1/me'],['GET','/api/v1/privacy/requests/'+r.id],['POST',route,{confirmed:true}]]){const res=await fetch(base+url,{method,headers,...body?{body:JSON.stringify(body)}:{}});assert.equal(res.status,401);}
   const read=await fetch(base+'/api/v1/privacy/operations/requests/'+r.id+'/executions',{headers:{Authorization:'Bearer '+producer.token}});assert.equal(read.status,200);const values=(await read.json()).data.items;assert.equal(values.length,1);assert.equal(values[0].current_status,'EXECUTED');assert.equal(values[0].result.effect,'ACCOUNT_ACCESS_CLOSED');assert.equal(values[0].result.data_erasure,'NOT_CONFIRMED');assert.equal(values[0].result.support_reference,r.id);
   const stranger=await fetch(base+'/api/v1/privacy/operations/requests/'+r.id+'/executions',{headers:{Authorization:'Bearer '+outsider.token}});assert.equal(stranger.status,403);
   const [[row]]=await db.execute('SELECT COUNT(*) n FROM privacy_commands WHERE id=?',[digest([u.account_id,'EXECUTION_APPLY',requestKey])]);assert.equal(row.n,'1');assert.equal((await db.execute('SELECT current_status FROM identity_accounts WHERE id=?',[u.account_id]))[0][0].current_status,'CLOSED');
  }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
 });
 await t.test('new closure clock requires verified identity and actual execution before completion',async()=>{
  const previous=process.env.PRIVACY_CLOSURE_POLICY;process.env.PRIVACY_CLOSURE_POLICY='CONTRACT_20261029';
  try{
   const u=await S.registerActor('verified-closure'),proof=await S.upload(u,'REVIEW_EVIDENCE'),responseProof=await S.upload(producer,'REVIEW_EVIDENCE');
   let r=await req(u,'CLOSE_ACCOUNT',['ALL']);
   await bad(propose(u,r,'ACCOUNT_CLOSURE',u.account_id),'CLOSURE_VERIFICATION_REQUIRED');
   const clockProposal=(kind,v)=>repo.proposeClosureClock(producer.ctx,{request_id:r.id,expected_version:v,kind,reason:'Synthetic verified closure evidence',evidence_asset_ids:[proof.id],due_on:null,operation_key:key()});
   const clockReview=c=>repo.reviewClosureClock(reviewer.ctx,{request_id:r.id,expected_version:c.object_version,decision:'APPROVE',reason:'Synthetic independent closure verification',operation_key:key()});
   let clock=await clockProposal('VERIFY',r.object_version);clock=await clockReview(clock);assert.equal(clock.status,'TRACKING');assert.ok(clock.verified_at);
   await bad(clockProposal('COMPLETE',clock.object_version),'ACCOUNT_CLOSURE_NOT_EXECUTED');
   r=await repo.read(u.ctx,{request_id:r.id});let e=await propose(u,r,'ACCOUNT_CLOSURE',u.account_id);e=await approve(reviewer,e);await apply(u,e);
   r=await repo.read(producer.ctx,{request_id:r.id,operations:true});
   await bad(clockProposal('COMPLETE',r.object_version),'PRIVACY_FOLLOW_UP_PENDING');
   r=await repo.propose(producer.ctx,{request_id:r.id,expected_version:r.object_version,result:{response:'Synthetic account access closed; no remaining erasure obligations in this isolated fixture',outcome:'RETENTION_EXPLAINED',evidence_asset_ids:[responseProof.id],retentions:[],remaining_actions:[]},operation_key:key()});
   r=await repo.review(reviewer.ctx,{request_id:r.id,expected_version:r.object_version,decision:'APPROVED',reason:'Synthetic completed actions verified',proposal_sha256:r.proposal_sha256,evidence_verified:true,third_party_data_redacted:true,remaining_actions_checked:true,operation_key:key()});
   clock=await clockProposal('COMPLETE',r.object_version);clock=await clockReview(clock);assert.equal(clock.status,'COMPLETED');assert.ok(clock.completed_at);
   assert.equal((await repo.closureClock(producer.ctx,{request_id:r.id,operations:true})).status,'COMPLETED');
   await bad(repo.read(u.ctx,{request_id:r.id}),'ACCOUNT_NOT_ACTIVE');
  }finally{if(previous===undefined)delete process.env.PRIVACY_CLOSURE_POLICY;else process.env.PRIVACY_CLOSURE_POLICY=previous;}
 });
 await t.test('stock buyer must accept delivery and resolve aftercare; merchant obligations are never inferred complete',async()=>{
  const K=await require('./helpers/stock-seed.cjs').seedStock(db,{approvedSelfSaleEnv:env}),listing=await K.listing(),order=await K.checkout(listing);
  const unresolved=party=>db.withTransaction(tx=>require('../src/modules/privacy/closure').hasTradeObligations(tx,party));
  assert.equal(await unresolved(K.buyer.personal_party_id),true);await K.payment(order);assert.equal(await unresolved(K.buyer.personal_party_id),true);
  const i={order_id:order.id,party_id:K.buyer.personal_party_id};const f=await K.stock.content(K.buyer.ctx,i);assert.ok((await K.storageFactory().getBuffer(f.object_key)).length);await K.stock.observed(K.buyer.ctx,i);
  let p=await K.stock.purchased(K.buyer.ctx,i);p=await K.stock.accept(K.buyer.ctx,{...i,expected_version:p.object_version,operation_key:key()});assert.equal(await unresolved(K.buyer.personal_party_id),false);assert.equal(await unresolved(K.seller.personal_party_id),true);
  await K.stock.openCase(K.buyer.ctx,{...i,expected_version:p.object_version,kind:'RIGHTS_DISPUTE',reason:'Synthetic aftercare pending',operation_key:key()});assert.equal(await unresolved(K.buyer.personal_party_id),true);
 });
 await t.test('HTTP exposes the same scoped proposal, review, execution and export flow',async()=>{
 const server=require('../src/http/account-api').createAccountApi({db,secret:S.secret,supplyStorageFactory:storageFactory}).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const cases=[],base='http://127.0.0.1:'+server.address().port;
 async function call(method,path,who,body,schema,v){const res=await fetch(base+path,{method,headers:{Authorization:'Bearer '+who.token,...body?{'Content-Type':'application/json','Idempotency-Key':key()}: {},...v?{'If-Match':'"'+v+'"'}:{}},...body?{body:JSON.stringify(body)}:{}});const value=await res.json();cases.push({method,path,schema:res.status===200?schema:'ErrorResponse',value});assert.equal(res.status,200,JSON.stringify(value));return value.data;}
 try{const r=await req(buyer,'CORRECT',['PROFILE']);let e=await call('POST','/api/v1/privacy/requests/'+r.id+'/executions',buyer,{action:'PROFILE_CORRECTION',target_id:buyer.account_id,policy_rule_id:pol,details:{reason:'Synthetic HTTP',display_name:'HTTP corrected'}},'PrivacyExecutionResponse',r.object_version);
 await call('GET','/api/v1/privacy/requests/'+r.id+'/executions',buyer,null,'PrivacyExecutionListResponse');await call('GET','/api/v1/privacy/operations/requests/'+r.id+'/executions',producer,null,'PrivacyExecutionListResponse');
 e=await call('POST','/api/v1/privacy/operations/requests/'+r.id+'/executions/'+e.id+'/review',reviewer,{decision:'APPROVE',reason:'Synthetic independent HTTP',proposal_sha256:e.proposal_sha256,scope_verified:true,retention_verified:true},'PrivacyExecutionResponse',e.object_version);
 await call('POST','/api/v1/privacy/requests/'+r.id+'/executions/'+e.id+'/execute',buyer,{confirmed:true},'PrivacyExecutionResponse',e.object_version);
 const deletion=await req(buyer,'DELETE',['ARTIST_MATERIALS']);await call('GET','/api/v1/privacy/requests/'+deletion.id+'/file-options?kind=FILE',buyer,null,'PrivacyFileOptionsResponse');await call('GET','/api/v1/privacy/requests/'+deletion.id+'/file-options?kind=POLICY',buyer,null,'PrivacyFileOptionsResponse');
 const previewFile=await S.upload(buyer,'AVATAR_MATERIAL'),previewPath='/api/v1/privacy/requests/'+deletion.id+'/files/'+previewFile.id+'/content';const preview=await fetch(base+previewPath,{headers:{Authorization:'Bearer '+buyer.token}});assert.equal(preview.status,200);assert.equal(preview.headers.get('cache-control'),'no-store');assert.equal(require('node:crypto').createHash('sha256').update(Buffer.from(await preview.arrayBuffer())).digest('hex'),previewFile.content_sha256);const denied=await fetch(base+previewPath,{headers:{Authorization:'Bearer '+outsider.token}});assert.equal(denied.status,404);
 const copy=await req(buyer,'COPY',['PROFILE']);await call('GET','/api/v1/privacy/requests/'+copy.id+'/data?category=PROFILE',buyer,null,'PrivacyDataExportResponse');
 const expanded=await req(buyer,'COPY',['ALL']);for(const category of ['PRIVATE_STORY','TRANSACTIONS','CONTENT'])await call('GET','/api/v1/privacy/requests/'+expanded.id+'/data?category='+category,buyer,null,'PrivacyDataExportResponse');
 const complaint=await req(outsider,'COMPLAINT',['CONTENT']),file=await S.upload(buyer,'AVATAR_MATERIAL');let hold=await call('POST','/api/v1/privacy/operations/requests/'+complaint.id+'/executions',producer,{action:'RESTRICT_CONTENT',target_id:file.id,policy_rule_id:pol,details:{reason:'Synthetic HTTP complaint',target_kind:'ASSET'}},'PrivacyExecutionResponse',complaint.object_version);hold=await approve(reviewer,hold);await call('POST','/api/v1/privacy/operations/requests/'+complaint.id+'/executions/'+hold.id+'/execute',producer,{confirmed:true},'PrivacyExecutionResponse',hold.object_version);
 const path=require('node:path');await fs.mkdir(path.resolve(__dirname,'../../../..','.local'),{recursive:true});for(const c of cases)c.path=c.path.split('?')[0];await fs.writeFile(path.resolve(__dirname,'../../../..','.local/seven-privacy-http.json'),JSON.stringify({synthetic_only:true,cases},null,2));
 }finally{await new Promise(r=>server.close(r));}
 });
 await t.test('restoring an actual older backup requires replaying latest erasure register before access',async()=>{
 const recovery=require('../src/operations/privacy-recovery'),guard=require('../src/infrastructure/database/recovery-guard'),B=require('../src/operations/backup');const captured=await recovery.capture(db,{source_ref:'synthetic:current'});const restoredName=`jx_test_${process.pid}_${randomBytes(6).toString('hex')}`;let restored;
 try{await control.query('CREATE DATABASE '+mysql.escapeId(restoredName)+' CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin');restored=await openDatabase({...env,MYSQL_DATABASE:restoredName});const result=await B.restore(restored,oldBackup.payload,{expected_sha256:oldBackup.manifest.payload_sha256});assert.equal(result.runtime_status,'QUARANTINED');assert.equal((await restored.execute('SELECT current_status FROM supply_assets WHERE id=?',[material.id]))[0][0].current_status,'READY');
 await assert.rejects(recovery.replay(restored,captured.data,{expected_sha256:'0'.repeat(64),reviewer_ref:'synthetic:reviewer',latest_register_confirmed:true}));const applied=await recovery.replay(restored,captured.data,{expected_sha256:captured.sha256,reviewer_ref:'synthetic:reviewer',latest_register_confirmed:true});assert.equal(applied.files_suppressed,1);assert.equal(applied.runtime_status,'QUARANTINED');assert.equal(await guard.recoveryAllowed(restored),false);assert.equal((await restored.execute('SELECT current_status FROM supply_assets WHERE id=?',[material.id]))[0][0].current_status,'ERASURE_PENDING');
 await restored.execute("UPDATE platform_schema_metadata SET schema_value='RELEASED' WHERE schema_key='recovery_status'");assert.equal(await guard.recoveryAllowed(restored),true);await restored.execute("DELETE FROM platform_schema_metadata WHERE schema_key='privacy_erasure_status'");assert.equal(await guard.recoveryAllowed(restored),false);assert.deepEqual((await recovery.capture(restored,{source_ref:'synthetic:again'})).data.files,captured.data.files);
 }finally{if(restored)await restored.close();await control.query('DROP DATABASE IF EXISTS '+mysql.escapeId(restoredName));}
 });
 }finally{if(db)await db.close();await control.query('DROP DATABASE IF EXISTS '+mysql.escapeId(name));await control.end();}
});
