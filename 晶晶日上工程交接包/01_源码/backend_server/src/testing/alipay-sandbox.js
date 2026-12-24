'use strict';
// Explicit test composition only. Never invoked by the normal service or via HTTP.
const {randomUUID,createHash}=require('node:crypto');
const {AlipaySdk}=require('alipay-sdk');
const {createTradeProviders,sandboxGateway}=require('../modules/trade/providers');
const {requireAlipayIsolation,registerAlipaySandbox}=require('../modules/trade/commerce');
const {createReadinessRepository}=require('../modules/providers/readiness');
const descriptor={provider_kind:'PaymentProvider',provider_code:'alipay',capability_code:'order_payment',environment:'SANDBOX'};
const actor='pr50:sandbox-query';
const fail=()=>{throw Error('PR50_SANDBOX_NOT_VERIFIED');};

async function connectSandbox(db,settings,sku){
 const env=Object.freeze({...settings});
 requireAlipayIsolation(db,env);
 const c=createTradeProviders(db,env).configuration('ALIPAY');
 if(!c.configured||c.environment!=='SANDBOX'||!/^\d{16}$/.test(c.app_id)||!/^2088\d{12}$/.test(c.merchant_id)||
    !/^sandbox-/.test(env.TRADE_ALIPAY_CONFIG_REVISION)||!sku||sku.seller_party_id!==c.merchant_party_id||
    sku.channels?.length!==1||sku.channels[0]!=='ALIPAY'||sku.type!=='STOCK_VIDEO')fail();
 const url=new URL(env.TRADE_ALIPAY_NOTIFY_URL);
 if(url.protocol!=='https:'||url.pathname!=='/api/v1/trade/notifications/alipay'||url.search||
    url.hash||url.username||url.password||url.hostname.endsWith('.invalid'))fail();
 const client=new AlipaySdk({appId:c.app_id,privateKey:env.TRADE_ALIPAY_PRIVATE_KEY,
  alipayPublicKey:env.TRADE_ALIPAY_PUBLIC_KEY,keyType:'PKCS8',signType:'RSA2',gateway:sandboxGateway,timeout:10000});
 // Probe a fresh, intentionally absent trade. A signed business error proves
 // transport only. Never treat it as a closed or successful payment.
 const nonce=randomUUID();
 let response;
 try{
  response=await client.exec('alipay.trade.query',{bizContent:{outTradeNo:nonce}},{validateSign:true});
 }catch{fail();}
 if(response?.code!=='40004'||response.subCode!=='ACQ.TRADE_NOT_EXIST'||response.tradeNo||
    (response.outTradeNo!==undefined&&response.outTradeNo!==nonce)||
    (response.appId!==undefined&&response.appId!==c.app_id)||
    (response.sellerId!==undefined&&response.sellerId!==c.merchant_id))fail();
 const revision=c.config_revision;
 const evidence='pr50:'+createHash('sha256').update(JSON.stringify([revision,nonce,response])).digest('hex');
 const repo=createReadinessRepository(db,{
  authorizeChange:async who=>who===actor,
  verifyEvidence:async row=>row.environment==='SANDBOX'&&row.provider_code==='alipay'&&
    row.config_revision===revision&&row.evidence_ref===evidence&&row.actor_ref===actor
 });
 // Fresh PR50 database only. No overwriting an existing verification.
 await repo.record({...descriptor,current_status:'SANDBOX_VERIFIED',expected_version:0,
  config_revision:revision,evidence_ref:evidence,reason_code:'SIGNED_SANDBOX_QUERY'},{actor_ref:actor});
 return {providers:await registerAlipaySandbox(db,env,sku),evidence};
}
module.exports={connectSandbox};
