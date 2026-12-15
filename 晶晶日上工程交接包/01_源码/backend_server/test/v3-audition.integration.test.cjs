"use strict";
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {randomUUID:key,randomBytes}=require('node:crypto'),mysql=require('mysql2/promise');
const {openDatabase}=require('../src/infrastructure/database'),{migrate}=require('../src/infrastructure/database/migrator'),{digest}=require('../src/modules/governance/content');
test('V3 mutual audition case without platform receipt',{skip:!process.env.JX_MYSQL_TEST_ENV_FILE},async t=>{
 const env=JSON.parse(await fs.readFile(process.env.JX_MYSQL_TEST_ENV_FILE,'utf8'));for(const [k,v] of Object.entries({NODE_ENV:'test',DB_CLIENT:'mysql',MYSQL_HOST:'127.0.0.1',MYSQL_PORT:'33316',MYSQL_USER:'jx_local',MYSQL_DATABASE:'jx_dev'}))assert.equal(env[k],v);
 const name=`jx_test_${process.pid}_${randomBytes(6).toString('hex')}`,control=await mysql.createConnection({host:env.MYSQL_HOST,port:Number(env.MYSQL_PORT),user:env.MYSQL_USER,password:env.MYSQL_PASSWORD,database:env.MYSQL_DATABASE});let db,server;
 try{await control.query('CREATE DATABASE '+mysql.escapeId(name)+' CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin');db=await openDatabase({...env,MYSQL_DATABASE:name});await migrate(db);


 const S=await require('./helpers/auditions-seed.cjs').seedAuditions(db),{seller,buyer,reviewer,outsider,buyer2,trade}=S;
 let duringEvidenceRead=null;const storageFactory=()=>({...S.storageFactory(),async getBuffer(k){if(duringEvidenceRead){const action=duringEvidenceRead;duringEvidenceRead=null;await action();}return S.bytes.get(k);}});
 server=require('../src/http/account-api').createAccountApi({db,secret:S.secret,supplyStorageFactory:storageFactory}).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port+'/api/v1',fixtures=[];
 async function call(method,url,user=buyer,body,party=user.personal_party_id,headers={}){const h={Authorization:'Bearer '+user.token,...(party?{'X-Acting-Party':party}:{}),...headers};if(body!==undefined)h['Content-Type']='application/json';const res=await fetch(base+url,{method,headers:h,...(body===undefined?{}:{body:JSON.stringify(body)})});if(!res.headers.get('content-type')?.includes('json'))return {status:res.status,bytes:Buffer.from(await res.arrayBuffer())};const json=await res.json();fixtures.push({method,path:new URL(base+url).pathname,schema:res.status===200?(url==='/auditions/checkout'?'TradeRecordResponse':'AuditionResponse'):'ErrorResponse',value:json});return {status:res.status,data:json.data,error:json.error};}
 const ok=r=>{assert.equal(r.status,200,JSON.stringify(r));return r.data;},bad=(r,c)=>assert.equal(r.error?.code,c,JSON.stringify(r)),headers=(r,k=key())=>({'Idempotency-Key':k,...(r?{'If-Match':'"'+r.object_version+'"'}:{})});
 const read=(r,u=buyer)=>call('GET','/auditions/records/'+r.id,u),post=(r,action,u,body={},party=u.personal_party_id,k=key())=>call('POST','/auditions/bookings/'+r.id+'/'+action,u,body,party,headers(r,k));
 let offer,booking,order,paid;
 async function makeBooking(){let r=ok(await call('POST','/auditions/bookings',buyer,{offer_id:offer.id,offer_sha256:offer.content_sha256,appointment:S.appointment},buyer.personal_party_id,headers()));return ok(await post(r,'reviews',reviewer,{decision:'APPROVE',checks:{purpose_verified:true,venue_verified:true,adult_parties_verified:true},reason:'synthetic independent'},null));}
 await t.test('only reviewed L2 offers appear; unknown artist and ordinary buyer cannot manage',async()=>{bad(await call('POST','/auditions/offers',buyer,{offer:S.offer},buyer.personal_party_id,headers()),'ARTIST_NOT_FOUND');offer=ok(await call('POST','/auditions/offers',seller,{offer:S.offer},seller.personal_party_id,headers()));assert.equal(ok(await call('GET','/auditions/catalog',buyer,undefined,null)).items.length,0);offer=ok(await call('POST','/auditions/offers/'+offer.id+'/reviews',reviewer,{decision:'APPROVE',reason:'synthetic'},null,headers(offer)));assert.equal(ok(await call('GET','/auditions/catalog',buyer,undefined,null)).items.length,1);});
 const before=await makeBooking(),k=key();
 assert.equal(before.current_status,'AWAITING_ACCEPTANCE');
 assert.notEqual(before.conversation_status,'OPEN');
 assert.notEqual((await call('POST','/auditions/checkout',buyer,{booking_id:before.id,booking_sha256:before.content_sha256},buyer.personal_party_id,headers())).status,200);
 const accept=()=>post(before,'decision',seller,{decision:'ACCEPT',reason:'agreed'},seller.personal_party_id,k);
 booking=ok(await accept());
 assert.equal(booking.conversation_status,'OPEN');assert.ok(booking.data.case_id);
 assert.equal(booking.data.order_id,null);assert.equal(booking.data.paid_at,null);
 assert.equal(ok(await accept()).data.case_id,booking.data.case_id);
 bad(await read(booking,buyer2),'ARTIST_NOT_FOUND');
 ok(await call('POST','/auditions/bookings/'+booking.id+'/messages',buyer,{body:'hello'},buyer.personal_party_id,headers()));
 const dest=path.resolve(__dirname,'../../../..','.local/v3-audition-http.json');
 await fs.mkdir(path.dirname(dest),{recursive:true});await fs.writeFile(dest,JSON.stringify({synthetic_only:true,cases:fixtures}));
 }finally{if(server)await new Promise(r=>server.close(r));if(db)await db.close();await control.query('DROP DATABASE IF EXISTS '+mysql.escapeId(name));await control.end();}
});
