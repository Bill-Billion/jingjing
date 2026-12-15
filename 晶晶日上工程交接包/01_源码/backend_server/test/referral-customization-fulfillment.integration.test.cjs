'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),{randomUUID:key,randomBytes}=require('node:crypto'),mysql=require('mysql2/promise');
const {openDatabase}=require('../src/infrastructure/database'),{migrate}=require('../src/infrastructure/database/migrator'),{digest}=require('../src/modules/governance/content'),{createAccountApi}=require('../src/http/account-api');
test('customization referral: actual delivery, aftercare, independent settlement and original payout',{skip:!process.env.JX_MYSQL_TEST_ENV_FILE},async t=>{
 const env=JSON.parse(await fs.readFile(process.env.JX_MYSQL_TEST_ENV_FILE,'utf8'));for(const [k,v]of Object.entries({NODE_ENV:'test',MYSQL_HOST:'127.0.0.1',MYSQL_PORT:'33316',MYSQL_DATABASE:'jx_dev'}))assert.equal(env[k],v);
 const name=`jx_test_${process.pid}_${randomBytes(6).toString('hex')}`,control=await mysql.createConnection({host:env.MYSQL_HOST,port:Number(env.MYSQL_PORT),user:env.MYSQL_USER,password:env.MYSQL_PASSWORD,database:env.MYSQL_DATABASE});let db,server;
 try{
  await control.query('CREATE DATABASE '+mysql.escapeId(name)+' CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin');db=await openDatabase({...env,MYSQL_DATABASE:name});const priorHistory=await require('./helpers/v3-history.cjs').beginHistory(db,env);t.after(()=>priorHistory.stopApis());
  const f=await require('./support/customization-delivery.cjs').seed(db,{priorHistory}),{producer,buyer,reviewer,outsider:referrer}=f.people;
  async function verified(who){const artists=require('../src/modules/artists/repository').createArtistRepository(db,{resolvePrincipal:f.resolvePrincipal}),p=await artists.createPerson(who.ctx,{party_id:who.personal_party_id,display_name:'Synthetic adult referrer',operation_key:key()}),r=await artists.prepareIdentity(who.ctx,{party_id:who.personal_party_id,person_id:p.id,session_ref:'synthetic:'+key(),operation_key:key()});await artists.applyIdentity(r.id,{request_key:r.data.request_key,person_id:p.id,status:'VERIFIED',issuer:'synthetic-only',subject_fingerprint:digest(who.account_id),age_band:'ADULT',valid_until:'2099-01-01T00:00:00.000Z',evidence_ref:'synthetic:identity',liveness_verified:true,phone_verified:true});return who;}
  await verified(referrer);
  await f.grant(producer,'ENGAGEMENT_REVIEW');for(const action of ['ENGAGEMENT_REVIEW','FINANCE_REVIEW'])await f.grant(reviewer,action);
  // Retired issuance is allowed only in this predecessor database.
  const legacyServer=await priorHistory.openApi({secret:f.secret,supplyStorageFactory:f.storageFactory,tradeEnv:{CUSTOMIZATION_MERCHANT_PARTY_ID:f.org.party_id,CUSTOMIZATION_CONTRACT_POLICY:'CONTRACT_20261029'}});
  const oldOrigin='http://127.0.0.1:'+legacyServer.address().port;
  const historicalRoute=path=>/^\/(?:engagement\/referrals|finance|auditions|stock\/checkout)(?:\/|$)/.test(path);
  server=createAccountApi({db,secret:f.secret,supplyStorageFactory:f.storageFactory,tradeEnv:{CUSTOMIZATION_MERCHANT_PARTY_ID:f.org.party_id,CUSTOMIZATION_CONTRACT_POLICY:'CONTRACT_20261029'}}).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port+'/api/v1',fixtures=[],records=[];
  async function call(method,url,who=producer,body,version=null,party=who.acting_party_id,op=key(),schema=null){const res=await fetch((historicalRoute(url)?oldOrigin+'/api/v1':base)+url,{method,headers:{Authorization:'Bearer '+who.token,...(party?{'X-Acting-Party':party}:{}),...(body===undefined?{}:{'Content-Type':Buffer.isBuffer(body)?'application/octet-stream':'application/json','Idempotency-Key':op}),...(version?{'If-Match':'"'+version+'"'}:{})},...(body===undefined?{}:{body:Buffer.isBuffer(body)?body:JSON.stringify(body)})});const binary=!(res.headers.get('content-type')||'').includes('application/json'),value=binary?Buffer.from(await res.arrayBuffer()):await res.json();if(!binary)fixtures.push({method,path:new URL(base+url).pathname,schema:res.status!==200?'ErrorResponse':schema||(url.startsWith('/engagement')?'EngagementResponse':url.startsWith('/finance')?'FinanceRecordResponse':url.endsWith('/start')?'CustomizationFulfillmentResponse':'ProductionRecordResponse'),value});return {status:res.status,data:value.data,body:value};}
  const ok=r=>{assert.equal(r.status,200,JSON.stringify(r.body));return r.data;},checks=s=>s==='SCRIPT'?{script_reviewed:true}:{script_reviewed:true,specification_reviewed:true,audio_reviewed:true,branding_reviewed:true};
  const get=p=>call('GET','/production/records/'+p.id).then(ok);
  async function review(p){return ok(await call('POST','/production/records/'+p.id+'/reviews',reviewer,{decision:'APPROVED',reason:'Synthetic independent review',verification:p.kind==='PROJECT'?{contract_sha256:p.data.contract_sha256,identity_verified:true,signatures_verified:true,rights_verified:true}:{...checks(p.data.stage),...(p.data.stage==='SCRIPT'?{}:{commercial_watermark_verified:true,ai_label_verified:true})}},p.object_version,null));}
  let order,project,rule,commission,agreement,settlement,payout,paidEvidence,final;
  const config={provider:'ALIPAY',environment:'PRODUCTION',app_id:'synthetic.app',merchant_id:'synthetic.merchant',merchant_party_id:f.org.party_id,config_revision:'synthetic-referral-only'};
  async function pay(step){const p=await f.trade.preparePayment(buyer.ctx,{party_id:buyer.acting_party_id,order_id:order.id,installment_key:step,operation_key:key()},config);await f.trade.applyPayment({...config,payment_id:p.id,currency:'CNY',amount_minor:p.data.amount_minor,transaction_id:'synthetic-local:'+p.id,status:'SUCCEEDED',product_id:null,app_account_token:null});return p;}
  const sync=()=>call('POST','/engagement/referrals/sync',referrer,{order_id:order.id}).then(ok);
  async function deliver(stage){const upload=()=>call('POST','/production/projects/'+project.id+'/files?media_type='+encodeURIComponent(stage==='SCRIPT'?'text/plain':'video/mp4'),producer,Buffer.from('Synthetic reviewed media '+key())).then(ok);const file=await upload(),preview=stage==='SCRIPT'?file:await upload();const p=await get(project);return review(ok(await call('POST','/production/projects/'+p.id+'/versions',producer,{stage,file_id:file.id,preview_file_id:preview.id,note:'Synthetic reviewed delivery'},p.object_version)));}
  const content=(v,variant='preview')=>call('GET','/production/versions/'+v.id+'/content?variant='+variant,buyer);
  async function accept(v){assert.equal((await content(v)).status,200);return ok(await call('POST','/production/versions/'+v.id+'/feedback',buyer,{decision:'ACCEPT',note:'Synthetic actual acceptance',checklist:checks(v.data.stage),change_kind:null},(await get(v)).object_version));}
  const verification={parties_verified:true,contract_verified:true,amount_verified:true,evidence_verified:true};
  const freview=(r,who=reviewer)=>call('POST','/finance/records/'+r.id+'/reviews',who,{decision:'APPROVED',reason:'Synthetic independent finance review',verification},r.object_version,null).then(ok);
  const fread=r=>call('GET','/finance/records/'+r.id).then(ok);
  const confirm=(r,who)=>call('POST','/finance/records/'+r.id+'/confirmations',who,{content_sha256:r.content_sha256,decision:'APPROVED',reason:'Confirm exact original terms'},r.object_version).then(ok);
  const settle=()=>call('POST','/finance/agreements/'+agreement.id+'/settlements',producer,{period_reference:key(),note:'Synthetic original commission'},agreement.object_version);
  const balances=()=>call('GET','/finance/agreements/'+agreement.id+'/balances',producer,undefined,null,producer.acting_party_id,key(),'FinanceBalancesResponse').then(ok);
  await t.test('original referral is frozen in accepted customization order; unpaid commission is pending',async()=>{
   rule=ok(await call('POST','/engagement/rules',producer,{rule:{...require('./helpers/engagement-rule.cjs'),version:'synthetic-customization-referral',referral_contract_policy:'CONTRACT_20261029',referral_bps:{STOCK:1000,AUDITION:1000,CUSTOMIZATION:1000,COMMERCIAL:1000}}},null,null));rule=ok(await call('POST','/engagement/rules/'+rule.id+'/review',reviewer,{decision:'APPROVE',reason:'Synthetic independent rule'},rule.object_version,null));
   const link=ok(await call('POST','/engagement/referrals/links',referrer,{target_party_id:f.org.party_id,category:'CUSTOMIZATION',rule_id:rule.id}));assert.equal((await call('POST','/engagement/referrals/clicks',referrer,{link_id:link.id})).body.error.code,'REFERRAL_SELF_PURCHASE');ok(await call('POST','/engagement/referrals/clicks',buyer,{link_id:link.id}));
   ({order}=await f.newOrder({preview:'SCRIPT_BEFORE_INTERIM'}));assert.equal(order.data.quote.referral.referrer_party_id,referrer.personal_party_id);commission=await sync();assert.equal(commission.current_status,'PENDING');assert.equal(commission.data.amount_minor,0);
   agreement=ok(await call('POST','/finance/agreements',producer,{source_type:'ORDER',source_id:order.id,previous_agreement_id:null,environment:'PRODUCTION',rule_id:f.ruleId,rules:order.data.quote.customization_finance.rules,evidence_asset_id:f.proof.id}));agreement=await freview(agreement);for(const who of [producer,buyer,referrer])await confirm(agreement,who);assert.equal((await settle()).body.error.code,'REFERRAL_AFTERCARE_NOT_READY');
  });
  await t.test('actual four-stage manual delivery and full receipt still wait for aftercare',async()=>{
   project=await review(ok(await call('POST','/production/projects',producer,{order_id:order.id,line_id:'film',script_version_id:f.work.id,license_project_id:null,assignee_account_id:producer.account_id,purpose:'PRIVATE',territory:'CN',consent_ids:[],evidence_asset_id:f.proof.id,fulfillment:{uses_identifiable_people:false,cast:[]}})));
   await pay('first');ok(await call('POST','/production/projects/'+project.id+'/start',producer,{},(await get(project)).object_version));await accept(await deliver('SCRIPT'));await pay('interim');for(const stage of ['SAMPLE','ROUGH_CUT'])await accept(await deliver(stage));final=await deliver('FINAL');await accept(final);assert.equal((await content(final,'final')).status,409);await pay('last');assert.equal((await content(final,'final')).status,200);
   const flow=ok(await call('GET','/production/projects/'+project.id+'/fulfillment',producer,undefined,null,producer.acting_party_id,key(),'CustomizationFulfillmentResponse'));assert.equal(flow.state,'DELIVERED');assert.ok(flow.completion.at);
   commission=await sync();assert.equal(commission.current_status,'PENDING');assert.equal(commission.data.amount_minor,0);assert.equal((await settle()).body.error.code,'REFERRAL_AFTERCARE_NOT_READY');
  });
  await t.test('matured original delivery accrues commission once from platform budget before settlement exists',async()=>{
   // Age only the genuine delivered record to exercise elapsed time; this is not eight real days.
   const raw=(await db.execute('SELECT * FROM production_fulfillments WHERE order_id=?',[order.id]))[0][0],data=typeof raw.data_json==='string'?JSON.parse(raw.data_json):raw.data_json;data.completion={...data.completion,at:new Date(Date.now()-8*86400000).toISOString()};await db.execute('UPDATE production_fulfillments SET data_json=?,data_sha256=? WHERE order_id=?',[JSON.stringify(data),digest(data),order.id]);
   commission=await sync();assert.equal(commission.current_status,'ACCRUED');assert.equal(commission.data.amount_minor,1000);const again=await sync();assert.equal(again.id,commission.id);assert.equal(again.object_version,commission.object_version);assert.equal((await db.execute("SELECT COUNT(*) n FROM finance_records WHERE agreement_id=? AND kind='SETTLEMENT'",[agreement.id]))[0][0].n,'0');
  });
  await t.test('original parties approve exact settlement and only verified evidence records paid referral',async()=>{
   settlement=await freview(ok(await settle()));for(const who of [producer,buyer,referrer])await confirm(settlement,who);const items=(await balances()).items;assert.equal(items.find(x=>x.party_id===referrer.personal_party_id).accrued_minor,1000);assert.equal(items.find(x=>x.party_id===f.org.party_id).accrued_minor,9000);assert.equal(items.reduce((n,x)=>n+x.accrued_minor,0),10000);
   const proof=await f.upload(referrer,'RIGHTS_EVIDENCE');payout=ok(await call('POST','/finance/agreements/'+agreement.id+'/payouts',referrer,{recipient_party_id:referrer.personal_party_id,amount_minor:1000,destination_asset_id:proof.id,note:'Synthetic manual referral payout'},agreement.object_version));payout=await freview(payout);assert.equal((await balances()).items.find(x=>x.party_id===referrer.personal_party_id).paid_minor,0);
   paidEvidence=ok(await call('POST','/finance/payouts/'+payout.id+'/evidence',producer,{outcome:'PAID',amount_minor:1000,external_reference:'synthetic-local:'+key(),occurred_at:new Date().toISOString(),evidence_asset_id:f.proof.id,note:'Synthetic bank receipt, no money moved'},payout.object_version));assert.equal((await balances()).items.find(x=>x.party_id===referrer.personal_party_id).paid_minor,0);await freview(paidEvidence);assert.equal((await fread(payout)).current_status,'PAID');assert.equal((await balances()).items.find(x=>x.party_id===referrer.personal_party_id).paid_minor,1000);
  });
  await t.test('later referral clicks do not rewrite old payout or original contract; own income uses ledger',async()=>{
   const replacement=await verified(await f.registerActor('later referrer')),link=ok(await call('POST','/engagement/referrals/links',replacement,{target_party_id:f.org.party_id,category:'CUSTOMIZATION',rule_id:rule.id}));ok(await call('POST','/engagement/referrals/clicks',buyer,{link_id:link.id}));const current=await sync();assert.equal(current.id,commission.id);assert.equal(current.data.attribution.referrer_party_id,referrer.personal_party_id);assert.equal(current.data.amount_minor,1000);
   const read=await f.trade.read(buyer.ctx,{record_id:order.id,party_id:buyer.acting_party_id});assert.deepEqual(read.data.contract,order.data.contract);assert.equal((await call('GET','/finance/records/'+payout.id,replacement)).status,404);
   const income=ok(await call('GET','/me/business/income',referrer,undefined,null,referrer.acting_party_id,key(),'PersonalCenterResponse'));const own=income.sections.flatMap(x=>x.items).find(x=>x.record_id===agreement.id);assert.equal(own.income.verified_paid_minor,1000);assert.equal(own.income.bank_arrival_verified,false);assert.equal(own.income.pending_minor,0);
   records.push({order_id:order.id,project_id:project.id,commission_id:commission.id,agreement_id:agreement.id,settlement_id:settlement.id,payout_id:payout.id,paid_evidence_id:paidEvidence.id,referrer_party_id:referrer.personal_party_id,total_minor:10000,referral_minor:1000,platform_minor:9000,ledger_paid_minor:1000,contract_sha256:digest(order.data.contract)});
  });

  let recoveryCase,refund,originalSettlement,originalPaid,returnEvidence=[];
  const referralBalance=async()=>(await balances()).items.find(x=>x.party_id===referrer.personal_party_id);
  const flow=()=>call('GET','/production/projects/'+project.id+'/fulfillment',producer,undefined,null,producer.acting_party_id,key(),'CustomizationFulfillmentResponse').then(ok);
  const productionCommand=async(action,who,body)=>call('POST','/production/projects/'+project.id+'/'+action,who,body,(await get(project)).object_version,who===reviewer?null:who.acting_party_id,key(),'CustomizationFulfillmentResponse');
  await t.test('same paid referral is reduced only after independently allowed original refund actually succeeds',async()=>{
   originalSettlement=structuredClone((await fread(settlement)).data);originalPaid=structuredClone((await fread(paidEvidence)).data);
   ok(await productionCommand('cases',buyer,{kind:'CANCEL',reason:'Synthetic post-delivery agreed partial refund',evidence_asset_ids:[]}));
   const cid=(await flow()).cases.at(-1).id;
   assert.equal((await productionCommand('case-resolution',producer,{case_id:cid,decision:'CANCEL',retained_minor:8000,change_order_id:null,reason:'Self review forbidden'})).status,403);
   ok(await productionCommand('case-resolution',reviewer,{case_id:cid,decision:'CANCEL',retained_minor:8000,change_order_id:null,reason:'Independent valuation of confirmed original work'}));assert.equal((await flow()).cancellation.refund_minor,2000);assert.equal((await sync()).current_status,'PENDING');assert.equal((await settle()).body.error.code,'REFERRAL_AFTERCARE_NOT_READY');
   const last=(await db.execute("SELECT id FROM trade_records WHERE order_id=? AND kind='PAYMENT' AND current_status='SUCCEEDED' AND JSON_UNQUOTE(JSON_EXTRACT(data_json,'$.installment_key'))='last'",[order.id]))[0][0];assert.ok(last);
   refund=await f.trade.requestRefund(buyer.ctx,{party_id:buyer.acting_party_id,payment_id:last.id,allocations:[{line_id:'film',amount_minor:2000}],reason:'Synthetic original case refund',operation_key:key()});refund=await f.reviewTrade(refund);
   assert.equal((await referralBalance()).paid_minor,1000);assert.equal((await referralBalance()).recovery_due_minor,0);assert.equal((await sync()).current_status,'PENDING');assert.equal((await settle()).body.error.code,'REFERRAL_AFTERCARE_NOT_READY');
   await f.trade.claim(reviewer.ctx,refund.id,null,'REFUND');await f.trade.applyRefund(refund.id,{...config,refund_id:refund.id,payment_id:last.id,transaction_id:'synthetic-local:'+last.id,currency:'CNY',amount_minor:2000,status:'SUCCEEDED'});
   assert.equal((await sync()).current_status,'PENDING');assert.equal((await settle()).body.error.code,'REFERRAL_AFTERCARE_NOT_READY');
   ok(await productionCommand('refund-sync',buyer,{}));commission=await sync();assert.equal(commission.data.amount_minor,800);assert.equal(commission.data.attribution.referrer_party_id,referrer.personal_party_id);
   const revised=await freview(ok(await settle()));for(const who of [producer,buyer,referrer])await confirm(revised,who);
   const b=await referralBalance();assert.equal(b.accrued_minor,800);assert.equal(b.paid_minor,1000);assert.equal(b.recovery_due_minor,200);assert.deepEqual((await fread(settlement)).data,originalSettlement);assert.deepEqual((await fread(paidEvidence)).data,originalPaid);
  });
  await t.test('original referrer debt is independently claimed; approval does not count as receipt',async()=>{
   const url='/finance/agreements/'+agreement.id+'/recoveries',body={recipient_party_id:referrer.personal_party_id,amount_minor:200,reason:'Synthetic paid referral recovery',evidence_asset_id:f.proof.id},op=key();
   assert.equal((await call('POST',url,producer,{...body,amount_minor:201},agreement.object_version)).body.error.code,'RECOVERY_EXCEEDS_DUE');assert.equal((await call('POST',url,buyer,body,agreement.object_version)).status,403);
   recoveryCase=ok(await call('POST',url,producer,body,agreement.object_version,producer.acting_party_id,op));assert.equal(ok(await call('POST',url,producer,body,agreement.object_version,producer.acting_party_id,op)).id,recoveryCase.id);
   assert.equal(recoveryCase.data.basis.source_id,order.id);assert.equal(recoveryCase.data.basis.recovery_due_minor,200);assert.equal(recoveryCase.data.received_minor,0);
   assert.equal((await call('POST','/finance/records/'+recoveryCase.id+'/reviews',producer,{decision:'APPROVED',reason:'Cannot review own claim',verification},recoveryCase.object_version,null)).status,403);
   assert.equal((await call('GET','/finance/records/'+recoveryCase.id,buyer)).status,404);assert.equal(ok(await call('GET','/finance/records/'+recoveryCase.id,referrer)).id,recoveryCase.id);
   recoveryCase=await freview(recoveryCase);assert.equal(recoveryCase.current_status,'APPROVED');assert.equal((await referralBalance()).recovery_due_minor,200);
  });
  await t.test('partial and final verified returns recover same commission exactly once without rewriting old paid evidence',async()=>{
   for(const amount of [80,120]){
    const previousDue=(await referralBalance()).recovery_due_minor,oldPayout=await fread(payout),url='/finance/payouts/'+payout.id+'/evidence',body={outcome:'RETURNED',amount_minor:amount,external_reference:'synthetic-referral-return:'+key(),occurred_at:new Date().toISOString(),evidence_asset_id:f.proof.id,note:'Synthetic verified return; no external money moved'},op=key();
    const evidence=ok(await call('POST',url,producer,body,oldPayout.object_version,producer.acting_party_id,op));assert.equal(ok(await call('POST',url,producer,body,oldPayout.object_version,producer.acting_party_id,op)).id,evidence.id);assert.equal((await referralBalance()).recovery_due_minor,previousDue);
    const receiptUrl='/finance/recoveries/'+recoveryCase.id+'/receipts',receipt={payout_evidence_id:evidence.id,amount_minor:amount};
    assert.equal((await call('POST',receiptUrl,producer,receipt,recoveryCase.object_version)).body.error.code,'RECOVERY_RECEIPT_NOT_VERIFIED');
    const approved=await freview(evidence);returnEvidence.push(approved.id);assert.equal((await referralBalance()).recovery_due_minor,previousDue-amount);
    const oldCase=recoveryCase,receiptOp=key();recoveryCase=ok(await call('POST',receiptUrl,producer,receipt,oldCase.object_version,producer.acting_party_id,receiptOp));assert.equal(ok(await call('POST',receiptUrl,producer,receipt,oldCase.object_version,producer.acting_party_id,receiptOp)).id,recoveryCase.id);
    assert.equal((await referralBalance()).recovery_due_minor,previousDue-amount);assert.equal(Number((await db.execute("SELECT COUNT(*) n FROM finance_entries WHERE source_id=? AND category='PAYOUT_RETURN'",[evidence.id]))[0][0].n),1);
   }
   assert.equal(recoveryCase.current_status,'RECOVERED');assert.equal(recoveryCase.data.received_minor,200);const b=await referralBalance();assert.equal(b.paid_minor,800);assert.equal(b.accrued_minor,800);assert.equal(b.recovery_due_minor,0);
   assert.equal(Number((await db.execute('SELECT COUNT(*) n FROM finance_entries WHERE source_id=?',[recoveryCase.id]))[0][0].n),0);assert.deepEqual((await fread(settlement)).data,originalSettlement);assert.deepEqual((await fread(paidEvidence)).data,originalPaid);
   const original=await f.trade.read(buyer.ctx,{record_id:order.id,party_id:buyer.acting_party_id});assert.deepEqual(original.data.contract,order.data.contract);assert.equal(original.data.financial.net_minor,8000);
   records.push({order_id:order.id,commission_id:commission.id,refund_id:refund.id,agreement_id:agreement.id,recovery_case_id:recoveryCase.id,return_evidence_ids:returnEvidence,referrer_party_id:referrer.personal_party_id,original_paid_minor:1000,refund_minor:2000,recovery_due_before:200,received_recovery_minor:200,current_verified_paid_minor:800,recovery_due_after:0,original_contract_and_paid_evidence_unchanged:true});
  });

  await fs.writeFile(path.resolve(__dirname,'../../../..','.local/referral-customization-http.json'),JSON.stringify({synthetic_only:true,cases:fixtures},null,2));await fs.writeFile(path.resolve(__dirname,'../../../..','.local/referral-customization-records.json'),JSON.stringify({synthetic_only:true,frontend_run:false,real_services:false,records,limits:['PRODUCTION-labelled synthetic trusted payment and bank receipts; no provider called','Only genuine delivered completion timestamp aged eight days; not real elapsed time','Order/story/quote preconditions through repositories; delivery, referral and finance actions through HTTP','No independent maintainer or real media quality acceptance; legacy referral paid_out_minor is not a bank ledger']},null,2));

  await t.test('V3 preserves the original attribution and rejects a new cash referral',async()=>{
   assert.ok(await priorHistory.upgrade()>0);
   const options={resolvePrincipal:f.resolvePrincipal};
   const current=require('../src/modules/trade/repository').createTradeRepository(db,options);
   const original=order;
   const latest=await current.read(buyer.ctx,{record_id:original.id,party_id:original.buyer_party_id});
   assert.ok(original.data.quote.referral);
   assert.deepEqual(latest.data.quote.referral,original.data.quote.referral);
   const links=require('../src/modules/engagement/repository').createEngagementRepository(db,options);
   await assert.rejects(links.referralLink(referrer.ctx,{party_id:referrer.personal_party_id,target_party_id:original.merchant_party_id,
    category:'CUSTOMIZATION',rule_id:rule.id,operation_key:key()}),{code:'NEW_REFERRAL_DISABLED'});
  });
 }finally{if(server)await new Promise(r=>{server.close(r);server.closeAllConnections();});if(db)await db.close();await control.query('DROP DATABASE '+mysql.escapeId(name));await control.end();}
});
