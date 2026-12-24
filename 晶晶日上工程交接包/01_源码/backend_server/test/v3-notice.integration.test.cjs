'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {randomUUID:key,randomBytes}=require('node:crypto'),mysql=require('mysql2/promise');
const {openDatabase}=require('../src/infrastructure/database'),{migrate}=require('../src/infrastructure/database/migrator');
test('V3 mutual submission permits a case-scoped conversation without payment',{skip:!process.env.JX_MYSQL_TEST_ENV_FILE},async t=>{
 const env=JSON.parse(await fs.readFile(process.env.JX_MYSQL_TEST_ENV_FILE,'utf8'));for(const [k,v]of Object.entries({NODE_ENV:'test',MYSQL_HOST:'127.0.0.1',MYSQL_PORT:'33316',MYSQL_USER:'jx_local',MYSQL_DATABASE:'jx_dev'}))assert.equal(env[k],v);
 const name='jx_test_notice_assignment_'+randomBytes(6).toString('hex'),control=await mysql.createConnection({host:env.MYSQL_HOST,port:Number(env.MYSQL_PORT),user:env.MYSQL_USER,password:env.MYSQL_PASSWORD,database:env.MYSQL_DATABASE});let db,server;const cases=[],journey=[];
 try{
  await control.query('CREATE DATABASE '+mysql.escapeId(name)+' CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin');db=await openDatabase({...env,MYSQL_DATABASE:name});await migrate(db);
  const S=await require('./helpers/notices-seed.cjs').seedNotices(db),{buyer,seller,reviewer:staff,buyer2:replacement,outsider:manager}=S;
  const grant=async(user,action,enabled=true)=>{const row=(await db.execute('SELECT object_version FROM governance_operator_grants WHERE account_id=? AND action_code=?',[user.account_id,action]))[0][0];return require('../src/modules/governance/operator-access').maintainOperatorGrant(db,{account_id:user.account_id,action,enabled,expected_version:row?.object_version||0,expires_at:null,authority_ref:'synthetic:assignment',reason:'isolated test only'});};
  assert.equal((await db.execute("SELECT account_id FROM governance_operator_grants WHERE action_code='NOTICE_ASSIGN'"))[0].length,0);
  await grant(manager,'NOTICE_ASSIGN');await grant(replacement,'NOTICE_SUPPORT');await grant(buyer,'NOTICE_SUPPORT');await grant(buyer,'NOTICE_ASSIGN');
  server=require('../src/http/account-api').createAccountApi({db,secret:S.secret,supplyStorageFactory:S.storageFactory}).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port+'/api/v1';
  async function call(method,url,{user=manager,party=null,body,record,op=key()}={}){
   const res=await fetch(base+url,{method,headers:{...user?{Authorization:'Bearer '+user.token}:{},...party?{'X-Acting-Party':party}:{},...body===undefined?{}:{'Content-Type':'application/json','Idempotency-Key':op},...record?{'If-Match':'"'+record.object_version+'"'}:{}},...body===undefined?{}:{body:JSON.stringify(body)}}),value=await res.json();
   const schema=res.ok?(url.includes('/assignment-options')?'NoticeAssignmentOptionsResponse':url.includes('/assignment-history')?'NoticeAssignmentHistoryResponse':url.includes('/quote-options')?'NoticeCaseQuoteOptionsResponse':url.startsWith('/trade/')?'TradeRecordResponse':url.startsWith('/gigs/')?'CommercialConversationResponse':'NoticeResponse'):'ErrorResponse';cases.push({method,path:new URL(base+url).pathname,schema,value});return {status:res.status,...value};
  }
  const ok=r=>{assert.equal(r.status,200,JSON.stringify(r));return r.data;},bad=(r,code)=>assert.equal(r.error?.code,code,JSON.stringify(r));
  async function fresh(){let sub=ok(await call('POST','/notices/submissions',{user:seller,party:seller.personal_party_id,body:{rule_id:S.rule.id,submission:S.submission}}));sub=ok(await call('POST','/notices/records/'+sub.id+'/reviews',{user:staff,body:{decision:'APPROVE',reason:'synthetic independent review',checks:{content_reviewed:true,materials_reviewed:true,no_private_contact:true}},record:sub}));sub=ok(await call('POST','/notices/submissions/'+sub.id+'/decision',{user:buyer,party:buyer.personal_party_id,body:{decision:'INTERESTED'},record:sub}));return {sub,record:ok(await call('GET','/notices/records/'+sub.data.case_id,{user:staff}))};}
 const {sub,record}=await fresh();
 const party=(user,body)=>({user,party:user.personal_party_id,body});
 const page=ok(await call('GET','/notices/records/'+record.id,party(buyer)));
 assert.equal(page.chat_enabled,true);assert.equal(page.order_id,null);
 const chat='/gigs/orders/'+record.id+'/conversation/messages';
 const opened=ok(await call('GET',chat,party(buyer)));
 assert.ok(opened.conversation_id);
 assert.equal(ok(await call('GET',chat,party(seller))).conversation_id,opened.conversation_id);
 assert.ok([403,404].includes((await call('GET',chat,party(manager))).status));
 const original={...party(buyer,{kind:'TEXT',body:'Synthetic role logistics'}),op:key()};
 ok(await call('POST',chat,original));
 assert.equal(ok(await call('GET',chat,party(seller))).items.length,1);
 // Closing the mutual case invalidates even an old message key, without destroying history.
 const close={...party(seller,{reason:'synthetic withdrawal'}),record:sub,op:key()};
 const withdrawn=ok(await call('POST','/notices/records/'+sub.id+'/close',close));
 assert.equal(withdrawn.current_status,'WITHDRAWN');
 assert.equal(ok(await call('POST','/notices/records/'+sub.id+'/close',close)).object_version,withdrawn.object_version);
 for(const user of [buyer,seller]){
  const closed=ok(await call('GET','/notices/records/'+record.id,party(user)));
  assert.equal(closed.current_status,'CLOSED');assert.notEqual(closed.chat_enabled,true);
  const replay={...party(user,{kind:'TEXT',body:'No delivery after close'}),op:key()};
  for(const [method,options] of [['GET',party(user)],['POST',replay],['POST',replay]]){
   const rejected=await call(method,chat,options);
   assert.equal(rejected.status,409);bad(rejected,'COMMERCIAL_CASE_CLOSED');
  }
 }
 bad(await call('POST',chat,original),'COMMERCIAL_CASE_CLOSED');
 for(const options of [party(manager),{user:buyer,party:seller.personal_party_id}]){
  for(const method of ['GET','POST']){
   const rejected=await call(method,chat,method==='GET'?options:{...options,body:{kind:'TEXT',body:'Out of scope'}});
   assert.ok([403,404].includes(rejected.status));assert.notEqual(rejected.error.code,'COMMERCIAL_CASE_CLOSED');
  }
 }
 const [[history]]=await db.execute("SELECT current_status,(SELECT COUNT(*) FROM gig_records WHERE kind='COMMERCIAL_MESSAGE' AND parent_id=?) n FROM gig_records WHERE id=?",[opened.conversation_id,opened.conversation_id]);
 assert.equal(history.current_status,'OPEN');assert.equal(Number(history.n),1);
 const dest=path.resolve(__dirname,'../../../..','.local/v3-notice-http.json');
 await fs.mkdir(path.dirname(dest),{recursive:true});await fs.writeFile(dest,JSON.stringify({synthetic_only:true,cases}));
 }finally{if(server)await new Promise(r=>server.close(r));if(db)await db.close();await control.query('DROP DATABASE IF EXISTS '+mysql.escapeId(name));await control.end();}
});
