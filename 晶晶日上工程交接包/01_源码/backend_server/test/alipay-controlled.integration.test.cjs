'use strict';
// No real config or cloud traffic. The SDK signs and verifies against fresh
// keys and an in-process HTTP peer. No verification record is persisted.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),http=require('node:http'),crypto=require('node:crypto');
const {randomUUID:key}=crypto;
const mysql=require('mysql2/promise');
const {AlipaySdk}=require('alipay-sdk');
const {openDatabase}=require('../src/infrastructure/database');
const {migrate}=require('../src/infrastructure/database/migrator');
const commerce=require('../src/modules/trade/commerce');
const keys=()=>crypto.generateKeyPairSync('rsa',{modulusLength:2048,
 privateKeyEncoding:{type:'pkcs8',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}});

function signedByApp(params,pub){
 const content=Object.keys(params).filter(k=>k!=='sign').sort().map(k=>k+'='+params[k]).join('&');
 return params.sign_type==='RSA2'&&crypto.verify('RSA-SHA256',Buffer.from(content),pub,Buffer.from(params.sign,'base64'));
}
test('isolated controlled checkout: no live transport or credentials', {skip:!process.env.JX_MYSQL_TEST_ENV_FILE},async t=>{
 const base=JSON.parse(fs.readFileSync(process.env.JX_MYSQL_TEST_ENV_FILE,'utf8'));
 assert.deepEqual([base.NODE_ENV,base.MYSQL_HOST,base.MYSQL_PORT,base.MYSQL_USER,base.MYSQL_DATABASE],
  ['test','127.0.0.1','33316','jx_local','jx_dev']);
 const name='jx_test_alipay_trial_'+crypto.randomBytes(8).toString('hex');
 const ctl=await mysql.createConnection({host:'127.0.0.1',port:33316,user:'jx_local',password:base.MYSQL_PASSWORD,database:'jx_dev'});
 let db,server,created=false;
 try{
  await ctl.query('CREATE DATABASE '+mysql.escapeId(name)+' CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin');created=true;
  db={...await openDatabase({...base,MYSQL_DATABASE:name})};await migrate(db);
  const env={...base,MYSQL_DATABASE:name,JX_ALIPAY_TRIAL_ENABLED:'true'};
  const S=await require('./helpers/stock-seed.cjs').seedStock(db);
  const {buyer,reviewer,trade,stock}=S;
  const merchant=S.seller.personal_party_id,party=buyer.personal_party_id,listing=await S.listing();
  const app=keys(),gateway=keys(),origin='https://controlled.example.test';
  const cfg={NODE_ENV:'production',TRADE_ALIPAY_ENABLED:'true',TRADE_ALIPAY_APP_ID:'9000000000000001',
   TRADE_ALIPAY_MERCHANT_ID:'2088000000000001',TRADE_ALIPAY_MERCHANT_PARTY_ID:merchant,
   TRADE_ALIPAY_PRIVATE_KEY:app.privateKey,TRADE_ALIPAY_PUBLIC_KEY:gateway.publicKey,
   TRADE_ALIPAY_CONFIG_REVISION:'prod-offline-only',TRADE_ALIPAY_NOTIFY_URL:origin+'/api/v1/trade/notifications/alipay'};
  const c=require('../src/modules/trade/providers').createTradeProviders(db,cfg).configuration('ALIPAY');
  const a={signing_approval:'synthetic.signing',app_approval:'synthetic.app',funds_approval:'synthetic.funds',
   database:name,https_origin:origin,app_id:c.app_id,seller_pid:c.merchant_id,config_revision:c.config_revision,
   merchant_party_id:merchant,buyer_party_id:party,buyer_account_id:buyer.account_id,apk_sha256:'a'.repeat(64),
   listing_id:listing.id,offer_sha256:listing.content_sha256,spec_id:S.spec.id,spec_version:S.spec.object_version,
   rights_approved:true,unit_minor:100,max_orders:2,max_total_minor:200,expires_ms:Date.now()+3600000};
  const register=(patch={},config={},options={})=>commerce.registerAlipayTrial(db,{...env,...options},{...cfg,...config},{...a,...patch});
  for(const patch of [{app_approval:null},{signing_approval:null},{funds_approval:null},{expires_ms:Date.now()},
    {max_total_minor:99},{max_orders:3},{seller_pid:'2088000000000002'},{config_revision:'stale'}])
   await assert.rejects(register(patch),{code:'ALIPAY_TRIAL_NOT_APPROVED'});
  await assert.rejects(register({},{TRADE_ALIPAY_ENABLED:'false'}));
  await assert.rejects(register({},{NODE_ENV:'test'}));
  await assert.rejects(register({},{},{NODE_ENV:'production'}));
  await assert.rejects(register({},{},{JX_ALIPAY_TRIAL_ENABLED:'false'}));
  await assert.rejects(register(),{code:'PROVIDER_NOT_VERIFIED'});
  await assert.rejects(S.checkout(listing),{code:'SELF_SALE_NOT_APPROVED'});
  const requests=[];
  let answer={},tamper=false,breakConnection=false;
  server=http.createServer(async(req,res)=>{
   let body='';for await(const bytes of req)body+=bytes;
   const params={...Object.fromEntries(new URL(req.url,'http://127.0.0.1').searchParams),...Object.fromEntries(new URLSearchParams(body))};
   if(!signedByApp(params,app.publicKey)||params.app_id!==c.app_id){res.writeHead(400);res.end();return;}
   requests.push({method:params.method,biz:JSON.parse(params.biz_content)});
   if(breakConnection){req.socket.destroy();return;}
   const sign=crypto.sign('RSA-SHA256',Buffer.from(JSON.stringify(answer)),gateway.privateKey).toString('base64');
   res.setHeader('Content-Type','application/json');
   res.end(JSON.stringify({[params.method.replaceAll('.','_')+'_response']:tamper?{...answer,msg:'changed'}:answer,sign}));
  }).listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  const original=AlipaySdk.prototype.formatUrl;
  t.mock.method(AlipaySdk.prototype,'formatUrl',function(url,args){
   assert.equal(url,'https://openapi.alipay.com/gateway.do');
   return original.call(this,'http://127.0.0.1:'+server.address().port+'/gateway.do',args);
  });
  // Synthetic readiness is confined to this test's SELECT stub, never INSERTed.
  const execute=db.execute.bind(db);
  t.mock.method(db,'execute',async(sql,args)=>{
   if(sql.startsWith('SELECT * FROM platform_provider_readiness WHERE'))return [[{id:args[0],current_status:'PRODUCTION_VERIFIED',object_version:1,config_revision:c.config_revision}]];
   if(sql.startsWith('SELECT * FROM platform_provider_readiness_history WHERE'))return [[{current_status:'PRODUCTION_VERIFIED',object_version:1,recorded_at:'2026-12-21 00:00:00',config_revision:c.config_revision,evidence_ref:'offline-only'}]];
   return execute(sql,args);
  });
  const providers=await register();
  const service=require('../src/modules/trade/service').createTradeService(trade,providers);
  await assert.rejects(S.checkout(listing,S.buyer2),{code:'ALIPAY_TRIAL_NOT_APPROVED'});
  const order=await S.checkout(listing);
  assert.equal(order.data.quote.commerce.simulation,false);assert.equal(commerce.prepaid(db),null);
  const input={party_id:party,order_id:order.id,installment_key:'stock',operation_key:key()};
  const p=await service.startPayment(buyer.ctx,input);
  const params=Object.fromEntries(new URLSearchParams(p.data.checkout.order_string));
  assert.equal(signedByApp(params,app.publicKey),true);
  assert.equal(params.notify_url,cfg.TRADE_ALIPAY_NOTIFY_URL);
  const biz=JSON.parse(params.biz_content);
  assert.equal(biz.total_amount,'1.00');assert.equal(biz.seller_id,c.merchant_id);
  assert.equal(biz.out_trade_no,p.id);
  assert.equal((await service.startPayment(buyer.ctx,input)).id,p.id);
  const query=()=>service.reconcilePayment(buyer.ctx,{record_id:p.id,party_id:party,transaction_id:null});
  const success={code:'10000',trade_status:'TRADE_SUCCESS',out_trade_no:p.id,trade_no:'offline.only',
   app_id:c.app_id,seller_id:c.merchant_id,total_amount:'1.00'};
  answer=success;tamper=true;await assert.rejects(query());tamper=false;
  for(const wrong of [{app_id:'other'},{seller_id:'other'},{total_amount:'1.01'},{out_trade_no:key()}]){
   answer={...success,...wrong};await assert.rejects(query());
  }
  const purchase=()=>stock.purchased(buyer.ctx,{party_id:party,order_id:order.id});
  assert.equal((await purchase()).data.status,'AWAITING_PAYMENT');
  answer=success;assert.equal((await query()).current_status,'SUCCEEDED');
  const notice={...success};delete notice.code;
  const text=Object.keys(notice).sort().map(k=>k+'='+notice[k]).join('&');
  notice.sign_type='RSA2';notice.sign=crypto.sign('RSA-SHA256',Buffer.from(text),gateway.privateKey).toString('base64');
  await Promise.all([service.notification('ALIPAY',notice),service.notification('ALIPAY',notice)]);
  await assert.rejects(service.notification('ALIPAY',{...notice,total_amount:'0.50'}));
  await assert.rejects(service.notification('ALIPAY',{...notice,app_id:[c.app_id,c.app_id]}));
  assert.equal((await purchase()).data.status,'ACTIVE');
  for(const [amount,action] of [[40,'KEEP'],[60,'REVOKE']]){
   let asset=await purchase();
   asset=await stock.openCase(buyer.ctx,{party_id:party,order_id:order.id,expected_version:asset.object_version,kind:'REFUND',reason:'offline',operation_key:key()});
   await stock.resolveCase(reviewer.ctx,{order_id:order.id,expected_version:asset.object_version,case_id:asset.data.current_case_id,
    decision:'REFUND',refund_minor:amount,license_action:action,reason:'offline',operation_key:key()});
   const refund=await trade.requestRefund(buyer.ctx,{party_id:party,payment_id:p.id,allocations:[{line_id:'stock',amount_minor:amount}],reason:'offline',operation_key:key()});
   await trade.review(reviewer.ctx,{record_id:refund.id,expected_version:refund.object_version,decision:'APPROVED',reason:'offline',operation_key:key()});
   const dispatch=()=>service.executeRefund(reviewer.ctx,{record_id:refund.id});
   const amountText=amount===40?'0.40':'0.60';
   answer={code:'10000',out_trade_no:p.id,trade_no:success.trade_no};
   if(amount===40){breakConnection=true;await assert.rejects(dispatch(),{code:'PROVIDER_OUTCOME_UNKNOWN'});breakConnection=false;assert.equal((await dispatch()).current_status,'UNKNOWN');}
   else assert.equal((await dispatch()).current_status,'PENDING');
   const sent=requests.filter(r=>r.method==='alipay.trade.refund'&&r.biz.out_request_no===refund.id);
   assert.equal(sent.length,1);assert.equal(sent[0].biz.refund_amount,amountText);assert.equal(sent[0].biz.out_trade_no,p.id);
   const reconcile=()=>service.reconcileRefund(buyer.ctx,{record_id:refund.id,party_id:party});
   answer={...answer,out_request_no:refund.id,refund_amount:amountText,refund_status:'REFUND_SUCCESS'};
   tamper=true;await assert.rejects(reconcile());tamper=false;
   for(let i=0;i<2;i++)assert.equal((await reconcile()).current_status,'SUCCEEDED');
   assert.equal((await purchase()).data.status,action==='KEEP'?'ACTIVE':'REVOKED');
  }
  const second=await S.checkout(listing);
  const next={...input,order_id:second.id,operation_key:key()};
  const abandoned=await service.startPayment(buyer.ctx,next);
  const checkAbandoned=()=>service.reconcilePayment(buyer.ctx,{record_id:abandoned.id,party_id:party,transaction_id:null});
  answer={code:'40004',sub_code:'ACQ.TRADE_NOT_EXIST'};
  await assert.rejects(checkAbandoned());
  assert.equal((await service.startPayment(buyer.ctx,next)).id,abandoned.id);
  await assert.rejects(service.startPayment(buyer.ctx,{...next,operation_key:key()}),{code:'PAYMENT_ALREADY_OPEN'});
  for(const status of ['TRADE_CLOSED','WAIT_BUYER_PAY']){
   answer={...success,trade_status:status,out_trade_no:abandoned.id,trade_no:'offline.closed'};
   assert.equal((await checkAbandoned()).current_status,'CLOSED');
  }
  await assert.rejects(service.startPayment(buyer.ctx,{...next,operation_key:key()}),{code:'PAYMENT_ALREADY_OPEN'});
  const freshOrder=await trade.read(buyer.ctx,{record_id:second.id,party_id:party});
  await trade.cancel(buyer.ctx,{record_id:second.id,party_id:party,expected_version:freshOrder.object_version,reason:'offline cancelled',operation_key:key()});
  assert.equal((await db.execute('SELECT id FROM trade_journal WHERE order_id=?',[second.id]))[0].length,0);
  await assert.rejects(S.checkout(listing),{code:'ALIPAY_TRIAL_NOT_APPROVED'});
  const [ledger]=await db.execute('SELECT direction,amount_minor FROM trade_journal WHERE order_id=? ORDER BY direction,amount_minor',[order.id]);
  assert.deepEqual(ledger.map(x=>[x.direction,Number(x.amount_minor)]),[['RECEIPT',100],['REFUND',40],['REFUND',60]]);
  assert.equal((await execute('SELECT id FROM platform_provider_readiness'))[0].length,0);
 }finally{
  if(server)await new Promise(r=>server.close(r));if(db)await db.close();
  if(created)await ctl.query('DROP DATABASE '+mysql.escapeId(name));await ctl.end();
 }
});
