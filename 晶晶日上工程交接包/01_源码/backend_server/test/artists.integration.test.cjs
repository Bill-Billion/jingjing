"use strict";
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {randomUUID:key,randomBytes,createHash}=require('node:crypto'),mysql=require('mysql2/promise');
const {openDatabase}=require('../src/infrastructure/database'),{migrate}=require('../src/infrastructure/database/migrator');
const {createPartyRepository}=require('../src/modules/party/repository'),{createAuthRepository}=require('../src/modules/auth/repository');
const {createArtistRepository}=require('../src/modules/artists/repository'),{createAccountApi}=require('../src/http/account-api');
const {maintainOperatorGrant}=require('../src/modules/governance/operator-access'),{digest}=require('../src/modules/governance/content');
test('artist rights and delegated access in isolated MySQL',{skip:!process.env.JX_MYSQL_TEST_ENV_FILE},async t=>{
 const env=JSON.parse(await fs.readFile(process.env.JX_MYSQL_TEST_ENV_FILE,'utf8'));
 for(const [k,v] of Object.entries({NODE_ENV:'test',DB_CLIENT:'mysql',MYSQL_HOST:'127.0.0.1',MYSQL_PORT:'33316',MYSQL_USER:'jx_local',MYSQL_DATABASE:'jx_dev'}))assert.equal(env[k],v);
 const name=`jx_test_${process.pid}_${randomBytes(6).toString('hex')}`,control=await mysql.createConnection({host:env.MYSQL_HOST,port:Number(env.MYSQL_PORT),user:env.MYSQL_USER,password:env.MYSQL_PASSWORD,database:env.MYSQL_DATABASE});let db,server;
 try{
 await control.query('CREATE DATABASE '+mysql.escapeId(name)+' CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin');db=await openDatabase({...env,MYSQL_DATABASE:name});const priorHistory=await require('./helpers/v3-history.cjs').beginHistory(db,env);t.after(()=>priorHistory.stopApis());
 const principals=new Map(),resolvePrincipal=async ctx=>principals.get(ctx),parties=createPartyRepository(db,{resolvePrincipal}),repo=createArtistRepository(db,{resolvePrincipal});
 const secret=randomBytes(32).toString('base64'),auth=createAuthRepository(db,{secret}),people=[];
 for(const display_name of ['artist','stranger','agency','reviewer','minor','duplicate']){const ctx={};principals.set(ctx,{subject_ref:'synthetic:'+key()});const p={ctx,...await parties.registerAccount(ctx,{display_name}),token:randomBytes(32).toString('base64url')};people.push(p);await db.execute('INSERT INTO auth_sessions(token_hash,account_id,expires_ms) VALUES (?,?,ROUND(UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))*1000)+3600000)',[auth.secure.digest('token',p.token),p.account_id]);}
 const [artist,stranger,agency,reviewer,minor,duplicate]=people,org=await parties.createOrganization(agency.ctx,{display_name:'synthetic agency',operation_key:key()});
 for(const action of ['ARTIST_REVIEW_RIGHTS','ARTIST_REVIEW_HALO','ARTIST_REVIEW_CONTENT','ARTIST_SERVICE_REVIEW','TRADE_REVIEW','TRADE_REFUND'])await maintainOperatorGrant(db,{account_id:reviewer.account_id,action,enabled:true,expected_version:0,expires_at:null,authority_ref:'synthetic:artists',reason:'isolated test only'});
 const bytes=new Map(),storageFactory=()=>({put:async i=>{bytes.set(i.key,i.body);return {key:i.key,sha256:createHash('sha256').update(i.body).digest('hex'),size:i.body.length};},getBuffer:async key=>bytes.get(key)});
 server=createAccountApi({db,secret,supplyEnv:{ARTIST_PLATFORM_MERCHANT_PARTY_ID:org.party_id,MEDIA_FFMPEG:process.env.JX_TEST_FFMPEG},supplyStorageFactory:storageFactory}).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port+'/api/v1/artists',fixtures=[];
 // Only construct the retired paid inputs under 235. All account, rights,
 // review, delivery and aftercare operations use the current implementation.
 const archiveApi=await priorHistory.openApi({secret,supplyEnv:{ARTIST_PLATFORM_MERCHANT_PARTY_ID:org.party_id,MEDIA_FFMPEG:process.env.JX_TEST_FFMPEG},supplyStorageFactory:storageFactory});
 const issuerBase='http://127.0.0.1:'+archiveApi.address().port+'/api/v1/artists';
 let beforeCutover=true,previousService;
  async function call(method,url,user=artist,body,party=user.personal_party_id,headers={}){const h={Authorization:'Bearer '+user.token,...(party?{'X-Acting-Party':party}:{}),...headers};if(body!==undefined&&!Buffer.isBuffer(body))h['Content-Type']='application/json';if(url==='/../trade/quotes')previousService={user,body,party};const res=await fetch((beforeCutover&&method==='POST'&&url.startsWith('/../trade/quotes')?issuerBase:base)+url,{method,headers:h,...(body===undefined?{}:{body:Buffer.isBuffer(body)?body:JSON.stringify(body)})});const json=await res.json();fixtures.push({method,path:new URL(base+url).pathname,schema:res.status===200?(url.startsWith('/../trade/')?'TradeRecordResponse':url.startsWith('/../notices/')?'NoticeResponse':url.endsWith('/media')?'ArtistPublicMediaResponse':/^\/catalog\/[0-9a-f-]{36}$/.test(url)?'ArtistCatalogueItemResponse':'ArtistResponse'):'ErrorResponse',value:json});return {status:res.status,data:json.data,error:json.error};}
 function ok(r){assert.equal(r.status,200,JSON.stringify(r));return r.data;}function bad(r,code){assert.equal(r.error?.code,code,JSON.stringify(r));return r;}
 const headers=(r,k=key())=>({'Idempotency-Key':k,...(r?{'If-Match':'"'+r.object_version+'"'}:{})});
 let person,avatar,material,evidence,consent,look,halo,listing,delegation,relation;
 const from=new Date(Date.now()-60000).toISOString(),until=new Date(Date.now()+86400000*30).toISOString();
 async function verify(user,p,age='ADULT',fingerprint='a'.repeat(64)){const r=await repo.prepareIdentity(user.ctx,{person_id:p.id,party_id:user.personal_party_id,session_ref:'synthetic:'+key(),operation_key:key()});return repo.applyIdentity(r.id,{request_key:r.data.request_key,person_id:p.id,status:'VERIFIED',issuer:'synthetic-provider',subject_fingerprint:fingerprint,age_band:age,valid_until:until,evidence_ref:'synthetic:identity',liveness_verified:true,phone_verified:true});}

 const p3Fixtures=[];
 async function p3(method,url,fixture,user=artist,body,party=user.personal_party_id,requestHeaders={},endpoint=base){
  const res=await fetch(endpoint+url,{method,headers:{Authorization:'Bearer '+user.token,
   ...(party?{'X-Acting-Party':party}:{}),...requestHeaders,...(body===undefined?{}:{'Content-Type':'application/json'})},
   ...(body===undefined?{}:{body:JSON.stringify(body)})});
  if(!res.headers.get('Content-Type')?.includes('application/json'))return {response:res,bytes:Buffer.from(await res.arrayBuffer())};
  const data=await res.json();
  if(fixture)p3Fixtures.push({method,path:new URL(base+url).pathname,schema:res.ok?fixture:'ErrorResponse',value:data,response_status:res.status});
  return {status:res.status,data:data.data,error:data.error};
 }
 const trade=require('../src/modules/trade/repository').createTradeRepository(db,{resolvePrincipal}),ruleId=key(),rule=require('../src/modules/governance/content').createRuleContent({id:ruleId,rule_key:'artists.synthetic',version:'1',terms:{explicit:'synthetic service terms'}});
 await db.execute('INSERT INTO governance_rules(id,rule_key,version_label,content_json,effective_at,created_by,current_status) VALUES (?,?,?,?,?,?,?)',[ruleId,'artists.synthetic','1',JSON.stringify(rule),'2020-01-01 00:00:00',agency.account_id,'EFFECTIVE']);
 const priorPayment=priorHistory.writer('trade/repository','createTradeRepository',{resolvePrincipal});
 async function serviceOrder(kind,{pay=true,haloLevel=null}={}){
  const price=kind==='AVATAR_CREATION'?6000:kind==='AVATAR_HOSTING'?2900:1000;
  const specification={version:'synthetic-v1',service_tier:'synthetic',service:{kind,unit:kind==='AVATAR_CREATION'?'PERSON_FIRST':kind==='AVATAR_HOSTING'?'AVATAR_MONTH':'HALO_APPLICATION',rule_version:'V5-20261013',source_ref:'synthetic:test',retry_limit:kind==='AVATAR_CREATION'?1:0,hosting_months:kind==='AVATAR_HOSTING'?1:null,halo_level:haloLevel,failure_policy:'REFUND_UNDELIVERED'},deliverables:['synthetic archive or service'],terms:'synthetic service only'};
  let spec=ok(await call('POST','/../trade/specifications',agency,{previous_spec_id:null,title:'synthetic '+kind,provider_party_id:org.party_id,line_kind:'OTHER',unit_minor:price,currency:'CNY',specification,product_profile:{version:'V5',type:kind}},org.party_id,headers()));
  spec=ok(await call('POST','/../trade/records/'+spec.id+'/reviews',reviewer,{decision:'APPROVED',reason:'independent synthetic'},null,headers(spec)));
  let service=ok(await call('POST','/people/'+person.id+'/services',artist,{avatar_id:kind==='HALO_REVIEW'?null:avatar.id,spec_id:spec.id,renewal_reminder:false},artist.personal_party_id,headers()));
  let quote=ok(await call('POST','/../trade/quotes',agency,{buyer_party_id:artist.personal_party_id,lines:[{line_id:'service',spec_id:spec.id,quantity:1}],installments:[{key:'all',trigger:'ORDER_ACCEPTED',allocations:[{line_id:'service',amount_minor:price}],apple_product_id:null}],channel:'ALIPAY',transaction_model:'PLATFORM_PRINCIPAL',rule_id:ruleId,expires_at:until,payment_window_minutes:30,license_reservation_id:null,artist_service_source:{service_id:service.id}},org.party_id,headers()));
  quote=ok(await call('POST','/../trade/records/'+quote.id+'/reviews',reviewer,{decision:'APPROVED',reason:'independent synthetic'},null,headers(quote)));
  const order=ok(await call('POST','/../trade/quotes/'+quote.id+'/acceptance',artist,{quote_sha256:quote.content_sha256},artist.personal_party_id,headers(quote)));
  let payment=null;
  if(pay){const config={provider:'ALIPAY',environment:'SANDBOX',app_id:'synthetic.app',merchant_id:'synthetic.merchant',merchant_party_id:org.party_id,config_revision:'test'};
   payment=await priorPayment.preparePayment(artist.ctx,{party_id:artist.personal_party_id,order_id:order.id,installment_key:'all',operation_key:key()},config);
   await priorPayment.applyPayment({...config,payment_id:payment.id,currency:'CNY',amount_minor:price,transaction_id:'synthetic.'+payment.id,status:'SUCCEEDED',product_id:null,app_account_token:null});
   service=ok(await call('POST','/people/'+person.id+'/services/'+service.id+'/sync',artist,{},artist.personal_party_id,headers()));
  }
  return {spec,service,quote,order,payment};
 }
 const upload=(purpose,user=artist,party=artist.personal_party_id)=>call('POST','/people/'+person.id+'/assets?purpose='+purpose+'&media_type=text/plain',user,Buffer.from('synthetic material only'),party,{...headers(),'Content-Type':'application/octet-stream'});
 const review=r=>call('POST','/people/'+person.id+'/records/'+r.id+'/reviews',reviewer,{decision:'APPROVE',reason:'synthetic independent review'},null,headers(r));
 await t.test('real person creation is personal only, idempotent, and never verified by client flags',async()=>{const k=key(),input={display_name:'合成艺人'};person=ok(await call('POST','/people',artist,input,artist.personal_party_id,headers(null,k)));assert.equal(person.identity_status,'UNVERIFIED');assert.deepEqual(ok(await call('POST','/people',artist,input,artist.personal_party_id,headers(null,k))),person);bad(await call('POST','/people',agency,input,org.party_id,headers()),'ARTIST_PERSONAL_CONFIRMATION_REQUIRED');bad(await call('POST','/people',stranger,{...input,identity_status:'VERIFIED'},stranger.personal_party_id,headers()),'INVALID_INPUT');bad(await call('POST','/people/'+person.id+'/avatars',artist,{display_name:'a'},artist.personal_party_id,headers()),'ARTIST_IDENTITY_REQUIRED');});
 await t.test('provider not enabled is visible and creates no fake identity result',async()=>{const services=ok(await call('GET','/services',artist,undefined,null));assert.equal(services.identity.current_status,'NOT_ENABLED');bad(await call('POST','/people/'+person.id+'/identity',artist,{session_ref:'synthetic:not-enabled'},artist.personal_party_id,headers()),'SERVICE_UNAVAILABLE');assert.equal(Number((await db.execute('SELECT COUNT(*) n FROM artist_records'))[0][0].n),0);});
 await t.test('trusted verification binds a real person; duplicate identity does not transfer ownership',async()=>{assert.equal((await verify(artist,person)).current_status,'VERIFIED');const other=ok(await call('POST','/people',duplicate,{display_name:'duplicate'},duplicate.personal_party_id,headers()));assert.equal((await verify(duplicate,other)).current_status,'DUPLICATE_PERSON');assert.equal(ok(await call('GET','/people/'+other.id,duplicate)).person.identity_status,'DUPLICATE_PERSON');});
 await t.test('service purchase rejects a personal party mistakenly configured as platform merchant',async()=>{const invalid=require('../src/modules/artists/services').createArtistServices(db,{resolvePrincipal,merchantPartyId:artist.personal_party_id});await assert.rejects(invalid.request(artist.ctx,{person_id:person.id,party_id:artist.personal_party_id,avatar_id:null,spec_id:key(),renewal_reminder:false,operation_key:key()}),e=>e.code==='ARTIST_PLATFORM_MERCHANT_INVALID');});
 await t.test('minor actual materials and avatar creation are blocked without guardian policy',async()=>{const p=ok(await call('POST','/people',minor,{display_name:'synthetic minor'},minor.personal_party_id,headers()));await verify(minor,p,'MINOR','b'.repeat(64));bad(await call('POST','/people/'+p.id+'/avatars',minor,{display_name:'child'},minor.personal_party_id,headers()),'MINOR_OPERATION_RESTRICTED');});
 await t.test('one person can own multiple avatars; neither claims a long-lived model exists',async()=>{avatar=ok(await call('POST','/people/'+person.id+'/avatars',artist,{display_name:'synthetic avatar'},artist.personal_party_id,headers()));const second=ok(await call('POST','/people/'+person.id+'/avatars',artist,{display_name:'another look'},artist.personal_party_id,headers()));assert.equal(second.person_id,person.id);assert.equal(second.data.long_lived_model_status,'NOT_ENABLED');assert.equal(ok(await call('GET','/people/'+person.id)).avatars.length,2);bad(await call('GET','/people/'+person.id,stranger),'ARTIST_NOT_FOUND');});
 await t.test('private materials belong to person and cannot be fetched by another account',async()=>{material=ok(await upload('AVATAR_MATERIAL'));evidence=ok(await upload('CONSENT_EVIDENCE'));assert.equal(material.owner_party_id,artist.personal_party_id);bad(await call('GET','/assets/'+material.id,stranger),'ARTIST_NOT_FOUND');});
 await t.test('consent needs independent review; rejected and withdrawn rights cannot create versions',async()=>{consent=ok(await call('POST','/people/'+person.id+'/consents',artist,{avatar_id:avatar.id,consent:{features:['FACE','VOICE'],purposes:['PRIVATE_ARCHIVE','PUBLIC_DISPLAY'],grantee_party_id:artist.personal_party_id,territories:['CN'],valid_from:from,valid_until:until,terms:'synthetic terms only',evidence_asset_ids:[evidence.id]}},artist.personal_party_id,headers()));const variant={previous_version_id:null,display_name:'look 1',material_asset_ids:[material.id],consent_id:consent.id};bad(await call('POST','/people/'+person.id+'/variants',artist,{avatar_id:avatar.id,kind:'LOOK',variant},artist.personal_party_id,headers()),'ARTIST_CONSENT_REQUIRED');consent=ok(await review(consent));look=ok(await call('POST','/people/'+person.id+'/variants',artist,{avatar_id:avatar.id,kind:'LOOK',variant},artist.personal_party_id,headers()));bad(await call('POST','/people/'+person.id+'/variants',artist,{avatar_id:avatar.id,kind:'LOOK',variant},artist.personal_party_id,headers()),'VARIANT_PREVIOUS_VERSION_MISMATCH');});

 await t.test('phase 3 real HTTP: free foundation, independent private card review, one waiting portrait group and bounded transfers',async t=>{
  const standalone=ok(await call('POST','/people/'+person.id+'/avatars',artist,{display_name:'synthetic free headshots'},artist.personal_party_id,headers()));
  const root='/people/'+person.id+'/avatars/'+standalone.id;
  assert.equal(ok(await p3('GET',root+'/foundation','P3FoundationResponse')),null);
  const store=async(type,contents)=>ok(await call('POST','/people/'+person.id+'/assets?purpose=AVATAR_MATERIAL&media_type='+type,
   artist,Buffer.from(contents),artist.personal_party_id,{...headers(),'Content-Type':'application/octet-stream'}));
  const face=await store('image/jpeg','synthetic photo payload'),side=await store('image/jpeg','synthetic side payload'),full=await store('image/jpeg','synthetic full payload'),voice=await store('audio/wav','synthetic voice payload');
  const grant=ok(await review(ok(await call('POST','/people/'+person.id+'/consents',artist,{avatar_id:standalone.id,consent:{
   features:['FACE','VOICE'],purposes:['PRIVATE_ARCHIVE','NEW_GENERATION'],grantee_party_id:artist.personal_party_id,territories:['CN'],
   valid_from:from,valid_until:until,terms:'synthetic permitted fixture',evidence_asset_ids:[evidence.id]}},artist.personal_party_id,headers()))));
  const makeVariant=async(kind,file)=>ok(await call('POST','/people/'+person.id+'/variants',artist,{avatar_id:standalone.id,kind,
   variant:{previous_version_id:null,display_name:'test '+kind,material_asset_ids:[file.id],consent_id:grant.id}},artist.personal_party_id,headers()));
  const faceVersion=await makeVariant('LOOK',face),voiceVersion=await makeVariant('VOICE',voice);
  const request={look_version_id:faceVersion.id,voice_version_id:voiceVersion.id};
  const first={'Idempotency-Key':key(),'If-Match':'"0"'};
  const baseAsset=ok(await p3('PUT',root+'/foundation','P3FoundationResponse',artist,request,artist.personal_party_id,first));
  assert.equal(baseAsset.status,'READY');
  assert.deepEqual(ok(await p3('PUT',root+'/foundation','P3FoundationResponse',artist,request,artist.personal_party_id,first)),baseAsset);
  assert.equal((await p3('PUT',root+'/foundation','P3FoundationResponse',artist,request,artist.personal_party_id,{...first,'Idempotency-Key':key()})).status,412);
  assert.equal((await p3('GET',root+'/foundation','P3FoundationResponse',stranger)).status,404);
  const card=ok(await p3('POST',root+'/card-imports','P3CardResponse',artist,
   {photo_asset_ids:[face.id],document_asset_id:null,display_video_asset_id:null,consent_id:grant.id,source_note:'synthetic proven provenance'},
   artist.personal_party_id,headers()));
  assert.equal(card.status,'IN_REVIEW');
  const cardPage=ok(await p3('GET',root+'/card-imports','P3CardPageResponse'));
  assert.equal(cardPage.items[0].id,card.id);
  assert.deepEqual(cardPage.archive_grants,[{id:grant.id,valid_until:until}]);
  assert.equal((await p3('GET',root+'/card-imports','P3CardPageResponse',stranger)).status,404);
  const cardUrl='/phase3/card-imports/'+card.id;
  assert.equal(ok(await p3('GET',cardUrl,'P3CardResponse',reviewer,undefined,null)).id,card.id);
  assert.equal((await p3('GET',cardUrl,'P3CardResponse',stranger,undefined,null)).status,403);
  assert.equal(ok(await p3('GET','/phase3/reviews?kind=CARD_IMPORT','P3ReviewQueueResponse',reviewer,undefined,null)).items[0].id,card.id);
  const raw='/phase3/review-assets/'+card.id+'/'+face.id;
  assert.equal((await p3('GET',raw,null,reviewer,undefined,null,{Range:'bytes=0-8'})).bytes.toString(),'synthetic');
  assert.equal((await p3('GET',raw,null,stranger,undefined,null)).status,403);
  const returned=ok(await p3('POST',cardUrl+'/decisions','P3CardResponse',reviewer,{decision:'RETURN',reason:'synthetic supplement needed'},null,headers(card)));
  assert.equal(returned.status,'NEEDS_MATERIAL');
  const resubmitted=ok(await p3('POST',root+'/card-imports','P3CardResponse',artist,
   {...card.material,photo_asset_ids:[face.id,full.id],replacement:{record_id:card.id,object_version:returned.object_version}},artist.personal_party_id,headers()));
  assert.equal(resubmitted.id,card.id);
  assert.equal(resubmitted.status,'IN_REVIEW');
  const decided=ok(await p3('POST',cardUrl+'/decisions','P3CardResponse',reviewer,{decision:'APPROVE',reason:'synthetic independent verification'},null,headers(resubmitted)));
  assert.equal(decided.status,'APPROVED');
  assert.equal(ok(await p3('GET',root+'/portraits','P3PortraitResponse')),null);
  const photos={reference_assets:{FRONT_HALF:face.id,FRONT_FULL:full.id,SIDE_HEAD:side.id},consent_id:grant.id};
  const ph=headers(),portrait=ok(await p3('POST',root+'/portraits','P3PortraitResponse',artist,photos,artist.personal_party_id,ph));
  assert.equal(portrait.status,'WAITING_SERVICE');
  assert.equal(portrait.slots.length,3);
  assert.equal(ok(await p3('POST',root+'/portraits','P3PortraitResponse',artist,photos,artist.personal_party_id,ph)).id,portrait.id);
  assert.equal(ok(await p3('GET','/phase3/portrait-groups/'+portrait.id,'P3PortraitResponse',reviewer,undefined,null)).reference_assets.SIDE_HEAD,side.id);
  const transfers='/../media/transfers';
  const tx=ok(await p3('POST',transfers,'P3TransferResponse',artist,{target_kind:'ARTIST',target_id:person.id,purpose:'ARTIST_PHOTO',
    media_type:'image/jpeg',byte_size:20*1024*1024,content_sha256:'f'.repeat(64)},artist.personal_party_id,headers()));
  assert.equal(tx.status,'WAITING_SERVICE');
  assert.equal(ok(await p3('GET',transfers+'/'+tx.id,'P3TransferResponse')).id,tx.id);
  assert.equal((await p3('GET',transfers+'/'+tx.id,'P3TransferResponse',stranger)).status,404);
  assert.equal((await p3('POST',transfers+'/'+tx.id+'/parts','P3PartResponse',artist,{part_number:1},artist.personal_party_id,headers(tx))).status,409);
  assert.equal((await p3('POST',transfers+'/'+tx.id+'/complete','P3TransferResponse',artist,{},artist.personal_party_id,headers(tx))).status,409);
  assert.equal(ok(await p3('POST',transfers+'/'+tx.id+'/cancel','P3TransferResponse',artist,{},artist.personal_party_id,headers(tx))).status,'CANCELLED');
  assert.deepEqual(ok(await p3('GET','/phase3/services','P3ServiceResponse')),
   {storage:'NOT_CONFIGURED',image_generation:'NOT_CONFIGURED',content_review:'NOT_CONFIGURED'});
  assert.equal(Number((await db.execute("SELECT COUNT(*) AS n FROM platform_jobs WHERE task_type='PHASE3_PORTRAIT'"))[0][0].n),0);

  // Only this disposable worker uses injected suppliers. The HTTP instance installed above remains unconfigured.
  const {createPortraits,createPortraitHandlers}=require('../src/modules/phase3/portraits');
  const mock={party:artist.personal_party_id,approvedId:'synthetic-fixed-attempts',limit:3,async state(){return 'VERIFIED';},async ready(){}};
  const path=root+'/portraits';
  const replacement=await store('image/jpeg','synthetic improved side reference');
  const replaced=ok(await p3('POST',path+'/supplements','P3PortraitResponse',artist,
   {reference_assets:{SIDE_HEAD:replacement.id}},artist.personal_party_id,headers(portrait)));
  assert.equal(replaced.id,portrait.id);
  assert.equal(replaced.slots[2].attempts.length,0);
  assert.equal(ok(await p3('POST',path+'/resume','P3PortraitResponse',artist,{},artist.personal_party_id,headers(replaced))).status,'WAITING_SERVICE');
  const readiness=require('../src/modules/providers/readiness').createReadinessRepository(db,{authorizeChange:async()=>true,verifyEvidence:async()=>true});
  const moderationIdentity={provider_kind:'ModerationProvider',provider_code:'volcengine-content-risk',capability_code:'file_review',environment:'SANDBOX'};
  await readiness.record({...moderationIdentity,current_status:'SANDBOX_VERIFIED',config_revision:'synthetic-volc-trial',
   expected_version:0,evidence_ref:'synthetic:local-test'},{actor_ref:'synthetic:test'});
  let generated=0,moderated=0,pendingAsset;
  const submissions=[];
  const moderation={identity:moderationIdentity,inspect:()=>({implemented:true,configured:true,config_revision:'synthetic-volc-trial'}),
   async resume(){return null;},
   async preflight(i){assert.match(i.source_sha256,/^[0-9a-f]{64}$/);},
   async run(i){
    moderated++;
    assert.equal(i.source_sha256,require('node:crypto').createHash('sha256').update(i.body).digest('hex'));
    assert.equal((await i.sign_private(60)).url,'https://synthetic.invalid/approved-source');
    submissions.push({id:i.data_id,source:i.source_sha256,key:i.object_key});
    if(moderated===1){pendingAsset=i.data_id;throw Error('synthetic review unavailable');}
    return {decision:'PASS',automated:true,provider_request_id:'synthetic-review'};}};
  const available=createPortraits({db,resolvePrincipal,provider:mock,moderation});
  const command={person_id:person.id,avatar_id:standalone.id,party_id:artist.personal_party_id,expected_version:replaced.object_version,
   operation_key:key()};
  const approve=await available.resumePortraits(artist.ctx,command);
  assert.equal(approve.status,'IN_PROGRESS');
  assert.equal((await available.resumePortraits(artist.ctx,command)).id,approve.id);
  const ffmpeg=process.env.JX_TEST_FFMPEG;
  const originalJpeg=ffmpeg&&await require('../src/modules/phase3/media-spool').disposable(async dir=>{
   await require('../src/modules/media/marking').run(ffmpeg,
    ['-nostdin','-v','error','-f','lavfi','-i','color=c=blue:s=1536x2048','-frames:v','1','-threads','1','fixture.jpg'],{cwd:dir});
   return fs.readFile(require('node:path').join(dir,'fixture.jpg'));
  });
  const workerStorage={buffer:async k=>bytes.get(k),put:async(k,body,type)=>storageFactory().put({key:k,body,contentType:type}),
   async sign(k,seconds){assert.ok(bytes.has(k));assert.equal(seconds,60);return {url:'https://synthetic.invalid/approved-source'};}};
  const handlers=createPortraitHandlers({db,storage:workerStorage,provider:{...mock,
   async submit(position,photo){generated++;if(position==='SIDE_HEAD')assert.equal(photo.toString(),'synthetic improved side reference');
    return {body:originalJpeg||Buffer.from('synthetic verified adapter result '+position),provider_request_id:'synthetic-image'};}},moderation});
  const repoJobs=require('../src/infrastructure/jobs/repository').createJobRepository(db);
  const worker=require('../src/worker/runner').createWorker({repository:repoJobs,handlers});
  for(let n=0;n<3;n++)assert.equal(await worker.tick(),true);
  const rw='/phase3/portrait-groups/'+portrait.id;
  let approval=ok(await p3('GET',rw,'P3PortraitResponse',reviewer,undefined,null));
  assert.equal(approval.status,'REVIEW');
  const target=approval.slots.find(s=>s.candidate_asset_id===pendingAsset);
  const retry={record_id:approval.id,position:target.position,decision:'RECHECK',reason:'synthetic review recovery',
   operation_key:key(),expected_version:approval.object_version};
  await available.decidePortrait(reviewer.ctx,retry);
  await available.decidePortrait(reviewer.ctx,retry);
  assert.equal(await worker.tick(),true);
  assert.equal(moderated,4);
  assert.equal(generated,3);
  assert.equal(submissions[3].source,submissions[0].source);
  assert.equal(submissions[3].key,submissions[0].key);
  assert.notEqual(submissions[3].id,submissions[0].id);
  approval=ok(await p3('GET',rw,'P3PortraitResponse',reviewer,undefined,null));
  assert.ok(ok(await p3('GET',root+'/portraits','P3PortraitResponse')).slots.every(s=>s.candidate_asset_id===null));
  for(const slot of approval.slots){
   approval=ok(await p3('POST',rw+'/decisions','P3PortraitResponse',reviewer,
     {position:slot.position,decision:'APPROVE',reason:'synthetic signed review'},null,headers(approval)));
  }
  assert.equal(approval.status,'DELIVERED');
  const delivered=ok(await p3('GET',root+'/portraits','P3PortraitResponse')).slots[0].candidate_asset_id;
  assert.equal(approval.suggested_cover_asset_id,delivered);
  assert.equal((await p3('POST',path+'/supplements','P3PortraitResponse',artist,{reference_assets:{FRONT_HALF:replacement.id}},
   artist.personal_party_id,headers(approval))).status,409);
  assert.equal((await p3('GET','/assets/'+delivered+'/content')).response.status,200);
  await t.test('generated public cover uses private JPEG derivatives only while display approval and rights are current',
   {skip:!ffmpeg},async()=>{
    const currentPolicy='CONTRACT_20261029';
    const hosting=require('../src/modules/artists/services').createArtistServices(db,{
     resolvePrincipal,merchantPartyId:org.party_id,contractPolicy:currentPolicy});
    assert.equal((await hosting.requestFree(artist.ctx,{person_id:person.id,party_id:artist.personal_party_id,
     avatar_id:standalone.id,kind:'AVATAR_HOSTING',rule_version:currentPolicy,operation_key:key()})).current_status,'DELIVERED');
    halo=ok(await review(ok(await call('POST','/people/'+person.id+'/halos',artist,
     {level:1,ownership_promise:true,evidence_asset_ids:[evidence.id]},artist.personal_party_id,headers()))));
    const display=ok(await review(ok(await call('POST','/people/'+person.id+'/consents',artist,
     {avatar_id:standalone.id,consent:{features:['FACE'],purposes:['PUBLIC_DISPLAY'],
      grantee_party_id:artist.personal_party_id,territories:['CN'],valid_from:from,valid_until:until,
      terms:'synthetic display only',evidence_asset_ids:[evidence.id]}},artist.personal_party_id,headers()))));
    let applied=ok(await call('POST','/people/'+person.id+'/listings',artist,{
     avatar_id:standalone.id,listing:{display_name:'synthetic generated cover',city:'test',introduction:'synthetic display',
      tags:['AI generated portrait'],consent_id:display.id,look_version_id:faceVersion.id,voice_version_id:null,
      audition_public:false,preview_asset_ids:[delivered],primary_portrait_asset_id:delivered}
    },artist.personal_party_id,headers()));
    const mediaUrl='/catalog/'+applied.id+'/media';
    const contentUrl='/catalog/'+applied.id+'/assets/'+delivered+'/content';
    const preview=edge=>p3('GET',contentUrl+'?preview_edge='+edge,null,stranger,undefined,null);
    const derivativeKeys=()=>[...bytes.keys()].filter(k=>k.startsWith('private/phase3/portrait-previews/'));
    assert.equal((await preview(640)).status,404);
    assert.equal(derivativeKeys().length,0);
    applied=ok(await review(applied));
    const manifest=ok(await call('GET',mediaUrl,stranger,undefined,null));
    assert.equal(manifest.primary_portrait_asset_id,delivered);
    assert.deepEqual(manifest.items[0].portrait_preview_sizes,[640,1280]);
    assert.equal(manifest.items[0].object_key,undefined);
    assert.equal((await preview(320)).status,400);
    assert.equal((await preview('640&preview_edge=1280')).status,400);
    const {jpegDimensions}=require('../src/modules/phase3/portrait-provider');
    for(const edge of [640,1280]){
     const first=await preview(edge);
     assert.equal(first.response?.status??first.status,200,JSON.stringify(first.error));
     assert.equal(first.response.headers.get('content-type'),'image/jpeg');
     assert.match(first.response.headers.get('cache-control'),/no-store/);
     assert.deepEqual(jpegDimensions(first.bytes),[edge*3/4,edge]);
     assert.notDeepEqual(first.bytes,originalJpeg);
     assert.deepEqual((await preview(edge)).bytes,first.bytes);
    }
    assert.equal(derivativeKeys().length,2);
    ok(await call('POST','/people/'+person.id+'/records/'+display.id+'/withdrawals',artist,
     {reason:'synthetic display withdrawn'},artist.personal_party_id,headers(display)));
    for(const edge of [640,1280]){
     const denied=await preview(edge);
     assert.ok([403,404,409].includes(denied.status),JSON.stringify(denied.error));
    }
    assert.notEqual((await call('GET',mediaUrl,stranger,undefined,null)).status,200);
    assert.equal(derivativeKeys().length,2);
  });

  ok(await call('POST','/people/'+person.id+'/records/'+grant.id+'/withdrawals',artist,{reason:'synthetic scope withdrawn'},
   artist.personal_party_id,headers(grant)));
  assert.equal((await p3('GET','/assets/'+delivered+'/content')).status,409);
  assert.equal(ok(await p3('GET',root+'/portraits','P3PortraitResponse')).status,'RESTRICTED');
  assert.equal(generated,3);
  assert.equal(Number((await db.execute("SELECT used_attempts FROM phase3_image_budget WHERE approved_budget_id=?",[mock.approvedId]))[0][0].used_attempts),3);
  const descriptor={provider_kind:'ObjectStorageProvider',provider_code:'aliyun-oss',capability_code:'private_assets',environment:'SANDBOX'};
  const inspection={implemented:true,configured:true,config_revision:'synthetic-multipart'};
  const ready=require('../src/modules/providers/readiness').createReadinessRepository(db,{authorizeChange:async()=>true,verifyEvidence:async()=>true});
  await ready.record({...descriptor,current_status:'SANDBOX_VERIFIED',config_revision:inspection.config_revision,
   expected_version:0,evidence_ref:'synthetic:provider-fixture'},{actor_ref:'synthetic:disposable-test'});
  const image=Buffer.from('ffd8ff00d9','hex'),hash=createHash('sha256').update(image).digest('hex');
  let uploads=0,completions=0,received=false;
  const fake=()=>({...storageFactory(),identity:descriptor,inspect:()=>inspection,async begin(){uploads++;return 'synthetic-upload';},
    async parts(){return received?[{PartNumber:'1',Size:String(image.length),ETag:'"0123456789abcdef0123456789abcdef"'}]:[];},
    async signPart(_key,_id,number,size){assert.equal(number,1);assert.equal(size,image.length);
     return {url:'https://uploads.example.invalid/synthetic',headers:{'content-length':String(size)},expires_at:new Date(Date.now()+30000).toISOString()};},
    async complete(obj){completions++;bytes.set(obj,image);},
    async stream(obj){const content=bytes.get(obj);return {stream:require('node:stream').Readable.from([content]),headers:{'content-length':content.length}};}
  });
  const isolated=createAccountApi({db,secret,supplyEnv:{NODE_ENV:'test',PM04_PRIVATE_MULTIPART_APPROVED:'true'},supplyStorageFactory:fake}).listen(0,'127.0.0.1');
  try{
   await new Promise(resolve=>isolated.once('listening',resolve));
   const endpoint='http://127.0.0.1:'+isolated.address().port+'/api/v1/artists';
   const callTransfer=(url,schema,body,h)=>p3('POST',transfers+url,schema,artist,body,artist.personal_party_id,h,endpoint);
   const start=headers(),spec={target_kind:'ARTIST',target_id:person.id,purpose:'ARTIST_PHOTO',media_type:'image/jpeg',byte_size:image.length,content_sha256:hash};
   const begun=ok(await callTransfer('','P3TransferResponse',spec,start));
   assert.equal(begun.status,'UPLOADING');
   assert.equal(ok(await callTransfer('','P3TransferResponse',spec,start)).id,begun.id);
   const part=ok(await callTransfer('/'+begun.id+'/parts','P3PartResponse',{part_number:1},headers(begun)));
   assert.equal(part.method,'PUT');
   received=true;
   const completion=headers(begun);
   const done=ok(await callTransfer('/'+begun.id+'/complete','P3TransferResponse',{},completion));
   assert.equal(done.status,'COMPLETE');
   assert.equal(done.file.integrity,'VERIFIED');
   assert.equal(done.file.moderation,'PENDING');
   assert.equal(ok(await callTransfer('/'+begun.id+'/complete','P3TransferResponse',{},completion)).file.record_id,done.file.record_id);
   assert.equal(uploads,1);
   assert.equal(completions,1);
  }finally{
   await new Promise(resolve=>{isolated.close(resolve);isolated.closeAllConnections();});
  }
  const out=process.env.JX_PHASE3_FIXTURE_OUTPUT;
  if(out)await fs.writeFile(out,JSON.stringify({synthetic_only:true,cases:p3Fixtures}));
 });

 // The same normal merchant identity is needed before service specifications, not first at delegated upload.
 const agencyIdentity=await repo.createPerson(agency.ctx,{party_id:agency.personal_party_id,display_name:'synthetic agency actor',operation_key:key()});await verify(agency,agencyIdentity,'ADULT',randomBytes(32).toString('hex'));
 let hosted,creation;
 await t.test('paid hosting is linked to one avatar; duplicate sync never extends the paid term',async()=>{
  hosted=await serviceOrder('AVATAR_HOSTING');assert.equal(hosted.service.current_status,'DELIVERED');assert.equal(hosted.service.data.auto_debit_enabled,false);assert.equal(hosted.service.avatar_id,avatar.id);
  const again=ok(await call('POST','/people/'+person.id+'/services/'+hosted.service.id+'/sync',artist,{},artist.personal_party_id,headers()));assert.deepEqual(again.data.hosting_period,hosted.service.data.hosting_period);assert.ok(hosted.order.data.contract.rule_contents.length);
 });
 await t.test('unpaid creation cannot be delivered and a second avatar cannot double-charge first creation',async()=>{
  creation=await serviceOrder('AVATAR_CREATION',{pay:false});bad(await call('POST','/people/'+person.id+'/services/'+creation.service.id+'/sync',artist,{},artist.personal_party_id,headers()),'ARTIST_SERVICE_PAYMENT_REQUIRED');
  bad(await call('POST','/people/'+person.id+'/services',artist,{avatar_id:avatar.id,spec_id:creation.spec.id,renewal_reminder:false},artist.personal_party_id,headers()),'ARTIST_FIRST_CREATION_ALREADY_RESERVED');
  bad(await call('POST','/people/'+person.id+'/services/'+creation.service.id+'/results',reviewer,{outcome:'ARCHIVE_DELIVERED',archive_asset_id:material.id,reason:'cannot deliver unpaid'},null,headers(creation.service)),'ARTIST_SERVICE_NOT_READY');
  const config={provider:'ALIPAY',environment:'SANDBOX',app_id:'synthetic.app',merchant_id:'synthetic.merchant',merchant_party_id:org.party_id,config_revision:'test'};
  creation.payment=await priorPayment.preparePayment(artist.ctx,{party_id:artist.personal_party_id,order_id:creation.order.id,installment_key:'all',operation_key:key()},config);
  await priorPayment.applyPayment({...config,payment_id:creation.payment.id,currency:'CNY',amount_minor:6000,transaction_id:'synthetic.'+creation.payment.id,status:'SUCCEEDED',product_id:null,app_account_token:null});
  creation.service=ok(await call('POST','/people/'+person.id+'/services/'+creation.service.id+'/sync',artist,{},artist.personal_party_id,headers()));
 });
 await t.test('creation retries use the purchased limit; failure leaves a refund obligation, never a fake refund',async()=>{
  for(let n=0;n<2;n++)creation.service=ok(await call('POST','/people/'+person.id+'/services/'+creation.service.id+'/results',reviewer,{outcome:'ATTEMPT_FAILED',archive_asset_id:null,reason:'synthetic supplier failure'},null,headers(creation.service)));
  assert.equal(creation.service.current_status,'REFUND_REQUIRED');assert.equal(creation.service.data.refund.amount_minor,6000);
  const still=ok(await call('GET','/people/'+person.id+'/services/'+creation.service.id));assert.equal(still.order.financial.refunded_minor,0);
  let refund=await trade.requestRefund(artist.ctx,{party_id:artist.personal_party_id,payment_id:creation.payment.id,allocations:[{line_id:'service',amount_minor:6000}],reason:'synthetic failed creation',operation_key:key()});
  refund=await trade.review(reviewer.ctx,{record_id:refund.id,expected_version:refund.object_version,decision:'APPROVED',reason:'synthetic verified',operation_key:key()});await trade.claim(reviewer.ctx,refund.id,null,'REFUND');
  await trade.applyRefund(refund.id,{provider:'ALIPAY',environment:'SANDBOX',app_id:'synthetic.app',merchant_id:'synthetic.merchant',refund_id:refund.id,payment_id:creation.payment.id,transaction_id:'synthetic.'+creation.payment.id,currency:'CNY',amount_minor:6000,status:'SUCCEEDED'});
  creation.service=ok(await call('POST','/people/'+person.id+'/services/'+creation.service.id+'/sync',artist,{},artist.personal_party_id,headers()));assert.equal(creation.service.current_status,'REFUNDED');
 });
 await t.test('L1 and public directory need identity and reviewed independent public consent',async()=>{if(!halo){halo=ok(await call('POST','/people/'+person.id+'/halos',artist,{level:1,ownership_promise:true,evidence_asset_ids:[evidence.id]},artist.personal_party_id,headers()));halo=ok(await review(halo));}listing=ok(await call('POST','/people/'+person.id+'/listings',artist,{avatar_id:avatar.id,listing:{display_name:'公开合成名',city:'郑州',introduction:'合成简介',tags:['测试'],consent_id:consent.id,look_version_id:look.id,voice_version_id:null,audition_public:false,preview_asset_ids:[material.id]}},artist.personal_party_id,headers()));assert.equal(ok(await call('GET','/catalog',stranger,undefined,null)).items.length,0);listing=ok(await review(listing));const catalog=ok(await call('GET','/catalog?city='+encodeURIComponent('郑州'),stranger,undefined,null));assert.equal(catalog.items.length,1);assert.equal(catalog.items[0].evidence_asset_ids,undefined);assert.equal(catalog.items[0].material_asset_ids,undefined);assert.equal(ok(await call('GET','/catalog?audition=true',stranger,undefined,null)).items.length,0);});
 await t.test('approved media manifest preserves privacy, explicit portrait choice and withdrawal',async()=>{
  const original=ok(await call('GET','/catalog/'+listing.id+'/media',stranger,undefined,null));
  assert.equal(original.primary_portrait_asset_id,null);assert.equal(original.items.length,1);assert.equal(original.items[0].asset_id,material.id);assert.equal(original.items[0].media_kind,'DOCUMENT');
  for(const field of ['owner_party_id','object_key','created_by','consent_id','url'])assert.equal(original.items[0][field],undefined);
  const pic=ok(await call('POST','/people/'+person.id+'/assets?purpose=AVATAR_MATERIAL&media_type=image/png',artist,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jq1sAAAAASUVORK5CYII=','base64'),artist.personal_party_id,{...headers(),'Content-Type':'application/octet-stream'}));
  const b={display_name:'合成主肖像展示',city:'郑州',introduction:'synthetic',tags:['test'],consent_id:consent.id,look_version_id:look.id,voice_version_id:null,audition_public:false,preview_asset_ids:[pic.id,material.id],primary_portrait_asset_id:pic.id};
  const create=(v,user=artist,party=artist.personal_party_id)=>call('POST','/people/'+person.id+'/listings',user,{avatar_id:avatar.id,listing:v},party,headers());
  bad(await create({...b,primary_portrait_asset_id:evidence.id}),'ARTIST_PORTRAIT_NOT_IN_PREVIEW');
  bad(await create({...b,primary_portrait_asset_id:material.id}),'ARTIST_PORTRAIT_IMAGE_REQUIRED');
  assert.notEqual((await create(b,stranger,stranger.personal_party_id)).status,200);
  let selected=ok(await create(b));const url='/catalog/'+selected.id+'/media';
  bad(await call('GET',url,stranger,undefined,null),'ARTIST_NOT_FOUND');selected=ok(await review(selected));
  const m=ok(await call('GET',url,stranger,undefined,null));assert.equal(m.primary_portrait_asset_id,pic.id);assert.equal(m.items[0].media_type,'image/png');assert.equal(m.items[0].content_sha256,pic.content_sha256);assert.equal(m.items[0].media_kind,'IMAGE');
  assert.equal((await fetch(base+url)).status,401);assert.equal((await call('GET',url,stranger,undefined,stranger.personal_party_id)).status,400);
  const res=await fetch(base+url,{headers:{Authorization:'Bearer '+stranger.token}});assert.equal(res.headers.get('cache-control'),'no-store');
  await call('POST','/people/'+person.id+'/records/'+selected.id+'/withdrawals',artist,{reason:'synthetic media withdrawal'},artist.personal_party_id,headers(selected));
  bad(await call('GET',url,stranger,undefined,null),'ARTIST_NOT_FOUND');
  // Approving the new listing superseded the original. Restore the earlier fixture
  // for the existing independent invitation/hosting tests, never in product code.
  await db.execute("UPDATE artist_records SET current_status='APPROVED' WHERE id=?",[listing.id]);
 });
 await t.test('public detail and new invitation use a live approved listing; withdrawn context cannot be submitted',async()=>{
  const detail=ok(await call('GET','/catalog/'+listing.id,stranger,undefined,null));assert.equal(detail.listing_id,listing.id);assert.equal(detail.display_name,'公开合成名');assert.equal(detail.owner_party_id,undefined);assert.equal(detail.consent_id,undefined);assert.equal(detail.evidence_asset_ids,undefined);
  const unauth=await fetch(base+'/catalog/'+listing.id);assert.equal(unauth.status,401);
  for(const user of [agency,reviewer]) await maintainOperatorGrant(db,{account_id:user.account_id,action:'NOTICE_REVIEW',enabled:true,expected_version:0,expires_at:null,authority_ref:'synthetic:notice-context',reason:'isolated only'});
  const N=require('../src/modules/notices/repository').createNoticesRepository(db,{resolvePrincipal});
  let rule=await N.createRule(agency.ctx,{rule:{version:'synthetic-context',topup_threshold_minor:30000,membership_days:365,growth_thresholds:[10000,50000,200000,500000,1000000],minimum_levels:{DRAMA:1,PERFORMANCE:1,COMMERCIAL:1,EVENT:3,RECRUITMENT:1,OFFICIAL:null},submission_days:30,terms:'synthetic context only'},operation_key:key()});
  rule=await N.review(reviewer.ctx,{record_id:rule.id,expected_version:rule.object_version,decision:'APPROVE',checks:{business_rule_verified:true},reason:'independent synthetic review',operation_key:key()});
  const who=await repo.createPerson(stranger.ctx,{party_id:stranger.personal_party_id,display_name:'synthetic inviter',operation_key:key()});await verify(stranger,who,'ADULT','c'.repeat(64));
  const route='/../notices/invitation-context?listing_id='+listing.id+'&rule_id='+rule.id;
  const c=ok(await call('GET',route,stranger));assert.equal(c.target_party_id,artist.personal_party_id);assert.equal(c.consent_id,consent.id);assert.ok(!JSON.stringify(c).includes('evidence'));
  const sub={kind:'INVITATION',target_party_id:c.target_party_id,notice_id:null,person_id:c.person_id,avatar_id:c.avatar_id,consent_id:c.consent_id,source_listing_id:c.listing_id,purpose:'synthetic invitation',content:'independently review this cooperation',role:null,material_asset_ids:[]};
  const request={rule_id:rule.id,submission:sub};const invited=ok(await call('POST','/../notices/submissions',stranger,request,stranger.personal_party_id,headers()));assert.equal(invited.current_status,'IN_REVIEW');
  bad(await call('GET',route,artist),'NOTICE_TARGET_MISMATCH');
  bad(await call('POST','/../notices/submissions',stranger,{...request,submission:{...sub,person_id:who.id}},stranger.personal_party_id,headers()),'NOTICE_TARGET_MISMATCH');
  await db.execute("UPDATE artist_records SET current_status='WITHDRAWN' WHERE id=?",[listing.id]);
  bad(await call('GET','/catalog/'+listing.id,stranger,undefined,null),'ARTIST_NOT_FOUND');bad(await call('GET',route,stranger),'ARTIST_NOT_FOUND');
  bad(await call('POST','/../notices/submissions',stranger,request,stranger.personal_party_id,headers()),'ARTIST_NOT_FOUND');
  await assert.rejects(N.review(reviewer.ctx,{record_id:invited.id,expected_version:invited.object_version,decision:'APPROVE',reason:'must recheck listing',checks:{content_reviewed:true,materials_reviewed:true,no_private_contact:true},operation_key:key()}),{code:'ARTIST_NOT_FOUND'});
  await db.execute("UPDATE artist_records SET current_status='APPROVED' WHERE id=?",[listing.id]);
 });

 await t.test('L2 fee binds one application; supplemental review is same case and does not sell another fee',async()=>{
  const paid=await serviceOrder('HALO_REVIEW',{haloLevel:2});let h=ok(await call('POST','/people/'+person.id+'/halos',artist,{level:2,ownership_promise:true,evidence_asset_ids:[evidence.id],service_id:paid.service.id},artist.personal_party_id,headers()));
  h=ok(await call('POST','/people/'+person.id+'/records/'+h.id+'/reviews',reviewer,{decision:'NEEDS_MATERIAL',reason:'synthetic supplemental professional evidence'},null,headers(h)));
  h=ok(await call('POST','/people/'+person.id+'/records/'+h.id+'/supplements',artist,{evidence_asset_ids:[evidence.id],note:'synthetic extra proof'},artist.personal_party_id,headers(h)));
  h=ok(await review(h));assert.equal(h.current_status,'APPROVED');assert.equal(ok(await call('GET','/people/'+person.id+'/services/'+paid.service.id)).current_status,'DELIVERED');
  bad(await call('POST','/people/'+person.id+'/halos',artist,{level:2,ownership_promise:true,evidence_asset_ids:[evidence.id],service_id:paid.service.id},artist.personal_party_id,headers()),'HALO_PAID_REVIEW_REQUIRED');
  assert.equal(ok(await call('GET','/people/'+person.id)).halo_level,2);
 });
 await t.test('review inbox and owner record list restore actual work; stranger has no review access',async()=>{
  assert.ok(ok(await call('GET','/people/'+person.id+'/records?kind=CONSENT')).items.some(x=>x.id===consent.id));
  ok(await call('GET','/reviews?kind=CONSENT',reviewer,undefined,null));bad(await call('GET','/reviews?kind=CONSENT',stranger,undefined,null),'ARTIST_REVIEW_FORBIDDEN');
 });
 await t.test('archive material consent stays tied to the exact latest submitted versions',async t=>{
  const paid=await serviceOrder('AVATAR_CREATION');
  const declare=async()=>{
   let r=ok(await call('POST','/people/'+person.id+'/consents',artist,{avatar_id:avatar.id,consent:{features:['FACE','VOICE'],purposes:['PRIVATE_ARCHIVE'],grantee_party_id:artist.personal_party_id,territories:['CN'],valid_from:from,valid_until:until,terms:'synthetic archive-only consent',evidence_asset_ids:[evidence.id]}},artist.personal_party_id,headers()));
   return ok(await review(r));
  };
  const variant=async(c,previous,file,kind='LOOK')=>ok(await call('POST','/people/'+person.id+'/variants',artist,{avatar_id:avatar.id,kind,variant:{previous_version_id:previous,display_name:'explicit replacement',material_asset_ids:[file.id],consent_id:c.id}},artist.personal_party_id,headers()));
  const withdraw=async r=>ok(await call('POST','/people/'+person.id+'/records/'+r.id+'/withdrawals',artist,{reason:'stop this material use'},artist.personal_party_id,headers(r)));
  const deliver=file=>call('POST','/people/'+person.id+'/services/'+paid.service.id+'/results',reviewer,{outcome:'ARCHIVE_DELIVERED',archive_asset_id:file.id,reason:'synthetic archive independently checked'},null,headers(paid.service));
  const fetchMaterial=async file=>fetch(base+'/people/'+person.id+'/records/'+paid.service.id+'/assets/'+file.id+'/content',{headers:{Authorization:'Bearer '+reviewer.token}});
  const originalConsent=await declare(),oldFile=ok(await upload('AVATAR_MATERIAL'));
  const oldVersion=await variant(originalConsent,look.id,oldFile);
  let newConsent,newFile,newVersion,voiceConsent,voice;
  await t.test('operator can read an authorized current material before withdrawal',async()=>{
   const response=await fetchMaterial(oldFile);assert.equal(response.status,200);assert.ok((await response.arrayBuffer()).byteLength>0);
  });
  await t.test('withdrawal blocks reads and delivery despite another valid consent',async()=>{
   await withdraw(originalConsent);
   const response=await fetchMaterial(oldFile);assert.equal(response.status,409);assert.equal((await response.json()).error.code,'ARTIST_CONSENT_REQUIRED');
   bad(await deliver(oldFile),'ARTIST_CONSENT_REQUIRED');
   const unchanged=ok(await call('GET','/people/'+person.id+'/services/'+paid.service.id));assert.equal(unchanged.current_status,'READY');assert.equal(unchanged.data.delivery,null);assert.equal(unchanged.order.financial.net_minor,6000);
  });
  await t.test('new consent alone cannot reauthorize the old version; explicit replacement can',async()=>{
   newConsent=await declare();bad(await deliver(oldFile),'ARTIST_CONSENT_REQUIRED');
   newFile=ok(await upload('AVATAR_MATERIAL'));newVersion=await variant(newConsent,oldVersion.id,newFile);
   assert.equal((await fetchMaterial(oldFile)).status,404);assert.equal((await fetchMaterial(newFile)).status,200);
   bad(await deliver(oldFile),'ARCHIVE_VERSION_REQUIRED');
  });
  await t.test('voice uses its own original authorization, not the face consent',async()=>{
   voiceConsent=await declare();voice=await variant(voiceConsent,null,newFile,'VOICE');await withdraw(voiceConsent);
   bad(await deliver(newFile),'ARTIST_CONSENT_REQUIRED');assert.equal((await fetchMaterial(newFile)).status,409);
   voice=await variant(newConsent,voice.id,newFile,'VOICE');
  });
  await t.test('expiry or missing material fails closed without falling back to history',async()=>{
   const row=(await db.execute('SELECT data_json FROM artist_records WHERE id=?',[newConsent.id]))[0][0],original=typeof row.data_json==='string'?JSON.parse(row.data_json):row.data_json;
   const expired={...original,valid_from:'2020-01-01T00:00:00.000Z',valid_until:'2020-02-01T00:00:00.000Z'};
   await db.execute('UPDATE artist_records SET data_json=?,data_sha256=? WHERE id=?',[JSON.stringify(expired),digest(expired),newConsent.id]);
   try {bad(await deliver(newFile),'ARTIST_CONSENT_REQUIRED');}finally{await db.execute('UPDATE artist_records SET data_json=?,data_sha256=? WHERE id=?',[JSON.stringify(original),digest(original),newConsent.id]);}
   await db.execute("UPDATE supply_assets SET current_status='FAILED' WHERE id=?",[newFile.id]);
   try {bad(await deliver(newFile),'PRIVATE_MATERIAL_NOT_READY');}finally{await db.execute("UPDATE supply_assets SET current_status='READY' WHERE id=?",[newFile.id]);}
  });
  await t.test('delivery contains only current explicitly authorized versions and keeps the old record',async()=>{
   const delivered=ok(await deliver(newFile));assert.equal(delivered.data.delivery.type,'DIGITAL_ARCHIVE');
   assert.deepEqual(delivered.data.delivery.archive.versions.map(v=>v.id),[newVersion.id,voice.id]);
   assert.equal(ok(await call('GET','/people/'+person.id+'/records/'+oldVersion.id)).data.consent_id,originalConsent.id);
   const info=ok(await call('GET','/people/'+person.id)).avatars.find(x=>x.id===avatar.id);assert.equal(info.data.archive_status,'DELIVERED');assert.equal(info.data.long_lived_model_status,'NOT_ENABLED');
  });
  await t.test('withdrawal during file transfer prevents response bytes from reaching the operator',async()=>{
   const guarded=require('../src/modules/works/assets').createSupplyAssets({db,repository:{assetAccess:(ctx,asset_id)=>repo.reviewAsset(ctx,{person_id:person.id,record_id:paid.service.id,asset_id})},storageFactory:()=>({getBuffer:async objectKey=>{await withdraw(newConsent);return bytes.get(objectKey);}})});
   await assert.rejects(guarded.download(reviewer.ctx,newFile.id),{code:'ARTIST_CONSENT_REQUIRED'});
   assert.equal(ok(await call('GET','/people/'+person.id+'/services/'+paid.service.id)).current_status,'DELIVERED');
   ok(await call('GET','/assets/'+newFile.id)); // Subject still owns the historical file; no false physical-deletion claim.
  });
 });
 await t.test('versioned updates reject stale changes and audit failure rolls back both data and request key',async()=>{
  const stale=await call('POST','/people/'+person.id+'/services/'+hosted.service.id+'/reminder',artist,{enabled:true},artist.personal_party_id,headers({object_version:1}));bad(stale,'VERSION_CONFLICT');
  const before=Number((await db.execute('SELECT COUNT(*) n FROM artist_records'))[0][0].n);
  await db.withConnection(c=>c.query("CREATE TRIGGER artist_audit_fail BEFORE INSERT ON artist_audit FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='synthetic audit failure'"));
  try{bad(await call('POST','/people/'+person.id+'/avatars',artist,{display_name:'must roll back'},artist.personal_party_id,headers()),'SERVICE_UNAVAILABLE');assert.equal(Number((await db.execute('SELECT COUNT(*) n FROM artist_records'))[0][0].n),before);}finally{await db.withConnection(c=>c.query('DROP TRIGGER artist_audit_fail'));}
 });

 await t.test('creator identity is not agency identity; verified service result is tied to the request and recovery uses same key',async()=>{
  let attempts=0,seen=[];const provider={assertReady:async()=>{},readiness:async()=>({current_status:'SERVICE_READY',reason_code:null}),verify:async input=>{attempts++;seen.push(input.request_key);if(attempts===1)throw Object.assign(Error('synthetic lost response'),{code:'PROVIDER_OUTCOME_UNKNOWN',status:503});return {request_key:input.request_key,person_id:input.person_id,status:'VERIFIED',issuer:'synthetic-provider',subject_fingerprint:'a'.repeat(64),age_band:'ADULT',valid_until:until,evidence_ref:'synthetic:recover',liveness_verified:true,phone_verified:true};}};
  const app=createAccountApi({db,secret,artistIdentityProviderFactory:()=>provider}).listen(0,'127.0.0.1');await new Promise(r=>app.once('listening',r));const url='http://127.0.0.1:'+app.address().port+'/api/v1/artists/people/'+person.id+'/identity',k=key();
  try{for(const expected of [503,200]){const res=await fetch(url,{method:'POST',headers:{Authorization:'Bearer '+artist.token,'X-Acting-Party':artist.personal_party_id,'Content-Type':'application/json','Idempotency-Key':k},body:JSON.stringify({session_ref:'synthetic:verified-session'})});const value=await res.json();assert.equal(res.status,expected,JSON.stringify(value));fixtures.push({method:'POST',path:new URL(url).pathname,schema:expected===200?'ArtistRecordResponse':'ErrorResponse',value});}assert.equal(seen[0],seen[1]);}
  finally{await new Promise(r=>app.close(r));}
 });
 await t.test('concurrent duplicate avatar commands create one archive identifier',async()=>{
  const k=key(),body={display_name:'same concurrent request'};const both=await Promise.all([call('POST','/people/'+person.id+'/avatars',artist,body,artist.personal_party_id,headers(null,k)),call('POST','/people/'+person.id+'/avatars',artist,body,artist.personal_party_id,headers(null,k))]);assert.equal(ok(both[0]).id,ok(both[1]).id);assert.ok(ok(await call('GET','/people')).items.some(x=>x.id===person.id));
 });
 await t.test('only selected public preview bytes and attached reviewer evidence are downloadable',async()=>{
  async function read(url,user,party=null){const res=await fetch(base+url,{headers:{Authorization:'Bearer '+user.token,...(party?{'X-Acting-Party':party}:{})}});return {status:res.status,bytes:Buffer.from(await res.arrayBuffer()),cache:res.headers.get('cache-control')};}
  for(const [url,user,party] of [['/assets/'+material.id+'/content',artist,artist.personal_party_id],['/catalog/'+listing.id+'/assets/'+material.id+'/content',stranger,null],['/people/'+person.id+'/records/'+consent.id+'/assets/'+evidence.id+'/content',reviewer,null]]){const r=await read(url,user,party);assert.equal(r.status,200);assert.equal(r.bytes.toString(),'synthetic material only');assert.equal(r.cache,'no-store');}
  assert.equal((await read('/catalog/'+listing.id+'/assets/'+evidence.id+'/content',stranger)).status,404);
  assert.equal((await read('/people/'+person.id+'/records/'+consent.id+'/assets/'+evidence.id+'/content',stranger)).status,403);
 });
 await t.test('ranking listen reads authorized audio bytes before counting and deduplicates',async()=>{
 const audio=ok(await call('POST','/people/'+person.id+'/assets?purpose=AVATAR_MATERIAL&media_type=audio/wav',artist,Buffer.from('synthetic audio fixture bytes'),artist.personal_party_id,{...headers(),'Content-Type':'application/octet-stream'}));
 let audioListing=ok(await call('POST','/people/'+person.id+'/listings',artist,{avatar_id:avatar.id,listing:{display_name:'synthetic audio preview',city:'test-city',introduction:'synthetic',tags:['test'],consent_id:consent.id,look_version_id:look.id,voice_version_id:null,audition_public:false,preview_asset_ids:[audio.id]}},artist.personal_party_id,headers()));audioListing=ok(await review(audioListing));
 const engagement=require('../src/modules/engagement/repository').createEngagementRepository(db,{resolvePrincipal}),profile=await engagement.rankingProfile(artist.ctx,{party_id:artist.personal_party_id,person_id:person.id,city:'test-city',district:'test-district',category:'test-category',opt_in:true,operation_key:key()}),url=base.replace('/artists','/engagement')+'/profiles/'+profile.id+'/listen/'+audioListing.id+'/';
 for(let n=0;n<2;n++){const r=await fetch(url+audio.id+'?device_id='+stranger.account_id,{headers:{Authorization:'Bearer '+stranger.token,'Idempotency-Key':key()}});assert.equal(r.status,200);assert.equal(r.headers.get('content-type').split(';')[0],'audio/wav');assert.equal(await r.text(),'synthetic audio fixture bytes');}
 assert.equal(Number((await db.execute("SELECT COUNT(*) n FROM engagement_records WHERE kind='INTERACTION' AND parent_id=?",[profile.id]))[0][0].n),1);
 const denied=await fetch(url+evidence.id+'?device_id='+stranger.account_id,{headers:{Authorization:'Bearer '+stranger.token,'Idempotency-Key':key()}});assert.equal(denied.status,404);assert.equal(Number((await db.execute("SELECT COUNT(*) n FROM engagement_records WHERE kind='INTERACTION' AND parent_id=?",[profile.id]))[0][0].n),1);
 // Isolated restrictions represent already-reviewed privacy execution; this is a read-boundary test.
 const requestId=key(),empty=JSON.stringify({});
 await db.execute('INSERT INTO privacy_requests(id,account_id,request_json,request_sha256,response_due_on) VALUES (?,?,?,?,?)',[requestId,artist.account_id,empty,digest({}),'2099-01-01']);
 const original=(await db.execute("SELECT id,data_sha256 FROM engagement_records WHERE kind='INTERACTION' AND parent_id=?",[profile.id]))[0][0];
 const replayKey=key(),listen=()=>fetch(url+audio.id+'?device_id='+stranger.account_id,{headers:{Authorization:'Bearer '+stranger.token,'Idempotency-Key':replayKey}});
 for(const [kind,target] of [['ASSET',audio.id],['ARTIST_LISTING',audioListing.id]]){
  const executionId=key();await db.execute("INSERT INTO privacy_executions(id,request_id,action_code,target_id,proposed_by,current_status,payload_json,payload_sha256) VALUES (?,?,?,?,?,'EXECUTED',?,?)",[executionId,requestId,'RESTRICT_CONTENT',target,artist.account_id,empty,digest({})]);
  const restriction=key();await db.execute('INSERT INTO content_restrictions(id,target_kind,target_id,execution_id) VALUES (?,?,?,?)',[restriction,kind,target,executionId]);
  for(let n=0;n<2;n++){const blocked=await listen(),value=await blocked.json();assert.equal(blocked.status,409,JSON.stringify(value));assert.equal(value.error.code,'CONTENT_RESTRICTED');fixtures.push({method:'GET',path:new URL(url+audio.id).pathname,schema:'ErrorResponse',value});}
  const kept=(await db.execute("SELECT id,data_sha256 FROM engagement_records WHERE kind='INTERACTION' AND parent_id=?",[profile.id]))[0];assert.deepEqual(kept,[original]);
  await db.execute("UPDATE content_restrictions SET current_status='RELEASED' WHERE id=?",[restriction]);
  const restored=await listen();assert.equal(restored.status,200);assert.equal(await restored.text(),'synthetic audio fixture bytes');
  assert.deepEqual((await db.execute("SELECT id,data_sha256 FROM engagement_records WHERE kind='INTERACTION' AND parent_id=?",[profile.id]))[0],[original]);
 }
 await fs.writeFile(require('node:path').resolve(__dirname,'../../../..','.local/ranking-listen-restrictions.json'),JSON.stringify({synthetic_only:true,profile_id:profile.id,listing_id:audioListing.id,asset_id:audio.id,interaction_id:original.id,asset_and_listing_restrictions:true,duplicate_denied:true,release_restores_bytes:true,original_interaction_unchanged:true,limits:'Actual HTTP with synthetic audio and isolated restriction rows; no frontend or real moderation signoff.'},null,2));

 });
 await t.test('renewal reminder can be cancelled; unpaid service cancellation requires cancelling its real order',async()=>{
  let h=ok(await call('POST','/people/'+person.id+'/services/'+hosted.service.id+'/reminder',artist,{enabled:true},artist.personal_party_id,headers(hosted.service)));h=ok(await call('POST','/people/'+person.id+'/services/'+h.id+'/reminder',artist,{enabled:false},artist.personal_party_id,headers(h)));assert.equal(h.data.renewal_reminder,false);assert.equal(h.data.auto_debit_enabled,false);
  const pending=await serviceOrder('AVATAR_HOSTING',{pay:false});bad(await call('POST','/people/'+person.id+'/services/'+pending.service.id+'/cancel',artist,{reason:'changed mind'},artist.personal_party_id,headers(pending.service)),'ARTIST_ORDER_CANCEL_OR_REFUND_REQUIRED');
  await trade.cancel(artist.ctx,{record_id:pending.order.id,party_id:artist.personal_party_id,expected_version:pending.order.object_version,reason:'synthetic cancel',operation_key:key()});
  assert.equal(ok(await call('POST','/people/'+person.id+'/services/'+pending.service.id+'/cancel',artist,{reason:'synthetic cancel'},artist.personal_party_id,headers(pending.service))).current_status,'CANCELLED');
 });
 await t.test('appeal records a challenge without silently reversing original decision or granting rights',async()=>{
  let next=ok(await call('POST','/people/'+person.id+'/listings',artist,{avatar_id:avatar.id,listing:{display_name:'second synthetic',city:'test',introduction:'test',tags:['test'],consent_id:consent.id,look_version_id:look.id,voice_version_id:null,audition_public:false,preview_asset_ids:[material.id]}},artist.personal_party_id,headers()));
  next=ok(await call('POST','/people/'+person.id+'/records/'+next.id+'/reviews',reviewer,{decision:'REJECT',reason:'synthetic rejection'},null,headers(next)));
  const appeal=ok(await call('POST','/people/'+person.id+'/records/'+next.id+'/appeals',artist,{reason:'synthetic appeal',evidence_asset_ids:[evidence.id]},artist.personal_party_id,headers()));assert.equal(appeal.data.target_id,next.id);assert.equal(ok(await call('GET','/people/'+person.id+'/records/'+next.id)).current_status,'REJECTED');
 });
 await t.test('agency cannot claim person and only artist can authorize finite actions',async()=>{await db.execute("INSERT INTO party_capabilities(party_id,code,current_status) VALUES (?,'MCN','ACTIVE')",[org.party_id]);relation=key();const data={valid_from:from,valid_until:until,accepted_by:artist.account_id};await db.execute("INSERT INTO gig_records(id,kind,owner_party_id,counterparty_id,created_by,current_status,data_json,data_sha256) VALUES (?,'RELATION',?,?,?,'ACTIVE',?,?)",[relation,org.party_id,artist.personal_party_id,agency.account_id,JSON.stringify(data),digest(data)]);const body={organization_party_id:org.party_id,relation_id:relation,actions:['READ_PROFILE','MANAGE_AVATARS','MANAGE_MATERIALS'],valid_from:from,valid_until:until,evidence_asset_ids:[evidence.id],terms:'synthetic scoped delegation'};bad(await call('POST','/people/'+person.id+'/delegations',agency,{delegation:body},org.party_id,headers()),'ARTIST_DELEGATION_REQUIRED');delegation=ok(await call('POST','/people/'+person.id+'/delegations',artist,{delegation:body},artist.personal_party_id,headers()));assert.equal(ok(await call('GET','/people/'+person.id,agency,undefined,org.party_id)).person.owner_party_id,artist.personal_party_id);bad(await call('POST','/people/'+person.id+'/delegations',artist,{delegation:body},artist.personal_party_id,headers()),'ARTIST_PRIMARY_AGENCY_EXISTS');bad(await call('GET','/assets/'+evidence.id,agency,undefined,org.party_id),'ARTIST_PERSONAL_CONFIRMATION_REQUIRED');});
 await t.test('agency upload stays artist-owned; withdrawal denies new and replayed agency operations',async()=>{await db.withTransaction(tx=>require('../src/modules/artists/context').verifiedAdultActor(tx,{id:agency.account_id}));const uploaded=ok(await upload('AVATAR_MATERIAL',agency,org.party_id));assert.equal(uploaded.owner_party_id,artist.personal_party_id);const op=key(),body={display_name:'agency managed avatar'};ok(await call('POST','/people/'+person.id+'/avatars',agency,body,org.party_id,headers(null,op)));delegation=ok(await call('POST','/people/'+person.id+'/records/'+delegation.id+'/withdrawals',artist,{reason:'end delegation'},artist.personal_party_id,headers(delegation)));bad(await call('GET','/assets/'+uploaded.id,agency,undefined,org.party_id),'ARTIST_DELEGATION_REQUIRED');bad(await call('POST','/people/'+person.id+'/avatars',agency,body,org.party_id,headers(null,op)),'ARTIST_DELEGATION_REQUIRED');ok(await call('GET','/assets/'+uploaded.id));});

 await t.test('expired hosting removes new listing eligibility but retains delivered archive and owned files',async()=>{
  const row=(await db.execute('SELECT data_json FROM artist_records WHERE id=?',[hosted.service.id]))[0][0];const original=typeof row.data_json==='string'?JSON.parse(row.data_json):row.data_json;const expired={...original,hosting_period:{valid_from:'2020-01-01T00:00:00.000Z',valid_until:'2020-02-01T00:00:00.000Z'}};
  await db.execute('UPDATE artist_records SET data_json=?,data_sha256=? WHERE id=?',[JSON.stringify(expired),digest(expired),hosted.service.id]);
  assert.equal(ok(await call('GET','/catalog',stranger,undefined,null)).items.length,0);ok(await call('GET','/assets/'+material.id));assert.equal(ok(await call('GET','/people/'+person.id)).avatars.find(x=>x.id===avatar.id).data.archive_status,'DELIVERED');
  await db.execute('UPDATE artist_records SET data_json=?,data_sha256=? WHERE id=?',[JSON.stringify(original),digest(original),hosted.service.id]);
 });
 await t.test('withdrawing public consent hides directory immediately but keeps historical records and files',async()=>{consent=ok(await call('POST','/people/'+person.id+'/records/'+consent.id+'/withdrawals',artist,{reason:'withdraw new use'},artist.personal_party_id,headers(consent)));assert.equal(ok(await call('GET','/catalog',stranger,undefined,null)).items.length,0);assert.notEqual((await call('GET','/catalog/'+listing.id+'/media',stranger,undefined,null)).status,200);await assert.rejects(db.withTransaction(tx=>require('../src/modules/artists/eligibility').checkAvatarUse(tx,{avatar_id:avatar.id,purpose:'PRIVATE_ARCHIVE',grantee_party_id:artist.personal_party_id})),{code:'ARTIST_CONSENT_REQUIRED'});ok(await call('GET','/assets/'+material.id));assert.equal(ok(await call('GET','/people/'+person.id+'/records/'+look.id)).current_status,'RECORDED');});

 await t.test('registered artist cannot bypass new identity/material rules through old supply entry',async()=>{
  const old=require('../src/modules/works/repository').createSupplyRepository(db,{resolvePrincipal});await assert.rejects(old.createAvatar(artist.ctx,{party_id:artist.personal_party_id,display_name:'bypass',material_asset_ids:[material.id],operation_key:key()}),{code:'USE_ARTIST_AVATAR_FLOW'});
  await assert.rejects(old.reserveAsset(minor.ctx,{party_id:minor.personal_party_id,purpose:'AVATAR_MATERIAL',media_type:'text/plain',body:Buffer.from('not allowed'),operation_key:key()}),{code:'USE_ARTIST_MATERIAL_FLOW'});
  await assert.rejects(db.withTransaction(tx=>require('../src/modules/artists/eligibility').checkAvatarUse(tx,{avatar_id:key(),purpose:'NEW_GENERATION',grantee_party_id:artist.personal_party_id,requireLink:true})),{code:'ARTIST_VERIFIED_LINK_REQUIRED'});
 });
 await t.test('stored content tampering is rejected, not silently returned',async()=>{await db.execute("UPDATE artist_records SET data_sha256=? WHERE id=?",['0'.repeat(64),look.id]);bad(await call('GET','/people/'+person.id+'/records/'+look.id),'SERVICE_UNAVAILABLE');});
 const out=process.env.JX_ARTIST_HTTP_FIXTURES||path.resolve(__dirname,'../../../..','.local/artists-http-fixtures.json');if(out){await fs.mkdir(path.dirname(out),{recursive:true});await fs.writeFile(out,JSON.stringify({synthetic_only:true,cases:fixtures},null,2));}

 assert.ok(await priorHistory.upgrade()>0);
 beforeCutover=false;
 const stopped=await call('POST','/../trade/quotes',previousService.user,previousService.body,previousService.party,headers());
 assert.equal(stopped.status,409);assert.equal(stopped.error.code,'SELF_SALE_NOT_APPROVED');
 }finally{if(server)await new Promise(r=>server.close(r));if(db)await db.close();await control.query('DROP DATABASE IF EXISTS '+mysql.escapeId(name));await control.end();}
});
