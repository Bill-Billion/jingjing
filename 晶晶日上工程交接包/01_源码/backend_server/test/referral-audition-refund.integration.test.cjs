'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {randomUUID:key,randomBytes}=require('node:crypto'),mysql=require('mysql2/promise');
const {openDatabase}=require('../src/infrastructure/database'),{migrate}=require('../src/infrastructure/database/migrator'),{digest,createRuleContent}=require('../src/modules/governance/content');
test('declined audition after MCN replacement closes original referral only after verified full refund',{skip:!process.env.JX_MYSQL_TEST_ENV_FILE},async t=>{
 const env=JSON.parse(await fs.readFile(process.env.JX_MYSQL_TEST_ENV_FILE,'utf8'));for(const [k,v]of Object.entries({NODE_ENV:'test',MYSQL_HOST:'127.0.0.1',MYSQL_PORT:'33316',MYSQL_USER:'jx_local',MYSQL_DATABASE:'jx_dev'}))assert.equal(env[k],v);
 const name='jx_test_'+process.pid+'_'+randomBytes(6).toString('hex'),control=await mysql.createConnection({host:env.MYSQL_HOST,port:Number(env.MYSQL_PORT),user:env.MYSQL_USER,password:env.MYSQL_PASSWORD,database:env.MYSQL_DATABASE});let db,server;
 try{
  await control.query('CREATE DATABASE '+mysql.escapeId(name)+' CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin');db=await openDatabase({...env,MYSQL_DATABASE:name});const priorHistory=await require('./helpers/v3-history.cjs').beginHistory(db,env);t.after(()=>priorHistory.stopApis());
  const S=await require('./helpers/auditions-seed.cjs').seedAuditions(db),{seller,buyer,buyer2:referrer,reviewer,outsider}=S;
  // New-contract test configuration is distinct; do not rewrite the helper's historical 6.6% rule.
  const ruleId=key(),ruleContent=createRuleContent({id:ruleId,rule_key:'audition.referral.modern.synthetic',version:'1',terms:{audition:S.rules,marketplace_finance:{model:'V5_TWO_LAYER',product_type:'AUDITION',fee_base:'NET_PAID',platform_party_id:outsider.personal_party_id,platform_bps:2200,referral_bps:1000,rounding:'HALF_UP_PLATFORM_REMAINDER'}}});
  await db.execute('INSERT INTO governance_rules(id,rule_key,version_label,content_json,effective_at,created_by,current_status) VALUES (?,?,?,?,?,?,?)',[ruleId,'audition.referral.modern.synthetic','1',JSON.stringify(ruleContent),'2020-01-01 00:00:00',outsider.account_id,'EFFECTIVE']);
  for(const u of [outsider,reviewer])await require('../src/modules/governance/operator-access').maintainOperatorGrant(db,{account_id:u.account_id,action:'ENGAGEMENT_REVIEW',enabled:true,expected_version:0,expires_at:null,authority_ref:'synthetic:audition-referral',reason:'Isolated test permission'});
  await S.person(reviewer);
  const org=await S.parties.createOrganization(outsider.ctx,{display_name:'Synthetic original audition agency',operation_key:key()}),replacement=await S.parties.createOrganization(referrer.ctx,{display_name:'Synthetic replacement audition agency',operation_key:key()});
  for(const p of [org,replacement])await db.execute("INSERT INTO party_capabilities(party_id,code,current_status) VALUES (?,'MCN','ACTIVE')",[p.party_id]);
  // Retired issuance is allowed only in this predecessor database.
  const sales=priorHistory.writer('trade/repository','createTradeRepository',{resolvePrincipal:S.resolvePrincipal});
  const legacyServer=await priorHistory.openApi({secret:S.secret,supplyStorageFactory:S.storageFactory});
  const oldOrigin='http://127.0.0.1:'+legacyServer.address().port;
  const historicalRoute=path=>/^\/(?:engagement\/referrals|finance|auditions|stock\/checkout|trade\/quotes)(?:\/|$)/.test(path);
  server=require('../src/http/account-api').createAccountApi({db,secret:S.secret,supplyStorageFactory:S.storageFactory}).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port+'/api/v1',fixtures=[],records=[];
  async function call(method,url,u,body,party=u.personal_party_id,version,op=key()){
   const res=await fetch((historicalRoute(url)?oldOrigin+'/api/v1':base)+url,{method,headers:{Authorization:'Bearer '+u.token,...party?{'X-Acting-Party':party}:{},...body!==undefined?{'Content-Type':'application/json','Idempotency-Key':op}:{},...version?{'If-Match':'"'+version+'"'}:{}},...body!==undefined?{body:JSON.stringify(body)}:{}}),json=await res.json();
   const schema=res.status!==200?'ErrorResponse':url.startsWith('/engagement/')?'EngagementResponse':url.startsWith('/gigs/')?'GigRecordResponse':url==='/auditions/checkout'||url.startsWith('/trade/')?'TradeRecordResponse':'AuditionResponse';fixtures.push({method,path:new URL(base+url).pathname,schema,value:json});return {status:res.status,...json};
  }
  const ok=x=>{assert.equal(x.status,200,JSON.stringify(x));return x.data;};
  async function relation(owner,party){const proof=await S.supply.upload(owner.ctx,{party_id:party,purpose:'REVIEW_EVIDENCE',media_type:'text/plain',body:Buffer.from('Synthetic explicit agency terms'),operation_key:key()});let r=ok(await call('POST','/gigs/relations',owner,{artist_party_id:seller.personal_party_id,scope:'COMMERCIAL',valid_from:'2020-01-01T00:00:00.000Z',valid_until:'2099-01-01T00:00:00.000Z',exclusive:false,terms:'Synthetic agreed agency',commission:{platform_bps:2200,mcn_bps:0},v5_terms:{version:'V5',supply_share_bps:2000},evidence_asset_ids:[proof.id]},party));return ok(await call('POST','/gigs/relations/'+r.id+'/decision',seller,{decision:'ACCEPT',reason:'Artist accepts exact agency'},seller.personal_party_id,r.object_version));}
  let original=await relation(outsider,org.party_id),newRelation,rule,offer,booking,order,payment,refund,agreement;
  rule=ok(await call('POST','/engagement/rules',outsider,{rule:{...require('./helpers/engagement-rule.cjs'),version:'synthetic-audition-referral',referral_contract_policy:'CONTRACT_20261029',referral_bps:{STOCK:1000,AUDITION:1000,CUSTOMIZATION:1000,COMMERCIAL:1000}}},null));rule=ok(await call('POST','/engagement/rules/'+rule.id+'/review',reviewer,{decision:'APPROVE',reason:'Independent synthetic rule'},null,rule.object_version));
  async function click(u){const link=ok(await call('POST','/engagement/referrals/links',u,{target_party_id:seller.personal_party_id,category:'AUDITION',rule_id:rule.id}));return ok(await call('POST','/engagement/referrals/clicks',buyer,{link_id:link.id}));}
  const sync=()=>call('POST','/engagement/referrals/sync',referrer,{order_id:order.id});
  await t.test('original referral and agency are captured by an independently reviewed paid booking',async()=>{
   await click(referrer);offer=ok(await call('POST','/auditions/offers',seller,{offer:{...S.offer,rule_id:ruleId}}));offer=ok(await call('POST','/auditions/offers/'+offer.id+'/reviews',reviewer,{decision:'APPROVE',reason:'Synthetic reviewed offer'},null,offer.object_version));
   booking=ok(await call('POST','/auditions/bookings',buyer,{offer_id:offer.id,offer_sha256:offer.content_sha256,appointment:S.appointment}));booking=ok(await call('POST','/auditions/bookings/'+booking.id+'/reviews',reviewer,{decision:'APPROVE',checks:{purpose_verified:true,venue_verified:true,adult_parties_verified:true},reason:'Independent synthetic safety review'},null,booking.object_version));
   order=ok(await call('POST','/auditions/checkout',buyer,{booking_id:booking.id,booking_sha256:booking.content_sha256,channel:'ALIPAY'}));assert.equal(order.data.quote.referral.referrer_party_id,referrer.personal_party_id);assert.equal(order.data.quote.marketplace_finance.allocation.mcn_party_id,org.party_id);
   assert.equal(ok(await sync()).current_status,'PENDING'); // No receipt is not a full refund.
   const config={...S.config,environment:'PRODUCTION'};payment=await sales.preparePayment(buyer.ctx,{party_id:buyer.personal_party_id,order_id:order.id,installment_key:'audition',operation_key:key()},config);await sales.applyPayment({...config,payment_id:payment.id,currency:'CNY',amount_minor:10000,transaction_id:'synthetic-local:'+payment.id,status:'SUCCEEDED',product_id:null,app_account_token:null});assert.equal(ok(await sync()).current_status,'PENDING');
  });
  await t.test('agency replacement and later referral click cannot claim the original booking',async()=>{
   original=ok(await call('POST','/gigs/relations/'+original.id+'/decision',seller,{decision:'END',reason:'Synthetic agency replacement'},seller.personal_party_id,original.object_version));newRelation=await relation(referrer,replacement.party_id);await click(reviewer);
   const old=ok(await call('GET','/trade/records/'+order.id,buyer));assert.deepEqual(old.data.contract,order.data.contract);assert.deepEqual(old.data.quote,order.data.quote);assert.equal((await call('POST','/engagement/referrals/sync',reviewer,{order_id:order.id})).status,404);
   const dashboard=ok(await call('GET','/engagement/mcn/dashboard?order_id='+order.id,referrer,undefined,replacement.party_id));assert.deepEqual(dashboard.orders,[]);
  });
  await t.test('decline and reviewed refund request keep commission pending until money is verified returned',async()=>{
   booking=ok(await call('GET','/auditions/records/'+booking.id,seller));booking=ok(await call('POST','/auditions/bookings/'+booking.id+'/decision',seller,{decision:'DECLINE',reason:'Synthetic performer cannot accept'},seller.personal_party_id,booking.object_version));
   assert.equal(booking.data.fulfilled_at,null);refund=ok(await call('GET','/trade/records/'+booking.data.refund_id,buyer));refund=ok(await call('POST','/trade/records/'+refund.id+'/reviews',reviewer,{decision:'APPROVED',reason:'Independent full refund approval'},null,refund.object_version));
   assert.equal(ok(await sync()).current_status,'PENDING');await S.trade.claim(reviewer.ctx,refund.id,null,'REFUND');assert.equal(ok(await sync()).current_status,'PENDING');
  });
  await t.test('verified full refund closes zero referral without inventing fulfillment or changing attribution',async()=>{
   const proof={...refund.data,refund_id:refund.id,status:'SUCCEEDED'};await sales.applyRefund(refund.id,proof);await sales.applyRefund(refund.id,proof);
   const b=ok(await call('GET','/auditions/records/'+booking.id,buyer));assert.equal(b.current_status,'REFUNDED');assert.equal(b.data.fulfilled_at,null);
   const c=ok(await sync());assert.equal(c.current_status,'REVERSED');assert.equal(c.data.amount_minor,0);assert.equal(c.data.attribution.referrer_party_id,referrer.personal_party_id);assert.equal(c.data.paid_out_minor,0);
   records.push({case:'DECLINED_FULL_REFUND_NO_FULFILLMENT',order_id:order.id,booking_id:booking.id,refund_id:refund.id,commission_id:c.id,original_mcn_party_id:org.party_id,replacement_mcn_party_id:replacement.party_id,original_referrer_party_id:referrer.personal_party_id,received_minor:10000,refunded_minor:10000,commission_minor:0,fulfilled_at:null});
  });
  await t.test('a payment-review hold does not become a completed refund merely because the journal net is zero',async()=>{
   // Administrative state fixture; no fabricated provider event or live review is asserted.
   await db.execute("UPDATE trade_records SET current_status='PAYMENT_REVIEW_REQUIRED' WHERE id=?",[order.id]);
   try{assert.equal(ok(await sync()).current_status,'PENDING');await assert.rejects(db.withTransaction(async tx=>{const o=await require('../src/modules/engagement/facts').order(tx,order.id);await priorHistory.referral('settlementReady')(tx,o);}),{code:'REFERRAL_AFTERCARE_NOT_READY'});}
   finally{await db.execute("UPDATE trade_records SET current_status='REFUNDED' WHERE id=?",[order.id]);}
   assert.equal(ok(await sync()).current_status,'REVERSED');
  });
  await t.test('original parties can reconcile zero old-order balance after verified refund',async()=>{
   const finance=priorHistory.writer('settlement/repository','createSettlementRepository',{resolvePrincipal:S.resolvePrincipal}),proof=await S.supply.upload(seller.ctx,{party_id:seller.personal_party_id,purpose:'RIGHTS_EVIDENCE',media_type:'text/plain',body:Buffer.from('Synthetic old-order zero balance reconciliation'),operation_key:key()});
   agreement=await finance.agreement(seller.ctx,{party_id:seller.personal_party_id,source_type:'ORDER',source_id:order.id,previous_agreement_id:null,environment:'PRODUCTION',rule_id:ruleId,rules:{version:'synthetic-zero',settlement_at:'2020-01-01T00:00:00.000Z',release_condition:'DELIVERY_ACCEPTED',terms:'Original zero balance only',lines:[{line_id:'audition',allocation:order.data.quote.marketplace_finance.allocation,deductions:[]}]},evidence_asset_id:proof.id,operation_key:key()});agreement=await finance.review(reviewer.ctx,{record_id:agreement.id,expected_version:agreement.object_version,decision:'APPROVED',reason:'Independent synthetic agreement',verification:{parties_verified:true,contract_verified:true,amount_verified:true,evidence_verified:true},operation_key:key()});
   for(const [u,party] of [[seller,seller.personal_party_id],[buyer,buyer.personal_party_id],[referrer,referrer.personal_party_id],[outsider,outsider.personal_party_id],[outsider,org.party_id]])await finance.confirm(u.ctx,{record_id:agreement.id,party_id:party,expected_version:agreement.object_version,content_sha256:agreement.content_sha256,decision:'APPROVED',reason:'Confirm original parties',operation_key:key()});
   const settle=()=>finance.settle(seller.ctx,{record_id:agreement.id,party_id:seller.personal_party_id,expected_version:agreement.object_version,period_reference:key(),note:'Original fully refunded balance',operation_key:key()});await settle();const balances=await finance.balances(seller.ctx,{record_id:agreement.id,party_id:seller.personal_party_id});assert.ok(balances.items.every(x=>x.accrued_minor===0));assert.ok(!balances.items.some(x=>x.party_id===replacement.party_id));const before=(await db.execute('SELECT COUNT(*) n FROM finance_entries WHERE agreement_id=?',[agreement.id]))[0][0].n;await settle();assert.equal((await db.execute('SELECT COUNT(*) n FROM finance_entries WHERE agreement_id=?',[agreement.id]))[0][0].n,before);
   records.push({case:'OLD_PARTICIPANTS_ZERO_SETTLEMENT',order_id:order.id,agreement_id:agreement.id,all_accrual_zero:true,no_actual_payout:true,repository_finance_steps:true});
  });
  const out=path.resolve(__dirname,'../../../../.local');await fs.mkdir(out,{recursive:true});await fs.writeFile(path.join(out,'referral-audition-refund-http.json'),JSON.stringify({synthetic_only:true,cases:fixtures},null,2));await fs.writeFile(path.join(out,'referral-audition-refund-records.json'),JSON.stringify({synthetic_only:true,real_services:false,frontend_run:false,records,limits:['Identity, MCN qualification and provider receipts are synthetic; no real payment service used','No audition fulfillment occurred; this verifies declined full refund','Business/referral actions HTTP, trusted receipts and financial agreement via repository; no complete device or independent financial acceptance']},null,2));

  await t.test('V3 preserves the original attribution and rejects a new cash referral',async()=>{
   assert.ok(await priorHistory.upgrade()>0);
   const options={resolvePrincipal:S.resolvePrincipal};
   const current=require('../src/modules/trade/repository').createTradeRepository(db,options);
   const original=order;
   const latest=await current.read(buyer.ctx,{record_id:original.id,party_id:original.buyer_party_id});
   assert.ok(original.data.quote.referral);
   assert.deepEqual(latest.data.quote.referral,original.data.quote.referral);
   const links=require('../src/modules/engagement/repository').createEngagementRepository(db,options);
   await assert.rejects(links.referralLink(referrer.ctx,{party_id:referrer.personal_party_id,target_party_id:original.merchant_party_id,
    category:'AUDITION',rule_id:rule.id,operation_key:key()}),{code:'NEW_REFERRAL_DISABLED'});
  });
 }finally{if(server)await new Promise(r=>server.close(r));if(db)await db.close();await control.query('DROP DATABASE IF EXISTS '+mysql.escapeId(name));await control.end();}
});
