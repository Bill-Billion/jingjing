 'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {randomUUID:key,randomBytes}=require('node:crypto'),mysql=require('mysql2/promise');
const {openDatabase}=require('../src/infrastructure/database'),{migrate}=require('../src/infrastructure/database/migrator'),{digest}=require('../src/modules/governance/content');
const A=require('../src/modules/artists/context'),C=require('../src/modules/wallet/context');
test('V3 commerce admission and prepaid sources in isolated MySQL',{skip:!process.env.JX_MYSQL_TEST_ENV_FILE},async t=>{
 const env=JSON.parse(await fs.readFile(process.env.JX_MYSQL_TEST_ENV_FILE,'utf8'));for(const [k,v] of Object.entries({NODE_ENV:'test',DB_CLIENT:'mysql',MYSQL_HOST:'127.0.0.1',MYSQL_PORT:'33316',MYSQL_USER:'jx_local',MYSQL_DATABASE:'jx_dev'}))assert.equal(env[k],v);
 const name=`jx_test_${process.pid}_${randomBytes(6).toString('hex')}`,control=await mysql.createConnection({host:env.MYSQL_HOST,port:Number(env.MYSQL_PORT),user:env.MYSQL_USER,password:env.MYSQL_PASSWORD,database:env.MYSQL_DATABASE});let db,server;
 try{
  await control.query('CREATE DATABASE '+mysql.escapeId(name)+' CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin');db=await openDatabase({...env,MYSQL_DATABASE:name});await migrate(db);
  // The stock fixture is necessary to verify the actual order/payment/fulfillment/refund seam.
  const S=await require('./helpers/stock-seed.cjs').seedStock(db),{buyer,buyer2,reviewer,outsider,trade,stock}=S;
  const W=require('../src/modules/wallet/repository').createWalletRepository(db,{resolvePrincipal:S.resolvePrincipal}),custody=require('../src/modules/wallet/custody').createCustodyLedger(db);
  for(const u of [outsider,reviewer])for(const action of ['WALLET_RULE_REVIEW','WALLET_QUALIFICATION_REVIEW'])await require('../src/modules/governance/operator-access').maintainOperatorGrant(db,{account_id:u.account_id,action,enabled:true,expected_version:0,expires_at:null,authority_ref:'synthetic:wallet',reason:'isolated fixture only'});
  const merchant=S.seller.personal_party_id,party=buyer.personal_party_id;
  const specDraft=await trade.createSpec(S.seller.ctx,{party_id:merchant,previous_spec_id:null,title:'Synthetic V3 99',
   provider_party_id:merchant,line_kind:'OTHER',unit_minor:9900,currency:'CNY',specification:S.spec.data.specification,
   product_profile:S.spec.data.product_profile,operation_key:key()});
  const spec=await trade.review(reviewer.ctx,{record_id:specDraft.id,expected_version:1,decision:'APPROVED',reason:'Synthetic SKU',operation_key:key()});
  await S.publishSales(merchant,spec.id);
  let listing=await stock.create(S.seller.ctx,{...S.listingInput,spec_id:spec.id,operation_key:key()});
  listing=await S.reviewListing(await S.reviewListing(listing,'RIGHTS'),'CONTENT');
  await assert.rejects(S.checkout(listing),{code:'SELF_SALE_NOT_APPROVED'});
  const sku={spec_id:spec.id,version:spec.object_version,provider_party_id:merchant,seller_party_id:merchant,
   payee_party_id:merchant,responsible_party_id:merchant,rights_approved:true,type:'STOCK_VIDEO',channels:['ALIPAY','CUSTODY']};
  const sim=await require('../src/testing/payment-simulator').createPaymentSimulator(db,
   {...env,MYSQL_DATABASE:name,JX_PAYMENT_SIMULATOR_ENABLED:'true'},
   {merchant_party_id:merchant,approved_skus:[sku],prepaid:true,resolvePrincipal:S.resolvePrincipal});
  const service=require('../src/modules/trade/service').createTradeService(trade,sim);
  server=require('../src/http/account-api').createAccountApi({db,secret:S.secret,tradeProvidersFactory:()=>sim,supplyStorageFactory:S.storageFactory}).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port+'/api/v1',fixtures=[];
  async function call(method,url,user=buyer,body,party=user.personal_party_id,headers={}){const h={Authorization:'Bearer '+user.token,...(party?{'X-Acting-Party':party}:{}),...headers};if(body!==undefined)h['Content-Type']='application/json';const res=await fetch(base+url,{method,headers:h,...(body===undefined?{}:{body:JSON.stringify(body)})});const json=await res.json();fixtures.push({method,path:new URL(base+url).pathname,schema:res.status===200?(url.startsWith('/trade/')?'TradeRecordResponse':'WalletResponse'):'ErrorResponse',value:json});return {status:res.status,data:json.data,error:json.error};}
  const fixture=structuredClone(require('./helpers/wallet-rule.cjs'));
  const at=new Date().toISOString();
  assert.throws(()=>require('../src/modules/wallet/policy').topupAllowed(fixture,[{created_at:at,amount_minor:29900,status:'SUCCEEDED'}],100,at),{code:'WALLET_COOLING_PERIOD'});
  fixture.topup_limits.cooling_minutes=0; // Separate approved synthetic profile for adjacent top-ups.
  const rule=await W.createRule(outsider.ctx,{rule:fixture,operation_key:key()});
  const live=await W.reviewRule(reviewer.ctx,{record_id:rule.id,decision:'APPROVE',expected_version:1,reason:'V3 isolated',operation_key:key()});
  await W.open(buyer.ctx,{party_id:party,rule_id:live.id,rule_sha256:live.content_sha256,operation_key:key()});
  const summary=()=>W.summary(buyer.ctx,{party_id:party});
  const k=key(),recharge=(amount_minor,k)=>call('POST','/wallet/recharges',buyer,{amount_minor},party,{'Idempotency-Key':k});
  const first=await recharge(29900,k);
  assert.equal(first.status,200,JSON.stringify(first));
  assert.equal((await recharge(29900,k)).data.id,first.data.id);
  assert.equal((await summary()).membership.active,false);
  assert.equal((await recharge(100,key())).status,200);
  const before=await summary();
  assert.equal(before.membership.active,true);
  assert.equal(before.available_balance_minor,30000);
  assert.equal(before.qualifying_growth,0);
  const order=await trade.stockCheckout(buyer.ctx,{party_id:party,listing_id:listing.id,offer_sha256:listing.content_sha256,channel:'CUSTODY',operation_key:key()});
  const paymentInput={order_id:order.id,party_id:party,installment_key:'stock',operation_key:key()};
  await assert.rejects(trade.preparePayment(buyer.ctx,paymentInput,S.config),{code:'PAYMENT_MERCHANT_MISMATCH'});
  const competitors=[paymentInput,{...paymentInput,operation_key:key()}];
  const results=await Promise.allSettled(competitors.map(input=>service.startPayment(buyer.ctx,input)));
  assert.deepEqual(results.filter(r=>r.status==='rejected').map(r=>r.reason.code),['PAYMENT_ALREADY_OPEN']);
  const winner=results.findIndex(r=>r.status==='fulfilled');
  assert.notEqual(winner,-1);
  const paid=results[winner].value;
  assert.equal(paid.data.funding,'SELF_PREPAID');
  assert.equal((await summary()).reserved_balance_minor,9900);
  assert.equal((await service.startPayment(buyer.ctx,competitors[winner])).id,paid.id);
  const args={record_id:paid.id,party_id:party};
  await sim.choose(buyer.ctx,{...args,state:'SUCCEEDED'});
  for(let i=0;i<2;i++)await service.reconcilePayment(buyer.ctx,{...args,transaction_id:null});
  const after=await summary();
  assert.equal(after.available_balance_minor,20100);
  assert.equal(after.reserved_balance_minor,0);
  assert.deepEqual(after.membership,before.membership);
  const read=await trade.read(buyer.ctx,{party_id:party,record_id:order.id});
  assert.equal(read.accounting.channel_net_minor,0);
  assert.equal(read.accounting.prepaid_consumed_minor,9900);
  assert.equal(read.current_status,'PAID');
  assert.equal(Number((await db.execute('SELECT COUNT(*) n FROM trade_journal WHERE order_id=?',[order.id]))[0][0].n),1);
  assert.equal(Number((await db.execute('SELECT COUNT(*) n FROM v3_legacy_orders'))[0][0].n),0);
  let p=await stock.purchased(buyer.ctx,{party_id:party,order_id:order.id});
  p=await stock.openCase(buyer.ctx,{party_id:party,order_id:order.id,expected_version:p.object_version,kind:'RIGHTS_DISPUTE',reason:'synthetic refund',operation_key:key()});
  await stock.resolveCase(reviewer.ctx,{order_id:order.id,expected_version:p.object_version,case_id:p.data.current_case_id,decision:'REFUND',reason:'synthetic independent decision',operation_key:key()});
  const refund=await trade.requestRefund(buyer.ctx,{party_id:party,payment_id:paid.id,allocations:[{line_id:'stock',amount_minor:9900}],reason:'approved synthetic case',operation_key:key()});
  assert.equal(refund.data.funding,'SELF_PREPAID');
  await trade.review(reviewer.ctx,{record_id:refund.id,expected_version:refund.object_version,decision:'APPROVED',reason:'independent synthetic refund',operation_key:key()});
  await service.executeRefund(reviewer.ctx,{record_id:refund.id});
  await sim.choose(reviewer.ctx,{record_id:refund.id,party_id:null,state:'SUCCEEDED'});
  for(let i=0;i<2;i++)await service.reconcileRefund(buyer.ctx,{record_id:refund.id,party_id:party});
  assert.equal((await summary()).available_balance_minor,30000);
  await require('../src/modules/governance/operator-access').maintainOperatorGrant(db,{account_id:reviewer.account_id,action:'FINANCE_REVIEW',enabled:true,expected_version:0,expires_at:null,authority_ref:'synthetic:external',reason:'isolated fixture only'});
  const production=await trade.createSpec(S.seller.ctx,{party_id:merchant,previous_spec_id:null,title:'Synthetic external production',
    provider_party_id:merchant,line_kind:'PRODUCTION',unit_minor:4199,currency:'CNY',
    specification:{version:'v3',service_tier:'Production',sample_seconds:5,final_seconds:10,revision_limit:2,deliverables:['Synthetic preview'],terms:'Synthetic external only'},operation_key:key()});
  const review=r=>trade.review(reviewer.ctx,{record_id:r.id,expected_version:r.object_version,decision:'APPROVED',reason:'Synthetic independent review',operation_key:key()});
  await review(production);
  const proposal={party_id:merchant,buyer_party_id:party,lines:[{line_id:'line',spec_id:production.id,quantity:1}],
    installments:[{key:'start',trigger:'ORDER_ACCEPTED',allocations:[{line_id:'line',amount_minor:4199}],apple_product_id:null}],channel:'EXTERNAL',
    transaction_model:'DIRECT_SUPPLIER',rule_id:S.ruleId,expires_at:new Date(Date.now()+3600000).toISOString(),payment_window_minutes:30,license_reservation_id:null,operation_key:key()};
  await assert.rejects(trade.quote(S.seller.ctx,{...proposal,channel:'ALIPAY',operation_key:key()}),{code:'SELF_SALE_NOT_APPROVED'});
  await assert.rejects(trade.quote(S.seller.ctx,{...proposal,customization_source:{request_id:key(),submission_id:key(),content_sha256:'a'.repeat(64)},operation_key:key()}),{code:'CUSTOMIZATION_QUOTE_FORBIDDEN'});
  const quote=await review(await trade.quote(S.seller.ctx,proposal));
  let deal=await trade.accept(buyer.ctx,{party_id:party,record_id:quote.id,expected_version:quote.object_version,quote_sha256:quote.content_sha256,operation_key:key()});
  await assert.rejects(service.startPayment(buyer.ctx,{...paymentInput,order_id:deal.id,installment_key:'start',operation_key:key()}),{code:'SELF_SALE_NOT_APPROVED'});
  const url='/trade/orders/'+deal.id+'/contract-facts',h=()=>({'Idempotency-Key':key(),'If-Match':'"'+deal.object_version+'"'});
  for(const step of [null,'start']){
   const asset=await S.supply.upload(buyer.ctx,{party_id:party,purpose:'REVIEW_EVIDENCE',media_type:'text/plain',body:Buffer.from('synthetic only '+step),operation_key:key()});
   const body={contract_sha256:deal.data.contract.content_sha256,installment_key:step,amount_minor:step?4199:0,evidence_asset_id:asset.id};
   const res=await call('POST',url,buyer,body,party,h());
   assert.equal(res.status,200,JSON.stringify(res.error));deal=res.data;
   const queue=await trade.list(reviewer.ctx,{kind:'ORDER',party_id:null});
   assert.deepEqual(queue.items.map(r=>r.id),[deal.id]);
   const check={fact_id:deal.data.contract_facts.at(-1).id,decision:'VERIFY',reason:'Independent review'};
   assert.equal((await call('POST',url+'/review',buyer,check,null,h())).status,403);
   const headers=h();
   const reviewed=await call('POST',url+'/review',reviewer,check,null,headers);
   assert.equal(reviewed.status,200,JSON.stringify(reviewed.error));deal=reviewed.data;
   assert.equal((await call('POST',url+'/review',reviewer,check,null,headers)).data.object_version,deal.object_version);
  }
  const details=await trade.read(buyer.ctx,{record_id:deal.id,party_id:party});
  assert.equal(details.accounting.external_verified_minor,4199);
  assert.equal(details.accounting.channel_net_minor,0);assert.equal(details.data.financial.received_minor,0);
  assert.equal((await summary()).available_balance_minor,30000);
  assert.equal((await call('GET','/wallet/summary')).status,200);
  assert.equal((await call('GET','/trade/records/'+deal.id)).status,200);
  const own=await trade.stockCheckout(buyer.ctx,{party_id:party,listing_id:listing.id,offer_sha256:listing.content_sha256,channel:'ALIPAY',operation_key:key()});
  const ordinary=await service.startPayment(buyer.ctx,{order_id:own.id,party_id:party,installment_key:'stock',operation_key:key()});
  const refs={record_id:ordinary.id,party_id:party};
  await sim.choose(buyer.ctx,{...refs,state:'SUCCEEDED'});
  await service.reconcilePayment(buyer.ctx,{...refs,transaction_id:null});
  const once=await trade.read(buyer.ctx,{party_id:party,record_id:own.id});
  await service.reconcilePayment(buyer.ctx,{...refs,transaction_id:null});
  const direct=await trade.read(buyer.ctx,{party_id:party,record_id:own.id});
  assert.equal(direct.object_version,once.object_version);
  assert.equal(direct.content_sha256,once.content_sha256);
  assert.equal(direct.accounting.channel_net_minor,9900);
  assert.equal(direct.accounting.prepaid_consumed_minor,0);
  assert.equal((await summary()).available_balance_minor,30000);
  assert.deepEqual((await summary()).membership,before.membership);
  await t.test('original prepaid principal: concurrent claim, unknown, verified partial refund and replay',async()=>{
   await require('../src/modules/governance/operator-access').maintainOperatorGrant(db,{account_id:reviewer.account_id,
    action:'WALLET_REFUND_REVIEW',enabled:true,expected_version:0,expires_at:null,authority_ref:'synthetic:wallet',reason:'isolated review'});
   const R=require('../src/modules/wallet/recharge-refunds').createRechargeRefunds(db,{resolvePrincipal:S.resolvePrincipal});
   const evidence=await S.supply.upload(buyer.ctx,{party_id:party,purpose:'REVIEW_EVIDENCE',media_type:'text/plain',
    body:Buffer.from('isolated original refund'),operation_key:key()});
   const request={party_id:party,recharge_id:first.data.id,amount_minor:100,reason:'partial',evidence_asset_ids:[evidence.id],operation_key:key()};
   const pending=await R.request(buyer.ctx,request);
   assert.equal((await R.request(buyer.ctx,request)).id,pending.id);
   const review={record_id:pending.id,expected_version:pending.object_version,decision:'APPROVE',amount_minor:100,reason:'original source',
     checks:{identity_verified:true,source_verified:true,refund_basis_verified:true},operation_key:key()};
   const approved=await R.review(reviewer.ctx,review);
   const binding=require('../src/modules/trade/commerce').prepaid(db);
   const claim=()=>R.claim(reviewer.ctx,{record_id:approved.id},binding);
   const attempts=await Promise.all([claim(),claim()]);
   assert.equal(attempts.filter(a=>a.dispatch).length,1);
   const snapshot=async()=>require('../src/modules/artists/context').now(db);
   const proof={record_id:approved.id,recharge_id:first.data.id,...binding,currency:'CNY',
     original_transaction_id:approved.data.original_transaction_id,amount_minor:100,refund_transaction_id:null,
     occurred_at:await snapshot(),status:'UNKNOWN'};
   assert.equal((await R.applyVerifiedReceipt(proof)).current_status,'UNKNOWN');
   assert.equal((await claim()).dispatch,false);
   assert.equal((await summary()).reserved_balance_minor,100);
   assert.deepEqual((await summary()).membership,before.membership);
   const done={...proof,status:'SUCCEEDED',occurred_at:await snapshot(),refund_transaction_id:'sim-refund:'+key()};
   await assert.rejects(R.applyVerifiedReceipt({...done,original_transaction_id:'wrong'}),{code:'CUSTODY_RECEIPT_MISMATCH'});
   const responses=await Promise.all([R.applyVerifiedReceipt(done),R.applyVerifiedReceipt(done)]);
   assert.equal(responses[0].object_version,responses[1].object_version);
   const final=await summary();
   assert.equal(final.available_balance_minor,29900);
   assert.equal(final.historical_custody.available_balance_minor,0);
   assert.equal(final.reserved_balance_minor,0);
   assert.equal(final.membership.active,false);
   assert.equal(final.membership.renewal_credit_minor,29900);
   assert.equal((await C.rows(db,party,'RECHARGE_REFUND_RECEIPT')).length,1);
  });
  await t.test('ordinary self-sale grants once, streams only to its buyer and revokes after verified refund',async()=>{
   const record=()=>stock.purchased(buyer.ctx,{party_id:party,order_id:own.id});
   const content=async who=>fetch(base+'/stock/purchases/'+own.id+'/content',{
    headers:{Authorization:'Bearer '+who.token,'X-Acting-Party':who.personal_party_id}});
   const purchase=await record();
   assert.equal(purchase.data.status,'ACTIVE');
   assert.equal(purchase.data.license.scope,'PERSONAL_NONCOMMERCIAL');
   const [grants]=await db.execute("SELECT id FROM stock_audit WHERE record_id=? AND event_code='STOCK_LICENSE_GRANTED'",[own.id]);
   assert.equal(grants.length,1);
   const denied=await content(buyer2);
   assert.ok([403,404].includes(denied.status));await denied.arrayBuffer();
   const allowed=await content(buyer);
   assert.equal(allowed.status,200);
   assert.deepEqual(Buffer.from(await allowed.arrayBuffer()),Buffer.from('synthetic full video bytes NOT PLAYABLE'));
   const c=await stock.openCase(buyer.ctx,{party_id:party,order_id:own.id,expected_version:(await record()).object_version,
    kind:'RIGHTS_DISPUTE',reason:'synthetic disputed use',operation_key:key()});
   await stock.resolveCase(reviewer.ctx,{order_id:own.id,expected_version:c.object_version,case_id:c.data.current_case_id,
    decision:'REFUND',reason:'synthetic independent resolution',operation_key:key()});
   const r=await trade.requestRefund(buyer.ctx,{party_id:party,payment_id:ordinary.id,
    allocations:[{line_id:'stock',amount_minor:9900}],reason:'approved case',operation_key:key()});
   await trade.review(reviewer.ctx,{record_id:r.id,expected_version:r.object_version,decision:'APPROVED',
    reason:'synthetic independent approval',operation_key:key()});
   assert.equal((await record()).data.status,'REFUND_REQUIRED');
   await service.executeRefund(reviewer.ctx,{record_id:r.id});
   await sim.choose(reviewer.ctx,{record_id:r.id,party_id:null,state:'SUCCEEDED'});
   for(let i=0;i<2;i++)await service.reconcileRefund(buyer.ctx,{record_id:r.id,party_id:party});
   assert.equal((await record()).data.status,'REVOKED');
   const blocked=await content(buyer);
   assert.equal((await blocked.json()).error.code,'STOCK_LICENSE_NOT_ACTIVE');
   const settled=await trade.read(buyer.ctx,{party_id:party,record_id:own.id});
   assert.equal(settled.accounting.channel_net_minor,0);
   assert.equal(settled.data.financial.refunded_minor,9900);
   assert.equal((await summary()).available_balance_minor,29900);
  });
  const dest=path.resolve(__dirname,'../../../..','.local/v3-http.json');
  await fs.mkdir(path.dirname(dest),{recursive:true});await fs.writeFile(dest,JSON.stringify({synthetic_only:true,cases:fixtures}));
  const finance=require('../src/modules/settlement/context').context(db,{resolvePrincipal:S.resolvePrincipal});
  await assert.rejects(db.withTransaction(tx=>finance.command(tx,{id:buyer.account_id},'PAYOUT',{operation_key:key()},()=>assert.fail())),{code:'NEW_SETTLEMENT_DISABLED'});
 }finally{if(server)await new Promise(r=>server.close(r));if(db)await db.close();await control.query('DROP DATABASE IF EXISTS '+mysql.escapeId(name));await control.end();}
});
