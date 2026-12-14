'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {randomUUID:key,randomBytes}=require('node:crypto'),mysql=require('mysql2/promise');
const {openDatabase}=require('../src/infrastructure/database'),{migrate}=require('../src/infrastructure/database/migrator'),{digest,createRuleContent}=require('../src/modules/governance/content');
test('fulfilled audition keeps original referral and MCN across aftercare and independent settlement',{skip:!process.env.JX_MYSQL_TEST_ENV_FILE},async t=>{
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
   const res=await fetch((historicalRoute(url)?oldOrigin+'/api/v1':base)+url,{method,headers:{Authorization:'Bearer '+u.token,...party?{'X-Acting-Party':party}:{},...body!==undefined?{'Content-Type':'application/json','Idempotency-Key':op}:{},...version?{'If-Match':'"'+version+'"'}:{}},...body!==undefined?{body:JSON.stringify(body)}:{}}),json=(res.headers.get('content-type')||'').includes('application/json')?await res.json():null;if(!json)return {status:res.status,bytes:Buffer.from(await res.arrayBuffer())};
   const schema=res.status!==200?'ErrorResponse':url.startsWith('/finance/')?(url.endsWith('/balances')?'FinanceBalancesResponse':url.endsWith('/readiness')?'FinanceReadinessResponse':'FinanceRecordResponse'):url.startsWith('/engagement/')?'EngagementResponse':url.startsWith('/gigs/')?'GigRecordResponse':url==='/auditions/checkout'||url.startsWith('/trade/')?'TradeRecordResponse':'AuditionResponse';fixtures.push({method,path:new URL(base+url).pathname,schema,value:json});return {status:res.status,...json};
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
  async function patch(p,changes){const data={...p.data,...changes};await db.execute('UPDATE audition_records SET data_json=?,data_sha256=? WHERE id=?',[JSON.stringify(data),digest(data),p.id]);return ok(await call('GET','/auditions/records/'+p.id,buyer));}
  const action=(name,u,body={},party=u.personal_party_id)=>call('POST','/auditions/bookings/'+booking.id+'/'+name,u,body,party,booking.object_version).then(ok);
  const gate=()=>db.withTransaction(async tx=>{const C=require('../src/modules/auditions/context');await C.financeGate(tx,await C.order(tx,order.id));});
  const verification={parties_verified:true,contract_verified:true,amount_verified:true,evidence_verified:true};
  const freview=r=>call('POST','/finance/records/'+r.id+'/reviews',reviewer,{decision:'APPROVED',reason:'Independent synthetic finance review',verification},null,r.object_version).then(ok);
  const people=[[seller,seller.personal_party_id],[buyer,buyer.personal_party_id],[referrer,referrer.personal_party_id],[outsider,outsider.personal_party_id],[outsider,org.party_id]];
  async function confirm(r){for(const [u,party]of people)ok(await call('POST','/finance/records/'+r.id+'/confirmations',u,{content_sha256:r.content_sha256,decision:'APPROVED',reason:'Original participants confirm exact snapshot'},party,r.object_version));}
  const settle=()=>call('POST','/finance/agreements/'+agreement.id+'/settlements',seller,{period_reference:key(),note:'Synthetic fulfilled audition'},seller.personal_party_id,agreement.object_version);
  const balances=()=>call('GET','/finance/agreements/'+agreement.id+'/balances',seller).then(ok);
  let commission,settlement;
  await t.test('artist acceptance, arrival, reviewed six photos and one video precede actual buyer receipt',async()=>{
   booking=ok(await call('GET','/auditions/records/'+booking.id,seller));booking=await action('decision',seller,{decision:'ACCEPT',reason:'Synthetic actual booking acceptance'});
   // Appointment clock only is moved into the past; order/contract snapshots are not rewritten.
   booking=await patch(booking,{appointment:{...booking.data.appointment,starts_at:'2026-01-01T00:00:00.000Z',ends_at:'2026-01-01T01:00:00.000Z'}});
   booking=await action('travel',seller,{action:'ARRIVE',evidence_asset_ids:[S.arrival.id]});booking=await action('delivery',seller,{delivery:S.delivery});
   assert.equal((await call('GET','/auditions/bookings/'+booking.id+'/materials/'+S.delivery.photos[0],buyer)).error.code,'AUDITION_DELIVERY_REVIEW_REQUIRED');
   booking=await action('delivery-review',reviewer,{decision:'APPROVE',checks:{content_reviewed:true,files_viewable:true,consent_verified:true},reason:'Synthetic independent sample review'},null);
   assert.equal((await call('POST','/auditions/bookings/'+booking.id+'/receipt',buyer,{},buyer.personal_party_id,booking.object_version)).error.code,'AUDITION_RECEIPT_NOT_READY');
   for(const asset of [...S.delivery.photos,...S.delivery.videos]){const r=await call('GET','/auditions/bookings/'+booking.id+'/materials/'+asset,buyer);assert.equal(r.status,200);assert.ok(r.bytes.length);}
   booking=ok(await call('GET','/auditions/records/'+booking.id,buyer));booking=await action('receipt',buyer);booking=await action('confirm',buyer);assert.equal(booking.current_status,'FULFILLED');assert.equal(booking.performance_rights_granted,false);
   assert.equal(ok(await sync()).current_status,'PENDING');await assert.rejects(gate(),{code:'AUDITION_SETTLEMENT_NOT_READY'});
  });
  await t.test('T plus one permits audition gate but does not bypass original seven-day referral aftercare',async()=>{
   const proof=await S.supply.upload(seller.ctx,{party_id:seller.personal_party_id,purpose:'RIGHTS_EVIDENCE',media_type:'text/plain',body:Buffer.from('Synthetic original audition agreement'),operation_key:key()});
   agreement=ok(await call('POST','/finance/agreements',seller,{source_type:'ORDER',source_id:order.id,previous_agreement_id:null,environment:'PRODUCTION',rule_id:ruleId,rules:{version:'synthetic-fulfilled',settlement_at:'2020-01-01T00:00:00.000Z',release_condition:'DELIVERY_ACCEPTED',terms:'Original audition allocation only',lines:[{line_id:'audition',allocation:order.data.quote.marketplace_finance.allocation,deductions:[]}]},evidence_asset_id:proof.id}));agreement=await freview(agreement);await confirm(agreement);
   booking=await patch(booking,{fulfilled_at:new Date(Date.now()-2*86400000).toISOString()});await gate();assert.equal(ok(await sync()).current_status,'PENDING');assert.equal((await settle()).error.code,'REFERRAL_AFTERCARE_NOT_READY');
   assert.equal((await db.execute('SELECT COUNT(*) n FROM finance_entries WHERE agreement_id=?',[agreement.id]))[0][0].n,'0');
  });
  await t.test('matured normal delivery accrues original referral and agency shares, independent settlement does not pay',async()=>{
   booking=await patch(booking,{fulfilled_at:new Date(Date.now()-8*86400000).toISOString()});commission=ok(await sync());assert.equal(commission.current_status,'ACCRUED');assert.equal(commission.data.amount_minor,1000);
   settlement=await freview(ok(await settle()));await confirm(settlement);const view=await balances(),amounts=Object.fromEntries(view.items.map(x=>[x.party_id,x.accrued_minor]));
   assert.equal(amounts[seller.personal_party_id],6240);assert.equal(amounts[org.party_id],1560);assert.equal(amounts[outsider.personal_party_id],1200);assert.equal(amounts[referrer.personal_party_id],1000);assert.equal(Object.values(amounts).reduce((n,x)=>n+x,0),10000);assert.ok(!(replacement.party_id in amounts));assert.ok(view.items.every(x=>x.paid_minor===0));
   const ready=ok(await call('GET','/finance/agreements/'+agreement.id+'/readiness',seller));assert.equal(ready.business_gate.reason_code,'MARKETPLACE_PAYOUT_NOT_ENABLED');
   assert.equal((await call('POST','/finance/agreements/'+agreement.id+'/payouts',seller,{recipient_party_id:referrer.personal_party_id,amount_minor:1000,destination_asset_id:agreement.data.evidence_asset_id,note:'Must remain disabled'},seller.personal_party_id,agreement.object_version)).error.code,'MARKETPLACE_PAYOUT_NOT_ENABLED');
  });
  await t.test('repeated reconciliation preserves original attribution, exact settlement and own-only balances',async()=>{
   const before=(await db.execute('SELECT COUNT(*) n FROM finance_entries WHERE agreement_id=?',[agreement.id]))[0][0].n;await settle();const c=ok(await sync());assert.equal(c.id,commission.id);assert.equal(c.object_version,commission.object_version);assert.equal(c.data.attribution.referrer_party_id,referrer.personal_party_id);assert.equal((await db.execute('SELECT COUNT(*) n FROM finance_entries WHERE agreement_id=?',[agreement.id]))[0][0].n,before);
   const own=ok(await call('GET','/finance/agreements/'+agreement.id+'/balances',referrer));assert.deepEqual(own.items.map(x=>x.party_id),[referrer.personal_party_id]);assert.equal(own.items[0].accrued_minor,1000);assert.equal(own.items[0].available_minor,0);
   assert.equal((await call('GET','/finance/records/'+agreement.id,referrer,undefined,replacement.party_id)).status,404);const current=ok(await call('GET','/trade/records/'+order.id,buyer));assert.deepEqual(current.data.contract,order.data.contract);assert.deepEqual(current.data.quote,order.data.quote);const old=ok(await call('GET','/finance/records/'+settlement.id,seller));assert.deepEqual(old.data,settlement.data);
   records.push({order_id:order.id,booking_id:booking.id,commission_id:c.id,agreement_id:agreement.id,settlement_id:settlement.id,original_mcn_party_id:org.party_id,new_mcn_party_id:replacement.party_id,original_referrer_party_id:referrer.personal_party_id,total_minor:10000,supplier_minor:6240,mcn_minor:1560,platform_minor:1200,referral_minor:1000,paid_minor:0,payout_gate:'MARKETPLACE_PAYOUT_NOT_ENABLED',contract_sha256:digest(order.data.contract)});
  });
  await t.test('same fulfilled audition original agency dashboard and independent partial refund',async child=>require('./support/mcn-fulfilled-income.cjs').verify({t:child,db,base,S,type:'AUDITION',order,booking,owner:outsider,org,replacementOwner:referrer,replacement,artist:seller,buyer,reviewer,trade:sales,agreement,settle,reviewSettlement:freview,confirm,sync:()=>sync().then(ok)}));
  const out=path.resolve(__dirname,'../../../../.local');await fs.mkdir(out,{recursive:true});await fs.writeFile(path.join(out,'referral-audition-fulfilled-http.json'),JSON.stringify({synthetic_only:true,cases:fixtures},null,2));await fs.writeFile(path.join(out,'referral-audition-fulfilled-records.json'),JSON.stringify({synthetic_only:true,real_services:false,frontend_run:false,records,limits:['Identity, MCN qualification, media and PRODUCTION-labelled payment receipts are synthetic','Appointment/fulfilled timestamps advanced only after actual business actions; not real elapsed days','Business and finance actions HTTP; no marketplace payout or actual recovery enabled','No real device, quality acceptance or independent maintainer review']},null,2));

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
 }finally{if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}if(db)await db.close();await control.query('DROP DATABASE IF EXISTS '+mysql.escapeId(name));await control.end();}
});
