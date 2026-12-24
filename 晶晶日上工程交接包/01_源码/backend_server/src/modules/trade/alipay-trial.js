'use strict';
// Server-only opt-in. No defaults, HTTP setter, production DB or simulator fallback.
const {id,error}=require('../party/policy');
const {digest}=require('../governance/content');
const {createTradeProviders}=require('./providers');
const deny=()=>{throw error('ALIPAY_TRIAL_NOT_APPROVED',403);};
const hash=s=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s);
const positive=n=>Number.isSafeInteger(n)&&n>0;
const ref=s=>typeof s==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{2,127}$/.test(s);

async function prepare(db,env,settings,approval){
 const a=structuredClone(approval);
 if(env.NODE_ENV!=='test'||env.MYSQL_HOST!=='127.0.0.1'||String(env.MYSQL_PORT)!=='33316'||
   !/^jx_test_alipay_trial_[a-zA-Z0-9_]+$/.test(db.database)||env.MYSQL_DATABASE!==db.database||
   env.JX_PAYMENT_SIMULATOR_ENABLED==='true'||env.JX_ALIPAY_SANDBOX_ONLY==='true'||
   env.JX_ALIPAY_TRIAL_ENABLED!=='true'||settings.NODE_ENV!=='production'||
   settings.TRADE_ALIPAY_ENABLED!=='true'||settings.TRADE_APPLE_ENABLED==='true'||
   !/^prod-/.test(settings.TRADE_ALIPAY_CONFIG_REVISION)||!a||a.database!==db.database||
   !ref(a.signing_approval)||!ref(a.app_approval)||!ref(a.funds_approval)||
   !hash(a.apk_sha256)||!hash(a.offer_sha256)||!positive(a.unit_minor)||
   !positive(a.max_orders)||!positive(a.max_total_minor)||a.unit_minor>Math.floor(a.max_total_minor/a.max_orders)||
   !positive(a.expires_ms)||a.expires_ms<=Date.now()||!positive(a.spec_version))deny();
 for(const k of ['merchant_party_id','buyer_party_id','buyer_account_id','listing_id','spec_id'])id(a[k]);
 if(a.buyer_party_id===a.merchant_party_id)deny();
 const notify=new URL(settings.TRADE_ALIPAY_NOTIFY_URL);
 if(notify.protocol!=='https:'||notify.origin!==a.https_origin||notify.hostname.endsWith('.invalid')||
    settings.TRADE_ALIPAY_NOTIFY_URL!==notify.origin+'/api/v1/trade/notifications/alipay')deny();
 const providers=createTradeProviders(db,settings),p=providers.get('ALIPAY'),c=p.config;
 if(!c.configured||c.environment!=='PRODUCTION'||c.app_id!==a.app_id||!/^\d{16}$/.test(c.app_id)||
    c.merchant_id!==a.seller_pid||!/^2088\d{12}$/.test(c.merchant_id)||
    c.merchant_party_id!==a.merchant_party_id||c.config_revision!==a.config_revision)deny();
 // A local test receipt or an approval alone can never make the gateway ready.
 await p.assertReady();
 return {providers,config:c,trial:Object.freeze(a),sku:{type:'STOCK_VIDEO',channels:['ALIPAY'],
   spec_id:a.spec_id,version:a.spec_version,rights_approved:a.rights_approved===true,
   seller_party_id:a.merchant_party_id,payee_party_id:a.merchant_party_id,
   responsible_party_id:a.merchant_party_id,provider_party_id:a.merchant_party_id,
   trial_sha256:digest(a)}};
}
function matches(a,listing,sha,price){
 return listing===a.listing_id&&sha===a.offer_sha256&&price===a.unit_minor&&Date.now()<a.expires_ms;
}
async function check(tx,a,quote,buyer,actor,creating){
 const stock=quote.stock_video;
 if(!stock||!matches(a,stock.listing_id,stock.offer_sha256,quote.total_minor)||
    buyer!==a.buyer_party_id||actor!==a.buyer_account_id||quote.currency!=='CNY'||
    quote.channel!=='ALIPAY'||quote.lines.length!==1||quote.lines[0].spec_id!==a.spec_id||
    quote.installments.length!==1||quote.installments[0].key!=='stock'||
    !positive(quote.payment_window_minutes)||Date.now()+quote.payment_window_minutes*60000>a.expires_ms)deny();
 if(creating){
  // stockCheckout already holds the buyer party lock. Count cancelled/refunded
  // orders too, so retries or restarting the process cannot replenish a budget.
  const [rows]=await tx.execute('SELECT order_id FROM stock_purchases WHERE buyer_party_id=? FOR UPDATE',[buyer]);
  if(rows.length>=a.max_orders)deny();
 }
}
module.exports={prepare,check,matches};
