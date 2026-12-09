'use strict';

const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises');
const {randomUUID,randomBytes}=require('node:crypto'),mysql=require('mysql2/promise');
const {createNativeIdentityProvider}=require('../src/modules/providers/volc-identity-native');
const {createArtistRepository}=require('../src/modules/artists/repository');
const {openDatabase}=require('../src/infrastructure/database');
const {migrate}=require('../src/infrastructure/database/migrator');
const {createAccountApi}=require('../src/http/account-api');
const {createAuthRepository}=require('../src/modules/auth/repository');
const {createPartyRepository}=require('../src/modules/party/repository');
const {consentVersion}=require('../src/modules/artists/native-identity');

const expiry=()=>new Date(Date.now()+25*60000).toISOString();
function certificate(dob){
 const digits='000000'+dob+'000',weights=[7,9,10,5,8,4,2,1,6,3,7,9,10,5,8,4,2];
 return digits+'10X98765432'[weights.reduce((n,w,i)=>n+w*Number(digits[i]),0)%11];
}
const name='Synthetic Native Artist';
const number=certificate('19900102');
const credentials={accessKeyId:'shortSynthetic',secretKey:'ephemeralSecret',sessionToken:'opaqueSession'};
const role='trn:iam::1111111111:role/jingjing-identity';

test('Volcengine adapter uses separate SDK and server permissions and trusted original-token result',async()=>{
 const actions=[],calls=[];
 let verdict={result:true,source_comp_details:{alive:true},verify_algorithm_base_resp:{status_code:0}};
 const provider=createNativeIdentityProvider({role,credentials,
  assume:async(_,r,allowed)=>{
   assert.equal(r,role);actions.push(allowed);
   return {...credentials,expires:expiry()};
  },
  send:async(_,action,body)=>{
   calls.push({action,body});
   if(action==='CertToken')return {code:10000,request_id:'vendor-start-test',data:{byted_token:'token-test',client_config:'config'}};
   return {code:10000,request_id:'vendor-query-test',data:verdict};
  },
 });
 const started=await provider.start({name,number});
 assert.equal(started.token,'token-test');
 assert.deepEqual(actions,[['cv:CertInit','cv:CertSDKUpload','cv:CertAuth','cv:CertVerify'],['cv:CertToken','cv:CertVerifyQuery']]);
 assert.equal(calls[0].body.ref_source,'1');
 assert.equal(calls[0].body.sts_token,credentials.sessionToken);
 assert.deepEqual(await provider.query(started.token),{matched:true,requestId:'vendor-query-test'});
 assert.deepEqual(calls[1].body,{req_key:'cert_pro_verify_query',byted_token:'token-test',omit_data:true,include_idcard_data:false});
 verdict={result:true,source_comp_details:{alive:false}};
 assert.equal(await provider.query(started.token),null);
});

test('native artist trial preserves original session, rejects cross-scope access and only applies server proof',
 {skip:!process.env.JX_MYSQL_TEST_ENV_FILE},async()=>{
 const env=JSON.parse(await fs.readFile(process.env.JX_MYSQL_TEST_ENV_FILE,'utf8'));
 assert.equal(env.NODE_ENV,'test');assert.equal(env.MYSQL_HOST,'127.0.0.1');
 const schema='jx_test_artist_native_'+randomBytes(6).toString('hex');
 const admin=await mysql.createConnection({host:env.MYSQL_HOST,port:Number(env.MYSQL_PORT),user:env.MYSQL_USER,password:env.MYSQL_PASSWORD});
 let db,server;
 try{
  await admin.query('CREATE DATABASE '+mysql.escapeId(schema)+' CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin');
  db=await openDatabase({...env,MYSQL_DATABASE:schema});
  await migrate(db);
  const secret=randomBytes(32).toString('base64'),auth=createAuthRepository(db,{secret});
  const actors=new Map(),resolvePrincipal=async ctx=>actors.get(ctx);
  const parties=createPartyRepository(db,{resolvePrincipal}),artist=createArtistRepository(db,{resolvePrincipal});
  async function user(){
   const ctx={},token=randomBytes(32).toString('base64url');
   actors.set(ctx,{subject_ref:'synthetic:'+randomUUID()});
   const a=await parties.registerAccount(ctx,{display_name:'Synthetic native trial'});
   await db.execute('INSERT INTO auth_sessions(token_hash,account_id,expires_ms,authenticated_ms) VALUES(?,?,?,?)',
      [auth.secure.digest('token',token),a.account_id,Date.now()+3600000,Date.now()-1000]);
   const p=await artist.createPerson(ctx,{party_id:a.personal_party_id,display_name:'Synthetic native artist',operation_key:randomUUID()});
   return {...a,person:p.id,token};
  }
  const owner=await user(),other=await user();
  let starts=0,queries=0;
  const nativeIdentityProviderFactory=()=>({
    async start(){starts++;return {token:'synthetic-volatile-token',clientConfig:'synthetic-client-config',credentials:{...credentials,expires:expiry()}};},
    async query(token){queries++;assert.equal(token,'synthetic-volatile-token');return {matched:true,requestId:'sandbox-trusted-result'};},
  });
  const supplyEnv={NODE_ENV:'test',PM04_NATIVE_IDENTITY_ENABLED:'true',PM04_NATIVE_IDENTITY_TRIAL_ID:'native-http-trial',
   PM04_NATIVE_IDENTITY_ROLE:role,PM04_NATIVE_IDENTITY_ENDS_AT:expiry(),PM04_NATIVE_IDENTITY_MAX_ATTEMPTS:'1',
   PM04_NATIVE_IDENTITY_ACCOUNT_IDS:owner.account_id,VOLC_ACCESS_KEY_ID:'synthetic',VOLC_SECRET_ACCESS_KEY:'synthetic'};
  const app=createAccountApi({db,secret,supplyEnv,nativeIdentityProviderFactory});
  server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
  async function call(user,person,body,tail='',key=randomUUID()){
   const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/v1/artists/people/'+person+'/identity/native'+tail,{
    method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+user.token,'X-Acting-Party':user.personal_party_id,
     'Content-Type':'application/json','Idempotency-Key':key},...(body===undefined?{}:{body:JSON.stringify(body)})
   });
   return {status:res.status,...await res.json()};
  }
  const input={name,id_number:number,consent_version:consentVersion};
  assert.equal((await call(other,other.person)).data.available,false);
  assert.equal((await call(other,owner.person,input)).status,404);
  assert.equal((await call(owner,owner.person,{...input,id_number:certificate('20190101')})).status,400);
  assert.equal((await call(owner,owner.person,{...input,consent_version:'unconfirmed'})).status,400);
  assert.equal(starts,0);
  const op=randomUUID();
  const first=await call(owner,owner.person,input,'',op);
  assert.equal(first.data?.session?.status,'READY',JSON.stringify(first.error));
  assert.equal(first.data.capture.token,'synthetic-volatile-token');
  const instance=first.data.session.id;
  assert.equal((await call(owner,owner.person,input,'',op)).data.capture,undefined);
  assert.equal((await call(owner,owner.person)).data.capture,undefined);
  assert.equal(starts,1);
  assert.equal((await call(owner,owner.person,{result:'VERIFIED'},'/'+instance+'/query')).status,400);
  const [unverified]=await db.execute('SELECT identity_status FROM artist_people WHERE id=?',[owner.person]);
  assert.equal(unverified[0].identity_status,'UNVERIFIED');
  assert.equal(queries,0);
  const completed=await call(owner,owner.person,{},'/'+instance+'/query');
  assert.equal(completed.data?.session?.status,'VERIFIED',JSON.stringify(completed.error));
  assert.ok(completed.data.session.artist_record_id);
  assert.equal((await call(owner,owner.person,{},'/'+instance+'/query')).data.session.status,'VERIFIED');
  assert.equal(queries,1);
  const [[row]]=await db.execute('SELECT * FROM artist_native_identity_sessions WHERE id=?',[instance]);
  assert.equal(row.token_box,null);assert.equal(row.subject_mac,null);
  assert.equal(row.receipt_ref,'sandbox-trusted-result');
  assert.ok(!JSON.stringify(row).includes(number)&&!JSON.stringify(row).includes(name));
 }finally{
  if(server)await new Promise(ok=>{server.close(ok);server.closeIdleConnections();});
  await db?.close();
  await admin.query('DROP DATABASE IF EXISTS '+mysql.escapeId(schema));await admin.end();
 }
});
