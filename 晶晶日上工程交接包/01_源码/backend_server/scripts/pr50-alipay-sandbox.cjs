'use strict';
// Manual, loopback-only. Never loaded by server startup or CI. No real SMS.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const mysql=require('mysql2/promise');
const {openDatabase}=require('../src/infrastructure/database');
const {migrate}=require('../src/infrastructure/database/migrator');
const {connectSandbox}=require('../src/testing/alipay-sandbox');
const assert=require('node:assert/strict');
const read=file=>fs.readFileSync(file,'utf8').trim();
function profile(root){
 const folder=path.join(root,'alipay-sandbox-pr50');
 const cfg=JSON.parse(read(path.join(folder,'sandbox.json')));
 const production=fs.readdirSync(root).filter(n=>/^alipay-production-\d+$/.test(n));
 assert.ok(production.length&&typeof cfg.appId==='string'&&typeof cfg.sellerPid==='string'&&cfg.environment==='SANDBOX'&&/^\d{16}$/.test(cfg.appId)&&
   /^2088\d{12}$/.test(cfg.sellerPid)&&/^sandbox-[\w-]+$/.test(cfg.revision));
 const origin=new URL(cfg.httpsOrigin);
 assert.ok(origin.protocol==='https:'&&origin.origin===cfg.httpsOrigin&&!origin.hostname.endsWith('.invalid'));
 const priv=read(path.join(folder,'application-private.pkcs8.pem'));
 const pub=read(path.join(folder,'application-public.txt'));
 const verify=read(path.join(folder,'alipay-public.txt'));
 const key=data=>crypto.createPublicKey({key:Buffer.from(data,'base64'),format:'der',type:'spki'});
 const app=key(pub),gateway=key(verify);
 for(const k of [app,gateway])assert.ok(k.asymmetricKeyType==='rsa'&&k.asymmetricKeyDetails.modulusLength===2048);
 assert.ok(app.equals(crypto.createPublicKey(priv))&&!app.equals(gateway));
 for(const name of production){
  const dir=path.join(root,name);
  const prod=JSON.parse(read(path.join(dir,'production.json')));
  const merchant=key(read(path.join(dir,'application-public.txt'))),alipay=key(prod.TRADE_ALIPAY_PUBLIC_KEY);
  assert.ok(cfg.appId!==prod.TRADE_ALIPAY_APP_ID&&cfg.sellerPid!==prod.TRADE_ALIPAY_MERCHANT_ID&&
    !prod.TRADE_ALIPAY_NOTIFY_URL?.startsWith(origin.origin+'/'));
  for(const k of [app,gateway])assert.ok(!k.equals(merchant)&&!k.equals(alipay));
 }
 return {JX_ALIPAY_SANDBOX_ONLY:'true',TRADE_ALIPAY_APP_ID:cfg.appId,TRADE_ALIPAY_MERCHANT_ID:cfg.sellerPid,
  TRADE_ALIPAY_PRIVATE_KEY:priv,TRADE_ALIPAY_PUBLIC_KEY:verify,TRADE_ALIPAY_CONFIG_REVISION:cfg.revision,
  TRADE_ALIPAY_ENABLED:'true',TRADE_ALIPAY_NOTIFY_URL:origin.origin+'/api/v1/trade/notifications/alipay'};
}
async function bindLogin(db,S,deliver){
 assert.ok(/^jx_test_pr50_[a-zA-Z0-9_]+$/.test(db.database));
 const auth=require('../src/modules/auth/repository').createAuthRepository(db,{secret:S.secret});
 const roles=new Map();
 for(const role of ['buyer','reviewer']){
  const account=S[role];
  const phone='199'+String(crypto.randomInt(100000000)).padStart(8,'0');
  roles.set(phone,role);
  await db.execute('INSERT INTO auth_subjects(phone_hash,account_id) VALUES (?,?)',[auth.secure.digest('phone',phone),account.account_id]);
 }
 for(const user of S.users)await db.execute('UPDATE auth_sessions SET revoked=1 WHERE account_id=? AND revoked=0',[user.account_id]);
 return {phones:Object.fromEntries([...roles].map(([p,r])=>[r,p])),sms:{async call(operation,{phone,code}){
  if(operation!=='send'||!roles.has(phone))throw Error('TEST_USER_REQUIRED');
  await deliver(roles.get(phone),code);
  return {accepted:true};
 }}};
}
async function main(){
 assert.ok(process.argv.length===3&&process.argv[2]==='--connect-sandbox'&&process.env.NODE_ENV==='test'&&!process.env.DEBUG);
 const root=path.join(process.env.LOCALAPPDATA,'Jingjing','provider-config');
 const settings=profile(root);
 const base=JSON.parse(read(process.env.JX_MYSQL_TEST_ENV_FILE));
 assert.ok(base.NODE_ENV==='test'&&base.DB_CLIENT==='mysql'&&base.MYSQL_HOST==='127.0.0.1'&&base.MYSQL_PORT==='33316'&&
    base.MYSQL_DATABASE==='jx_dev'&&base.MYSQL_USER==='jx_local');
 const name='jx_test_pr50_'+crypto.randomBytes(8).toString('hex');
 const local=path.join(root,'alipay-sandbox-pr50',name);
 fs.mkdirSync(local,{mode:0o700});
 const control=await mysql.createConnection({host:'127.0.0.1',port:33316,user:'jx_local',password:base.MYSQL_PASSWORD,database:'jx_dev'});
 try{await control.query('CREATE DATABASE '+mysql.escapeId(name)+' CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin');}
 finally{await control.end();}
 // Do not drop a database that may hold an unresolved sandbox payment.
 const env={NODE_ENV:'test',DB_CLIENT:'mysql',MYSQL_DATABASE:name,MYSQL_HOST:'127.0.0.1',MYSQL_PORT:'33316',MYSQL_USER:'jx_local',MYSQL_PASSWORD:base.MYSQL_PASSWORD};
 const db=await openDatabase(env);
 try{
  await migrate(db);
  const S=await require('../test/helpers/stock-seed.cjs').seedStock(db);
  const merchant=S.seller.personal_party_id;
  const listing=await S.listing();
  assert.equal(listing.current_status,'LISTED');
  const sku={spec_id:S.spec.id,version:S.spec.object_version,type:'STOCK_VIDEO',channels:['ALIPAY'],
    seller_party_id:merchant,payee_party_id:merchant,responsible_party_id:merchant,provider_party_id:merchant,rights_approved:true};
  const {providers,evidence}=await connectSandbox(db,{...env,...settings,TRADE_ALIPAY_MERCHANT_PARTY_ID:merchant},sku);
  const put=(file,value)=>fs.writeFileSync(path.join(local,file),value,{mode:0o600});
  const {phones,sms}=await bindLogin(db,S,(role,code)=>put(role+'.otp',code));
  const app=require('../src/http/account-api').createAccountApi({db,secret:S.secret,sms,
    tradeProvidersFactory:()=>providers,supplyStorageFactory:S.storageFactory,supplyEnv:{TRADE_REQUIRE_V5_PRODUCTS:'true'}});
  const server=app.listen(54451,'127.0.0.1');
  await new Promise((resolve,reject)=>{server.once('listening',resolve);server.once('error',reject);});
  try{
   put('session.json',JSON.stringify({database:name,listing:listing.id,merchant,phones,evidence,
     expires:new Date(Date.now()+3600000).toISOString()},null,2));
   console.log('PR50_SANDBOX_LISTENING_LOOPBACK_ONLY',name);
   await new Promise(resolve=>{
    const timer=setTimeout(resolve,3600000);
    process.once('SIGINT',()=>{clearTimeout(timer);resolve();});
   });
  }finally{
   await new Promise(resolve=>server.close(resolve));
   for(const role of ['buyer','reviewer'])fs.rmSync(path.join(local,role+'.otp'),{force:true});
  }
 }finally{await db.close();}
}
if(require.main===module)main().catch(()=>{console.error('PR50_NOT_READY: check local sandbox profile, isolated DB and signed query');process.exitCode=1;});
module.exports={profile,bindLogin};
