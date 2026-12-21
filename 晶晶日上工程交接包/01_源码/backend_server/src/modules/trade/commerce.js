'use strict';
// No merchant is inferred from a quote, a client flag or an existing channel credential.
// A controlled trial requires a separate explicit registration and verified gateway.
const {error,id}=require('../party/policy');
const {digest}=require('../governance/content');
const approvals=new WeakMap();
const ownTypes=new Set(['STOCK_VIDEO','PRIVATE_CUSTOMIZATION','MANUAL_SAMPLE','HALO_REVIEW']);
const fail=code=>{throw error(code,409);};
function isolated(db,env){
 if(env.NODE_ENV!=='test'||env.MYSQL_HOST!=='127.0.0.1'||
    String(env.MYSQL_PORT)!=='33316'||db.database!==env.MYSQL_DATABASE||!/^jx_test_[a-zA-Z0-9_]+$/.test(db.database))
   fail('V3_ISOLATION_REQUIRED');
}
function registerSandbox(db,env,merchant,skus,prepaid=false,resources=[]){
 isolated(db,env);
 if(env.JX_PAYMENT_SIMULATOR_ENABLED!=='true'||approvals.get(db)?.alipay)fail('V3_ISOLATION_REQUIRED');
 return register(db,merchant,skus,prepaid,resources);
}
function requireAlipayIsolation(db,env){
 isolated(db,env);
 if(env.JX_ALIPAY_SANDBOX_ONLY!=='true'||env.JX_PAYMENT_SIMULATOR_ENABLED==='true'||
    !/^jx_test_pr50_[a-zA-Z0-9_]+$/.test(db.database)||approvals.has(db))fail('V3_ISOLATION_REQUIRED');
}
async function registerAlipaySandbox(db,env,sku){
 requireAlipayIsolation(db,env);
 const providers=require('./providers').createTradeProviders(db,env);
 const provider=providers.get('ALIPAY'),c=provider.config;
 if(c.environment!=='SANDBOX'||!c.configured||!/^\d{16}$/.test(c.app_id)||!/^2088\d{12}$/.test(c.merchant_id)||
    sku.type!=='STOCK_VIDEO'||sku.channels?.length!==1||sku.channels[0]!=='ALIPAY'||
    sku.provider_party_id!==c.merchant_party_id)fail('V3_APPROVAL_INVALID');
 await provider.assertReady();
 if(approvals.has(db))fail('V3_ISOLATION_REQUIRED');
 register(db,c.merchant_party_id,[{...sku,sandbox_revision:c.config_revision}],false,[],c);
 return providers;
}
async function registerAlipayTrial(db,env,settings,approval){
 isolated(db,env);
 if(approvals.has(db))fail('V3_ISOLATION_REQUIRED');
 const {providers,config,trial,sku}=await require('./alipay-trial').prepare(db,env,settings,approval);
 if(approvals.has(db))fail('V3_ISOLATION_REQUIRED');
 register(db,config.merchant_party_id,[sku],false,[],config,trial);
 return providers;
}
function register(db,merchant,skus,prepaid,resources,alipay=null,trial=null){
 id(merchant);
 const rows=new Map();
 for(const spec of skus){
  id(spec.spec_id);id(spec.provider_party_id);
  if(!ownTypes.has(spec.type)||!Number.isSafeInteger(spec.version)||spec.version<1||rows.has(spec.spec_id)||
    spec.seller_party_id!==merchant||spec.responsible_party_id!==merchant||spec.payee_party_id!==merchant||
    spec.rights_approved!==true||!Array.isArray(spec.channels)||!spec.channels.length||
    spec.channels.some(x=>!['ALIPAY','CUSTODY'].includes(x)))fail('V3_APPROVAL_INVALID');
  rows.set(spec.spec_id,structuredClone(spec));
 }
 const binding=prepaid===true?{provider:'SIMULATED_PREPAID',environment:'SANDBOX',merchant_id:'SIMULATED_ONLY',
   revision:digest(['SELF_PREPAID',db.database,merchant])}:null;
 approvals.set(db,{merchant,rows,binding,trial,alipay:alipay&&Object.freeze({...alipay}),resources:new Set(resources.map(x=>id(x)))});
 return binding;
}
function prepaid(db){return approvals.get(db)?.binding||null;}
function principal(db){return approvals.get(db)?.merchant||null;}
function resource(db,key){return approvals.get(db)?.resources.has(key)===true;}
function approval(db,merchant,line){
 const cfg=approvals.get(db),sku=cfg?.rows.get(line.spec_id);
 if(!sku||merchant!==cfg.merchant||sku.version!==line.spec_version||sku.provider_party_id!==line.provider_party_id||
   sku.type!==line.product_profile?.type)return null;
 return sku;
}
function channels(db,merchant,lines){
 const list=lines.map(l=>approval(db,merchant,l));
 if(!list.length||list.some(s=>!s))return [];
 return ['ALIPAY','CUSTODY'].filter(c=>list.every(s=>s.channels.includes(c))&&(c!=='CUSTODY'||!!prepaid(db)));
}
function offer(db,listing){
 const d=listing.data,seller=listing.seller_party_id;
 const trial=approvals.get(db)?.trial;
 const allowed=trial&&!require('./alipay-trial').matches(trial,listing.id,listing.data_sha256,d.spec.unit_minor)?[]:channels(db,seller,[{...d.spec,spec_id:d.spec_id,spec_version:d.spec_version}]);
 return {mode:allowed.length?'SELF_OPERATED':'DISPLAY_ONLY',responsible_party_id:allowed.length?seller:null,
  payee_party_id:allowed.length?seller:null,channels:allowed,simulation:!trial&&allowed.length>0,
  reason:allowed.length?null:'SELF_SALE_NOT_APPROVED'};
}
function route(db,merchant,lines,channel){
 if(channel==='EXTERNAL'){
  if(!lines.length||lines.some(l=>!['PRODUCTION','LICENSE'].includes(l.line_kind)&&l.product_profile?.type!=='COMMERCIAL'))fail('EXTERNAL_PROJECT_REQUIRED');
  return {mode:'EXTERNAL_CONTRACT',responsible_party_id:merchant,payee_party_id:merchant,simulation:false};
 }
 if(!channels(db,merchant,lines).includes(channel))fail('SELF_SALE_NOT_APPROVED');
 return {mode:'SELF_OPERATED',responsible_party_id:merchant,payee_party_id:merchant,simulation:!approvals.get(db)?.trial,
   approval_sha256:digest(lines.map(l=>approval(db,merchant,l))),funding:channel==='CUSTODY'?'SELF_PREPAID':'DIRECT'};
}
async function check(tx,db,merchant,q,config,buyer,actor){
 const v=q.commerce;
 if(!v||v.mode!=='SELF_OPERATED'||q.commercial||q.audition||q.audition_supplement||
  digest(route(db,merchant,q.lines,q.channel))!==digest(v))fail('SELF_SALE_NOT_APPROVED');
 const {alipay:binding,trial}=approvals.get(db);
 if(trial)await require('./alipay-trial').check(tx,trial,q,buyer,actor,!config);
 if(binding&&(!q.stock_video||q.lines.length!==1||q.channel!=='ALIPAY'||v.funding!=='DIRECT'))fail('SELF_SALE_NOT_APPROVED');
 if(config&&(config.provider!==q.channel||config.environment!==(binding?.environment||'SANDBOX')||config.merchant_party_id!==merchant||
  (binding?['app_id','merchant_id','config_revision'].some(k=>config[k]!==binding[k]):
   config.app_id!=='SIMULATED_ONLY'||config.merchant_id!=='SIMULATED_ONLY')||
  (q.channel==='CUSTODY'&&(!config.custody_binding||digest(config.custody_binding)!==digest(prepaid(db))))))fail('PAYMENT_MERCHANT_MISMATCH');
 const A=require('../artists/context');
 await A.activeParty(tx,merchant);
 for(const l of q.lines){
  const spec=await A.one(tx,"SELECT * FROM trade_records WHERE id=? AND kind='SPEC' FOR SHARE",[l.spec_id]);
  if(!spec||spec.merchant_party_id!==merchant||spec.current_status!=='PUBLISHED'||spec.object_version!==l.spec_version||
    digest(A.parse(spec.data_json))!==spec.data_sha256)fail('SELF_SKU_NOT_CURRENT');
  await A.activeParty(tx,l.provider_party_id);
 }
}
async function legacy(tx,key){
 const [[row]]=await tx.execute('SELECT order_id FROM v3_legacy_orders WHERE order_id=?',[key]);return !!row;
}
async function payment(tx,db,order,config,actor){
 if(!order.data.quote.commerce)fail('LEGACY_PAYMENT_CLOSED');
 await check(tx,db,order.merchant_party_id,order.data.quote,config,order.buyer_party_id,actor);
}
function classify(order){
 const q=order.data.quote,v=q.commerce,f=order.data.financial;
 const net=f.received_minor-f.refunded_minor;
 return {mode:v?.mode||'HISTORICAL',contract_minor:q.total_minor,external_verified_minor:require('./contract-facts').verifiedMinor(order),channel_net_minor:v?.funding==='DIRECT'?net:0,
  prepaid_consumed_minor:v?.funding==='SELF_PREPAID'?net:0,legacy_net_minor:!v?net:0};
}
module.exports={registerAlipayTrial,registerSandbox,requireAlipayIsolation,registerAlipaySandbox,principal,prepaid,resource,channels,route,check,offer,payment,legacy,classify};
