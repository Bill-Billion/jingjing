"use strict";
const {randomUUID:key,randomBytes,createHash}=require('node:crypto');
const {digest,createRuleContent}=require('../../src/modules/governance/content');
async function seedStock(db,{ruleKey='stock.synthetic',marketplaceFinance=null,approvedSelfSaleEnv=null,priorHistory=null}={}){
 const principals=new Map(),resolvePrincipal=async ctx=>principals.get(ctx),secret=randomBytes(32).toString('base64');
 const parties=require('../../src/modules/party/repository').createPartyRepository(db,{resolvePrincipal}),auth=require('../../src/modules/auth/repository').createAuthRepository(db,{secret});
 const artists=require('../../src/modules/artists/repository').createArtistRepository(db,{resolvePrincipal}),stock=require('../../src/modules/stock/repository').createStockRepository(db,{resolvePrincipal}),trade=priorHistory?priorHistory.writer('trade/repository','createTradeRepository',{resolvePrincipal}):require('../../src/modules/trade/repository').createTradeRepository(db,{resolvePrincipal});
 const users=[];for(const display_name of ['synthetic seller','synthetic buyer','synthetic reviewer','synthetic outsider','synthetic buyer2']){const ctx={};principals.set(ctx,{subject_ref:'synthetic:'+key()});const u={ctx,...await parties.registerAccount(ctx,{display_name}),token:randomBytes(32).toString('base64url')};users.push(u);await db.execute('INSERT INTO auth_sessions(token_hash,account_id,expires_ms) VALUES (?,?,ROUND(UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))*1000)+3600000)',[auth.secure.digest('token',u.token),u.account_id]);}
 const [seller,buyer,reviewer,outsider,buyer2]=users;
 for(const action of ['ARTIST_REVIEW_RIGHTS','ARTIST_REVIEW_HALO','SUPPLY_REVIEW_RIGHTS','SUPPLY_REVIEW_CONTENT','TRADE_REVIEW','TRADE_REFUND'])await require('../../src/modules/governance/operator-access').maintainOperatorGrant(db,{account_id:reviewer.account_id,action,enabled:true,expected_version:0,expires_at:null,authority_ref:'synthetic:stock',reason:'isolated test only'});
 const bytes=new Map(),storageFactory=()=>({put:async i=>{bytes.set(i.key,i.body);return {key:i.key,sha256:createHash('sha256').update(i.body).digest('hex'),size:i.body.length};},getBuffer:async k=>bytes.get(k)});
 const supply=require('../../src/modules/works/assets').createSupplyAssets({db,repository:require('../../src/modules/works/repository').createSupplyRepository(db,{resolvePrincipal}),storageFactory});
 async function person(u,verify=true){const p=await artists.createPerson(u.ctx,{party_id:u.personal_party_id,display_name:'synthetic person',operation_key:key()});if(verify){const r=await artists.prepareIdentity(u.ctx,{person_id:p.id,party_id:u.personal_party_id,session_ref:'synthetic:'+key(),operation_key:key()});await artists.applyIdentity(r.id,{request_key:r.data.request_key,person_id:p.id,status:'VERIFIED',issuer:'synthetic-provider',subject_fingerprint:randomBytes(32).toString('hex'),age_band:'ADULT',valid_until:'2099-01-01T00:00:00.000Z',evidence_ref:'synthetic:identity',liveness_verified:true,phone_verified:true});}return p;}
 seller.person=await person(seller);buyer.person=await person(buyer);buyer2.person=await person(buyer2);
 const evidence=await supply.upload(seller.ctx,{party_id:seller.personal_party_id,purpose:'CONSENT_EVIDENCE',media_type:'text/plain',body:Buffer.from('synthetic evidence only'),operation_key:key()});
 const reviewArtist=r=>artists.review(reviewer.ctx,{person_id:seller.person.id,record_id:r.id,expected_version:r.object_version,decision:'APPROVE',reason:'independent synthetic review',operation_key:key()});
 const halo=await reviewArtist(await artists.requestHalo(seller.ctx,{person_id:seller.person.id,party_id:seller.personal_party_id,level:1,ownership_promise:true,evidence_asset_ids:[evidence.id],service_id:null,operation_key:key()}));
 const talentId=key(),talentData={level:2,valid_from:'2020-01-01T00:00:00.000Z',valid_until:'2099-01-01T00:00:00.000Z',synthetic_only:true,review:{decision:'APPROVE',reviewed_by:reviewer.account_id,reason:'Isolated fixture only; not actual human certification'}};
 await db.execute("INSERT INTO artist_records(id,person_id,kind,created_by,current_status,data_json,data_sha256) VALUES (?,?,'HALO',?,'APPROVED',?,?)",[talentId,seller.person.id,seller.account_id,JSON.stringify(talentData),digest(talentData)]);
 const avatar=await artists.createAvatar(seller.ctx,{person_id:seller.person.id,party_id:seller.personal_party_id,display_name:'synthetic avatar',operation_key:key()});
 const consent=await reviewArtist(await artists.declareConsent(seller.ctx,{person_id:seller.person.id,party_id:seller.personal_party_id,avatar_id:avatar.id,consent:{features:['FACE','VOICE'],purposes:['STOCK_LICENSE','PUBLIC_DISPLAY'],grantee_party_id:seller.personal_party_id,territories:['WORLDWIDE'],valid_from:'2020-01-01T00:00:00.000Z',valid_until:'2099-01-01T00:00:00.000Z',terms:'synthetic stock consent only',evidence_asset_ids:[evidence.id]},operation_key:key()}));
 const ruleId=key(),rule=createRuleContent({id:ruleId,rule_key:ruleKey,version:'1',terms:{explicit:'synthetic stock terms',...(marketplaceFinance?{marketplace_finance:{model:'V5_TWO_LAYER',product_type:'STOCK_VIDEO',fee_base:'NET_PAID',platform_party_id:reviewer.personal_party_id,platform_bps:1800,referral_bps:0,rounding:'HALF_UP_PLATFORM_REMAINDER',...marketplaceFinance}}:{})}});await db.execute('INSERT INTO governance_rules(id,rule_key,version_label,content_json,effective_at,created_by,current_status) VALUES (?,?,?,?,?,?,?)',[ruleId,ruleKey,'1',JSON.stringify(rule),'2020-01-01 00:00:00',seller.account_id,'EFFECTIVE']);
 const specification={version:'synthetic-v1',stock_license:{scope:'PERSONAL_NONCOMMERCIAL',exclusive:false,territory:'WORLDWIDE',duration:'PERPETUAL',personal_social_sharing:true,acceptance_hours:72,aftercare_terms:'Synthetic: rights or delivery failure requires independent full-refund review.'},terms:'Synthetic only; no commercial rights, no new generated works.'};
 let spec=await trade.createSpec(seller.ctx,{party_id:seller.personal_party_id,previous_spec_id:null,title:'synthetic finished video',provider_party_id:seller.personal_party_id,line_kind:'OTHER',unit_minor:100,currency:'CNY',specification,product_profile:{version:'V5',type:'STOCK_VIDEO'},operation_key:key()});spec=await trade.review(reviewer.ctx,{record_id:spec.id,expected_version:spec.object_version,decision:'APPROVED',reason:'synthetic independent',operation_key:key()});

 await require('../../src/modules/governance/operator-access').maintainOperatorGrant(db,{account_id:buyer2.account_id,action:'SUPPLY_REVIEW_RIGHTS',enabled:true,expected_version:0,expires_at:null,authority_ref:'synthetic:stock-publication',reason:'isolated test only'});
 async function publishSales(sellerParty,specId,selectedRule=ruleId){let r=await stock.createSalesPublication(buyer2.ctx,{seller_party_id:sellerParty,spec_id:specId,rule_id:selectedRule,title:'Synthetic stock licence',terms:'Synthetic personal non-commercial terms, no real rights.',operation_key:key()});return stock.reviewSalesPublication(reviewer.ctx,{record_id:r.id,expected_version:r.object_version,decision:'APPROVED',reason:'Independent synthetic publication review',operation_key:key()});}
 const publication=await publishSales(seller.personal_party_id,spec.id);
 const file=await supply.upload(seller.ctx,{party_id:seller.personal_party_id,purpose:'WORK_CONTENT',media_type:'video/mp4',body:Buffer.from('synthetic full video bytes NOT PLAYABLE'),operation_key:key()});
 const preview=await supply.upload(seller.ctx,{party_id:seller.personal_party_id,purpose:'WORK_CONTENT',media_type:'video/mp4',body:Buffer.from('synthetic preview bytes NOT WATERMARKED OR PLAYABLE'),operation_key:key()});
 const listingInput={party_id:seller.personal_party_id,spec_id:spec.id,rule_id:ruleId,description:'synthetic only',city:'synthetic city',seller_person_id:seller.person.id,file_id:file.id,preview_file_id:preview.id,participants:[{person_id:seller.person.id,avatar_id:avatar.id,consent_id:consent.id}],rights_evidence_ids:[evidence.id],qualification:{minimum_halo_level:1,source_ref:'user decision 2026-10-19'},payment_window_minutes:30,apple_product_id:null};
 async function reviewListing(r,channel){return stock.review(reviewer.ctx,{record_id:r.id,expected_version:r.object_version,channel,decision:'APPROVED',reason:'synthetic review, not actual media validation',verification:channel==='RIGHTS'?{rights_verified:true,all_people_authorized:true,seller_qualified:true,source_sha256:r.data.files.full_sha256}:{content_verified:true,preview_watermark_verified:true,ai_labels_verified:true,source_sha256:r.data.files.full_sha256},operation_key:key()});}
 async function listing(){let r=await stock.create(seller.ctx,{...listingInput,operation_key:key()});r=await reviewListing(r,'RIGHTS');return reviewListing(r,'CONTENT');}
 async function checkout(r,u=buyer){return trade.stockCheckout(u.ctx,{party_id:u.personal_party_id,listing_id:r.id,offer_sha256:r.content_sha256,channel:'ALIPAY',operation_key:key()});}
 const config={provider:'ALIPAY',environment:'SANDBOX',app_id:'synthetic.app',merchant_id:'synthetic.merchant',merchant_party_id:seller.personal_party_id,config_revision:'test'};
 // Explicit opt-in solely for tests of an independently reviewed, self-operated stock item.
 // Keep the ordinary fixture unapproved so it still exercises the default denial.
 function approveStock(prepaid,...specs){
  require('node:assert/strict').ok(approvedSelfSaleEnv);
  const merchant=seller.personal_party_id;
  const binding=require('../../src/modules/trade/commerce').registerSandbox(db,
    {...approvedSelfSaleEnv,MYSQL_DATABASE:db.database,JX_PAYMENT_SIMULATOR_ENABLED:'true'},merchant,
    specs.map(spec=>({spec_id:spec.id,version:spec.object_version,type:'STOCK_VIDEO',channels:prepaid?['ALIPAY','CUSTODY']:['ALIPAY'],
      seller_party_id:merchant,payee_party_id:merchant,responsible_party_id:merchant,
      provider_party_id:merchant,rights_approved:true})),prepaid);
  config.app_id=config.merchant_id='SIMULATED_ONLY';
  return binding;
 }
 const approveSelfStock=(...items)=>approveStock(false,...items),approvePrepaid=(...extra)=>approveStock(true,spec,...extra);
 if(approvedSelfSaleEnv)approveSelfStock(spec);
 async function payment(order,u=buyer,apply=true){const p=await trade.preparePayment(u.ctx,{party_id:u.personal_party_id,order_id:order.id,installment_key:'stock',operation_key:key()},config);const proof={...config,payment_id:p.id,currency:'CNY',amount_minor:100,transaction_id:'synthetic.'+p.id,status:'SUCCEEDED',product_id:null,app_account_token:null};if(apply){
   if(approvedSelfSaleEnv)await trade.claim(u.ctx,p.id,u.personal_party_id,'PAYMENT');
   await trade.applyPayment(proof);
  }return {payment:p,proof};}
 return {approvePrepaid,approveSelfStock,talentId,talentData,publishSales,publication,principals,resolvePrincipal,secret,users,seller,buyer,reviewer,outsider,buyer2,artists,stock,trade,bytes,storageFactory,supply,halo,avatar,consent,spec,file,preview,evidence,ruleId,listingInput,reviewListing,listing,checkout,payment,config,person};
}
module.exports={seedStock};
