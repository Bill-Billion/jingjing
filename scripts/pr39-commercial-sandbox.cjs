'use strict';
// Isolated synthetic fixture for the real commercial browser check. Never uses production configuration.
const backendRoot=require('node:path').resolve(__dirname,'../晶晶日上工程交接包/01_源码/backend_server');
const backendRequire=require('node:module').createRequire(require('node:path').join(backendRoot,'test/gigs.integration.test.cjs'));
require(require('node:path').join(backendRoot,'scripts/test-network-guard.cjs'));
const assert=backendRequire('node:assert/strict'),fs=backendRequire('node:fs/promises'),path=backendRequire('node:path');
const {randomUUID:key,randomBytes,createHash}=backendRequire('node:crypto'),mysql=backendRequire('mysql2/promise');
const {openDatabase}=backendRequire('../src/infrastructure/database');
const {createPartyRepository}=backendRequire('../src/modules/party/repository'),{createAuthRepository}=backendRequire('../src/modules/auth/repository');
const {maintainOperatorGrant}=backendRequire('../src/modules/governance/operator-access'),{createAccountApi}=backendRequire('../src/http/account-api');
const {createTradeRepository}=backendRequire('../src/modules/trade/repository'),{createRuleContent}=backendRequire('../src/modules/governance/content');
const {createSupplyRepository}=backendRequire('../src/modules/works/repository'),{createSupplyAssets}=backendRequire('../src/modules/works/assets');

const modern=true,amount=Number(process.env.JX_SYNTHETIC_AMOUNT||10001);assert([10000,10001].includes(amount));
async function main(){
 const env=JSON.parse(await fs.readFile(process.env.JX_MYSQL_TEST_ENV_FILE,'utf8'));assert.equal(env.NODE_ENV,'test');assert.equal(env.MYSQL_HOST,'127.0.0.1');assert.equal(env.MYSQL_DATABASE,'jx_dev');
 const name=`jx_test_${process.pid}_${randomBytes(6).toString('hex')}`,control=await mysql.createConnection({host:env.MYSQL_HOST,port:Number(env.MYSQL_PORT),user:env.MYSQL_USER,password:env.MYSQL_PASSWORD,database:env.MYSQL_DATABASE});let db,server;
 try{
 await control.query('CREATE DATABASE '+mysql.escapeId(name)+' CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin');db=await openDatabase({...env,MYSQL_DATABASE:name});const history=await backendRequire('./helpers/v3-history.cjs').beginHistory(db,env);
 const principals=new Map(),resolvePrincipal=async ctx=>principals.get(ctx),parties=createPartyRepository(db,{resolvePrincipal}),secret=randomBytes(32).toString('base64'),auth=createAuthRepository(db,{secret}),supply=createSupplyRepository(db,{resolvePrincipal});
 const tradeOptions={resolvePrincipal,marketplaceContractPolicy:'CONTRACT_20261029'};
 let trade=history.writer('trade/repository','createTradeRepository',tradeOptions);
 const people=[];for(const label of ['supplier','buyer','mcn','reviewer','rule-author','outsider']){const ctx={};principals.set(ctx,{subject_ref:'synthetic:'+key()});const p={ctx,...await parties.registerAccount(ctx,{display_name:label}),token:randomBytes(32).toString('base64url')};people.push(p);await db.execute('INSERT INTO auth_sessions(token_hash,account_id,expires_ms) VALUES (?,?,ROUND(UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))*1000)+3600000)',[auth.secure.digest('token',p.token),p.account_id]);}
 const [seller,buyer,mcn,reviewer,author,outsider]=people;for(const p of [reviewer,author,seller,mcn])for(const action of ['GIG_REVIEW','TRADE_REVIEW','TRADE_REFUND','SUPPLY_REVIEW_CONSENT'])await maintainOperatorGrant(db,{account_id:p.account_id,action,enabled:true,expires_at:null,expected_version:0,authority_ref:'synthetic:test',reason:'isolated test'});
 if(process.env.JX_SIX_ORG==='true'){const org=await parties.createOrganization(mcn.ctx,{display_name:'Synthetic handover organization',operation_key:key()});mcn.personal_party_id=org.party_id;}
 await db.execute("INSERT INTO party_capabilities(party_id,code,current_status) VALUES (?,'MCN','ACTIVE')",[mcn.personal_party_id]);
 const files=new Map(),storageFactory=()=>({async put({key,body}){files.set(key,Buffer.from(body));return {key,size:body.length,sha256:createHash('sha256').update(body).digest('hex')};},async getBuffer(key){return files.get(key);}}),assets=createSupplyAssets({db,repository:supply,storageFactory});
 const upload=(p,purpose)=>assets.upload(p.ctx,{party_id:p.personal_party_id,purpose,media_type:'text/plain',body:Buffer.from('synthetic '+purpose+key()),operation_key:key()});
 const evidence=await upload(seller,'RIGHTS_EVIDENCE'),buyerEvidence=await upload(buyer,'RIGHTS_EVIDENCE'),mcnEvidence=await upload(mcn,'RIGHTS_EVIDENCE'),material=await upload(seller,'AVATAR_MATERIAL'),consentEvidence=await upload(seller,'CONSENT_EVIDENCE');
 const publicArtist=await require('./support/public-invite-artist.cjs')({db,ownerAccountId:seller.account_id,ownerPartyId:seller.personal_party_id,reviewerAccountId:reviewer.account_id,materialAssetId:material.id,evidenceAssetId:consentEvidence.id,grant:action=>maintainOperatorGrant(db,{account_id:reviewer.account_id,action,enabled:true,expires_at:null,expected_version:0,authority_ref:'synthetic:public-invite',reason:'isolated prerequisite'})});
 const avatar=publicArtist.avatar;
 async function consentFor(purposes){let r=await supply.createConsent(seller.ctx,{consent:{avatar_id:avatar.id,subject_party_id:seller.personal_party_id,features:['FACE','VOICE'],purposes,territories:['CN'],valid_from:'2020-01-01T00:00:00.000Z',valid_until:'2099-01-01T00:00:00.000Z',terms:'synthetic only',evidence_asset_ids:[consentEvidence.id]},operation_key:key()});return supply.reviewConsent(reviewer.ctx,{record_id:r.id,expected_version:r.object_version,decision:'APPROVED',reason:'synthetic',operation_key:key()});}
 const consent=await consentFor(['COMMERCIAL']),privateConsent=await consentFor(['PRIVATE']);
 const ruleId=key(),content=createRuleContent({id:ruleId,rule_key:'gigs.test',version:'1',terms:{synthetic:'not commercial approval',...(modern?{marketplace_finance:{model:'V5_TWO_LAYER',product_type:'COMMERCIAL',fee_base:'NET_PAID',platform_party_id:author.personal_party_id,platform_bps:2200,referral_bps:0,rounding:'HALF_UP_PLATFORM_REMAINDER'}}:{})}});await db.execute('INSERT INTO governance_rules(id,rule_key,version_label,content_json,effective_at,created_by,current_status) VALUES (?,?,?,?,?,?,?)',[ruleId,'gigs.test','1',JSON.stringify(content),'2020-01-01 00:00:00',author.account_id,'EFFECTIVE']);
 const badRules={};for(const [label,terms] of [['missing',{synthetic:'No marketplace allocation configured'}],['wrong',{marketplace_finance:{...content.terms.marketplace_finance,platform_bps:1800}}]]){const rid=key(),bad=createRuleContent({id:rid,rule_key:'synthetic.'+label,version:'1',terms});await db.execute('INSERT INTO governance_rules(id,rule_key,version_label,content_json,effective_at,created_by,current_status) VALUES (?,?,?,?,?,?,?)',[rid,'synthetic.'+label,'1',JSON.stringify(bad),'2020-01-01 00:00:00',author.account_id,'EFFECTIVE']);badRules[label]=rid;}
 const reviewTrade=r=>trade.review(reviewer.ctx,{record_id:r.id,expected_version:r.object_version,decision:'APPROVED',reason:'synthetic',operation_key:key()});
 const spec=await reviewTrade(await trade.createSpec(seller.ctx,{party_id:seller.personal_party_id,previous_spec_id:null,title:'Synthetic commercial delivery',provider_party_id:seller.personal_party_id,...(modern?{product_profile:{version:'V5',type:'COMMERCIAL'}}:{}),line_kind:'OTHER',unit_minor:amount,currency:'CNY',specification:{version:'1',service_tier:'test',sample_seconds:0,final_seconds:0,revision_limit:1,deliverables:['synthetic commercial material'],terms:'synthetic terms'},operation_key:key()}));
 const apiOptions={db,secret,supplyStorageFactory:storageFactory,supplyEnv:{MARKETPLACE_CONTRACT_POLICY:'CONTRACT_20261029'}};
 server=await history.openApi(apiOptions);
 const port=server.address().port,host='http://127.0.0.1:'+port,fixtures=[];
 async function api(method,url,p=seller,body,party=p?.personal_party_id,headers={}){const r=await fetch(host+'/api/v1/gigs'+url,{method,headers:{...(p?{Authorization:'Bearer '+p.token}:{}),...(party?{'X-Acting-Party':party}:{}),...(method==='POST'?{'Content-Type':'application/json','Idempotency-Key':key()}:{}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});const out={status:r.status,body:(r.headers.get('content-type')||'').includes('application/json')?await r.json():Buffer.from(await r.arrayBuffer())};if(url.includes('/conversation/')&&!Buffer.isBuffer(out.body))fixtures.push({method,path:'/api/v1/gigs'+url.split('?')[0],schema:out.status===200?'CommercialConversationResponse':'ErrorResponse',value:out.body});return out;}
 const take=(r,schema='GigRecordResponse')=>{assert.equal(r.status,200,JSON.stringify(r.body));fixtures.push({schema,value:r.body});return r.body.data;};
 const checks={identity_verified:true,authority_verified:true,materials_reviewed:true,content_reviewed:true,marking_reviewed:true};
 const review=(r,p=reviewer)=>api('POST','/records/'+r.id+'/reviews',p,{decision:'APPROVED',reason:'synthetic independent review',checks:r.kind==='RULE'?null:checks},null,{'If-Match':'"'+r.object_version+'"'}).then(take);
 const ruleInput={version:'test1',categories:[{code:'TEST',allowed:true,required_proofs:['AUTHORITY']},{code:'BANNED_TEST',allowed:false,required_proofs:[]}],ranking:{window_days:7,newcomer_days:30,minimum_orders:1,order_weight:10,net_minor_weight:0,newcomer_bonus:2},terms:'synthetic only, not production policy'};

 const rule=await review(take(await api('POST','/rules',author,{rule:ruleInput},null)));
 const requestBody={title:'合成商单'+amount,brief:'合成页面联调，不是真实订单',category:'TEST',scope:{purpose:'COMMERCIAL',territory:'CN',valid_until:'2098-01-01T00:00:00.000Z'},rule_id:rule.id,proofs:[{code:'AUTHORITY',asset_id:buyerEvidence.id}]};
 const requestHeaders={'Idempotency-Key':key()};
 const countRequests=async()=>Number((await db.execute(
  "SELECT COUNT(*) AS total FROM gig_records WHERE kind='GIG' AND owner_party_id=?",
  [buyer.personal_party_id]))[0][0].total);
 const beforeRequests=await countRequests();
 const submitGig=()=>api('POST','/requests',buyer,requestBody,buyer.personal_party_id,requestHeaders);
 const refused=await submitGig();
 assert.equal(refused.status,409,'Unverified synthetic buyer must not publish a request');
 assert.equal(refused.body.error.code,'VERIFIED_ADULT_REQUIRED');
 assert.equal(await countRequests(),beforeRequests);
 const {seedAdultIdentity}=backendRequire('./helpers/trusted-identity.cjs');
 await seedAdultIdentity(db,resolvePrincipal,buyer);
 const originalGig=take(await submitGig());
 assert.equal(take(await submitGig()).id,originalGig.id);
 assert.equal(await countRequests(),beforeRequests+1);
 const gig=await review(originalGig);
 const dir=path.resolve(process.env.JX_COMMERCIAL_OUT);await fs.mkdir(dir,{recursive:true});
 const controlToken=randomBytes(32).toString('base64url');let lastPayment,stopped=false,stopWatch;
 const config={provider:'ALIPAY',environment:'SANDBOX',app_id:'synthetic.app',merchant_id:'synthetic.merchant',merchant_party_id:seller.personal_party_id,config_revision:'synthetic'};
 async function cleanup(){if(stopped)return;stopped=true;clearInterval(stopWatch);server.closeAllConnections();await new Promise(r=>server.close(r));cs.closeAllConnections();await new Promise(r=>cs.close(r));await db.close();await control.query('DROP DATABASE '+mysql.escapeId(name));await control.end();await fs.unlink(path.join(dir,'access.json'));await fs.writeFile(path.join(dir,'cleanup.json'),JSON.stringify({database_removed:true,credentials_removed:true,synthetic_only:true}));console.log('STOPPED');}
 const cs=backendRequire('node:http').createServer(async(req,res)=>{try{assert.equal(req.headers.authorization,'Bearer '+controlToken);const chunks=[];for await(const b of req)chunks.push(b);const input=JSON.parse(Buffer.concat(chunks));if(input.action==='archiveQuote'){
   // Only the locked 235 writer can originate this pre-cutover contract.
   const terms={party_id:seller.personal_party_id,buyer_party_id:buyer.personal_party_id,
     lines:[{line_id:'commercial',spec_id:spec.id,quantity:1}],
     installments:[{key:'full',trigger:'ORDER_ACCEPTED',allocations:[{line_id:'commercial',amount_minor:amount}],apple_product_id:null}],
     channel:'ALIPAY',transaction_model:'DIRECT_SUPPLIER',rule_id:ruleId,expires_at:'2098-01-01T00:00:00.000Z',
     payment_window_minutes:30,license_reservation_id:null,commercial_offer_id:input.offer_id,operation_key:key()};
   for(const [label,code] of [['missing','MARKETPLACE_CONTRACT_RULE_REQUIRED'],['wrong','MARKETPLACE_CONTRACT_RATE_MISMATCH']]){
     await assert.rejects(trade.quote(seller.ctx,{...terms,operation_key:key(),rule_id:badRules[label]}),{code});
     const [partial]=await db.execute("SELECT id FROM trade_records WHERE kind IN ('QUOTE','ORDER')");
     assert.equal(partial.length,0);
   }
   const quote=await trade.quote(seller.ctx,terms);
   res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({quote}));return;
 }
 if(input.action==='stats'){const [rows]=await db.execute("SELECT kind,COUNT(*) AS count FROM trade_records WHERE kind IN ('QUOTE','ORDER') GROUP BY kind");res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({rows}));return;}const order=await trade.read(buyer.ctx,{record_id:input.order_id,party_id:buyer.personal_party_id});assert.equal(order.kind,'ORDER');assert.equal(order.data.quote.total_minor,amount);
 if(input.action==='pay'){lastPayment=await trade.preparePayment(buyer.ctx,{party_id:buyer.personal_party_id,order_id:order.id,installment_key:'full',operation_key:key()},config);await trade.applyPayment({...config,payment_id:lastPayment.id,currency:'CNY',amount_minor:amount,transaction_id:'synthetic.'+lastPayment.id,status:'SUCCEEDED',product_id:null,app_account_token:null});}
 else if(input.action==='upgrade'){
   assert(lastPayment);
   await history.verifyArchivedOrders();
   trade=createTradeRepository(db,tradeOptions);
   server=createAccountApi(apiOptions).listen(port,'127.0.0.1');
   await new Promise((yes,no)=>server.once('error',no).once('listening',yes));
 } else if(input.action==='refund'){assert(lastPayment);let refund=await trade.requestRefund(buyer.ctx,{party_id:buyer.personal_party_id,payment_id:lastPayment.id,allocations:[{line_id:'commercial',amount_minor:5000}],reason:'合成部分退款验证',operation_key:key()});refund=await reviewTrade(refund);await trade.claim(reviewer.ctx,refund.id,null,'REFUND');await trade.applyRefund(refund.id,{...config,payment_id:lastPayment.id,refund_id:refund.id,transaction_id:refund.data.transaction_id,amount_minor:5000,currency:'CNY',status:'SUCCEEDED'});}
 else throw Error('Unknown synthetic action');
 const result=await trade.read(buyer.ctx,{record_id:order.id,party_id:buyer.personal_party_id});res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({order:result}));
 }catch(e){res.writeHead(500,{'content-type':'application/json'});res.end(JSON.stringify({error:e.code||e.message}));}});cs.listen(0,'127.0.0.1');await new Promise(r=>cs.once('listening',r));
 await fs.writeFile(path.join(dir,'access.json'),JSON.stringify({synthetic_only:true,host,control:'http://127.0.0.1:'+cs.address().port,controlToken,amount,accounts:Object.fromEntries([['seller',seller],['buyer',buyer],['mcn',mcn],['reviewer',reviewer],['outsider',outsider]].map(([k,p])=>[k,{token:p.token,party:p.personal_party_id,account:p.account_id}])),invitation_listing_id:publicArtist.listing.id,bad_rules:badRules,rule_id:ruleId,gig_id:gig.id,spec_id:spec.id,avatar_id:avatar.id,consent_id:consent.id},null,2),{mode:0o600});
 await fs.writeFile(path.join(dir,'status.json'),JSON.stringify({status:'READY',database:name,port:server.address().port,synthetic_only:true}));console.log('READY');
 stopWatch=setInterval(()=>fs.access(path.join(dir,'stop')).then(cleanup).catch(()=>{}),500);process.on('SIGTERM',cleanup);process.on('SIGINT',cleanup);
 }catch(e){if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}if(db)await db.close();await control.query('DROP DATABASE IF EXISTS '+mysql.escapeId(name));await control.end();throw e;}
}
main().catch(e=>{console.error(e.stack);process.exitCode=1});
