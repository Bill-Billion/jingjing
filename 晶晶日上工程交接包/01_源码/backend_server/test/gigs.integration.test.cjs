 'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {randomUUID:key,randomBytes,createHash}=require('node:crypto'),mysql=require('mysql2/promise');
const {openDatabase}=require('../src/infrastructure/database'),{migrate}=require('../src/infrastructure/database/migrator');
const {createPartyRepository}=require('../src/modules/party/repository'),{createAuthRepository}=require('../src/modules/auth/repository');
const {maintainOperatorGrant}=require('../src/modules/governance/operator-access'),{createAccountApi}=require('../src/http/account-api');
const {createTradeRepository}=require('../src/modules/trade/repository'),{createRuleContent}=require('../src/modules/governance/content');
const {createSupplyRepository}=require('../src/modules/works/repository'),{createSupplyAssets}=require('../src/modules/works/assets');
for(const modern of [false,true])test('gigs '+(modern?'20261029 supply-share':'historical platform-share')+' isolated MySQL and real HTTP cooperation, commissions and rankings',{skip:!process.env.JX_MYSQL_TEST_ENV_FILE},async t=>{
 const env=JSON.parse(await fs.readFile(process.env.JX_MYSQL_TEST_ENV_FILE,'utf8'));assert.equal(env.NODE_ENV,'test');assert.equal(env.MYSQL_HOST,'127.0.0.1');assert.equal(env.MYSQL_DATABASE,'jx_dev');
 const name=`jx_test_${process.pid}_${randomBytes(6).toString('hex')}`,control=await mysql.createConnection({host:env.MYSQL_HOST,port:Number(env.MYSQL_PORT),user:env.MYSQL_USER,password:env.MYSQL_PASSWORD,database:env.MYSQL_DATABASE});let db,server;
 try{
 await control.query('CREATE DATABASE '+mysql.escapeId(name)+' CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin');db=await openDatabase({...env,MYSQL_DATABASE:name});const priorHistory=await require('./helpers/v3-history.cjs').beginHistory(db,env,async()=>{const migrationDirectory=path.resolve(__dirname,'../migrations/mysql-runtime'),baseDirectory=await fs.mkdtemp(path.resolve(__dirname,'../../../..','.local/gigs-upgrade-'));try{for(const file of await fs.readdir(migrationDirectory))if(file.endsWith('.sql')&&file.slice(0,4)<='0049')await fs.copyFile(path.join(migrationDirectory,file),path.join(baseDirectory,file));await migrate(db,{directory:baseDirectory});}finally{await fs.rm(baseDirectory,{recursive:true});}});t.after(()=>priorHistory.stopApis());
 const principals=new Map(),resolvePrincipal=async ctx=>principals.get(ctx),parties=createPartyRepository(db,{resolvePrincipal}),secret=randomBytes(32).toString('base64'),auth=createAuthRepository(db,{secret}),trade=priorHistory.writer('trade/repository','createTradeRepository',{resolvePrincipal,marketplaceContractPolicy:modern?'CONTRACT_20261029':'LEGACY_COMPATIBLE'}),supply=createSupplyRepository(db,{resolvePrincipal});
 const people=[];for(const label of ['supplier','buyer','mcn','reviewer','rule-author','outsider']){const ctx={};principals.set(ctx,{subject_ref:'synthetic:'+key()});const p={ctx,...await parties.registerAccount(ctx,{display_name:label}),token:randomBytes(32).toString('base64url')};people.push(p);await db.execute('INSERT INTO auth_sessions(token_hash,account_id,expires_ms) VALUES (?,?,ROUND(UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))*1000)+3600000)',[auth.secure.digest('token',p.token),p.account_id]);}
 const [seller,buyer,mcn,reviewer,author,outsider]=people;for(const p of [reviewer,author,seller,mcn])for(const action of ['GIG_REVIEW','TRADE_REVIEW','TRADE_REFUND','SUPPLY_REVIEW_CONSENT'])await maintainOperatorGrant(db,{account_id:p.account_id,action,enabled:true,expires_at:null,expected_version:0,authority_ref:'synthetic:test',reason:'isolated test'});
 await require('./helpers/trusted-identity.cjs').seedAdultIdentity(db,resolvePrincipal,buyer); // Normal buyer fixture only; no paid halo.
 const sellerPerson=await require('./helpers/trusted-identity.cjs').seedAdultIdentity(db,resolvePrincipal,seller); // Explicit normal merchant publication prerequisite.
 await db.execute("INSERT INTO party_capabilities(party_id,code,current_status) VALUES (?,'MCN','ACTIVE')",[mcn.personal_party_id]);
 let duringStorageRead=null;
 const files=new Map(),storageFactory=()=>({async put({key,body}){files.set(key,Buffer.from(body));return {key,size:body.length,sha256:createHash('sha256').update(body).digest('hex')};},async getBuffer(key){if(duringStorageRead){const hook=duringStorageRead;duringStorageRead=null;await hook();}return files.get(key);}}),assets=createSupplyAssets({db,repository:supply,storageFactory});
 const upload=async(p,purpose)=>{const input={party_id:p.personal_party_id,purpose,media_type:'text/plain',body:Buffer.from('synthetic '+purpose+key()),operation_key:key()};
  const person=purpose==='AVATAR_MATERIAL'&&(await db.execute('SELECT id FROM artist_people WHERE owner_party_id=?',[p.personal_party_id]))[0][0];
  if(person)return createSupplyAssets({db,repository:require('../src/modules/artists/assets').createArtistAssetsRepository(db,{resolvePrincipal}),storageFactory}).upload(p.ctx,{...input,person_id:person.id});
  return assets.upload(p.ctx,input);
 };
 const evidence=await upload(seller,'RIGHTS_EVIDENCE'),buyerEvidence=await upload(buyer,'RIGHTS_EVIDENCE'),mcnEvidence=await upload(mcn,'RIGHTS_EVIDENCE'),material=await upload(seller,'AVATAR_MATERIAL'),consentEvidence=await upload(seller,'CONSENT_EVIDENCE');
 const avatar=await require('./helpers/historical-avatar.cjs').seedHistoricalAvatar(db,seller,{party_id:seller.personal_party_id,display_name:'synthetic',material_asset_ids:[material.id],operation_key:key()});
 async function consentFor(purposes){let r=await supply.createConsent(seller.ctx,{consent:{avatar_id:avatar.id,subject_party_id:seller.personal_party_id,features:['FACE'],purposes,territories:['CN'],valid_from:'2020-01-01T00:00:00.000Z',valid_until:'2099-01-01T00:00:00.000Z',terms:'synthetic only',evidence_asset_ids:[consentEvidence.id]},operation_key:key()});return supply.reviewConsent(reviewer.ctx,{record_id:r.id,expected_version:r.object_version,decision:'APPROVED',reason:'synthetic',operation_key:key()});}
 const consent=await consentFor(['COMMERCIAL']),privateConsent=await consentFor(['PRIVATE']);
 const ruleId=key(),content=createRuleContent({id:ruleId,rule_key:'gigs.test',version:'1',terms:{synthetic:'not commercial approval',...(modern?{marketplace_finance:{model:'V5_TWO_LAYER',product_type:'COMMERCIAL',fee_base:'NET_PAID',platform_party_id:author.personal_party_id,platform_bps:2200,referral_bps:0,rounding:'HALF_UP_PLATFORM_REMAINDER'}}:{})}});await db.execute('INSERT INTO governance_rules(id,rule_key,version_label,content_json,effective_at,created_by,current_status) VALUES (?,?,?,?,?,?,?)',[ruleId,'gigs.test','1',JSON.stringify(content),'2020-01-01 00:00:00',author.account_id,'EFFECTIVE']);
 const reviewTrade=r=>trade.review(reviewer.ctx,{record_id:r.id,expected_version:r.object_version,decision:'APPROVED',reason:'synthetic',operation_key:key()});
 const spec=await reviewTrade(await trade.createSpec(seller.ctx,{party_id:seller.personal_party_id,previous_spec_id:null,title:'Synthetic commercial delivery',provider_party_id:seller.personal_party_id,...(modern?{product_profile:{version:'V5',type:'COMMERCIAL'}}:{}),line_kind:'OTHER',unit_minor:10001,currency:'CNY',specification:{version:'1',service_tier:'test',sample_seconds:0,final_seconds:0,revision_limit:1,deliverables:['synthetic commercial material'],terms:'synthetic terms'},operation_key:key()}));
 // Retired issuance is allowed only in this predecessor database.
  const legacyServer=await priorHistory.openApi({secret,supplyStorageFactory:storageFactory,supplyEnv:{MARKETPLACE_CONTRACT_POLICY:modern?'CONTRACT_20261029':'LEGACY_COMPATIBLE'}});
  const oldOrigin='http://127.0.0.1:'+legacyServer.address().port;
  server=createAccountApi({db,secret,supplyStorageFactory:storageFactory,supplyEnv:{MARKETPLACE_CONTRACT_POLICY:modern?'CONTRACT_20261029':'LEGACY_COMPATIBLE'}}).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const host='http://127.0.0.1:'+server.address().port,fixtures=[];
 async function api(method,url,p=seller,body,party=p?.personal_party_id,headers={}){const r=await fetch((url==='/commissions'?oldOrigin:host)+'/api/v1/gigs'+url,{method,headers:{...(p?{Authorization:'Bearer '+p.token}:{}),...(party?{'X-Acting-Party':party}:{}),...(method==='POST'?{'Content-Type':'application/json','Idempotency-Key':key()}:{}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});const out={status:r.status,body:(r.headers.get('content-type')||'').includes('application/json')?await r.json():Buffer.from(await r.arrayBuffer())};if(url.includes('/conversation/')&&!Buffer.isBuffer(out.body))fixtures.push({method,path:'/api/v1/gigs'+url.split('?')[0],schema:out.status===200?'CommercialConversationResponse':'ErrorResponse',value:out.body});return out;}
 const take=(r,schema='GigRecordResponse')=>{assert.equal(r.status,200,JSON.stringify(r.body));fixtures.push({schema,value:r.body});return r.body.data;};
 const checks={identity_verified:true,authority_verified:true,materials_reviewed:true,content_reviewed:true,marking_reviewed:true};
 const review=(r,p=reviewer)=>api('POST','/records/'+r.id+'/reviews',p,{decision:'APPROVED',reason:'synthetic independent review',checks:r.kind==='RULE'?null:checks},null,{'If-Match':'"'+r.object_version+'"'}).then(take);
 const ruleInput={version:'test1',categories:[{code:'TEST',allowed:true,required_proofs:['AUTHORITY']},{code:'BANNED_TEST',allowed:false,required_proofs:[]}],ranking:{window_days:7,newcomer_days:30,minimum_orders:1,order_weight:10,net_minor_weight:0,newcomer_bonus:2},terms:'synthetic only, not production policy'};
 let rule,relation,gig,offer,order,payment,commission;
 await t.test('no login, no operator and no self-review',async()=>{assert.equal((await api('GET','/catalogue',null)).status,401);assert.equal((await api('POST','/rules',buyer,{rule:ruleInput},null)).status,403);rule=take(await api('POST','/rules',author,{rule:ruleInput},null));assert.equal((await api('POST','/records/'+rule.id+'/reviews',author,{decision:'APPROVED',reason:'self',checks:null},null,{'If-Match':'"1"'})).status,403);rule=await review(rule);});
 const relationInput={artist_party_id:seller.personal_party_id,scope:'COMMERCIAL',valid_from:'2020-01-01T00:00:00.000Z',valid_until:'2099-01-01T00:00:00.000Z',exclusive:true,terms:'synthetic direct-only agreement',commission:modern?{platform_bps:2200,mcn_bps:0}:{platform_bps:2000,mcn_bps:500},...(modern?{v5_terms:{version:'V5',supply_share_bps:2000}}:{}),evidence_asset_ids:[mcnEvidence.id]};
 await t.test('MCN cannot silently add artist; artist acceptance is required',async()=>{relation=take(await api('POST','/relations',mcn,relationInput));assert.equal(relation.current_status,'INVITED');assert.equal((await api('POST','/relations/'+relation.id+'/decision',mcn,{decision:'ACCEPT',reason:'self'},mcn.personal_party_id,{'If-Match':'"1"'})).status,409);relation=take(await api('POST','/relations/'+relation.id+'/decision',seller,{decision:'ACCEPT',reason:'agree'},seller.personal_party_id,{'If-Match':'"1"'}));assert.equal(relation.current_status,'ACTIVE');});
 await t.test('overlapping exclusive relation rejected and outsiders cannot read',async()=>{const other=take(await api('POST','/relations',mcn,relationInput));assert.equal((await api('POST','/relations/'+other.id+'/decision',seller,{decision:'ACCEPT',reason:'duplicate'},seller.personal_party_id,{'If-Match':'"1"'})).status,409);assert.equal((await api('GET','/records/'+relation.id,outsider)).status,404);});
 await t.test('relation display names require participant ownership and never alter saved terms',async()=>{
  const path='/relations/'+relation.id+'/parties';
  const before=take(await api('GET','/records/'+relation.id,seller));
  for(const person of [seller,mcn]){
   const names=take(await api('GET',path,person),'GigRelationPartiesResponse');
   assert.equal(names.record_id,relation.id);assert.equal(names.source,'CURRENT_DISPLAY_NAME');
   assert.deepEqual(names.parties,[{party_id:mcn.personal_party_id,display_name:'mcn'},{party_id:seller.personal_party_id,display_name:'supplier'}]);
  }
  assert.equal((await api('GET',path,null)).status,401);
  assert.equal((await api('GET',path,seller,undefined,null)).status,400);
  assert.equal((await api('GET',path,outsider)).status,404);
  assert.equal((await api('GET',path,reviewer,undefined,null)).status,400);
  assert.equal((await api('GET','/relations/'+rule.id+'/parties',seller)).status,404);
  await db.execute("UPDATE party_memberships SET current_status='REVOKED' WHERE party_id=? AND account_id=?",[seller.personal_party_id,seller.account_id]);
  try{assert.equal((await api('GET',path,seller)).status,403);}finally{await db.execute("UPDATE party_memberships SET current_status='ACTIVE' WHERE party_id=? AND account_id=?",[seller.personal_party_id,seller.account_id]);}
  await db.execute('UPDATE parties SET display_name=? WHERE id=?',['new display <script>literal</script>',mcn.personal_party_id]);
  assert.equal(take(await api('GET',path,seller),'GigRelationPartiesResponse').parties[0].display_name,'new display <script>literal</script>');
  assert.deepEqual(take(await api('GET','/records/'+relation.id,seller)),before);
 });
 assert.equal(take(await api('GET','/catalogue',buyer),'GigCatalogueResponse').marketplace_contract_policy,modern?'CONTRACT_20261029':'LEGACY_COMPATIBLE');
 const gigInput={title:'Synthetic brand task',brief:'Explicit commercial use',category:'TEST',scope:{purpose:'COMMERCIAL',territory:'CN',valid_until:'2098-01-01T00:00:00.000Z'},proofs:[{code:'AUTHORITY',asset_id:buyerEvidence.id}]};
 await t.test('missing proofs, forbidden category and unreviewed publication blocked',async()=>{assert.equal((await api('POST','/requests',buyer,{...gigInput,rule_id:rule.id,proofs:[]})).status,409);assert.equal((await api('POST','/requests',buyer,{...gigInput,rule_id:rule.id,category:'BANNED_TEST'})).status,409);gig=take(await api('POST','/requests',buyer,{...gigInput,rule_id:rule.id}));assert.equal(take(await api('GET','/catalogue',buyer),'GigCatalogueResponse').items.length,0);gig=await review(gig);assert.equal(take(await api('GET','/catalogue',buyer),'GigCatalogueResponse').items.length,1);});
 const offerInput=()=>({gig_id:gig.id,spec_id:spec.id,avatar_id:avatar.id,consent_id:consent.id,relation_id:relation.id,commission:relationInput.commission,terms:modern?'synthetic 22% platform; MCN receives 20% of supply income':'synthetic receipt-based commission, MCN funded from platform',ranking_opt_in:true,evidence_asset_ids:[evidence.id]});
 await t.test('private-only consent does not authorize commercial offer',async()=>{assert.equal((await api('POST','/offers',seller,{...offerInput(),consent_id:privateConsent.id})).status,409);offer=take(await api('POST','/offers',seller,offerInput()));assert.equal((await api('POST','/records/'+offer.id+'/reviews',seller,{decision:'APPROVED',reason:'self',checks},null,{'If-Match':'"1"'})).status,403);assert.equal((await api('POST','/records/'+offer.id+'/reviews',mcn,{decision:'APPROVED',reason:'beneficiary self review',checks},null,{'If-Match':'"1"'})).status,403);offer=await review(offer);});
 await t.test('buyer accepts exact reviewed version and concurrent acceptance cannot overwrite',async()=>{const body={offer_sha256:offer.content_sha256},headers={'If-Match':'"'+offer.object_version+'"'};const replies=await Promise.all([api('POST','/offers/'+offer.id+'/acceptance',buyer,body,buyer.personal_party_id,headers),api('POST','/offers/'+offer.id+'/acceptance',buyer,body,buyer.personal_party_id,headers)]);assert.deepEqual(replies.map(x=>x.status).sort(),[200,412]);offer=take(replies.find(x=>x.status===200));});
 async function httpQuote({party_id,operation_key,...body}){const response=await fetch(oldOrigin+'/api/v1/trade/quotes',{method:'POST',headers:{Authorization:'Bearer '+seller.token,'X-Acting-Party':party_id,'Idempotency-Key':operation_key,'Content-Type':'application/json'},body:JSON.stringify(body)});return take({status:response.status,body:await response.json()},'TradeRecordResponse');}
 const quoteInput=o=>({party_id:seller.personal_party_id,buyer_party_id:buyer.personal_party_id,lines:[{line_id:'commercial',spec_id:spec.id,quantity:1}],installments:[{key:'full',trigger:'ORDER_ACCEPTED',allocations:[{line_id:'commercial',amount_minor:10001}],apple_product_id:null}],channel:'ALIPAY',transaction_model:'DIRECT_SUPPLIER',rule_id:ruleId,expires_at:'2098-01-01T00:00:00.000Z',payment_window_minutes:30,license_reservation_id:null,commercial_offer_id:o.id,operation_key:key()});
 async function quoteFor(o){return reviewTrade(await httpQuote(quoteInput(o)));}
 await t.test('new-rule switch blocks old pending quotes while old orders retain their contract',async()=>{
  if(modern)return;
  const q=await quoteFor(offer),strict=priorHistory.writer('trade/repository','createTradeRepository',{resolvePrincipal,marketplaceContractPolicy:'CONTRACT_20261029'});
  await assert.rejects(strict.accept(buyer.ctx,{record_id:q.id,party_id:buyer.personal_party_id,expected_version:q.object_version,quote_sha256:q.content_sha256,operation_key:key()}),{code:'COMMERCIAL_CONTRACT_OFFER_REQUIRED'});
  assert.equal((await trade.read(buyer.ctx,{record_id:q.id,party_id:buyer.personal_party_id})).current_status,'APPROVED');
 });
 if(modern)await t.test('wrong product or rate cannot create a quote or silently fall back to old commissions',async()=>{
  for(const cfg of [{platform_bps:1800},{product_type:'STOCK_VIDEO'},null]){
   const k=key(),content=createRuleContent({id:k,rule_key:'negative.'+k,version:'1',terms:cfg?{marketplace_finance:{model:'V5_TWO_LAYER',product_type:'COMMERCIAL',fee_base:'NET_PAID',platform_party_id:author.personal_party_id,platform_bps:2200,referral_bps:0,rounding:'HALF_UP_PLATFORM_REMAINDER',...cfg}}:{missing:true}});
   await db.execute('INSERT INTO governance_rules(id,rule_key,version_label,content_json,effective_at,created_by,current_status) VALUES (?,?,?,?,?,?,?)',[k,content.rule_key,'1',JSON.stringify(content),'2020-01-01 00:00:00',author.account_id,'EFFECTIVE']);
   const [[before]]=await db.execute('SELECT COUNT(*) n FROM trade_records');
   await assert.rejects(trade.quote(seller.ctx,{...quoteInput(offer),rule_id:k}),{code:cfg?'MARKETPLACE_CONTRACT_RATE_MISMATCH':'MARKETPLACE_CONTRACT_RULE_REQUIRED'});
   assert.equal((await db.execute('SELECT COUNT(*) n FROM trade_records'))[0][0].n,before.n);
  }
  await assert.rejects(trade.quote(seller.ctx,{...quoteInput(offer),commercial_offer_id:null}),{code:'COMMERCIAL_SOURCE_REQUIRED'});
 });
 if(modern)await t.test('new offer rejects old rates and legacy MCN share wording before buyer commits',async()=>{
  const bad=await api('POST','/offers',seller,{...offerInput(),commission:{platform_bps:1800,mcn_bps:0}});
  assert.equal(bad.body.error.code,'COMMERCIAL_CONTRACT_RATE_MISMATCH');
  assert.deepEqual(offer.data.marketplace_terms,{version:'CONTRACT_20261029',platform_bps:2200,mcn_supply_bps:2000});
 });
 await t.test('commercial commitments are included before quote and sealed in order',async()=>{const q=await quoteFor(offer);assert.equal(q.data.commercial.offer_id,offer.id);order=await trade.accept(buyer.ctx,{record_id:q.id,party_id:buyer.personal_party_id,expected_version:q.object_version,quote_sha256:q.content_sha256,operation_key:key()});assert.deepEqual(order.data.quote.commercial.commission,relationInput.commission);const q2=await quoteFor(offer);await assert.rejects(trade.accept(buyer.ctx,{record_id:q2.id,party_id:buyer.personal_party_id,expected_version:q2.object_version,quote_sha256:q2.content_sha256,operation_key:key()}),e=>e.code==='COMMERCIAL_ORDER_EXISTS');});
 const config={provider:'ALIPAY',environment:'PRODUCTION',app_id:'synthetic.app',merchant_id:'synthetic.merchant',merchant_party_id:seller.personal_party_id,config_revision:'synthetic'};
 await t.test('no verified receipt means zero commission; verified receipt creates conserved accrual',async()=>{commission=take(await api('POST','/commissions',seller,{order_id:order.id}));assert.equal(commission.data.amounts.net_minor,0);payment=await trade.preparePayment(buyer.ctx,{party_id:buyer.personal_party_id,order_id:order.id,installment_key:'full',operation_key:key()},config);await trade.applyPayment({...config,payment_id:payment.id,currency:'CNY',amount_minor:10001,transaction_id:'synthetic.'+payment.id,status:'SUCCEEDED',product_id:null,app_account_token:null});await db.execute("UPDATE trade_journal SET created_at=CURRENT_TIMESTAMP(3)-INTERVAL 1 DAY WHERE order_id=?",[order.id]);commission=take(await api('POST','/commissions',mcn,{order_id:order.id}));assert.deepEqual(commission.data.amounts,modern?{net_minor:10001,supplier_minor:6241,platform_minor:2200,mcn_minor:1560}:{net_minor:10001,supplier_minor:8001,platform_minor:1500,mcn_minor:500});assert.equal(commission.data.paid_out_minor,0);});
 await t.test('restricted commercial attachments stay blocked across concurrent restrictions and storage-read races',async()=>{
  const privacy=await require('./helpers/gig-privacy-restriction.cjs')({db,resolvePrincipal,author,reviewer,applicant:outsider});
  const root='/orders/'+order.id+'/conversation',file=await upload(seller,'WORK_CONTENT');
  const sent=await api('POST',root+'/messages',seller,{kind:'MEDIA',asset_id:file.id});assert.equal(sent.status,200,JSON.stringify(sent.body));
  const url=root+'/messages/'+sent.body.data.id+'/file';assert.equal((await api('GET',url,buyer)).status,200);
  const first=await privacy.restrict(file.id),second=await privacy.restrict(file.id);
  try{
   for(const u of [buyer,seller]){const response=await api('GET',url,u);assert.equal(response.status,409);assert.equal(response.body.error.code,'CONTENT_RESTRICTED');}
   assert.equal((await api('GET',url,outsider)).status,404);
   await privacy.release(first);assert.equal((await api('GET',url,buyer)).status,409);
  }finally{await privacy.release(second);}
  assert.equal((await api('GET',url,buyer)).status,200);
  let racing;duringStorageRead=async()=>{racing=await privacy.restrict(file.id);};
  try{const response=await api('GET',url,buyer);assert.equal(response.status,409);assert.equal(response.body.error.code,'CONTENT_RESTRICTED');}
  finally{duringStorageRead=null;if(racing)await privacy.release(racing);}
  assert.equal((await api('GET',url,buyer)).status,200);
 });
 await t.test('commercial conversation needs payment, participant access and explicit contacts; support joins and freezes',async()=>{
 const root='/orders/'+order.id+'/conversation';const get=async()=>{const r=await api('GET',root+'/messages',buyer);assert.equal(r.status,200,JSON.stringify(r.body));return r.body.data;};
 assert.equal((await api('GET',root+'/messages',outsider)).status,404);let thread=await get();assert.equal(thread.status,'OPEN');
 let x=await api('POST',root+'/messages',seller,{kind:'TEXT',body:'Please confirm the agreed delivery date.'});assert.equal(x.status,200,JSON.stringify(x.body));const message=x.body.data;
 const noticeRows=(await db.execute("SELECT id FROM ops_events WHERE domain='GIG_MESSAGE' AND record_id=?",[message.id]))[0];assert.equal(noticeRows.length,1);assert.equal((await api('POST',root+'/read',buyer,{message_id:message.id})).status,200);assert.equal((await get()).read_until,message.id);assert.equal((await db.execute('SELECT event_id FROM ops_reads WHERE event_id=? AND account_id=? AND party_id=?',[noticeRows[0].id,buyer.account_id,buyer.personal_party_id]))[0].length,1);

 const file=await upload(seller,'WORK_CONTENT'),media=await api('POST',root+'/messages',seller,{kind:'MEDIA',asset_id:file.id});assert.equal(media.status,200,JSON.stringify(media.body));const url=root+'/messages/'+media.body.data.id+'/file';assert.equal((await api('GET',url,buyer)).status,200);assert.equal((await api('GET',url,outsider)).status,404);
 assert.equal((await api('POST',root+'/moderation',reviewer,{message_id:media.body.data.id,reason:'synthetic moderation'},null)).status,200);assert.equal((await api('GET',url,buyer)).status,404);
 thread=await get();const contactHeaders={'If-Match':'"'+thread.object_version+'"','Idempotency-Key':key()};const contact={name:'Synthetic contact',phone:'13900009801',consent:true};const c1=await api('POST',root+'/contact',buyer,contact,buyer.personal_party_id,contactHeaders),c2=await api('POST',root+'/contact',buyer,contact,buyer.personal_party_id,contactHeaders);assert.equal(c1.status,200);assert.equal(c2.body.data.data.contacts,undefined);assert.equal((await api('GET',root+'/contacts',seller)).body.data.contacts[buyer.personal_party_id].phone,'13900009801');

 assert.equal((await api('GET','/records/'+message.id,buyer)).status,403);
 assert.equal((await api('GET',root+'/messages',reviewer,undefined,null)).status,403);
 x=await api('POST',root+'/read',buyer,{message_id:message.id});assert.equal(x.status,200);thread=await get();
 x=await api('POST',root+'/control',buyer,{action:'REQUEST_SUPPORT',reason:'need assistance'},buyer.personal_party_id,{'If-Match':'"'+thread.object_version+'"'});assert.equal(x.status,200,JSON.stringify(x.body));
 thread=await get();x=await api('POST',root+'/control',reviewer,{action:'JOIN',reason:'accepted'},null,{'If-Match':'"'+thread.object_version+'"'});assert.equal(x.status,200,JSON.stringify(x.body));
 thread=await get();x=await api('POST',root+'/control',reviewer,{action:'FREEZE',reason:'dispute review'},null,{'If-Match':'"'+thread.object_version+'"'});assert.equal(x.status,200);
 assert.equal((await api('POST',root+'/messages',buyer,{kind:'ORDER_CARD'})).status,409);thread=await get();assert.equal(thread.status,'FROZEN');
 x=await api('POST',root+'/control',reviewer,{action:'RESUME',reason:'resolved'},null,{'If-Match':'"'+thread.object_version+'"'});assert.equal(x.status,200);
 });
 await t.test('repeated reconciliation and command replay do not create duplicate entries',async()=>{const headers={'Idempotency-Key':key()},body={order_id:order.id};const a=take(await api('POST','/commissions',seller,body,seller.personal_party_id,headers)),b=take(await api('POST','/commissions',seller,body,seller.personal_party_id,headers));assert.equal(a.object_version,b.object_version);const entries=take(await api('GET','/commissions/'+a.id+'/entries',seller),'GigEntriesResponse');assert.equal(entries.items.length,2);assert.equal((await api('GET','/commissions/'+a.id+'/entries',outsider)).status,404);});
 await t.test('daily ranking snapshot is deterministic and exposes no order IDs or receipt amounts',async()=>{const as_of=new Date().toISOString().slice(0,10)+'T00:00:00.000Z';const r=take(await api('POST','/rankings',reviewer,{rule_id:rule.id,as_of},null));const again=take(await api('POST','/rankings',author,{rule_id:rule.id,as_of},null));assert.equal(r.id,again.id);const pub=take(await api('GET','/rankings/'+r.id,outsider),'GigRankingResponse');assert.equal(pub.boards.hot.length,1);assert.equal(pub.boards.hot[0].orders,1);assert.ok(!JSON.stringify(pub).includes(order.id));assert.equal(pub.boards.hot[0].net,undefined);});
 await t.test('revoked MCN capability blocks new quotes',async()=>{await db.execute("UPDATE party_capabilities SET current_status='SUSPENDED' WHERE party_id=? AND code='MCN'",[mcn.personal_party_id]);await assert.rejects(quoteFor(offer),/MCN_CAPABILITY_REQUIRED/);await db.execute("UPDATE party_capabilities SET current_status='ACTIVE' WHERE party_id=? AND code='MCN'",[mcn.personal_party_id]);});
 await t.test('real consent withdrawal blocks further commercial quotes without rewriting financial facts',async()=>{await supply.withdrawConsent(seller.ctx,{record_id:consent.id,expected_version:consent.object_version,reason:'withdraw future use',operation_key:key()});await assert.rejects(quoteFor(offer),/COMMERCIAL_CONSENT_REQUIRED/);assert.equal(take(await api('POST','/commissions',mcn,{order_id:order.id})).data.amounts.mcn_minor,modern?1560:500);});
 await t.test('ending relation blocks new offers but preserves existing order commission',async()=>{relation=take(await api('POST','/relations/'+relation.id+'/decision',seller,{decision:'END',reason:'end future cooperation'},seller.personal_party_id,{'If-Match':'"'+relation.object_version+'"'}));assert.equal((await api('POST','/offers',seller,offerInput())).status,409);const r=take(await api('POST','/commissions',mcn,{order_id:order.id}));assert.equal(r.data.amounts.mcn_minor,modern?1560:500);assert.equal(r.data.relation.version,2);});
 await t.test('verified partial refund reverses commission once with exact rounding',async()=>{let r=await trade.requestRefund(buyer.ctx,{party_id:buyer.personal_party_id,payment_id:payment.id,allocations:[{line_id:'commercial',amount_minor:5000}],reason:'synthetic refund',operation_key:key()});r=await reviewTrade(r);await trade.claim(reviewer.ctx,r.id,null,'REFUND');await trade.applyRefund(r.id,{...config,payment_id:payment.id,refund_id:r.id,transaction_id:r.data.transaction_id,amount_minor:5000,currency:'CNY',status:'SUCCEEDED'});const c=take(await api('POST','/commissions',seller,{order_id:order.id}));assert.deepEqual(c.data.amounts,modern?{net_minor:5001,supplier_minor:3121,platform_minor:1100,mcn_minor:780}:{net_minor:5001,supplier_minor:4001,platform_minor:750,mcn_minor:250});const entries=take(await api('GET','/commissions/'+c.id+'/entries',mcn),'GigEntriesResponse');assert.equal(entries.items.at(-1).data.delta.mcn_minor,modern?-780:-250);take(await api('POST','/commissions',mcn,{order_id:order.id}));assert.equal(take(await api('GET','/commissions/'+c.id+'/entries',mcn),'GigEntriesResponse').items.length,3);});
 await t.test('verified agency has only captured-order communication during handover, never after revoked consent or expiry',async()=>{
  const {digest}=require('../src/modules/governance/content'),org=await parties.createOrganization(mcn.ctx,{display_name:'Synthetic handover agency',operation_key:key()});
  await db.execute("INSERT INTO party_capabilities(party_id,code,current_status) VALUES (?,'MCN','ACTIVE')",[org.party_id]);
  const artists=require('../src/modules/artists/repository').createArtistRepository(db,{resolvePrincipal}),person=sellerPerson; // Existing verified seller identity; keep the old-order handover assertions.
  await db.execute('INSERT INTO artist_avatar_links(avatar_id,person_id) VALUES (?,?)',[avatar.id,person.id]);
  // Synthetic checkpoint copies the already tested old order into an independently owned agency case.
  async function clone(table,source,changes){const row=(await db.execute('SELECT * FROM '+table+' WHERE id=?',[source]))[0][0];const value={...row,...changes};delete value.created_at;delete value.updated_at;const names=Object.keys(value);await db.execute('INSERT INTO '+table+' ('+names.map(n=>String.fromCharCode(96)+n+String.fromCharCode(96)).join(',')+') VALUES ('+names.map(()=>'?').join(',')+')',names.map(n=>typeof value[n]==='object'&&value[n]!==null?JSON.stringify(value[n]):value[n]));}
  const handoverConsent=await consentFor(['COMMERCIAL']);const relid=key(),offerid=key(),oid=key(),dr={...relation.data};delete dr.handover;dr.ended_reason=null;
  await clone('gig_records',relation.id,{id:relid,owner_party_id:org.party_id,current_status:'ACTIVE',object_version:2,data_json:dr,data_sha256:digest(dr)});
  const oldOffer=(await db.execute('SELECT data_json FROM gig_records WHERE id=?',[offer.id]))[0][0],od=typeof oldOffer.data_json==='string'?JSON.parse(oldOffer.data_json):oldOffer.data_json;
  const rel={...od.relation,id:relid,mcn_party_id:org.party_id,version:2},fd={...od,relation:rel,consent_id:handoverConsent.id};
  await clone('gig_records',offer.id,{id:offerid,data_json:fd,data_sha256:digest(fd)});
  const raw=(await db.execute('SELECT data_json FROM trade_records WHERE id=?',[order.id]))[0][0],td=typeof raw.data_json==='string'?JSON.parse(raw.data_json):raw.data_json;
  td.quote.commercial={...td.quote.commercial,offer_id:offerid,relation:rel,consent_id:handoverConsent.id};await clone('trade_records',order.id,{id:oid,data_json:td,data_sha256:digest(td)});
  await db.execute('INSERT INTO gig_orders(order_id,offer_id) VALUES (?,?)',[oid,offerid]);
  const delegation=key(),dd={relation_id:relid,actions:['READ_PROFILE'],valid_from:'2020-01-01T00:00:00.000Z',valid_until:'2099-01-01T00:00:00.000Z'};
  await db.execute("INSERT INTO artist_records(id,person_id,kind,counterparty_id,created_by,current_status,data_json,data_sha256) VALUES (?,?,'DELEGATION',?,?,'ACTIVE',?,?)",[delegation,person.id,org.party_id,seller.account_id,JSON.stringify(dd),digest(dd)]);
  const ended=take(await api('POST','/relations/'+relid+'/decision',seller,{decision:'END',reason:'Synthetic handover'},seller.personal_party_id,{'If-Match':'"2"'}));
  const url='/orders/'+oid+'/conversation/messages';
  const got=await api('GET',url,mcn,undefined,org.party_id);assert.equal(got.status,200,JSON.stringify(got.body));
  await db.execute("UPDATE artist_records SET current_status='REVOKED' WHERE id=?",[delegation]);
  assert.equal((await api('GET',url,mcn,undefined,org.party_id)).status,403);
  await db.execute("UPDATE artist_records SET current_status='ACTIVE' WHERE id=?",[delegation]);
  const A=require('../src/modules/artists/context'),now=A.now;A.now=async()=>ended.data.handover.deadline_at;
  try{assert.equal((await api('GET',url,mcn,undefined,org.party_id)).body.error.code,'HANDOVER_NOT_ACTIVE');}finally{A.now=now;}
  await supply.withdrawConsent(seller.ctx,{record_id:handoverConsent.id,expected_version:handoverConsent.object_version,reason:'Synthetic actual withdrawal',operation_key:key()});
  assert.notEqual((await api('GET',url,mcn,undefined,org.party_id)).status,200);
 });
 await t.test('seven-day handover captures only prior orders, has bilateral acknowledgement and keeps expiry explicit',async()=>{
  let response=await api('GET','/relations/'+relation.id+'/handover',seller);
  const data=take(response,'GigHandoverResponse');assert.equal(data.order_count,1);assert.equal(data.items[0].order_id,order.id);assert.equal(data.new_business_allowed,false);assert.equal(Date.parse(data.deadline_at)-Date.parse(data.started_at),7*86400000);
  assert.notEqual((await api('GET','/relations/'+relation.id+'/handover',outsider)).status,200);
  assert.notEqual((await api('GET','/orders/'+order.id+'/conversation/messages',mcn)).status,200);
  relation=take(await api('POST','/relations/'+relation.id+'/handover',seller,{order_id:order.id,note:'Synthetic artist handover acknowledgement'},seller.personal_party_id,{'If-Match':'"'+relation.object_version+'"'}));
  assert.equal(take(await api('GET','/relations/'+relation.id+'/handover',mcn),'GigHandoverResponse').items[0].status,'PENDING');
  relation=take(await api('POST','/relations/'+relation.id+'/handover',mcn,{order_id:order.id,note:'Synthetic agency handover acknowledgement'},mcn.personal_party_id,{'If-Match':'"'+relation.object_version+'"'}));
  assert.equal(take(await api('GET','/relations/'+relation.id+'/handover',seller),'GigHandoverResponse').items[0].status,'ACKNOWLEDGED');
  const A=require('../src/modules/artists/context'),now=A.now;A.now=async()=>new Date(Date.parse(data.deadline_at)+1).toISOString();
  try{assert.equal(take(await api('GET','/relations/'+relation.id+'/handover',seller),'GigHandoverResponse').period_status,'EXPIRED');}finally{A.now=now;}
 });
 await t.test('suspension removes discovery and notifies buyer and suppliers',async()=>{gig=take(await api('POST','/requests/'+gig.id+'/suspension',reviewer,{reason:'synthetic policy violation'},null,{'If-Match':'"'+gig.object_version+'"'}));assert.equal(take(await api('GET','/catalogue',buyer),'GigCatalogueResponse').items.length,0);assert.ok(take(await api('GET','/notifications',seller),'GigNotificationsResponse').items.some(n=>n.event_code==='GIG_SUSPENDED'));});
 await t.test('evidence downloads are private and linked to exact record',async()=>{assert.equal((await api('GET','/records/'+gig.id+'/evidence/'+buyerEvidence.id,reviewer,undefined,null)).status,200);assert.equal((await api('GET','/records/'+gig.id+'/evidence/'+evidence.id,reviewer,undefined,null)).status,404);assert.equal((await api('GET','/records/'+gig.id+'/evidence/'+buyerEvidence.id,outsider)).status,404);});
 await t.test('audit failure rolls back records and command reservations',async()=>{await db.withConnection(c=>c.query("CREATE TRIGGER gig_audit_fail BEFORE INSERT ON gig_audit FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='synthetic audit failure'"));try{const [[before]]=await db.execute('SELECT COUNT(*) n FROM gig_records');assert.equal((await api('POST','/rules',author,{rule:ruleInput},null)).status,503);const [[after]]=await db.execute('SELECT COUNT(*) n FROM gig_records');assert.equal(before.n,after.n);}finally{await db.withConnection(c=>c.query('DROP TRIGGER gig_audit_fail'));}});

 await t.test('membership revocation immediately removes historic commission access',async()=>{await db.execute("UPDATE party_memberships SET current_status='REVOKED' WHERE party_id=? AND account_id=?",[mcn.personal_party_id,mcn.account_id]);assert.equal((await api('GET','/records/'+commission.id,mcn)).status,403);await db.execute("UPDATE party_memberships SET current_status='ACTIVE' WHERE party_id=? AND account_id=?",[mcn.personal_party_id,mcn.account_id]);});
 await t.test('retired rule cannot publish new gigs but historical accrual remains readable',async()=>{rule=take(await api('POST','/rules/'+rule.id+'/retirement',reviewer,{reason:'replaced for future work'},null,{'If-Match':'"'+rule.object_version+'"'}));assert.equal((await api('POST','/requests',buyer,{...gigInput,rule_id:rule.id})).status,409);assert.equal(take(await api('POST','/commissions',mcn,{order_id:order.id})).data.amounts.mcn_minor,modern?780:250);});
 take(await api('GET','/records?kind=OFFER&limit=1',seller),'GigListResponse');
 await t.test('personal summaries retain ended MCN terms and historical commercial commissions without duplicating income',async()=>{
  for(const who of [seller,mcn,buyer]){for(const [category,source,record] of [['contracts','COMMERCIAL_OFFERS',offer],...who===buyer?[]:[['contracts','MCN_RELATIONS',relation]],['income','COMMISSIONS',commission]]){
   const r=await fetch(('http://127.0.0.1:'+server.address().port+'/api/v1/me/business/'+category)+'?source='+source,{headers:{Authorization:'Bearer '+who.token,'X-Acting-Party':who.personal_party_id}}),value=await r.json();assert.equal(r.status,200,JSON.stringify(value));assert.equal(value.data.partial,false);const item=value.data.sections[0].items.find(x=>x.record_id===record.id);assert.ok(item,source);assert.equal(item.source_domain,'GIGS');assert.equal(item.income,null);assert.equal(item.key,'GIGS:'+record.id);fixtures.push({name:'personal-'+source+'-'+who.account_id,schema:'PersonalCenterResponse',value});
  }}
  const r=await fetch(('http://127.0.0.1:'+server.address().port+'/api/v1/me/business/income')+'?source=COMMISSIONS',{headers:{Authorization:'Bearer '+outsider.token,'X-Acting-Party':outsider.personal_party_id}});const value=await r.json();assert.equal(r.status,200);assert.equal(value.data.sections[0].items.length,0);
 });
 const out=path.resolve(__dirname,'../../../..',modern?'.local/gigs-contract-http-fixtures.json':'.local/gigs-http-fixtures.json');await fs.mkdir(path.dirname(out),{recursive:true});await fs.writeFile(out,JSON.stringify({synthetic_only:true,cases:fixtures},null,2));

 await t.test('238 cutover preserves the original contracts, statuses and blocks fresh collection',async()=>{
  await priorHistory.verifyArchivedOrders();
 });
 }finally{if(server)await new Promise(r=>{server.close(r);server.closeAllConnections();});if(db)await db.close();await control.query('DROP DATABASE '+mysql.escapeId(name));await control.end();}
});
