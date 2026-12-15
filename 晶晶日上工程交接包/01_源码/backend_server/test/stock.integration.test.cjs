"use strict";
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {randomUUID:key,randomBytes}=require('node:crypto'),mysql=require('mysql2/promise');
const {openDatabase}=require('../src/infrastructure/database'),{migrate}=require('../src/infrastructure/database/migrator'),{digest}=require('../src/modules/governance/content');
test('stock video commerce in isolated MySQL',{skip:!process.env.JX_MYSQL_TEST_ENV_FILE},async t=>{
 const env=JSON.parse(await fs.readFile(process.env.JX_MYSQL_TEST_ENV_FILE,'utf8'));for(const [k,v] of Object.entries({NODE_ENV:'test',DB_CLIENT:'mysql',MYSQL_HOST:'127.0.0.1',MYSQL_PORT:'33316',MYSQL_USER:'jx_local',MYSQL_DATABASE:'jx_dev'}))assert.equal(env[k],v);
 const name=`jx_test_${process.pid}_${randomBytes(6).toString('hex')}`,control=await mysql.createConnection({host:env.MYSQL_HOST,port:Number(env.MYSQL_PORT),user:env.MYSQL_USER,password:env.MYSQL_PASSWORD,database:env.MYSQL_DATABASE});let db,server,web;
 try{await control.query('CREATE DATABASE '+mysql.escapeId(name)+' CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin');db=await openDatabase({...env,MYSQL_DATABASE:name});await migrate(db);
 const S=await require('./helpers/stock-seed.cjs').seedStock(db,{approvedSelfSaleEnv:env}),{seller,buyer,buyer2,reviewer,outsider,stock,trade}=S;
 server=require('../src/http/account-api').createAccountApi({db,secret:S.secret,supplyStorageFactory:S.storageFactory,supplyEnv:{TRADE_REQUIRE_V5_PRODUCTS:'true'}}).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port+'/api/v1',fixtures=[];
 async function call(method,url,user=buyer,body,party=user.personal_party_id,headers={}){const h={Authorization:'Bearer '+user.token,...(party?{'X-Acting-Party':party}:{}),...headers};if(body!==undefined&&!Buffer.isBuffer(body))h['Content-Type']='application/json';const res=await fetch(base+url,{method,headers:h,...(body===undefined?{}:{body:Buffer.isBuffer(body)?body:JSON.stringify(body)})});if(!res.headers.get('content-type')?.includes('json'))return {status:res.status,bytes:Buffer.from(await res.arrayBuffer())};const json=await res.json();fixtures.push({method,path:new URL(base+url).pathname,schema:res.status===200?((url==='/stock/checkout'||url.startsWith('/trade/'))?'TradeRecordResponse':'StockResponse'):'ErrorResponse',value:json});return {status:res.status,data:json.data,error:json.error};}
 const ok=r=>{assert.equal(r.status,200,JSON.stringify(r));return r.data;},bad=(r,c)=>assert.equal(r.error?.code,c,JSON.stringify(r)),headers=(r,k=key())=>({'Idempotency-Key':k,...(r?{'If-Match':'"'+r.object_version+'"'}:{})});
 const purchased=order=>stock.purchased(buyer.ctx,{party_id:buyer.personal_party_id,order_id:order.id});
 const change=async(r,action,operator=false)=>ok(await call('POST','/stock/'+(operator?'reviews':'listings')+'/'+r.id+'/status',operator?reviewer:seller,{action,reason:'synthetic test'},operator?null:seller.personal_party_id,headers(r)));
 S.reviewListing=async(r,channel)=>ok(await call('POST','/stock/listings/'+r.id+'/reviews',reviewer,{channel,decision:'APPROVED',reason:'synthetic only',verification:channel==='RIGHTS'?{rights_verified:true,all_people_authorized:true,seller_qualified:true,source_sha256:r.data.files.full_sha256}:{content_verified:true,preview_watermark_verified:true,ai_labels_verified:true,source_sha256:r.data.files.full_sha256}},null,headers(r)));
 let r,order,pay;
 await t.test('empty seller obtains reviewed choices before first listing',async()=>{assert.equal(ok(await call('GET','/stock/listings',seller)).items.length,0);assert.equal(ok(await call('GET','/stock/sales-publications',seller)).items[0].spec_id,S.spec.id);assert.equal(ok(await call('GET','/stock/participant-options?person_id='+seller.person.id,seller)).items[0].consent_id,S.consent.id);});
 await t.test('current L1 plus manual approval may list; legacy request flag cannot weaken server policy',async()=>{assert.equal(S.halo.data.level,1);const i={...S.listingInput,preview_file_id:S.file.id,operation_key:key()};await assert.rejects(stock.create(seller.ctx,i),{code:'STOCK_SEPARATE_PREVIEW_REQUIRED'});const {party_id,...input}=S.listingInput;r=ok(await call('POST','/stock/listings',seller,input,party_id,headers()));assert.equal(r.current_status,'IN_REVIEW');assert.equal(r.data.qualification.minimum_halo_level,2);});
 await t.test('seller can inspect missing manual approval; unrelated accounts cannot inspect qualification',async()=>{
  const url='/stock/seller-eligibility?person_id='+seller.person.id;
  let e=ok(await call('GET',url,seller));assert.equal(e.eligible,true);assert.deepEqual(e.blocking_reasons,[]);
  bad(await call('GET',url,outsider),'ARTIST_NOT_FOUND');
  await db.execute("UPDATE artist_records SET current_status='SUBMITTED' WHERE id=?",[S.talentId]);
  e=ok(await call('GET',url,seller));assert.equal(e.manual_review_approved,false);assert.deepEqual(e.blocking_reasons,['STOCK_HALO_REVIEW_REQUIRED']);
  const {party_id,...input}=S.listingInput;bad(await call('POST','/stock/listings',seller,input,party_id,headers()),'STOCK_HALO_REVIEW_REQUIRED');
  bad(await call('GET','/stock/participant-options?person_id='+seller.person.id,seller),'STOCK_HALO_REVIEW_REQUIRED');
  await assert.rejects(S.reviewListing(r,'RIGHTS'),/STOCK_HALO_REVIEW_REQUIRED/);
  await db.execute("UPDATE artist_records SET current_status='APPROVED' WHERE id=?",[S.talentId]);
 });
 await t.test('future, expired, rejected or withdrawn manual certification never grants listing',async()=>{
  for(const state of ['REJECTED','WITHDRAWN']){await db.execute('UPDATE artist_records SET current_status=? WHERE id=?',[state,S.talentId]);await assert.rejects(stock.create(seller.ctx,{...S.listingInput,operation_key:key()}),{code:'STOCK_HALO_REVIEW_REQUIRED'});}
  for(const data of [{...S.talentData,valid_from:'2098-01-01T00:00:00.000Z'},{...S.talentData,valid_until:'2020-02-01T00:00:00.000Z'}]){
   await db.execute("UPDATE artist_records SET current_status='APPROVED',data_json=?,data_sha256=? WHERE id=?",[JSON.stringify(data),digest(data),S.talentId]);
   await assert.rejects(stock.create(seller.ctx,{...S.listingInput,operation_key:key()}),{code:'STOCK_HALO_REVIEW_REQUIRED'});
  }
  await db.execute('UPDATE artist_records SET data_json=?,data_sha256=? WHERE id=?',[JSON.stringify(S.talentData),digest(S.talentData),S.talentId]);
 });
 await t.test('each depicted person needs their own manual approval, not only the seller',async()=>{
  const u=buyer2,ev=await S.supply.upload(u.ctx,{party_id:u.personal_party_id,purpose:'CONSENT_EVIDENCE',media_type:'text/plain',body:Buffer.from('synthetic additional person evidence'),operation_key:key()});
  const approve=x=>S.artists.review(reviewer.ctx,{person_id:u.person.id,record_id:x.id,expected_version:x.object_version,decision:'APPROVE',reason:'independent synthetic evidence',operation_key:key()});
  await approve(await S.artists.requestHalo(u.ctx,{person_id:u.person.id,party_id:u.personal_party_id,level:1,ownership_promise:true,evidence_asset_ids:[ev.id],service_id:null,operation_key:key()}));
  const avatar=await S.artists.createAvatar(u.ctx,{person_id:u.person.id,party_id:u.personal_party_id,display_name:'synthetic uncertified talent',operation_key:key()});
  const consent=await approve(await S.artists.declareConsent(u.ctx,{person_id:u.person.id,party_id:u.personal_party_id,avatar_id:avatar.id,consent:{features:['FACE','VOICE'],purposes:['STOCK_LICENSE','PUBLIC_DISPLAY'],grantee_party_id:seller.personal_party_id,territories:['WORLDWIDE'],valid_from:'2020-01-01T00:00:00.000Z',valid_until:'2099-01-01T00:00:00.000Z',terms:'Synthetic consent only, no certification implied.',evidence_asset_ids:[ev.id]},operation_key:key()}));
  await assert.rejects(stock.create(seller.ctx,{...S.listingInput,participants:[...S.listingInput.participants,{person_id:u.person.id,avatar_id:avatar.id,consent_id:consent.id}],operation_key:key()}),{code:'STOCK_HALO_REVIEW_REQUIRED'});
 });
 await t.test('listing requires current L1 fact, not seller checkbox',async()=>{await db.execute("UPDATE artist_records SET current_status='WITHDRAWN' WHERE id=?",[S.halo.id]);await assert.rejects(stock.create(seller.ctx,{...S.listingInput,operation_key:key()}),{code:'STOCK_L1_REQUIRED'});await db.execute("UPDATE artist_records SET current_status='APPROVED' WHERE id=?",[S.halo.id]);});
 await t.test('independent rights and content reviews required before public sale',async()=>{await assert.rejects(stock.review(seller.ctx,{record_id:r.id,expected_version:r.object_version,channel:'RIGHTS',decision:'APPROVED',reason:'self',verification:{},operation_key:key()}),{code:'STOCK_REVIEW_FORBIDDEN'});bad(await call('GET','/stock/catalog/'+r.id,buyer,undefined,null),'STOCK_NOT_LISTED');r=await S.reviewListing(r,'RIGHTS');assert.equal(r.current_status,'IN_REVIEW');r=await S.reviewListing(r,'CONTENT');assert.equal(r.current_status,'LISTED');});
 await t.test('catalog reveals no source, private evidence or contact data',async()=>{const out=ok(await call('GET','/stock/catalog',buyer,undefined,null));assert.equal(out.items.length,1);const text=JSON.stringify(out);for(const secret of [S.file.id,S.evidence.id,S.consent.id,'object_key','contact'])assert.ok(!text.includes(secret));assert.equal((await call('GET','/stock/catalog/'+r.id+'/preview',buyer,undefined,null)).status,200);bad(await call('GET','/stock/listings/'+r.id,buyer),'STOCK_NOT_FOUND');});
 await t.test('verified personal buyer needs neither own avatar nor company; unverified account blocked',async()=>{bad(await call('POST','/stock/checkout',outsider,{listing_id:r.id,offer_sha256:r.content_sha256,channel:'ALIPAY'},outsider.personal_party_id,headers()),'STOCK_BUYER_IDENTITY_REQUIRED');assert.equal((await db.execute('SELECT avatar_id FROM artist_avatar_links WHERE person_id=?',[buyer.person.id]))[0].length,0);const k=key(),body={listing_id:r.id,offer_sha256:r.content_sha256,channel:'ALIPAY'};order=ok(await call('POST','/stock/checkout',buyer,body,buyer.personal_party_id,headers(null,k)));assert.equal(ok(await call('POST','/stock/checkout',buyer,body,buyer.personal_party_id,headers(null,k))).id,order.id);bad(await call('POST','/stock/checkout',buyer,body,buyer.personal_party_id,headers()),'STOCK_ORDER_ALREADY_EXISTS');});
 await t.test('losing manual approval hides existing offers and blocks new checkout and new-order payment',async()=>{
  await db.execute("UPDATE artist_records SET current_status='WITHDRAWN' WHERE id=?",[S.talentId]);
  assert.equal(ok(await call('GET','/stock/catalog',buyer,undefined,null)).items.length,0);
  bad(await call('GET','/stock/catalog/'+r.id,buyer,undefined,null),'STOCK_HALO_REVIEW_REQUIRED');
  await assert.rejects(S.checkout(r,buyer2),{code:'STOCK_HALO_REVIEW_REQUIRED'});
  await assert.rejects(S.payment(order,buyer,false),{code:'STOCK_HALO_REVIEW_REQUIRED'});
  await db.execute("UPDATE artist_records SET current_status='APPROVED' WHERE id=?",[S.talentId]);
 });
 await t.test('unpaid and another buyer cannot download source',async()=>{bad(await call('GET','/stock/purchases/'+order.id+'/content'),'STOCK_LICENSE_NOT_ACTIVE');bad(await call('GET','/stock/purchases/'+order.id,buyer2),'STOCK_NOT_FOUND');const p=await purchased(order);assert.equal(p.data.status,'AWAITING_PAYMENT');assert.equal(p.data.granted_at,null);});
 await t.test('trusted payment grants once and leaves clock stopped until actual receipt',async()=>{pay=await S.payment(order);const p=await purchased(order);assert.equal(p.data.status,'ACTIVE');assert.equal(p.data.license.scope,'PERSONAL_NONCOMMERCIAL');assert.equal(p.data.deadline_at,null);await trade.applyPayment(pay.proof);assert.equal((await purchased(order)).object_version,p.object_version);assert.equal((await db.execute("SELECT id FROM stock_audit WHERE record_id=? AND event_code='STOCK_LICENSE_GRANTED'",[order.id]))[0].length,1);bad(await call('POST','/stock/purchases/'+order.id+'/receipt',buyer,{},buyer.personal_party_id,headers(p)),'STOCK_RECEIPT_NOT_READY');});
 await t.test('paid purchase keeps contract and access after new-sale qualification is withdrawn',async()=>{
  const before=await purchased(order);await db.execute("UPDATE artist_records SET current_status='WITHDRAWN' WHERE id=?",[S.talentId]);
  assert.equal((await call('GET','/stock/purchases/'+order.id+'/content')).status,200);assert.equal((await purchased(order)).contract_sha256,before.contract_sha256);
  await db.execute("UPDATE artist_records SET current_status='APPROVED' WHERE id=?",[S.talentId]);
 });
 await t.test('ordinary unlisting leaves purchased license and contract unchanged',async()=>{const before=await purchased(order);r=await change(r,'UNLIST');bad(await call('GET','/stock/catalog/'+r.id,buyer,undefined,null),'STOCK_NOT_LISTED');const download=await call('GET','/stock/purchases/'+order.id+'/content');assert.equal(download.status,200);assert.match(download.bytes.toString(),/synthetic full/);assert.equal((await purchased(order)).contract_sha256,before.contract_sha256);});
 await t.test('rights hold remains during re-review; two approvals restore purchased access',async()=>{r=await change(r,'RIGHTS_HOLD',true);bad(await call('GET','/stock/purchases/'+order.id+'/content'),'STOCK_RIGHTS_HOLD');r=await change(r,'REVIEW_AGAIN',true);bad(await call('GET','/stock/purchases/'+order.id+'/content'),'STOCK_RIGHTS_HOLD');r=await S.reviewListing(r,'RIGHTS');bad(await call('GET','/stock/purchases/'+order.id+'/content'),'STOCK_RIGHTS_HOLD');r=await S.reviewListing(r,'CONTENT');assert.equal((await call('GET','/stock/purchases/'+order.id+'/content')).status,200);});
 await t.test('notification read plus actual content access permits explicit receipt clock',async()=>{let p=await purchased(order);const res=await call('POST','/operations/notifications/'+p.data.notification_event_id+'/read',buyer,{},buyer.personal_party_id,headers());ok(res);p=ok(await call('POST','/stock/purchases/'+order.id+'/receipt',buyer,{},buyer.personal_party_id,headers(p)));assert.ok(p.data.deadline_at);assert.equal(Date.parse(p.data.deadline_at)-Date.parse(p.data.receipt_at),72*3600000);});
 await t.test('issue stops clock and prevents download until independent resolution',async()=>{let p=await purchased(order);p=ok(await call('POST','/stock/purchases/'+order.id+'/cases',buyer,{kind:'FILE_UNAVAILABLE',reason:'synthetic failure'},buyer.personal_party_id,headers(p)));assert.equal(p.data.deadline_at,null);assert.equal(p.data.job_id,null);bad(await call('GET','/stock/purchases/'+order.id+'/content'),'STOCK_LICENSE_NOT_ACTIVE');const body={case_id:p.data.current_case_id,decision:'RESUME',reason:'file checked'};bad(await call('POST','/stock/purchases/'+order.id+'/case-resolution',buyer,body,null,headers(p)),'STOCK_REVIEW_FORBIDDEN');p=ok(await call('POST','/stock/purchases/'+order.id+'/case-resolution',reviewer,body,null,headers(p)));assert.equal(p.data.current_case_id,null);assert.equal(p.data.receipt_at,null);assert.equal(p.data.viewed_at,null);assert.equal((await call('GET','/stock/purchases/'+order.id+'/content')).status,200);});
 await t.test('refund approval is not refund success; actual full refund revokes license',async()=>{await assert.rejects(trade.requestRefund(buyer.ctx,{party_id:buyer.personal_party_id,payment_id:pay.payment.id,allocations:[{line_id:'stock',amount_minor:100}],reason:'request',operation_key:key()}),{code:'STOCK_REFUND_REVIEW_REQUIRED'});let p=await purchased(order);p=await stock.openCase(buyer.ctx,{party_id:buyer.personal_party_id,order_id:order.id,expected_version:p.object_version,kind:'RIGHTS_DISPUTE',reason:'synthetic rights issue',operation_key:key()});p=await stock.resolveCase(reviewer.ctx,{order_id:order.id,expected_version:p.object_version,case_id:p.data.current_case_id,decision:'REFUND',reason:'full refund approved',operation_key:key()});assert.equal(p.data.status,'REFUND_REQUIRED');let refund=await trade.requestRefund(buyer.ctx,{party_id:buyer.personal_party_id,payment_id:pay.payment.id,allocations:[{line_id:'stock',amount_minor:100}],reason:'approved case',operation_key:key()});refund=await trade.review(reviewer.ctx,{record_id:refund.id,expected_version:refund.object_version,decision:'APPROVED',reason:'independent refund',operation_key:key()});await trade.claim(reviewer.ctx,refund.id,null,'REFUND');await trade.applyRefund(refund.id,{...refund.data,refund_id:refund.id,status:'SUCCEEDED'});p=await purchased(order);assert.equal(p.data.status,'REVOKED');bad(await call('GET','/stock/purchases/'+order.id+'/content'),'STOCK_LICENSE_NOT_ACTIVE');});

 await t.test('one stock order survives lost response and refund review without duplicate money or licenses',async()=>{
  const specification=structuredClone(S.spec.data.specification);
  specification.stock_license.acceptance_hours=48;specification.stock_license.acceptance_policy='CONTRACT_20261029';
  let currentSpec=await trade.createSpec(seller.ctx,{party_id:seller.personal_party_id,previous_spec_id:null,title:'Synthetic current-contract stock',provider_party_id:seller.personal_party_id,line_kind:'OTHER',unit_minor:100,currency:'CNY',specification,product_profile:{version:'V5',type:'STOCK_VIDEO'},operation_key:key()});
  currentSpec=await trade.review(reviewer.ctx,{record_id:currentSpec.id,expected_version:currentSpec.object_version,decision:'APPROVED',reason:'synthetic independent specification',operation_key:key()});
  await S.publishSales(seller.personal_party_id,currentSpec.id);
  S.approveSelfStock(S.spec,currentSpec);
  const {party_id,...input}={...S.listingInput,spec_id:currentSpec.id};
  let listing=ok(await call('POST','/stock/listings',seller,input,party_id,headers()));
  listing=await S.reviewListing(listing,'RIGHTS');listing=await S.reviewListing(listing,'CONTENT');
  const checkoutKey=key(),checkoutBody={listing_id:listing.id,offer_sha256:listing.content_sha256,channel:'ALIPAY'};
  const placed=ok(await call('POST','/stock/checkout',buyer,checkoutBody,buyer.personal_party_id,headers(null,checkoutKey)));
  assert.equal(ok(await call('POST','/stock/checkout',buyer,checkoutBody,buyer.personal_party_id,headers(null,checkoutKey))).id,placed.id);
  const originalContract=placed.data.contract.content_sha256;
  assert.deepEqual(placed.data.financial,{received_minor:0,refunded_minor:0,net_minor:0});
  bad(await call('GET','/stock/purchases/'+placed.id+'/content'),'STOCK_LICENSE_NOT_ACTIVE');
  const payment=await S.payment(placed,buyer,false);
  await trade.claim(buyer.ctx,payment.payment.id,buyer.personal_party_id,'PAYMENT');
  await trade.applyPayment(payment.proof);await trade.applyPayment(payment.proof);
  let purchase=ok(await call('GET','/stock/purchases/'+placed.id));
  assert.equal(purchase.data.status,'ACTIVE');assert.equal(purchase.data.accepted_at,null);assert.equal(purchase.data.acceptance_started_at,placed.data.contract.created_at);assert.equal(Date.parse(purchase.data.deadline_at)-Date.parse(purchase.data.acceptance_started_at),48*3600000);
  assert.equal((await db.execute("SELECT id FROM stock_audit WHERE record_id=? AND event_code='STOCK_LICENSE_GRANTED'",[placed.id]))[0].length,1);
  bad(await call('GET','/stock/purchases/'+placed.id,buyer2),'STOCK_NOT_FOUND');
  assert.equal((await call('GET','/stock/purchases/'+placed.id+'/content',{...buyer,token:'synthetic-invalid-session'})).status,401);
  const auth=require('../src/modules/auth/repository').createAuthRepository(db,{secret:S.secret}),oldHash=auth.secure.digest('token',buyer.token);
  const [[oldSession]]=await db.execute('SELECT expires_ms FROM auth_sessions WHERE token_hash=?',[oldHash]);
  const freshToken=randomBytes(32).toString('base64url'),freshHash=auth.secure.digest('token',freshToken),renewed={...buyer,token:freshToken};
  let content;
  try{
   await db.execute('UPDATE auth_sessions SET expires_ms=1 WHERE token_hash=?',[oldHash]);
   assert.equal((await call('GET','/stock/purchases/'+placed.id+'/content')).status,401);
   await db.execute('INSERT INTO auth_sessions(token_hash,account_id,expires_ms) VALUES (?,?,ROUND(UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))*1000)+3600000)',[freshHash,buyer.account_id]);
   content=await call('GET','/stock/purchases/'+placed.id+'/content',renewed);assert.equal(content.status,200);
   await db.execute("UPDATE party_memberships SET current_status='REVOKED' WHERE party_id=? AND account_id=?",[buyer.personal_party_id,buyer.account_id]);
   assert.equal((await call('GET','/stock/purchases/'+placed.id+'/content',renewed)).status,403);
  }finally{
   await db.execute('UPDATE auth_sessions SET expires_ms=? WHERE token_hash=?',[oldSession.expires_ms,oldHash]);
   await db.execute("UPDATE party_memberships SET current_status='ACTIVE' WHERE party_id=? AND account_id=?",[buyer.personal_party_id,buyer.account_id]);
  }
  assert.deepEqual((await call('GET','/stock/purchases/'+placed.id+'/content',renewed)).bytes,content.bytes);
  const asset=(await db.execute('SELECT object_key FROM supply_assets WHERE id=?',[S.file.id]))[0][0];
  assert.deepEqual(content.bytes,S.bytes.get(asset.object_key));
  purchase=ok(await call('GET','/stock/purchases/'+placed.id));
  ok(await call('POST','/operations/notifications/'+purchase.data.notification_event_id+'/read',buyer,{},buyer.personal_party_id,headers()));
  purchase=ok(await call('POST','/stock/purchases/'+placed.id+'/receipt',buyer,{},buyer.personal_party_id,headers(purchase)));
  assert.equal(Date.parse(purchase.data.deadline_at)-Date.parse(purchase.data.acceptance_started_at),48*3600000);
  assert.equal(purchase.data.accepted_at,null);
  purchase=ok(await call('POST','/stock/purchases/'+placed.id+'/cases',buyer,{kind:'RIGHTS_DISPUTE',reason:'synthetic refund journey'},buyer.personal_party_id,headers(purchase)));
  const caseId=purchase.data.current_case_id;assert.equal(purchase.data.deadline_at,null);
  const decision={case_id:caseId,decision:'REFUND',reason:'independently checked synthetic case'};
  bad(await call('POST','/stock/purchases/'+placed.id+'/case-resolution',buyer,decision,null,headers(purchase)),'STOCK_REVIEW_FORBIDDEN');
  purchase=ok(await call('POST','/stock/purchases/'+placed.id+'/case-resolution',reviewer,decision,null,headers(purchase)));
  assert.equal(purchase.data.status,'REFUND_REQUIRED');
  const refundBody={payment_id:payment.payment.id,allocations:[{line_id:'stock',amount_minor:100}],reason:'approved synthetic case'},refundKey=key();
  bad(await call('POST','/trade/refunds',buyer,{...refundBody,allocations:[{line_id:'stock',amount_minor:40}]},buyer.personal_party_id,headers()),'STOCK_FULL_REFUND_REQUIRED');
  let refund=ok(await call('POST','/trade/refunds',buyer,refundBody,buyer.personal_party_id,headers(null,refundKey)));
  assert.equal(ok(await call('POST','/trade/refunds',buyer,refundBody,buyer.personal_party_id,headers(null,refundKey))).id,refund.id);
  refund=ok(await call('POST','/trade/records/'+refund.id+'/reviews',reviewer,{decision:'APPROVED',reason:'independent refund review'},null,headers(refund)));
  const before=ok(await call('GET','/trade/records/'+placed.id));
  assert.deepEqual(before.data.financial,{received_minor:100,refunded_minor:0,net_minor:100});
  assert.equal(before.data.contract.content_sha256,originalContract);
  await trade.claim(reviewer.ctx,refund.id,null,'REFUND');
  const proof={...refund.data,refund_id:refund.id,status:'SUCCEEDED'};
  await trade.applyRefund(refund.id,proof);await trade.applyRefund(refund.id,proof);
  purchase=ok(await call('GET','/stock/purchases/'+placed.id));assert.equal(purchase.data.status,'REVOKED');
  bad(await call('GET','/stock/purchases/'+placed.id+'/content'),'STOCK_LICENSE_NOT_ACTIVE');
  bad(await call('GET','/stock/purchases/'+placed.id+'/content',renewed),'STOCK_LICENSE_NOT_ACTIVE');
  const final=ok(await call('GET','/trade/records/'+placed.id));
  assert.deepEqual(final.data.financial,{received_minor:100,refunded_minor:100,net_minor:0});
  assert.equal(final.data.contract.content_sha256,originalContract);
  const journal=(await db.execute('SELECT direction,amount_minor FROM trade_journal WHERE order_id=? ORDER BY direction',[placed.id]))[0];
  assert.deepEqual(journal.map(x=>({direction:x.direction,amount_minor:Number(x.amount_minor)})),[{direction:'RECEIPT',amount_minor:100},{direction:'REFUND',amount_minor:100}]);
  const artifact=path.resolve(__dirname,'../../../..','.local/stock-payment-refund-journey-20261110.json');
  await fs.writeFile(artifact,JSON.stringify({synthetic_only:true,database:name,actors:{buyer:buyer.account_id,seller:seller.account_id,independent_reviewer:reviewer.account_id},listing_id:listing.id,order_id:placed.id,payment_id:payment.payment.id,case_id:caseId,refund_id:refund.id,contract_sha256:originalContract,financial:final.data.financial,license_status:purchase.data.status,acceptance_policy:specification.stock_license.acceptance_policy,acceptance_hours:48,expired_session_recovered:true,revoked_membership_denied:true,partial_refund_error:'STOCK_FULL_REFUND_REQUIRED',fresh_session_cannot_bypass_refund:true,limits:['Trusted payment/refund proofs injected internally; no provider call','Expired synthetic session replaced by isolated auth-session fixture, not SMS login','Synthetic file bytes; no App or web interaction']},null,2));
 });
 await t.test('expired download session recovers the same purchased bytes but fresh login never bypasses revoked membership',async()=>{
  const listing=await S.listing(),o=await S.checkout(listing);await S.payment(o);
  const route='/stock/purchases/'+o.id+'/content',before=await purchased(o),first=await call('GET',route);assert.equal(first.status,200);
  const auth=require('../src/modules/auth/repository').createAuthRepository(db,{secret:S.secret});
  const oldHash=auth.secure.digest('token',buyer.token),oldSession=(await db.execute('SELECT expires_ms FROM auth_sessions WHERE token_hash=?',[oldHash]))[0][0];
  const newToken=randomBytes(32).toString('base64url'),newHash=auth.secure.digest('token',newToken),renewed={...buyer,token:newToken};
  try{
   await db.execute('UPDATE auth_sessions SET expires_ms=1 WHERE token_hash=?',[oldHash]);
   assert.equal((await call('GET',route)).status,401);
   await db.execute('INSERT INTO auth_sessions(token_hash,account_id,expires_ms) VALUES (?,?,ROUND(UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))*1000)+3600000)',[newHash,buyer.account_id]);
   const recovered=await call('GET',route,renewed);assert.equal(recovered.status,200);assert.deepEqual(recovered.bytes,first.bytes);
   assert.equal((await call('GET',route)).status,401);
   bad(await call('GET',route,buyer2),'STOCK_NOT_FOUND');
   await db.execute("UPDATE party_memberships SET current_status='REVOKED' WHERE party_id=? AND account_id=?",[buyer.personal_party_id,buyer.account_id]);
   assert.equal((await call('GET',route,renewed)).status,403);
   await db.execute("UPDATE party_memberships SET current_status='ACTIVE' WHERE party_id=? AND account_id=?",[buyer.personal_party_id,buyer.account_id]);
   assert.deepEqual((await call('GET',route,renewed)).bytes,first.bytes);
   assert.equal((await purchased(o)).contract_sha256,before.contract_sha256);
   assert.equal((await db.execute("SELECT id FROM trade_journal WHERE order_id=? AND direction='RECEIPT'",[o.id]))[0].length,1);
   await fs.writeFile(path.resolve(__dirname,'../../../..','.local/stock-download-recovery-20261110.json'),JSON.stringify({synthetic_only:true,order_id:o.id,contract_sha256:before.contract_sha256,checks:['expired session 401','new synthetic session same bytes','old session remains rejected','other buyer hidden','new session with revoked membership 403','restored membership same bytes','one receipt'],limits:['Synthetic authentication session replacement, not SMS login','Controlled authenticated endpoint; no signed public URL or OSS']},null,2));
  }finally{
   await db.execute("UPDATE party_memberships SET current_status='ACTIVE' WHERE party_id=? AND account_id=?",[buyer.personal_party_id,buyer.account_id]);
   await db.execute('UPDATE auth_sessions SET expires_ms=? WHERE token_hash=?',[oldSession.expires_ms,oldHash]);await db.execute('DELETE FROM auth_sessions WHERE token_hash=?',[newHash]);
  }
 });
 await t.test('concurrent clicks with different keys cannot create duplicate purchase',async()=>{const l=await S.listing();const results=await Promise.allSettled([S.checkout(l),S.checkout(l)]);assert.equal(results.filter(x=>x.status==='fulfilled').length,1);assert.equal(results.find(x=>x.status==='rejected').reason.code,'STOCK_ORDER_ALREADY_EXISTS');});
 await t.test('changed reviewed offer requires buyer to confirm again; Apple needs reviewed product mapping',async()=>{const l=await S.listing();await assert.rejects(trade.stockCheckout(buyer.ctx,{party_id:buyer.personal_party_id,listing_id:l.id,offer_sha256:'0'.repeat(64),channel:'ALIPAY',operation_key:key()}),{code:'STOCK_OFFER_CHANGED'});await assert.rejects(trade.stockCheckout(buyer.ctx,{party_id:buyer.personal_party_id,listing_id:l.id,offer_sha256:l.content_sha256,channel:'APPLE',operation_key:key()}),{code:'STOCK_APPLE_PRODUCT_NOT_READY'});});
 await t.test('unlisting after preparing payment blocks dispatch; late cancelled receipt grants no access',async()=>{let l=await S.listing();const o=await S.checkout(l),p=await S.payment(o,buyer,false);l=await change(l,'UNLIST');await assert.rejects(trade.claim(buyer.ctx,p.payment.id,buyer.personal_party_id,'PAYMENT'),{code:'STOCK_NOT_LISTED'});await trade.cancel(buyer.ctx,{record_id:o.id,party_id:buyer.personal_party_id,expected_version:o.object_version,reason:'cancel test',operation_key:key()});await trade.applyPayment(p.proof);const info=await purchased(o);assert.equal(info.order_status,'PAYMENT_REVIEW_REQUIRED');assert.equal(info.data.granted_at,null);assert.equal(info.data.status,'PAYMENT_REVIEW_REQUIRED');});
 await t.test('stored full-file hash change cannot silently replace sold file',async()=>{const l=await S.listing(),o=await S.checkout(l);await S.payment(o);await db.execute('UPDATE supply_assets SET content_sha256=? WHERE id=?',['0'.repeat(64),S.file.id]);bad(await call('GET','/stock/purchases/'+o.id+'/content'),'SERVICE_UNAVAILABLE');await db.execute('UPDATE supply_assets SET content_sha256=? WHERE id=?',[l.data.files.full_sha256,S.file.id]);});
 const jobs=require('../src/infrastructure/jobs/repository').createJobRepository(db),handler=require('../src/modules/stock/acceptance-handler').createStockAcceptanceHandlers(db,{storageFactory:S.storageFactory}).get('STOCK_ACCEPTANCE');
 async function receipted(){const l=await S.listing(),o=await S.checkout(l);await S.payment(o);assert.equal((await call('GET','/stock/purchases/'+o.id+'/content')).status,200);let p=await purchased(o);ok(await call('POST','/operations/notifications/'+p.data.notification_event_id+'/read',buyer,{},buyer.personal_party_id,headers()));p=await stock.receipt(buyer.ctx,{order_id:o.id,party_id:buyer.personal_party_id,expected_version:p.object_version,operation_key:key()});return {l,o,p};}
 async function due(o,p){const data={...p.data};const raw=(await db.execute('SELECT data_json FROM stock_purchases WHERE order_id=?',[o.id]))[0][0];const d=typeof raw.data_json==='string'?JSON.parse(raw.data_json):raw.data_json;d.deadline_at='2020-01-01T00:00:00.000Z';await db.execute('UPDATE stock_purchases SET data_json=?,data_sha256=? WHERE order_id=?',[JSON.stringify(d),digest(d),o.id]);await db.execute("UPDATE platform_jobs SET next_run_at='2020-01-01' WHERE id=?",[p.data.job_id]);return jobs.claim('synthetic-stock-worker',60000);}
 await t.test('automatic acceptance checks actual private bytes and a current worker lease',async()=>{const {o,p}=await receipted();const job=await due(o,p);await assert.rejects(stock.finishAcceptance({...job,lease_token:key()},true),{code:'LEASE_LOST'});await jobs.finish(job,await handler.execute(job));const out=await purchased(o);assert.equal(out.data.acceptance_method,'AGREED_TIMEOUT');assert.ok(out.data.accepted_at);});
 await t.test('missing private file stops the clock rather than falsely completing order',async()=>{const {o,p}=await receipted();const job=await due(o,p);const row=(await db.execute('SELECT object_key FROM supply_assets WHERE id=?',[S.file.id]))[0][0],bytes=S.bytes.get(row.object_key);S.bytes.delete(row.object_key);await jobs.finish(job,await handler.execute(job));const out=await purchased(o);assert.equal(out.data.accepted_at,null);assert.equal(out.data.deadline_at,null);S.bytes.set(row.object_key,bytes);assert.equal(out.data.notification_event_id,null);assert.equal((await call('GET','/stock/purchases/'+o.id+'/content')).status,200);const fresh=await purchased(o);assert.notEqual(fresh.data.notification_event_id,p.data.notification_event_id);bad(await call('POST','/stock/purchases/'+o.id+'/receipt',buyer,{},buyer.personal_party_id,headers(fresh)),'STOCK_RECEIPT_NOT_READY');});
 await t.test('rights suspension invalidates old receipt even when review finishes before timer runs',async()=>{let {l,o,p}=await receipted();l=await change(l,'RIGHTS_HOLD',true);l=await change(l,'REVIEW_AGAIN',true);l=await S.reviewListing(l,'RIGHTS');l=await S.reviewListing(l,'CONTENT');const job=await due(o,p);await jobs.finish(job,await handler.execute(job));const out=await purchased(o);assert.equal(out.data.accepted_at,null);assert.equal(out.data.deadline_at,null);});
 await t.test('explicit acceptance needs actual source access and cannot be done for another buyer',async()=>{const l=await S.listing(),o=await S.checkout(l);await S.payment(o);let p=await purchased(o);bad(await call('POST','/stock/purchases/'+o.id+'/acceptance',buyer,{},buyer.personal_party_id,headers(p)),'STOCK_RECEIPT_NOT_READY');assert.equal((await call('GET','/stock/purchases/'+o.id+'/content')).status,200);p=await purchased(o);p=ok(await call('POST','/stock/purchases/'+o.id+'/acceptance',buyer,{},buyer.personal_party_id,headers(p)));assert.equal(p.data.acceptance_method,'BUYER_EXPLICIT');});
 await t.test('failed purchase audit rolls back order and purchase together',async()=>{const l=await S.listing();await db.withConnection(c=>c.query("CREATE TRIGGER stock_test_abort BEFORE INSERT ON stock_purchases FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='synthetic abort'"));try{await assert.rejects(S.checkout(l));assert.equal((await db.execute("SELECT id FROM trade_records WHERE kind='ORDER' AND JSON_UNQUOTE(JSON_EXTRACT(data_json,'$.quote.stock_video.listing_id'))=?",[l.id]))[0].length,0);}finally{await db.withConnection(c=>c.query('DROP TRIGGER stock_test_abort'));}});
 await t.test('seller and reviewer browse private files; buyer lists remain personal',async()=>{assert.ok(ok(await call('GET','/stock/listings',seller)).items.length);assert.equal(ok(await call('GET','/stock/listings/'+r.id,seller)).id,r.id);assert.ok(ok(await call('GET','/stock/listings',reviewer,undefined,null)).items.length);assert.ok(ok(await call('GET','/stock/purchases')).items.length);assert.equal(ok(await call('GET','/stock/purchases',outsider)).items.length,0);assert.equal((await call('GET','/stock/listings/'+r.id+'/files/full',reviewer,undefined,null)).status,200);assert.equal((await call('GET','/stock/listings/'+r.id+'/evidence/'+S.evidence.id,reviewer,undefined,null)).status,200);bad(await call('GET','/stock/listings/'+r.id+'/evidence/'+S.evidence.id,outsider),'STOCK_NOT_FOUND');ok(await call('GET','/stock/catalog/'+r.id,buyer,undefined,null));});
 await t.test('stock upload supports bounded video size independently of old 8MB materials',async()=>{const uploaded=ok(await call('POST','/stock/files',seller,Buffer.alloc(8*1024*1024+1,7),seller.personal_party_id,{...headers(),'Content-Type':'application/octet-stream'}));assert.equal(uploaded.byte_size,8*1024*1024+1);const old=require('../src/modules/works/repository').createSupplyRepository(db,{resolvePrincipal:S.resolvePrincipal});await assert.rejects(old.reserveAsset(seller.ctx,{party_id:seller.personal_party_id,purpose:'WORK_CONTENT',media_type:'video/mp4',body:Buffer.alloc(8*1024*1024+1),operation_key:key()}),{code:'INVALID_ASSET_SIZE'});});
 await t.test('MCN listing binds the actual L1 artist and stops new sales when delegation is withdrawn',async()=>{
 await S.person(outsider); // Synthetic actor identity; no extra artist certification/fee.
 const org=await require('../src/modules/party/repository').createPartyRepository(db,{resolvePrincipal:S.resolvePrincipal}).createOrganization(outsider.ctx,{display_name:'synthetic MCN',operation_key:key()});
 await db.execute("INSERT INTO party_capabilities(party_id,code,current_status) VALUES (?,'MCN','ACTIVE')",[org.party_id]);const relation=key(),data={valid_from:'2020-01-01T00:00:00.000Z',valid_until:'2099-01-01T00:00:00.000Z',accepted_by:seller.account_id};await db.execute("INSERT INTO gig_records(id,kind,owner_party_id,counterparty_id,created_by,current_status,data_json,data_sha256) VALUES (?,'RELATION',?,?,?,'ACTIVE',?,?)",[relation,org.party_id,seller.personal_party_id,outsider.account_id,JSON.stringify(data),digest(data)]);
 const d=await S.artists.createDelegation(seller.ctx,{person_id:seller.person.id,party_id:seller.personal_party_id,delegation:{organization_party_id:org.party_id,relation_id:relation,actions:['SUBMIT_LISTING'],valid_from:data.valid_from,valid_until:data.valid_until,evidence_asset_ids:[S.evidence.id],terms:'synthetic listing delegation'},operation_key:key()});
 let c=await S.artists.declareConsent(seller.ctx,{person_id:seller.person.id,party_id:seller.personal_party_id,avatar_id:S.avatar.id,consent:{features:['FACE','VOICE'],purposes:['STOCK_LICENSE','PUBLIC_DISPLAY'],grantee_party_id:org.party_id,territories:['WORLDWIDE'],valid_from:data.valid_from,valid_until:data.valid_until,terms:'synthetic MCN stock consent',evidence_asset_ids:[S.evidence.id]},operation_key:key()});c=await S.artists.review(reviewer.ctx,{person_id:seller.person.id,record_id:c.id,expected_version:c.object_version,decision:'APPROVE',reason:'independent',operation_key:key()});
 let spec=await trade.createSpec(outsider.ctx,{party_id:org.party_id,previous_spec_id:null,...Object.fromEntries(['title','line_kind','unit_minor','currency','specification','product_profile'].map(k=>[k,S.spec.data[k]])),provider_party_id:org.party_id,operation_key:key()});spec=await trade.review(reviewer.ctx,{record_id:spec.id,expected_version:spec.object_version,decision:'APPROVED',reason:'independent',operation_key:key()});
 await S.publishSales(org.party_id,spec.id);
 assert.equal((await stock.sellerEligibility(outsider.ctx,{party_id:org.party_id,person_id:seller.person.id})).eligible,true);await assert.rejects(stock.sellerEligibility(outsider.ctx,{party_id:org.party_id,person_id:buyer.person.id}),{code:'ARTIST_DELEGATION_REQUIRED'});
 const options=await stock.participantOptions(outsider.ctx,{party_id:org.party_id,person_id:seller.person.id});assert.equal(options.items[0].consent_id,c.id);assert.ok(!JSON.stringify(options).includes('evidence_asset_ids'));
 const upload=(purpose,body)=>S.supply.upload(outsider.ctx,{party_id:org.party_id,purpose,media_type:purpose==='WORK_CONTENT'?'video/mp4':'text/plain',body:Buffer.from(body),operation_key:key()});const full=await upload('WORK_CONTENT','synthetic MCN full'),preview=await upload('WORK_CONTENT','synthetic MCN preview'),proof=await upload('RIGHTS_EVIDENCE','synthetic proof');
 let l=await stock.create(outsider.ctx,{...S.listingInput,party_id:org.party_id,spec_id:spec.id,file_id:full.id,preview_file_id:preview.id,participants:[{person_id:seller.person.id,avatar_id:S.avatar.id,consent_id:c.id}],rights_evidence_ids:[proof.id],operation_key:key()});l=await S.reviewListing(l,'RIGHTS');l=await S.reviewListing(l,'CONTENT');assert.equal((await stock.offer(buyer.ctx,{record_id:l.id})).seller_party_id,org.party_id);
 await S.artists.withdraw(seller.ctx,{person_id:seller.person.id,party_id:seller.personal_party_id,record_id:d.id,expected_version:d.object_version,reason:'withdraw listing delegation',operation_key:key()});await assert.rejects(stock.offer(buyer.ctx,{record_id:l.id}),{code:'ARTIST_DELEGATION_REQUIRED'});
 });
 await t.test('first seller reads published rules and scoped consents without past listings',async()=>{
 const rules=ok(await call('GET','/stock/sales-publications',seller));assert.ok(rules.items.some(x=>x.spec_id===S.spec.id));assert.ok(!JSON.stringify(rules).includes('rule_sha256'));
 const choices=ok(await call('GET','/stock/participant-options?person_id='+seller.person.id,seller));assert.equal(choices.items[0].consent_id,S.consent.id);
 bad(await call('GET','/stock/participant-options?person_id='+seller.person.id,outsider),'ARTIST_NOT_FOUND');
 });
 await t.test('publication independent review, stale versions and withdrawals gate new sale',async()=>{
 let pub=await stock.createSalesPublication(buyer2.ctx,{seller_party_id:seller.personal_party_id,spec_id:S.spec.id,rule_id:S.ruleId,title:'second publication',terms:'test only',operation_key:key()});
 await assert.rejects(stock.reviewSalesPublication(buyer2.ctx,{record_id:pub.id,expected_version:1,decision:'APPROVED',reason:'self',operation_key:key()}),{code:'SELF_REVIEW_FORBIDDEN'});
 await assert.rejects(stock.reviewSalesPublication(reviewer.ctx,{record_id:pub.id,expected_version:2,decision:'APPROVED',reason:'stale',operation_key:key()}),{code:'VERSION_CONFLICT'});
 pub=await stock.reviewSalesPublication(reviewer.ctx,{record_id:pub.id,expected_version:1,decision:'REJECTED',reason:'not approved',operation_key:key()});assert.equal(pub.current_status,'REJECTED');
 });
 await t.test('rejected listing resubmits a separate version with replay and review protection',async()=>{
 let old=await stock.create(seller.ctx,{...S.listingInput,operation_key:key()});old=await stock.review(reviewer.ctx,{record_id:old.id,expected_version:1,channel:'CONTENT',decision:'REJECTED',reason:'revise description',verification:null,operation_key:key()});
 const input={...S.listingInput,record_id:old.id,expected_version:old.object_version,description:'revised synthetic description',operation_key:key()};let next=await stock.create(seller.ctx,input);
 assert.notEqual(next.id,old.id);assert.equal((await stock.create(seller.ctx,input)).id,next.id);assert.equal(next.data.previous_listing_id,old.id);
 assert.equal((await stock.read(seller.ctx,{party_id:seller.personal_party_id,record_id:old.id})).data.description,old.data.description);
 await assert.rejects(stock.offer(buyer.ctx,{record_id:next.id}),{code:'STOCK_NOT_LISTED'});
 const current=await stock.read(seller.ctx,{party_id:seller.personal_party_id,record_id:old.id});await assert.rejects(stock.create(seller.ctx,{...input,expected_version:current.object_version,operation_key:key()}),{code:'STOCK_REVISION_NOT_ALLOWED'});
 next=await S.reviewListing(next,'RIGHTS');next=await S.reviewListing(next,'CONTENT');assert.equal(next.current_status,'LISTED');
 });
 await t.test('replacement publication leaves bought file and licence intact and prevents old reactivation',async()=>{
 let old=await S.listing();const o=await S.checkout(old);await S.payment(o);const before=await purchased(o);
 let next=await stock.create(seller.ctx,{...S.listingInput,record_id:old.id,expected_version:old.object_version,description:'replacement version',operation_key:key()});
 assert.equal((await stock.offer(buyer.ctx,{record_id:old.id})).id,old.id);
 next=await S.reviewListing(next,'RIGHTS');next=await S.reviewListing(next,'CONTENT');
 await assert.rejects(stock.offer(buyer.ctx,{record_id:old.id}),{code:'STOCK_NOT_LISTED'});
 assert.equal((await call('GET','/stock/purchases/'+o.id+'/content')).status,200);assert.equal((await purchased(o)).contract_sha256,before.contract_sha256);
 old=await stock.read(seller.ctx,{party_id:seller.personal_party_id,record_id:old.id});await assert.rejects(stock.status(reviewer.ctx,{record_id:old.id,party_id:null,expected_version:old.object_version,action:'REVIEW_AGAIN',reason:'old',operation_key:key()}),{code:'STOCK_REVISION_NOT_ALLOWED'});
 });
 await t.test('publication routes require operator rights, independent review and exact version',async()=>{
 const body={seller_party_id:seller.personal_party_id,spec_id:S.spec.id,rule_id:S.ruleId,title:'Synthetic routed publication',terms:'Only for isolated test'};
 bad(await call('POST','/stock/sales-publications',seller,body,null,headers()),'STOCK_REVIEW_FORBIDDEN');
 let pub=ok(await call('POST','/stock/sales-publications',buyer2,body,null,headers()));
 bad(await call('POST','/stock/sales-publications/'+pub.id+'/reviews',buyer2,{decision:'APPROVED',reason:'self'},null,headers(pub)),'SELF_REVIEW_FORBIDDEN');
 pub=ok(await call('POST','/stock/sales-publications/'+pub.id+'/reviews',reviewer,{decision:'APPROVED',reason:'independent'},null,headers(pub)));assert.equal(pub.current_status,'PUBLISHED');
 ok(await call('GET','/stock/sales-publications',reviewer,undefined,null));
 const choices=ok(await call('GET','/stock/sales-publication-sources?kind=SPEC',reviewer,undefined,null));assert(choices.items.some(x=>x.id===S.spec.id&&x.seller_party_id===seller.personal_party_id));
 ok(await call('GET','/stock/sales-publication-sources?kind=SPEC&seller_party_id='+seller.personal_party_id,reviewer,undefined,null));
 bad(await call('GET','/stock/sales-publication-sources?kind=RULE',reviewer,undefined,null),'GOVERNANCE_FORBIDDEN');
 await require('../src/modules/governance/operator-access').maintainOperatorGrant(db,{account_id:reviewer.account_id,action:'READ_RULE',enabled:true,expected_version:0,expires_at:null,authority_ref:'synthetic:source',reason:'test only'});
 const rules=ok(await call('GET','/stock/sales-publication-sources?kind=RULE',reviewer,undefined,null));assert(rules.items.some(x=>x.id===S.ruleId));
 const explicit=await stock.create(seller.ctx,{...S.listingInput,sales_publication_id:pub.id,operation_key:key()});assert.equal(explicit.data.sales_publication_id,pub.id);
 pub=ok(await call('POST','/stock/sales-publications/'+pub.id+'/reviews',reviewer,{decision:'WITHDRAWN',reason:'stop'},null,headers(pub)));
 await assert.rejects(stock.create(seller.ctx,{...S.listingInput,sales_publication_id:pub.id,operation_key:key()}),{code:'STOCK_SALES_RULE_NOT_PUBLISHED'});assert.equal(pub.current_status,'WITHDRAWN');
 });
 await t.test('two rejected revisions and later replacements keep one active sale and original purchases',async()=>{
 let first=await S.listing(),old=first;const order=await S.checkout(first);await S.payment(order);
 for(let n=0;n<2;n++){
  let next=await stock.create(seller.ctx,{...S.listingInput,record_id:old.id,expected_version:old.object_version,description:'failed revision '+n,operation_key:key()});
  next=await stock.review(reviewer.ctx,{record_id:next.id,expected_version:1,channel:'CONTENT',decision:'REJECTED',reason:'needs work',verification:null,operation_key:key()});old=next;
 }
 const {party_id,...input}=S.listingInput;
 let next=ok(await call('POST','/stock/listings/'+old.id+'/revisions',seller,{...input,description:'fixed finally'},party_id,headers(old)));
 next=await S.reviewListing(next,'RIGHTS');next=await S.reviewListing(next,'CONTENT');await assert.rejects(stock.offer(buyer.ctx,{record_id:first.id}),{code:'STOCK_NOT_LISTED'});
 let again=await stock.create(seller.ctx,{...S.listingInput,record_id:next.id,expected_version:next.object_version,operation_key:key()});again=await S.reviewListing(again,'RIGHTS');again=await S.reviewListing(again,'CONTENT');assert.equal(again.current_status,'LISTED');
 assert.equal((await call('GET','/stock/purchases/'+order.id+'/content')).status,200);
 });
 await t.test('stopped sales publication blocks new listings and checkout but preserves old purchase',async()=>{
 const l=await S.listing(),o=await S.checkout(l);await S.payment(o);
 await stock.reviewSalesPublication(reviewer.ctx,{record_id:S.publication.id,expected_version:S.publication.object_version,decision:'WITHDRAWN',reason:'withdraw test',operation_key:key()});
 await assert.rejects(stock.create(seller.ctx,{...S.listingInput,operation_key:key()}),{code:'STOCK_SALES_RULE_NOT_PUBLISHED'});
 await assert.rejects(S.checkout(l,buyer2),{code:'STOCK_SALES_RULE_NOT_PUBLISHED'});assert.equal((await call('GET','/stock/purchases/'+o.id+'/content')).status,200);
 await S.publishSales(seller.personal_party_id,S.spec.id);
 });

 if(process.env.JX_PM01_STOCK_WEB==='1')web=await require('./support/stock-refund-browser.cjs').start({base,buyer,reviewer,fixtures});
 const reviewedRefunds=[];
 for(const amount of [40,100])for(const action of ['KEEP','REVOKE'])await t.test('reviewed stock refund '+amount+' independently '+action+' licence, old contract and cash journal unchanged by retries',async()=>{
  const listing=await S.listing(),o=await S.checkout(listing),paid=await S.payment(o);
  let p=ok(await call('GET','/stock/purchases/'+o.id));
  const original=o.data.contract;
  p=ok(await call('POST','/stock/purchases/'+o.id+'/cases',buyer,{kind:'REFUND',reason:'Synthetic reviewed compensation or cancellation'},buyer.personal_party_id,headers(p)));
  const decision={case_id:p.data.current_case_id,decision:'REFUND',refund_minor:amount,license_action:action,reason:'Synthetic independent explicit cash and licence decision'},endpoint='/stock/purchases/'+o.id+'/case-resolution';
  bad(await call('POST',endpoint,buyer,decision,null,headers(p)),'STOCK_REVIEW_FORBIDDEN');
  bad(await call('POST',endpoint,reviewer,{...decision,refund_minor:101},null,headers(p)),'STOCK_REFUND_AMOUNT_MISMATCH');
  bad(await call('POST',endpoint,reviewer,{...decision,license_action:null},null,headers(p)),'INVALID_STOCK_REFUND_DECISION');
  let h=headers(p),decided;if(web){const result=await web.resolve(o,decision);h=result.headers;decided=result.data;}else decided=ok(await call('POST',endpoint,reviewer,decision,null,h));
  assert.deepEqual(ok(await call('POST',endpoint,reviewer,decision,null,h)),decided);p=decided;
  assert.equal(p.data.status,'REFUND_REQUIRED');assert.equal(p.data.refund_plan.license_action,action);
  bad(await call('GET','/stock/purchases/'+o.id+'/content'),'STOCK_LICENSE_NOT_ACTIVE');
  bad(await call('POST','/stock/purchases/'+o.id+'/cases',buyer,{kind:'REFUND',reason:'Must finish original refund'},buyer.personal_party_id,headers(p)),'STOCK_CASE_NOT_ALLOWED');
  const body={payment_id:paid.payment.id,allocations:[{line_id:'stock',amount_minor:amount}],reason:'Synthetic exact approved amount'};
  bad(await call('POST','/trade/refunds',buyer,{...body,allocations:[{line_id:'stock',amount_minor:amount-1}]},buyer.personal_party_id,headers()),'STOCK_REFUND_AMOUNT_MISMATCH');
  const refundHeaders=headers();let refund=ok(await call('POST','/trade/refunds',buyer,body,buyer.personal_party_id,refundHeaders));
  assert.deepEqual(ok(await call('POST','/trade/refunds',buyer,body,buyer.personal_party_id,refundHeaders)),refund);
  bad(await call('POST','/trade/refunds',buyer,body,buyer.personal_party_id,headers()),'STOCK_REFUND_PENDING');
  refund=ok(await call('POST','/trade/records/'+refund.id+'/reviews',reviewer,{decision:'APPROVED',reason:'Synthetic independent refund execution check'},null,headers(refund)));
  assert.equal((await purchased(o)).data.status,'REFUND_REQUIRED');
  await trade.claim(reviewer.ctx,refund.id,null,'REFUND');const proof={...refund.data,refund_id:refund.id,status:'SUCCEEDED'};
  await trade.applyRefund(refund.id,proof);await trade.applyRefund(refund.id,proof);
  p=ok(await call('GET','/stock/purchases/'+o.id));
  assert.equal(p.data.status,action==='KEEP'?'ACTIVE':'REVOKED');
  const download=await call('GET','/stock/purchases/'+o.id+'/content');
  if(action==='KEEP')assert.equal(download.status,200);else bad(download,'STOCK_LICENSE_NOT_ACTIVE');
  let current=ok(await call('GET','/trade/records/'+o.id));
  assert.deepEqual(current.data.financial,{received_minor:100,refunded_minor:amount,net_minor:100-amount});assert.deepEqual(current.data.contract,original);
  assert.equal((await db.execute("SELECT id FROM trade_journal WHERE order_id=? AND direction='REFUND'",[o.id]))[0].length,1);
  if(web)await web.afterRefund(o,action);
  reviewedRefunds.push({order_id:o.id,case_id:decision.case_id,refund_id:refund.id,refund_minor:amount,license_action:action,license_status:p.data.status,financial:current.data.financial,result:'PASS'});
  if(amount===40){
   p=ok(await call('GET','/stock/purchases/'+o.id));
   // A second decision spends only the remaining budget; revoked licences never revive.
   p=ok(await call('POST','/stock/purchases/'+o.id+'/cases',buyer,{kind:'REFUND',reason:'Synthetic remaining refund'},buyer.personal_party_id,headers(p)));
   const second={case_id:p.data.current_case_id,decision:'REFUND',refund_minor:60,license_action:action,reason:'Synthetic remaining amount'};
   if(action==='REVOKE')bad(await call('POST',endpoint,reviewer,{...second,license_action:'KEEP'},null,headers(p)),'STOCK_LICENSE_CANNOT_RESTORE');
   p=ok(await call('POST',endpoint,reviewer,second,null,headers(p)));
   let last=ok(await call('POST','/trade/refunds',buyer,{...body,allocations:[{line_id:'stock',amount_minor:60}]},buyer.personal_party_id,headers()));
   last=await trade.review(reviewer.ctx,{record_id:last.id,expected_version:last.object_version,decision:'APPROVED',reason:'Synthetic remaining refund reviewed',operation_key:key()});
   await trade.claim(reviewer.ctx,last.id,null,'REFUND');await trade.applyRefund(last.id,{...last.data,refund_id:last.id,status:'SUCCEEDED'});
   p=ok(await call('GET','/stock/purchases/'+o.id));assert.equal(p.data.status,action==='KEEP'?'ACTIVE':'REVOKED');
   current=ok(await call('GET','/trade/records/'+o.id));assert.equal(current.data.financial.refunded_minor,100);assert.deepEqual(current.data.contract,original);
   if(action==='KEEP')assert.equal((await call('GET','/stock/purchases/'+o.id+'/content')).status,200);
   reviewedRefunds.push({order_id:o.id,case_id:second.case_id,refund_id:last.id,refund_minor:60,license_action:action,license_status:p.data.status,financial:current.data.financial,result:'PASS'});
  }
 });
 await fs.writeFile(path.resolve(__dirname,'../../../..','.local/stock-reviewed-refunds-20261111.json'),JSON.stringify({synthetic_only:true,actors:{buyer:buyer.account_id,seller:seller.account_id,reviewer:reviewer.account_id},branches:reviewedRefunds,limits:['HTTP/repository synthetic observations, no real payment','Four separate orders for 40/100 x KEEP/REVOKE; two partial orders continue with remaining 60','Legacy omitted terms preserve whole-refund/revoke behavior; original order contracts not rewritten']},null,2));
 for(const amount of [40,100])for(const action of ['KEEP','REVOKE'])await t.test('payment review after '+amount+' refund preserves independent '+action+' licence decision while blocking access',async()=>{
  const listing=await S.listing(),o=await S.checkout(listing),paid=await S.payment(o);
  let p=ok(await call('GET','/stock/purchases/'+o.id));
  p=ok(await call('POST','/stock/purchases/'+o.id+'/cases',buyer,{kind:'REFUND',reason:'Synthetic refund before provider review'},buyer.personal_party_id,headers(p)));
  p=ok(await call('POST','/stock/purchases/'+o.id+'/case-resolution',reviewer,{case_id:p.data.current_case_id,decision:'REFUND',refund_minor:amount,license_action:action,reason:'Independent licence decision'},null,headers(p)));
  let refund=ok(await call('POST','/trade/refunds',buyer,{payment_id:paid.payment.id,allocations:[{line_id:'stock',amount_minor:amount}],reason:'Exact approved refund'},buyer.personal_party_id,headers()));
  refund=await trade.review(reviewer.ctx,{record_id:refund.id,expected_version:refund.object_version,decision:'APPROVED',reason:'Independent cash execution',operation_key:key()});
  await trade.claim(reviewer.ctx,refund.id,null,'REFUND');await trade.applyRefund(refund.id,{...refund.data,refund_id:refund.id,status:'SUCCEEDED'});
  const before=await purchased(o),revocations=async()=>Number((await db.execute("SELECT COUNT(*) n FROM stock_audit WHERE record_id=? AND event_code='STOCK_LICENSE_REVOKED'",[o.id]))[0][0].n);
  const previousRevocations=await revocations(),journalCount=(await db.execute('SELECT id FROM trade_journal WHERE order_id=?',[o.id]))[0].length;
  await trade.applyPayment({...paid.proof,status:'REVIEW_REQUIRED'});await trade.applyPayment({...paid.proof,status:'REVIEW_REQUIRED'});
  const after=await purchased(o);
  assert.equal(after.data.status,action==='KEEP'?'PAYMENT_REVIEW_REQUIRED':'REVOKED');
  assert.deepEqual(after.data.refund_plan,before.data.refund_plan);assert.deepEqual(after.data.cases,before.data.cases);
  assert.equal(await revocations(),previousRevocations,'Payment uncertainty is not a new licence revocation decision');
  assert.equal((await db.execute('SELECT id FROM trade_journal WHERE order_id=?',[o.id]))[0].length,journalCount);
  bad(await call('GET','/stock/purchases/'+o.id+'/content'),'STOCK_LICENSE_NOT_ACTIVE');
  assert.deepEqual(ok(await call('GET','/trade/records/'+o.id)).data.contract,o.data.contract);
 });
 await t.test('new consent withdrawal hides catalog and stops another download without rewriting sold history',async()=>{const listing=await S.listing(),paid=await S.checkout(listing);await S.payment(paid);assert.equal((await call('GET','/stock/purchases/'+paid.id+'/content')).status,200);const before=await purchased(paid);await S.artists.withdraw(seller.ctx,{person_id:seller.person.id,party_id:seller.personal_party_id,record_id:S.consent.id,expected_version:S.consent.object_version,reason:'stop new use',operation_key:key()});assert.equal(ok(await call('GET','/stock/catalog',buyer,undefined,null)).items.length,0);assert.equal((await purchased(order)).data.license.duration,'PERPETUAL');bad(await call('GET','/stock/purchases/'+paid.id+'/content'),'STOCK_SALE_CONSENT_REQUIRED');const after=await purchased(paid);assert.equal(after.contract_sha256,before.contract_sha256);assert.equal(after.data.status,'ACTIVE');});
 await t.test('historical unpaid order retains original admission policy without admitting new purchases',async()=>{
  const S=await require('./helpers/stock-seed.cjs').seedStock(db,{ruleKey:'stock.legacy.synthetic',approvedSelfSaleEnv:env}),{buyer,buyer2,trade}=S;
  const listing=await S.listing(),old=await S.checkout(listing,buyer2);
  // Simulate a persisted pre-cutover purchase. Never mutate production or claim migration ran.
  const row=(await db.execute('SELECT data_json FROM stock_purchases WHERE order_id=?',[old.id]))[0][0];const data=typeof row.data_json==='string'?JSON.parse(row.data_json):row.data_json;delete data.seller_admission_policy;
  await db.execute('UPDATE stock_purchases SET data_json=?,data_sha256=? WHERE order_id=?',[JSON.stringify(data),digest(data),old.id]);
  await db.execute("UPDATE artist_records SET current_status='WITHDRAWN' WHERE id=?",[S.talentId]);
  const before=old.data.contract.content_sha256;await S.payment(old,buyer2);assert.equal((await trade.read(buyer2.ctx,{record_id:old.id,party_id:buyer2.personal_party_id})).data.contract.content_sha256,before);
  await assert.rejects(S.checkout(listing,buyer),{code:'STOCK_HALO_REVIEW_REQUIRED'});
  await db.execute("UPDATE artist_records SET current_status='APPROVED' WHERE id=?",[S.talentId]);
 });
 const out=process.env.JX_STOCK_HTTP_FIXTURES||path.resolve(__dirname,'../../../..','.local/stock-http-fixtures.json');await fs.mkdir(path.dirname(out),{recursive:true});await fs.writeFile(out,JSON.stringify({synthetic_only:true,cases:fixtures},null,2));
 }finally{if(web)await web.close();if(server)await new Promise(r=>server.close(r));if(db)await db.close();await control.query('DROP DATABASE IF EXISTS '+mysql.escapeId(name));await control.end();}
});
