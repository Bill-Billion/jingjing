'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {randomUUID:key,generateKeyPairSync,createSign,randomBytes}=require('node:crypto');
const mysql=require('mysql2/promise');
const {AlipaySdk}=require('alipay-sdk');
const {openDatabase}=require('../src/infrastructure/database');
const {migrate}=require('../src/infrastructure/database/migrator');
const {connectSandbox}=require('../src/testing/alipay-sandbox');
const commerce=require('../src/modules/trade/commerce');

test('PR50 offline only: sandbox admission, signed callbacks, recovery and refund', {skip:!process.env.JX_MYSQL_TEST_ENV_FILE},async t=>{
 const base=JSON.parse(fs.readFileSync(process.env.JX_MYSQL_TEST_ENV_FILE,'utf8'));
 assert.equal(base.NODE_ENV,'test');assert.equal(base.MYSQL_HOST,'127.0.0.1');assert.equal(base.MYSQL_PORT,'33316');
 assert.equal(base.MYSQL_DATABASE,'jx_dev');assert.equal(base.MYSQL_USER,'jx_local');
 const name='jx_test_pr50_'+randomBytes(8).toString('hex');
 const control=await mysql.createConnection({host:base.MYSQL_HOST,port:33316,user:base.MYSQL_USER,password:base.MYSQL_PASSWORD,database:'jx_dev'});
 let db,server,created=false;
 try{
  await control.query('CREATE DATABASE '+mysql.escapeId(name)+' CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin');created=true;
  db=await openDatabase({...base,MYSQL_DATABASE:name});await migrate(db);
  const S=await require('./helpers/stock-seed.cjs').seedStock(db);
  const {seller,buyer,reviewer,stock,trade,spec}=S;
  const merchant=seller.personal_party_id,party=buyer.personal_party_id;
  const sku={spec_id:spec.id,version:spec.object_version,type:'STOCK_VIDEO',channels:['ALIPAY'],
   seller_party_id:merchant,payee_party_id:merchant,responsible_party_id:merchant,provider_party_id:merchant,rights_approved:true};
  const keys=()=>generateKeyPairSync('rsa',{modulusLength:2048,privateKeyEncoding:{type:'pkcs8',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}});
  const app=keys(),gateway=keys();
  const env={...base,MYSQL_DATABASE:name,JX_ALIPAY_SANDBOX_ONLY:'true',TRADE_ALIPAY_ENABLED:'true',
    TRADE_ALIPAY_APP_ID:'9000000000000001',TRADE_ALIPAY_MERCHANT_ID:'2088000000000001',
    TRADE_ALIPAY_MERCHANT_PARTY_ID:merchant,TRADE_ALIPAY_CONFIG_REVISION:'sandbox-offline',
    TRADE_ALIPAY_NOTIFY_URL:'https://pr50.example.test/api/v1/trade/notifications/alipay',
    TRADE_ALIPAY_PRIVATE_KEY:app.privateKey,TRADE_ALIPAY_PUBLIC_KEY:gateway.publicKey};
  const listing=await S.listing();
  assert.equal(listing.current_status,'LISTED');
  const codes={};
  const {phones,sms}=await require('../scripts/pr50-alipay-sandbox.cjs').bindLogin(db,S,(role,code)=>{codes[role]=code;});
  const auth=require('../src/modules/auth/repository').createAuthRepository(db,{secret:S.secret,sms});
  for(const role of ['buyer','reviewer']){
   const phone=phones[role];
   const {challenge_id}=await auth.challenge({phone,purpose:'LOGIN'},key(),'127.0.0.1');
   const login=await auth.login({phone,challenge_id,code:codes[role]},key(),'127.0.0.1');
   assert.equal(login.account.id,S[role].account_id);
  }
  await assert.rejects(S.checkout(listing),{code:'SELF_SALE_NOT_APPROVED'});
  await assert.rejects(commerce.registerAlipaySandbox(db,env,sku),{code:'PROVIDER_NOT_VERIFIED'});
  const calls=[];
  let reply=()=>{throw Error('offline')};
  t.mock.method(AlipaySdk.prototype,'exec',async function(method,args,options){
   assert.equal(this.config.gateway,'https://openapi-sandbox.dl.alipaydev.com/gateway.do');
   assert.equal(options.validateSign,true);calls.push(method);return reply(method,args.bizContent);
  });
  for(const patch of [{NODE_ENV:'production'},{JX_PAYMENT_SIMULATOR_ENABLED:'true'},{MYSQL_DATABASE:'jx_dev'},{TRADE_ALIPAY_CONFIG_REVISION:'prod-current'}])
   await assert.rejects(connectSandbox(db,{...env,...patch},sku));
  assert.equal(calls.length,0);
  await assert.rejects(connectSandbox(db,env,sku),/NOT_VERIFIED/);
  reply=()=>({code:'40004',subCode:'ACQ.WRONG_ERROR'});
  await assert.rejects(connectSandbox(db,env,sku),/NOT_VERIFIED/);
  await assert.rejects(commerce.registerAlipaySandbox(db,env,sku),{code:'PROVIDER_NOT_VERIFIED'});
  reply=()=>({code:'40004',subCode:'ACQ.TRADE_NOT_EXIST'});
  const {providers}=await connectSandbox(db,env,sku);
  assert.equal(commerce.prepaid(db),null);
  const service=require('../src/modules/trade/service').createTradeService(trade,providers);
  const order=await S.checkout(listing);
  const input={party_id:party,order_id:order.id,installment_key:'stock',operation_key:key()};
  const config=providers.configuration('ALIPAY');
  await assert.rejects(trade.preparePayment(buyer.ctx,input,{...config,config_revision:'stale'}),{code:'PAYMENT_MERCHANT_MISMATCH'});
  const p=await service.startPayment(buyer.ctx,input);
  assert.equal(p.current_status,'PENDING');
  const biz=JSON.parse(new URLSearchParams(p.data.checkout.order_string).get('biz_content'));
  assert.equal(biz.seller_id,config.merchant_id);assert.equal(biz.total_amount,'1.00');assert.equal(biz.out_trade_no,p.id);
  const query=()=>service.reconcilePayment(buyer.ctx,{record_id:p.id,party_id:party,transaction_id:null});
  await assert.rejects(query());
  assert.equal((await service.startPayment(buyer.ctx,input)).id,p.id);
  await assert.rejects(service.startPayment(buyer.ctx,{...input,operation_key:key()}),{code:'PAYMENT_ALREADY_OPEN'});
  const observed={code:'10000',tradeNo:'offline-txn',tradeStatus:'TRADE_SUCCESS',outTradeNo:p.id,totalAmount:'1.00'};
  for(const mismatch of [{sellerId:'other'},{appId:'other'},{totalAmount:'1.01'},{transCurrency:'USD'}]){
   reply=()=>({...observed,...mismatch});await assert.rejects(query());
  }
  server=require('../src/http/account-api').createAccountApi({db,secret:S.secret,tradeProvidersFactory:()=>providers,supplyStorageFactory:S.storageFactory}).listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  const callback=async (patch={},tamper=false)=>{
   const data={app_id:config.app_id,seller_id:config.merchant_id,out_trade_no:p.id,trade_no:'offline-txn',trade_status:'TRADE_SUCCESS',total_amount:'1.00',...patch};
   const text=Object.keys(data).sort().map(k=>k+'='+data[k]).join('&');
   const sign=createSign('RSA-SHA256').update(text).sign(gateway.privateKey,'base64');
   const body=new URLSearchParams({...data,sign_type:'RSA2',sign});
   if(tamper)body.set('total_amount','0.01');
   const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/v1/trade/notifications/alipay',{method:'POST',body});
   return [r.status,await r.text()];
  };
  assert.notEqual((await callback({},true))[0],200);
  for(const patch of [{seller_id:'other'},{app_id:'other'},{total_amount:'0.99'}])assert.notEqual((await callback(patch))[0],200);
  const purchase=()=>stock.purchased(buyer.ctx,{party_id:party,order_id:order.id});
  assert.equal((await purchase()).data.status,'AWAITING_PAYMENT');
  for(const result of await Promise.all([callback(),callback()]))assert.deepEqual(result,[200,'success']);
  reply=()=>observed;assert.equal((await query()).current_status,'SUCCEEDED');
  let asset=await purchase();assert.equal(asset.data.status,'ACTIVE');
  asset=await stock.openCase(buyer.ctx,{party_id:party,order_id:order.id,expected_version:asset.object_version,kind:'RIGHTS_DISPUTE',reason:'offline',operation_key:key()});
  await stock.resolveCase(reviewer.ctx,{order_id:order.id,expected_version:asset.object_version,case_id:asset.data.current_case_id,decision:'REFUND',reason:'offline',operation_key:key()});
  const refund=await trade.requestRefund(buyer.ctx,{party_id:party,payment_id:p.id,allocations:[{line_id:'stock',amount_minor:100}],reason:'offline',operation_key:key()});
  await trade.review(reviewer.ctx,{record_id:refund.id,expected_version:refund.object_version,decision:'APPROVED',reason:'offline review',operation_key:key()});
  reply=()=>{throw Error('connection lost')};
  const execute=()=>service.executeRefund(reviewer.ctx,{record_id:refund.id});
  await assert.rejects(execute(),{code:'PROVIDER_OUTCOME_UNKNOWN'});
  assert.equal((await execute()).current_status,'UNKNOWN');
  assert.equal(calls.filter(x=>x==='alipay.trade.refund').length,1);
  const reconcile=()=>service.reconcileRefund(buyer.ctx,{record_id:refund.id,party_id:party});
  const returned={...observed,outRequestNo:refund.id,refundAmount:'1.00',refundStatus:'REFUND_SUCCESS'};
  for(const patch of [{sellerId:'other'},{outRequestNo:key()},{refundAmount:'1.01'},{tradeNo:'other'}]){
   reply=()=>({...returned,...patch});await assert.rejects(reconcile());
  }
  reply=()=>returned;
  for(let i=0;i<2;i++)assert.equal((await reconcile()).current_status,'SUCCEEDED');
  assert.equal((await purchase()).data.status,'REVOKED');
  const [ledger]=await db.execute('SELECT direction,amount_minor FROM trade_journal WHERE order_id=? ORDER BY direction',[order.id]);
  assert.deepEqual(ledger.map(r=>[r.direction,Number(r.amount_minor)]),[['RECEIPT',100],['REFUND',100]]);
  const second=await S.checkout(listing,S.buyer2);
  const other=S.buyer2,otherParty=other.personal_party_id;
  const pending=await service.startPayment(other.ctx,{...input,party_id:otherParty,order_id:second.id,operation_key:key()});
  for(const tradeStatus of ['TRADE_CLOSED','WAIT_BUYER_PAY']){
   reply=()=>({...observed,outTradeNo:pending.id,tradeNo:'offline-other',tradeStatus});
   const closed=await service.reconcilePayment(other.ctx,{record_id:pending.id,party_id:otherParty,transaction_id:null});
   assert.equal(closed.current_status,'CLOSED');
  }
  assert.equal((await db.execute('SELECT * FROM trade_journal WHERE order_id=?',[second.id]))[0].length,0);
 }finally{
  if(server)await new Promise(resolve=>server.close(resolve));if(db)await db.close();
  if(created)await control.query('DROP DATABASE '+mysql.escapeId(name));await control.end();
 }
});
