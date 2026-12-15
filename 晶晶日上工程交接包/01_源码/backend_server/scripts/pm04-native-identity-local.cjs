'use strict';

// Loopback-only, one-volunteer service for the native SDK trial.
const fs=require('node:fs/promises');
const path=require('node:path');
const {parseEnv}=require('node:util');
const {randomBytes,randomUUID}=require('node:crypto');
const assert=require('node:assert/strict');
const mysql=require('mysql2/promise');
const {openDatabase}=require('../src/infrastructure/database');
const {migrate}=require('../src/infrastructure/database/migrator');
const {createAccountApi}=require('../src/http/account-api');
const {createAuthRepository}=require('../src/modules/auth/repository');
const {createPartyRepository}=require('../src/modules/party/repository');
const {createArtistRepository}=require('../src/modules/artists/repository');

const apiPort=54138;
const phone='19999042526';
const role='trn:iam::2106794618:role/jingjing-identity';
const cleanupFiles=['access.private.json','test-code.private.txt'];
let db,admin,server,timer,schema,runDir,stopping=false;

async function stop(){
 if(stopping)return;
 stopping=true;
 clearTimeout(timer);
 const results=[];
 if(server)results.push(await Promise.allSettled([new Promise(resolve=>{
  server.close(resolve);server.closeAllConnections();
 })]));
 const query=`SELECT outcome,receipt_ref,artist_record_id FROM artist_native_identity_sessions ORDER BY created_at`;
 if(db&&server)results.push(await Promise.allSettled([(async()=>{
  const [rows]=await db.execute(query);
  const safe=rows.map(({outcome,receipt_ref,artist_record_id})=>({outcome,receipt_ref,artist_record_id}));
  await fs.writeFile(path.join(runDir,'result.json'),JSON.stringify(safe,null,2)+'\n',{flag:'wx'});
 })()]));
 if(db)results.push(await Promise.allSettled([db.close()]));
 if(admin){
  results.push(await Promise.allSettled([admin.query('DROP DATABASE '+mysql.escapeId(schema))]));
  results.push(await Promise.allSettled([admin.end()]));
 }
 if(runDir)results.push(await Promise.allSettled(cleanupFiles.map(name=>fs.rm(path.join(runDir,name),{force:true}))));
 if(results.flat().some(x=>x.status==='rejected')){console.error('NATIVE_IDENTITY_TRIAL_CLEANUP_INCOMPLETE');process.exitCode=1;}
}

async function main(){
 const configRoot=await fs.realpath(path.join(process.env.LOCALAPPDATA,'Jingjing/provider-config'));
 const mode=process.argv[2];
 assert.ok(mode==='--check-local'||mode==='--serve-approved');
 assert.ok(process.env.JX_MYSQL_TEST_ENV_FILE);
 const env=JSON.parse(await fs.readFile(process.env.JX_MYSQL_TEST_ENV_FILE,'utf8'));
 assert.equal(env.NODE_ENV,'test');
 assert.equal(env.MYSQL_HOST,'127.0.0.1');
 const risk=parseEnv(await fs.readFile(path.join(configRoot,'pm04-t2b-content-risk.env'),'utf8'));
 const supplyEnv={
  NODE_ENV:'test',PM04_NATIVE_IDENTITY_ROLE:role,
  VOLC_ACCESS_KEY_ID:risk.VOLC_ACCESS_KEY_ID||risk.VOLC_CONTENT_ACCESS_KEY_ID,
  VOLC_SECRET_ACCESS_KEY:risk.VOLC_SECRET_ACCESS_KEY||risk.VOLC_CONTENT_ACCESS_KEY_SECRET,
 };
 assert.ok(supplyEnv.VOLC_ACCESS_KEY_ID&&supplyEnv.VOLC_SECRET_ACCESS_KEY);
 schema='jx_test_pm04_native_'+randomBytes(6).toString('hex');
 admin=await mysql.createConnection({host:env.MYSQL_HOST,port:Number(env.MYSQL_PORT),user:env.MYSQL_USER,password:env.MYSQL_PASSWORD});
 await admin.query('CREATE DATABASE '+mysql.escapeId(schema)+' CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin');
 db=await openDatabase({...env,MYSQL_DATABASE:schema});
 await migrate(db);
 const secret=randomBytes(32).toString('base64'),auth=createAuthRepository(db,{secret});
 const fixture={},resolvePrincipal=async ctx=>ctx===fixture?{subject_ref:'synthetic:pm04-native-volunteer'}:null;
 const parties=createPartyRepository(db,{resolvePrincipal});
 const artists=createArtistRepository(db,{resolvePrincipal});
 const user=await parties.registerAccount(fixture,{display_name:'有源活体隔离试测员'});
 const person=await artists.createPerson(fixture,{party_id:user.personal_party_id,display_name:'有源活体隔离档案',operation_key:randomUUID()});
 await db.execute('INSERT INTO auth_subjects(phone_hash,account_id) VALUES (?,?)',[auth.secure.digest('phone',phone),user.account_id]);
 if(mode==='--check-local'){
  console.log('NATIVE_IDENTITY_LOCAL_MYSQL_AND_FIXTURE_READY');
  await stop();
  return;
 }
 runDir=await fs.mkdtemp(path.join(configRoot,'pm04-native-identity-trial-'));
 const ends=Date.now()+45*60000;
 Object.assign(supplyEnv,{PM04_NATIVE_IDENTITY_ENABLED:'true',PM04_NATIVE_IDENTITY_TRIAL_ID:schema,
  PM04_NATIVE_IDENTITY_ENDS_AT:new Date(ends).toISOString(),PM04_NATIVE_IDENTITY_MAX_ATTEMPTS:'1',
  PM04_NATIVE_IDENTITY_ACCOUNT_IDS:user.account_id});
 const sms={async call(action,input){
  assert.equal(action,'send');assert.equal(input.phone,phone);
  await fs.writeFile(path.join(runDir,'test-code.private.txt'),input.code+'\n',{mode:0o600});
  return {accepted:true};
 }};
 await fs.writeFile(path.join(runDir,'access.private.json'),JSON.stringify({phone,person:person.id},null,2),{mode:0o600,flag:'wx'});
 const app=createAccountApi({db,secret,sms,supplyEnv,allowedOrigins:[]});
 server=await new Promise((resolve,reject)=>{
  const local=app.listen(apiPort,'127.0.0.1',()=>resolve(local));
  local.once('error',reject);
 });
 timer=setTimeout(()=>void stop(),ends-Date.now());
 process.once('SIGINT',()=>void stop());
 process.once('SIGTERM',()=>void stop());
 console.log(JSON.stringify({api:'http://127.0.0.1:'+apiPort,privateDirectory:runDir,endsAt:new Date(ends).toISOString(),maxSessions:1}));
}

main().catch(async err=>{console.error(err.code||err.name);await stop();process.exitCode=1;});
