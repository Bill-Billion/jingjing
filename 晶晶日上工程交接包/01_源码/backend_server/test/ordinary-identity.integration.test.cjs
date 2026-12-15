'use strict';

const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises');
const {randomUUID,randomBytes}=require('node:crypto'),mysql=require('mysql2/promise');
const {openDatabase}=require('../src/infrastructure/database');
const {migrate}=require('../src/infrastructure/database/migrator');
const {createAccountApi}=require('../src/http/account-api');
const {createAuthRepository}=require('../src/modules/auth/repository');
const {createPartyRepository}=require('../src/modules/party/repository');
const {consentVersion}=require('../src/modules/auth/ordinary-identity');

const now=()=>Date.parse('2026-12-08T12:00:00+08:00');
function fictionalCertificate(birth){
  const body='000000'+birth+'000';
  const weights=[7,9,10,5,8,4,2,1,6,3,7,9,10,5,8,4,2];
  return body+'10X98765432'[weights.reduce((n,w,i)=>n+w*Number(body[i]),0)%11];
}

test('ordinary account identity reserves once and never grants artist or payment qualification',
  {skip:!process.env.JX_MYSQL_TEST_ENV_FILE},async()=>{
  const env=JSON.parse(await fs.readFile(process.env.JX_MYSQL_TEST_ENV_FILE,'utf8'));
  assert.equal(env.NODE_ENV,'test');
  assert.equal(env.MYSQL_HOST,'127.0.0.1');
  const schema='jx_test_ordinary_id_'+randomBytes(6).toString('hex');
  const admin=await mysql.createConnection({host:env.MYSQL_HOST,port:Number(env.MYSQL_PORT),user:env.MYSQL_USER,password:env.MYSQL_PASSWORD});
  let db,server,production;
  try {
    await admin.query('CREATE DATABASE '+mysql.escapeId(schema)+' CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin');
    db=await openDatabase({...env,MYSQL_DATABASE:schema});
    await migrate(db);
    const secret=randomBytes(32).toString('base64');
    const auth=createAuthRepository(db,{secret});
    const principal=new Map();
    const party=createPartyRepository(db,{resolvePrincipal:async c=>principal.get(c)});
    async function account(){
      const ctx={}, token=randomBytes(32).toString('base64url');
      principal.set(ctx,{subject_ref:'test:'+randomUUID()});
      const user=await party.registerAccount(ctx,{display_name:'Synthetic account'});
      await db.execute('INSERT INTO auth_sessions(token_hash,account_id,expires_ms) VALUES (?,?,ROUND(UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))*1000)+3600000)',[auth.secure.digest('token',token),user.account_id]);
      return {...user,token};
    }
    const [buyer,unknown,outsider]=await Promise.all([account(),account(),account()]);
    let calls=0;
    const transport=async(_credentials,request)=>{
      calls++;
      assert.equal(request.action,'ElementVerify');
      if(calls===3)throw Error('Synthetic connection loss');
      return {Result:{Code:0,RequestId:'synthetic-identity-'+calls,Data:{Status:calls===1?10002:10001}}};
    };
    const supplyEnv={NODE_ENV:'test',PM04_ORDINARY_IDENTITY_ENABLED:'true',PM04_ORDINARY_IDENTITY_TRIAL_ID:'isolation-check',
      PM04_ORDINARY_IDENTITY_ACCOUNT_IDS:[buyer.account_id,unknown.account_id].join(','),
      PM04_ORDINARY_IDENTITY_MAX_ATTEMPTS:'3',PM04_ORDINARY_IDENTITY_ENDS_AT:'2026-12-09T00:00:00+08:00',
      VOLC_ACCESS_KEY_ID:'synthetic-client',VOLC_SECRET_ACCESS_KEY:'synthetic-server'};
    const start=(environment)=>new Promise(resolve=>{
      const instance=createAccountApi({db,secret,supplyEnv:environment,ordinaryIdentityTransport:transport,ordinaryIdentityNow:now}).listen(0,'127.0.0.1',()=>resolve(instance));
    });
    server=await start(supplyEnv);
    production=await start({...supplyEnv,NODE_ENV:'production'});
    const input={name:'Synthetic test applicant',id_number:fictionalCertificate('19900405'),consent_version:consentVersion};
    async function request(user,body,k=randomUUID(),extra={},target=server){
      const response=await fetch('http://127.0.0.1:'+target.address().port+'/api/v1/me/identity-verification',{
        method:body?'POST':'GET',headers:{...(user?{Authorization:'Bearer '+user.token}:{}),...extra,
          ...(body?{'Content-Type':'application/json','Idempotency-Key':k}:{})},...(body?{body:JSON.stringify(body)}:{})
      });
      const text=await response.text();
      assert.ok(!text.includes(input.id_number)&&!text.includes(input.name));
      return {status:response.status,...JSON.parse(text)};
    }
    assert.equal((await request(null)).status,401);
    assert.deepEqual((await request(outsider)).data,{available:false,outcome:'NOT_STARTED',attempt_id:null});
    assert.equal((await request(outsider,input)).status,403);
    assert.equal((await request(buyer,input,randomUUID(),{},production)).status,403);
    assert.equal((await request(buyer,input,randomUUID(),{'X-Acting-Party':buyer.personal_party_id})).status,400);
    assert.equal((await request(buyer,{...input,consent_version:null})).status,400);
    assert.equal((await request(buyer,{...input,id_number:fictionalCertificate('20150405')})).status,400);
    assert.equal(calls,0);
    const original=randomUUID();
    const rejected=await request(buyer,input,original);
    assert.equal(rejected.data.outcome,'MISMATCH');
    const correction=randomUUID();
    const duplicate=await Promise.all([request(buyer,input,correction),request(buyer,input,correction)]);
    assert.ok(duplicate.every(r=>r.data?.attempt_id===duplicate[0].data?.attempt_id));
    assert.equal((await request(buyer)).data.outcome,'MATCH');
    assert.equal((await request(buyer,input,original)).data.outcome,'MISMATCH');
    assert.equal((await request(buyer,{...input,name:'Synthetic changed name'},original)).error.code,'IDEMPOTENCY_CONFLICT');
    assert.equal(calls,2);
    assert.equal((await request(unknown,input)).data.outcome,'UNKNOWN');
    assert.deepEqual((await request(unknown,input)).data,(await request(unknown)).data);
    assert.equal(calls,3);
    await assert.doesNotReject(async()=>{
      const [[row]]=await db.execute('SELECT used_attempts FROM ordinary_identity_trials WHERE id=?',['isolation-check']);
      assert.equal(row.used_attempts,3);
      const [attempts]=await db.execute('SELECT * FROM ordinary_identity_attempts');
      assert.equal(attempts.length,3);
      const recorded=JSON.stringify(attempts);
      assert.ok(!recorded.includes(input.id_number)&&!recorded.includes(input.name));
      const [[people]]=await db.execute('SELECT COUNT(*) AS n FROM artist_people');
      assert.equal(Number(people.n),0);
    });
  } finally {
    for(const instance of [server,production])if(instance)await new Promise(resolve=>{instance.close(resolve);instance.closeIdleConnections();});
    await db?.close();
    await admin.query('DROP DATABASE IF EXISTS '+mysql.escapeId(schema));
    await admin.end();
  }
});
