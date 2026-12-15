'use strict';
// Independent same-order agency history check. Only identity/payment receipts and operator/config grants are synthetic.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {randomUUID:key,randomBytes}=require('node:crypto'),mysql=require('mysql2/promise');
const {openDatabase}=require('../src/infrastructure/database'),{migrate}=require('../src/infrastructure/database/migrator');
const {seed}=require('./support/customization-delivery.cjs'),{createAccountApi}=require('../src/http/account-api');
const {createRuleContent,digest}=require('../src/modules/governance/content');
test('same commercial order: agency switch, scoped employee, withdrawal and historic refund',{skip:!process.env.JX_MYSQL_TEST_ENV_FILE},async t=>{
 const env=JSON.parse(await fs.readFile(process.env.JX_MYSQL_TEST_ENV_FILE,'utf8'));assert.equal(env.NODE_ENV,'test');assert.equal(env.MYSQL_HOST,'127.0.0.1');assert.equal(env.MYSQL_DATABASE,'jx_dev');
 const name=`jx_test_${process.pid}_${randomBytes(6).toString('hex')}`,control=await mysql.createConnection({host:env.MYSQL_HOST,port:Number(env.MYSQL_PORT),user:env.MYSQL_USER,password:env.MYSQL_PASSWORD,database:env.MYSQL_DATABASE});let db,server;
 const evidence={database:name,checks:[],http:[],web:[],records:{},cleanup:{}};let browser,web;
 try{
 await control.query('CREATE DATABASE '+mysql.escapeId(name)+' CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin');db=await openDatabase({...env,MYSQL_DATABASE:name});const priorHistory=await require('./helpers/v3-history.cjs').beginHistory(db,env);t.after(()=>priorHistory.stopApis());
 const S=await seed(db,{priorHistory}),{artist:seller,buyer,producer:mcn,reviewer}=S.people,other=await S.registerActor('new agency owner'),employee=await S.registerActor('employee one'),employee2=await S.registerActor('employee two');
 const org2=await S.parties.createOrganization(other.ctx,{display_name:'Synthetic replacement agency',operation_key:key()});other.acting_party_id=org2.party_id;
 for(const p of [mcn,other])await db.execute("INSERT INTO party_capabilities(party_id,code,current_status) VALUES (?,'MCN','ACTIVE')",[p.acting_party_id]);
 for(const p of [employee,employee2]){const invitation=await S.parties.inviteMember(mcn.ctx,{party_id:mcn.acting_party_id,invitee_account_id:p.account_id,expires_at:'2099-01-01T00:00:00.000Z',operation_key:key()});await S.parties.respondInvitation(p.ctx,{party_id:mcn.acting_party_id,invitation_id:invitation.invitation_id,expected_version:1,decision:'ACCEPT',operation_key:key()});p.acting_party_id=mcn.acting_party_id;}
 for(const p of [reviewer,mcn])await S.grant(p,'GIG_REVIEW');
 const cast=await S.actorCast(seller),person=cast.person,avatar=cast.avatar,proof=await S.upload(seller,'RIGHTS_EVIDENCE'),ce=await S.upload(seller,'CONSENT_EVIDENCE'),bp=await S.upload(buyer,'RIGHTS_EVIDENCE'),mp=await S.upload(mcn,'RIGHTS_EVIDENCE'),op=await S.upload(other,'RIGHTS_EVIDENCE');

 // Public artist is a prerequisite obtained through real records and independent review, not SQL approval.
 for(const action of ['ARTIST_REVIEW_CONTENT','ARTIST_REVIEW_HALO'])await S.grant(reviewer,action);
 const ar=cast.repo,pi={party_id:seller.personal_party_id,person_id:person.id};
 const artistReview=r=>ar.review(reviewer.ctx,{person_id:person.id,record_id:r.id,expected_version:r.object_version,decision:'APPROVE',reason:'Synthetic independent public review',operation_key:key()});
 const publicConsent=await artistReview(await ar.declareConsent(seller.ctx,{...pi,avatar_id:avatar.id,consent:{features:['FACE'],purposes:['PUBLIC_DISPLAY'],grantee_party_id:seller.personal_party_id,territories:['WORLDWIDE'],valid_from:'2020-01-01T00:00:00.000Z',valid_until:'2099-01-01T00:00:00.000Z',terms:'Synthetic explicit public listing permission',evidence_asset_ids:[ce.id]},operation_key:key()}));
 await artistReview(await ar.requestHalo(seller.ctx,{...pi,level:1,ownership_promise:true,evidence_asset_ids:[ce.id],service_id:null,operation_key:key()}));
 await require('../src/modules/artists/services').createArtistServices(db,{resolvePrincipal:S.resolvePrincipal,contractPolicy:'CONTRACT_20261029',merchantPartyId:S.org.party_id}).requestFree(seller.ctx,{...pi,avatar_id:avatar.id,kind:'AVATAR_HOSTING',rule_version:'CONTRACT_20261029',operation_key:key()});
 const listing=await artistReview(await ar.submitListing(seller.ctx,{...pi,avatar_id:avatar.id,listing:{display_name:'合成公开艺人',city:'合成城市',introduction:'Only synthetic independent test',tags:['test'],consent_id:publicConsent.id,look_version_id:cast.look.id,voice_version_id:null,audition_public:false,preview_asset_ids:cast.look.data.material_asset_ids},operation_key:key()}));
 let consent=await S.supply.createConsent(seller.ctx,{consent:{avatar_id:avatar.id,subject_party_id:seller.personal_party_id,features:['FACE'],purposes:['COMMERCIAL'],territories:['CN'],valid_from:'2020-01-01T00:00:00.000Z',valid_until:'2099-01-01T00:00:00.000Z',terms:'Synthetic commercial permission',evidence_asset_ids:[ce.id]},operation_key:key()});consent=await S.supply.reviewConsent(reviewer.ctx,{record_id:consent.id,expected_version:consent.object_version,decision:'APPROVED',reason:'Synthetic independent review',operation_key:key()});
 const ruleId=key(),content=createRuleContent({id:ruleId,rule_key:'independent.agency',version:'1',terms:{marketplace_finance:{model:'V5_TWO_LAYER',product_type:'COMMERCIAL',fee_base:'NET_PAID',platform_party_id:S.people.outsider.personal_party_id,platform_bps:2200,referral_bps:1000,rounding:'HALF_UP_PLATFORM_REMAINDER'}}});
 await db.execute('INSERT INTO governance_rules(id,rule_key,version_label,content_json,effective_at,created_by,current_status) VALUES (?,?,?,?,?,?,?)',[ruleId,content.rule_key,'1',JSON.stringify(content),'2020-01-01 00:00:00',mcn.account_id,'EFFECTIVE']);
 let duringRead=null;
 const storageFactory=()=>({...S.storageFactory(),async getBuffer(k){const bytes=await S.storageFactory().getBuffer(k);if(duringRead){const fn=duringRead;duringRead=null;await fn();}return bytes;}});
 // Retired issuance is allowed only in this predecessor database.
  const legacyServer=await priorHistory.openApi({secret:S.secret,supplyStorageFactory:storageFactory,supplyEnv:{MARKETPLACE_CONTRACT_POLICY:'CONTRACT_20261029'}});
  const oldOrigin='http://127.0.0.1:'+legacyServer.address().port;
  const historicalRoute=path=>/^\/(?:trade|engagement\/referrals|finance|gigs\/commissions)(?:\/|$)/.test(path);
  server=createAccountApi({db,secret:S.secret,supplyStorageFactory:storageFactory,supplyEnv:{MARKETPLACE_CONTRACT_POLICY:'CONTRACT_20261029'}}).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const host='http://127.0.0.1:'+server.address().port;
 async function call(method,url,u,body,version=null,party=u?.acting_party_id,operationKey=key()){const response=await fetch((historicalRoute(url)?oldOrigin:host)+'/api/v1'+url,{method,headers:{...(u?{Authorization:'Bearer '+u.token}:{}),...(party?{'X-Acting-Party':party}:{}),...(method==='POST'?{'Content-Type':'application/json','Idempotency-Key':operationKey}:{}),...(version?{'If-Match':'"'+version+'"'}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});const json=await response.json();if(url.includes('options')){evidence.option_responses||=[];evidence.option_responses.push({method,path:url,status:response.status,response:json});}evidence.http.push({method,path:url,status:response.status,account_id:u?.account_id,party_id:party||null,record_id:json.data?.id||null,error:json.error?.code||null});return {status:response.status,...json};}
 const ok=r=>{assert.equal(r.status,200,JSON.stringify(r));return r.data;};
 async function ensureWeb(){
  if(!browser){const wr=require('node:module').createRequire(path.resolve(__dirname,'../../frontend_ops_workspace/package.json')),{preview}=await import(require('node:url').pathToFileURL(wr.resolve('vite')));web=await preview({root:path.resolve(__dirname,'../../frontend_ops_workspace'),configFile:false,build:{outDir:path.resolve(process.env.JX_INDEPENDENT_WEB)},preview:{host:'127.0.0.1',port:5189,strictPort:true,proxy:{'/api':{target:host}}}});browser=await wr('playwright-core').chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});}
 }
 async function pageCommand(u,route,action,label,endpoint,fields){
  if(!process.env.JX_INDEPENDENT_FULL_UI)return null;await ensureWeb();await fs.mkdir(process.env.JX_INDEPENDENT_EVIDENCE_DIR,{recursive:true});const context=await browser.newContext({viewport:{width:1440,height:1200},locale:'zh-CN'}),requests=[];let page,result=null,failure=null;
  try{await context.addInitScript(({token,party})=>{sessionStorage.setItem('ops.session.token',token);sessionStorage.setItem('ops.session.selected',party)},{token:u.token,party:u.acting_party_id});page=await context.newPage();page.setDefaultTimeout(6000);page.on('response',r=>{if(r.url().includes('/api/'))requests.push({method:r.request().method(),path:new URL(r.url()).pathname,status:r.status()});});await page.goto('http://127.0.0.1:5189'+route);await page.waitForLoadState('networkidle');await page.locator('.business-actions').getByRole('button',{name:label,exact:true}).click();
   for(const f of fields){const selector='#'+action+'-'+f.key,field=page.locator(selector);if(f.reference){await page.locator(selector+'-field').getByRole('button',{name:/读取可选/}).click();await page.waitForLoadState('networkidle');await page.waitForTimeout(250);const values=await field.locator('option').evaluateAll(es=>es.map(e=>({value:e.value,label:e.textContent})));if(!values.some(x=>x.value===f.value))throw Error('PAGE_REFERENCE_MISSING '+f.key+' '+JSON.stringify(values));await field.selectOption(f.value);}else if(f.choices){for(const choice of f.choices)await page.locator(selector+'-field').getByLabel(choice,{exact:true}).check();}else if(f.ids){await page.locator(selector+'-field').getByRole('button',{name:/读取可选/}).click();await page.waitForLoadState('networkidle');for(const id of f.ids)await page.locator(selector+'-field').locator('label').filter({hasText:id}).locator('input').check();}else if(typeof f.value==='boolean')await field.setChecked(f.value);else if(await field.evaluate(e=>e.tagName)==='SELECT')await field.selectOption(f.value);else await field.fill(f.value);}
   await page.getByLabel('已阅读当前记录与本次约定，明确提交上述办理事项。',{exact:true}).check();const button=page.getByTestId('business-'+action);if(await button.isDisabled())throw Error('PAGE_SUBMIT_DISABLED');const waiting=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith(endpoint));await button.click();const response=await waiting,json=await response.json();assert.equal(response.status(),200,JSON.stringify(json));result=json.data;await page.waitForLoadState('networkidle');
  }catch(e){failure=e.message;if(page&&failure.includes('PAGE_REFERENCE_MISSING'))evidence.web.push({label:'reference-diagnostics-'+action,data:await page.evaluate(async()=>{const token=sessionStorage.getItem('ops.session.token'),party=sessionStorage.getItem('ops.session.selected');const paths=['/artists/people','/trade/records?kind=QUOTE'];const out=[];for(const url of paths){const r=await fetch('/api/v1'+url,{headers:{Authorization:'Bearer '+token,'X-Acting-Party':party}});out.push({url,status:r.status,body:await r.json()});}return out;})});}finally{if(page){await fs.writeFile(path.join(process.env.JX_INDEPENDENT_EVIDENCE_DIR,'ui-'+action+'.txt'),await page.locator('body').innerText());await page.screenshot({path:path.join(process.env.JX_INDEPENDENT_EVIDENCE_DIR,'ui-'+action+'.png'),fullPage:true});}evidence.web.push({label:'actual-operation-'+action,route,requests,result:failure?'BLOCKED':'PASS',failure,actual_page_submission:!!result,record_id:result?.id||null,fallback_http_after_failure:!!failure});await context.close();}return result;
 }
 async function agencyPage(u,route,label,accept=false){if(!process.env.JX_INDEPENDENT_FULL_UI)return null;await ensureWeb();const context=await browser.newContext({viewport:{width:1440,height:1200},locale:'zh-CN'});try{await context.addInitScript(({token,party})=>{sessionStorage.setItem('ops.session.token',token);sessionStorage.setItem('ops.session.selected',party)},{token:u.token,party:u.acting_party_id});const p=await context.newPage();p.setDefaultTimeout(8000);await p.goto('http://127.0.0.1:5189'+route);await p.waitForLoadState('networkidle');let result=null;if(label==='agency-first-invitation-form'){
   await p.getByTestId('gigs-artist').selectOption(listing.id);await p.getByTestId('gigs-relation-from').fill('2020-01-01T00:00');await p.getByTestId('gigs-relation-until').fill('2099-01-01T00:00');await p.getByTestId('gigs-exclusive').selectOption('true');await p.getByTestId('gigs-relation-terms').fill('Synthetic explicit agency invitation by actual page');
   await p.getByLabel('选择直接合作证明文件',{exact:true}).setInputFiles({name:'synthetic-agency.txt',mimeType:'text/plain',buffer:Buffer.from('Synthetic agency invitation evidence')});const uploaded=p.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/supply/assets'));await p.getByRole('button',{name:'上传私有材料',exact:true}).click();assert.equal((await uploaded).status(),200);await p.waitForLoadState('networkidle');const saved=p.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/gigs/relations'));await p.getByTestId('gigs-submit').click();const response=await saved;assert.equal(response.status(),200,await response.text());result=(await response.json()).data;
  }else if(label==='artist-delegation-form'){
   await p.getByTestId('agency-load-options').click();await p.getByTestId('agency-relation').selectOption(relation.id);await p.getByTestId('agency-evidence-'+ce.id).check();await p.getByTestId('artists-field-valid_from').fill('2020-01-01T00:00');await p.getByTestId('artists-field-valid_until').fill('2099-01-01T00:00');await p.getByTestId('artists-field-terms').fill('Synthetic personal explicit separate delegation');await p.locator('input[value=READ_PROFILE]').check();await p.locator('input[value=SUBMIT_COOPERATION]').check();await p.getByTestId('artists-form-confirm').check();const saved=p.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/delegations'));await p.getByTestId('artists-form-submit').click();const response=await saved;assert.equal(response.status(),200,await response.text());result=(await response.json()).data;
  }else if(accept){await p.getByTestId('gigs-relation-decision').selectOption('ACCEPT');await p.getByTestId('gigs-relation-reason').fill('本人经页面确认本次合成机构合作');const waiting=p.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/decision'));await p.getByTestId('gigs-relation-submit').click();const r=await waiting;assert.equal(r.status(),200);result=(await r.json()).data;await p.waitForLoadState('networkidle');}await fs.writeFile(path.join(process.env.JX_INDEPENDENT_EVIDENCE_DIR,label+'.txt'),await p.locator('body').innerText());await p.screenshot({path:path.join(process.env.JX_INDEPENDENT_EVIDENCE_DIR,label+'.png'),fullPage:true});evidence.web.push({label,route,result:result?'PASS':'INSPECTED',actual_page_submission:!!result,record_id:result?.id,fields:await p.locator('input,select,textarea').evaluateAll(es=>es.map(e=>({tag:e.tagName,type:e.type,testid:e.getAttribute('data-testid'),value:e.value,readonly:e.readOnly})))});return result;}finally{await context.close();}}
 async function webCheck(u,route,label,{send=false,expectedStatus=200}={}){
  if(!process.env.JX_INDEPENDENT_WEB)return;await ensureWeb();
  const context=await browser.newContext({viewport:{width:1440,height:1050},locale:'zh-CN'});try{
   await context.addInitScript(({token,party})=>{sessionStorage.setItem('ops.session.token',token);sessionStorage.setItem('ops.session.selected',party)},{token:u.token,party:u.acting_party_id});const page=await context.newPage();page.setDefaultTimeout(12000);
   const requests=[];page.on('response',r=>{if(r.url().includes('/api/'))requests.push({method:r.request().method(),path:new URL(r.url()).pathname,status:r.status()});});
   await page.goto('http://127.0.0.1:5189'+route);await page.waitForLoadState('networkidle');
   const endpoint=route.startsWith('/engagement')?'/engagement/mcn/dashboard':'/gigs/orders/'+order.id+'/conversation/messages';assert.ok(requests.some(r=>r.path.endsWith(endpoint)&&r.status===expectedStatus),JSON.stringify(requests));
   if(send){await page.locator('.business-actions').getByRole('button',{name:'发送本商单消息',exact:true}).click();const form=page.locator('.business-form');await form.getByLabel(/消息类别/).selectOption('TEXT');await form.getByLabel(/本单消息/).fill('独立网页办理：确认原商单交付沟通');await form.getByLabel('已阅读当前记录与本次约定，明确提交上述办理事项。',{exact:true}).check();const waiting=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith(endpoint));await form.getByRole('button',{name:'发送本商单消息',exact:true}).click();const response=await waiting;assert.equal(response.status(),200,await response.text());await page.waitForLoadState('networkidle');}
   const body=await page.locator('body').innerText();await fs.writeFile(path.join(process.env.JX_INDEPENDENT_EVIDENCE_DIR,label+'.txt'),body);await page.screenshot({path:path.join(process.env.JX_INDEPENDENT_EVIDENCE_DIR,label+'.png'),fullPage:true});evidence.web.push({label,route,requests,result:'PASS',actual_page_submission:send});
  }finally{await context.close();}
 }
 const check=async(name,fn)=>t.test(name,async()=>{await fn();evidence.checks.push({name,result:'PASS'});});
 const review=async(r,type='gigs')=>ok(await call('POST','/'+type+'/records/'+r.id+'/reviews',reviewer,type==='gigs'?{decision:'APPROVED',reason:'Independent synthetic review',checks:r.kind==='RULE'?null:{identity_verified:true,authority_verified:true,materials_reviewed:true,content_reviewed:true,marking_reviewed:true}}:{decision:'APPROVED',reason:'Independent synthetic review'},r.object_version,null));
 const relationBody=(asset,bps=2000)=>({artist_party_id:seller.personal_party_id,scope:'COMMERCIAL',valid_from:'2020-01-01T00:00:00.000Z',valid_until:'2099-01-01T00:00:00.000Z',exclusive:true,terms:'Synthetic direct agency agreement',commission:{platform_bps:2200,mcn_bps:0},v5_terms:{version:'V5',supply_share_bps:bps},evidence_asset_ids:[asset.id]});
 const config={provider:'ALIPAY',environment:'PRODUCTION',app_id:'synthetic.app',merchant_id:'synthetic.merchant',merchant_party_id:seller.personal_party_id,config_revision:'independent-agency'};
 let relation,delegation,grant,grant2,order,payment,commission,originalHash,newRelation,notice,submission,supportCase;
 await check('approved notice to artist submission and interested recipient creates one support case',async()=>{
  // Verified adult buyer and publishing eligibility are synthetic prerequisites, not a real deposit.
  await S.actorCast(buyer);for(const p of [mcn,reviewer])for(const action of ['NOTICE_REVIEW','NOTICE_SUPPORT','FINANCE_REVIEW'])await S.grant(p,action);
  const nrReview=async(r,checks)=>ok(await call('POST','/notices/records/'+r.id+'/reviews',reviewer,{decision:'APPROVE',reason:'Independent synthetic review',checks},r.object_version,null));
  let nr=ok(await call('POST','/notices/rules',mcn,{rule:{version:'synthetic-independent1',topup_threshold_minor:30000,membership_days:365,growth_thresholds:[10000,50000,200000,500000,1000000],minimum_levels:{DRAMA:1,PERFORMANCE:1,COMMERCIAL:1,EVENT:3,RECRUITMENT:1,OFFICIAL:null},submission_days:30,terms:'Synthetic eligibility only; no actual funds'}},null,null));nr=await nrReview(nr,{business_rule_verified:true});
  const receipt=await S.upload(buyer,'REVIEW_EVIDENCE');let fact=ok(await call('POST','/notices/facts',mcn,{party_id:buyer.personal_party_id,kind:'TOPUP',amount:30000,occurred_at:new Date().toISOString(),source_ref:'synthetic:'+key(),evidence_asset_id:receipt.id},null,null));await nrReview(fact,{source_verified:true,amount_verified:true,party_verified:true,licensed_custody_verified:true});
  notice=await pageCommand(buyer,'/notices/announcements','announcement','填写并提交通告','/notices/announcements',[{key:'rule_id',value:nr.id,reference:true},{key:'notice-type',value:'RECRUITMENT'},{key:'notice-title',value:'Synthetic commercial performer recruitment'},{key:'notice-description',value:'Independent same-record notice to commercial test'},{key:'notice-city',value:'synthetic-city'},{key:'notice-valid_from',value:'2020-01-01T08:00'},{key:'notice-valid_until',value:'2099-01-01T08:00'},{key:'notice-details-roles',value:'lead'},{key:'notice-details-requirements',value:'adult'},{key:'notice-accept_submissions',value:true}])||ok(await call('POST','/notices/announcements',buyer,{rule_id:nr.id,notice:{type:'RECRUITMENT',title:'Synthetic commercial performer recruitment',description:'Independent same-record notice to commercial test',city:'synthetic-city',valid_from:'2020-01-01T00:00:00.000Z',valid_until:'2099-01-01T00:00:00.000Z',details:{roles:'lead',requirements:'adult'},project_id:null,accept_submissions:true}}));
  const reviewChecks={content_reviewed:true,materials_reviewed:true,no_private_contact:true};notice=await nrReview(notice,reviewChecks);
  let ac=ok(await call('POST','/artists/people/'+person.id+'/consents',seller,{avatar_id:avatar.id,consent:{features:['FACE'],purposes:['COOPERATION_SUBMISSION'],grantee_party_id:buyer.personal_party_id,territories:['WORLDWIDE'],valid_from:'2020-01-01T00:00:00.000Z',valid_until:'2099-01-01T00:00:00.000Z',terms:'Synthetic scoped recipient submission',evidence_asset_ids:[ce.id]}}));ac=ok(await call('POST','/artists/people/'+person.id+'/records/'+ac.id+'/reviews',reviewer,{decision:'APPROVE',reason:'Synthetic separate submission consent'},ac.object_version,null));
  submission=await pageCommand(seller,'/notices/catalog/'+notice.id,'submission','投递具体人物的意向','/notices/submissions',[{key:'rule_id',value:nr.id,reference:true},{key:'submission-kind',value:'PROFILE'},{key:'submission-notice_id',value:notice.id,reference:true},{key:'submission-person_id',value:person.id,reference:true},{key:'submission-consent_id',value:ac.id,reference:true},{key:'submission-purpose',value:'cooperation'},{key:'submission-content',value:'Synthetic performer application'}])||ok(await call('POST','/notices/submissions',seller,{rule_id:nr.id,submission:{kind:'PROFILE',target_party_id:buyer.personal_party_id,notice_id:notice.id,person_id:person.id,avatar_id:avatar.id,consent_id:ac.id,purpose:'cooperation',content:'Synthetic performer application',role:null,material_asset_ids:[]}}));
  assert.equal((await call('GET','/notices/records/'+submission.id,buyer)).status,404);submission=await nrReview(submission,reviewChecks);
  submission=await pageCommand(buyer,'/notices/submissions/'+submission.id,'decision','接收方回复本次意向','/notices/submissions/'+submission.id+'/decision',[{key:'decision',value:'INTERESTED'}])||ok(await call('POST','/notices/submissions/'+submission.id+'/decision',buyer,{decision:'INTERESTED'},submission.object_version));supportCase=ok(await call('GET','/notices/records/'+submission.data.case_id,buyer));assert.equal(supportCase.order_id,null);assert.equal(supportCase.chat_enabled,true);
  Object.assign(evidence.records,{notice_id:notice.id,submission_id:submission.id,case_id:supportCase.id});
 });
 await check('scoped agency options hide private people and reject wrong identities or stale public sources',async()=>{
  const options=ok(await call('GET','/gigs/relation-options',mcn));assert.ok(options.items.some(r=>r.listing_id===listing.id&&r.artist_party_id===seller.personal_party_id));assert.ok(!options.items.some(r=>r.artist_party_id===buyer.personal_party_id));
  assert.equal((await call('GET','/gigs/relation-options',buyer)).status,409);assert.equal((await call('GET','/gigs/relation-options',employee)).status,403);
  assert.equal((await call('GET','/gigs/relation-options?limit=0',mcn)).status,400);
  assert.equal((await call('GET','/artists/people/'+person.id+'/delegation-options?kind=RELATION',mcn)).status,404);
  const ownProof=ok(await call('GET','/artists/people/'+person.id+'/delegation-options?kind=EVIDENCE',seller));assert.ok(ownProof.items.some(x=>x.id===ce.id));assert.ok(!ownProof.items.some(x=>x.id===proof.id||x.id===bp.id));
  const mismatch=await call('POST','/gigs/relations',mcn,{...relationBody(mp),artist_party_id:buyer.personal_party_id,source_listing_id:listing.id});assert.equal(mismatch.status,409);assert.equal(mismatch.error.code,'GIG_RELATION_SOURCE_MISMATCH');
 });
 await check('agency invitation requires artist consent; staff cannot silently accept',async()=>{
  const pageRelation=await agencyPage(mcn,'/gigs/relations/new','agency-first-invitation-form');
  relation=pageRelation||ok(await call('POST','/gigs/relations',mcn,relationBody(mp)));assert.equal(relation.current_status,'INVITED');assert.equal((await call('POST','/gigs/relations/'+relation.id+'/decision',mcn,{decision:'ACCEPT',reason:'self'},1)).status,409);
  relation=await agencyPage(seller,'/gigs/relations/'+relation.id,'artist-accept-relation',true)||ok(await call('POST','/gigs/relations/'+relation.id+'/decision',seller,{decision:'ACCEPT',reason:'Explicit artist agreement'},1));
  const pageDelegation=await agencyPage(seller,'/artists/people/'+person.id+'/delegations/new','artist-delegation-form');
  delegation=pageDelegation||ok(await call('POST','/artists/people/'+person.id+'/delegations',seller,{delegation:{organization_party_id:mcn.acting_party_id,relation_id:relation.id,actions:['READ_PROFILE','SUBMIT_COOPERATION'],valid_from:'2020-01-01T00:00:00.000Z',valid_until:'2099-01-01T00:00:00.000Z',evidence_asset_ids:[ce.id],terms:'Synthetic explicit person scope'}}));
 });
 const referrer=await S.registerActor('original synthetic commercial referrer');await S.actorCast(referrer);await S.actorCast(other);
 await S.grant(mcn,'ENGAGEMENT_REVIEW');await S.grant(reviewer,'ENGAGEMENT_REVIEW');
 let referralRule=ok(await call('POST','/engagement/rules',mcn,{rule:{...require('./helpers/engagement-rule.cjs'),version:'synthetic-commercial-referral',referral_contract_policy:'CONTRACT_20261029',referral_bps:{STOCK:1000,AUDITION:1000,CUSTOMIZATION:1000,COMMERCIAL:1000}}},null,null));
 referralRule=ok(await call('POST','/engagement/rules/'+referralRule.id+'/review',reviewer,{decision:'APPROVE',reason:'Independent synthetic referral terms'},referralRule.object_version,null));
 async function referralClick(u){const link=ok(await call('POST','/engagement/referrals/links',u,{target_party_id:seller.personal_party_id,category:'COMMERCIAL',rule_id:referralRule.id},null,u.personal_party_id));return ok(await call('POST','/engagement/referrals/clicks',buyer,{link_id:link.id}));}
 const referralSync=()=>call('POST','/engagement/referrals/sync',referrer,{order_id:order.id},null,referrer.personal_party_id);
 await referralClick(referrer);
 await check('first commercial quote is accepted and genuinely enters paid state through simulated receipt',async()=>{
  let rule=ok(await call('POST','/gigs/rules',mcn,{rule:{version:'independent1',categories:[{code:'TEST',allowed:true,required_proofs:['AUTHORITY']}],ranking:{window_days:7,newcomer_days:30,minimum_orders:1,order_weight:10,net_minor_weight:0,newcomer_bonus:2},terms:'Synthetic policy'}},null,null));rule=await review(rule);
  let spec=ok(await call('POST','/trade/specifications',seller,{previous_spec_id:null,title:'Synthetic commercial engagement',provider_party_id:seller.personal_party_id,product_profile:{version:'V5',type:'COMMERCIAL'},line_kind:'OTHER',unit_minor:10001,currency:'CNY',specification:{version:'1',service_tier:'test',sample_seconds:0,final_seconds:0,revision_limit:1,deliverables:['synthetic commercial delivery'],terms:'Synthetic only'}}));spec=await review(spec,'trade');
  let gig=ok(await call('POST','/gigs/requests',buyer,{rule_id:rule.id,title:'Synthetic brand invitation',brief:'Explicit commercial purpose',category:'TEST',scope:{purpose:'COMMERCIAL',territory:'CN',valid_until:'2098-01-01T00:00:00.000Z'},proofs:[{code:'AUTHORITY',asset_id:bp.id}]}));gig=await review(gig);
  let offer=ok(await call('POST','/gigs/offers',seller,{gig_id:gig.id,spec_id:spec.id,avatar_id:avatar.id,consent_id:consent.id,relation_id:relation.id,commission:{platform_bps:2200,mcn_bps:0},terms:'Synthetic 22% platform; 20% supply share MCN',ranking_opt_in:true,evidence_asset_ids:[proof.id]}));offer=await review(offer);offer=ok(await call('POST','/gigs/offers/'+offer.id+'/acceptance',buyer,{offer_sha256:offer.content_sha256},offer.object_version));
  let quote=ok(await call('POST','/trade/quotes',seller,{buyer_party_id:buyer.personal_party_id,lines:[{line_id:'commercial',spec_id:spec.id,quantity:1}],installments:[{key:'full',trigger:'ORDER_ACCEPTED',allocations:[{line_id:'commercial',amount_minor:10001}],apple_product_id:null}],channel:'ALIPAY',transaction_model:'DIRECT_SUPPLIER',rule_id:ruleId,expires_at:'2098-01-01T00:00:00.000Z',payment_window_minutes:30,license_reservation_id:null,commercial_offer_id:offer.id}));quote=await review(quote,'trade');
  supportCase=await pageCommand(reviewer,'/notices/support/'+supportCase.id,'quote','客服关联原正式报价','/notices/cases/'+supportCase.id+'/quote',[{key:'quote_id',value:quote.id,reference:true},{key:'reason',value:'Same artist and recipient quoted commercial cooperation'}])||ok(await call('POST','/notices/cases/'+supportCase.id+'/quote',reviewer,{quote_id:quote.id,quote_sha256:quote.content_sha256,reason:'Same artist and recipient quoted commercial cooperation'},supportCase.object_version,null));
  order=ok(await call('POST','/trade/quotes/'+quote.id+'/acceptance',buyer,{quote_sha256:quote.content_sha256},quote.object_version));originalHash=digest(order.data.contract);assert.equal(ok(await call('GET','/notices/records/'+supportCase.id,buyer)).order_id,order.id);assert.equal(order.data.quote.referral.referrer_party_id,referrer.personal_party_id);assert.equal(order.data.quote.marketplace_finance.allocation.referral_bps,1000);
  assert.equal((await call('GET','/gigs/orders/'+order.id+'/conversation/messages',buyer)).error.code,'COMMERCIAL_CONVERSATION_AWAITING_PAYMENT');
  payment=await S.trade.preparePayment(buyer.ctx,{party_id:buyer.personal_party_id,order_id:order.id,installment_key:'full',operation_key:key()},config);
  await S.trade.applyPayment({...config,payment_id:payment.id,currency:'CNY',amount_minor:10001,transaction_id:'synthetic.'+payment.id,status:'SUCCEEDED',product_id:null,app_account_token:null});
  order=ok(await call('GET','/trade/records/'+order.id,buyer));assert.equal(order.current_status,'PAID');
  commission=ok(await call('POST','/gigs/commissions',mcn,{order_id:order.id}));assert.deepEqual(commission.data.amounts,{net_minor:10001,supplier_minor:6241,platform_minor:2200,mcn_minor:1560});
  Object.assign(evidence.records,{person_id:person.id,avatar_id:avatar.id,old_agency:mcn.acting_party_id,new_agency:other.acting_party_id,relation_id:relation.id,order_id:order.id,payment_id:payment.id,contract_sha256:originalHash});
 });
 const conversation=()=>'/gigs/orders/'+order.id+'/conversation/messages';
 await check('member alone has no artist messages or income; explicit scoped staff grant is necessary',async()=>{
  assert.equal((await call('GET',conversation(),employee)).status,403);assert.equal((await call('GET','/engagement/mcn/dashboard',employee)).status,403);
  const body=u=>({account_id:u.account_id,person_ids:[person.id],actions:['COMMERCIAL_MESSAGES','READ_INCOME'],valid_until:'2099-01-01T00:00:00.000Z'});
  grant=await pageCommand(mcn,'/engagement/staff','staff','明确委托当前机构成员','/engagement/mcn/staff',[{key:'account_id',value:employee.account_id,reference:true},{key:'person_ids',ids:[person.id]},{key:'actions',choices:['本单商业会话','获准收入看板']},{key:'valid_until',value:'2099-01-01T08:00'}])||ok(await call('POST','/engagement/mcn/staff',mcn,body(employee)));grant2=ok(await call('POST','/engagement/mcn/staff',mcn,body(employee2)));
  assert.equal(ok(await call('GET',conversation(),employee)).status,'OPEN');const sent=ok(await call('POST',conversation(),employee,{kind:'TEXT',body:'Synthetic assigned agency message'}));assert.ok(ok(await call('GET',conversation(),buyer)).items.some(x=>x.id===sent.id));evidence.records.message_id=sent.id;assert.equal(ok(await call('GET','/engagement/mcn/dashboard',employee)).orders.length,0);
  ok(await call('POST','/engagement/mcn/assignments',mcn,{booking_id:null,order_id:order.id,account_id:employee.account_id}));
  assert.equal(ok(await call('GET','/engagement/mcn/dashboard',employee)).orders[0].order_id,order.id);
  await webCheck(employee,'/engagement/dashboard','employee-assigned-dashboard');await webCheck(buyer,'/conversations/messages/'+order.id,'buyer-page-send',{send:true});
  assert.equal(ok(await call('GET','/engagement/mcn/dashboard',employee2)).orders.length,0);
  assert.equal((await call('GET',conversation(),employee,undefined,null,employee.personal_party_id)).status,404);
 });
 await check('same paid commercial conversation provides independently reviewed personal message copy',async()=>{
  ok(await call('POST',conversation(),buyer,{kind:'TEXT',body:'Synthetic applicant asks for a revised delivery date'}));
  await require('./support/privacy-business-copy.cjs').verify({base:host+'/api/v1',db,source:'COMMERCIAL',sourceId:order.id,buyer,handler:reviewer,reviewer:other,outsider:S.people.outsider,upload:(u,body)=>S.assets.upload(u.ctx,{party_id:u.personal_party_id,purpose:'REVIEW_EVIDENCE',media_type:'text/plain',body,operation_key:key()})});
 });
 await check('reassignment changes income visibility; revocation immediately removes messages and dashboard',async()=>{
  ok(await call('POST','/engagement/mcn/assignments',mcn,{booking_id:null,order_id:order.id,account_id:employee2.account_id}));
  assert.equal(ok(await call('GET','/engagement/mcn/dashboard',employee)).orders.length,0);assert.equal(ok(await call('GET','/engagement/mcn/dashboard',employee2)).orders[0].order_id,order.id);
  const file=await S.upload(buyer,'WORK_CONTENT');
  const message=ok(await call('POST',conversation(),buyer,{kind:'MEDIA',asset_id:file.id}));
  const mediaPath=conversation()+'/'+message.id+'/file';
  const download=()=>fetch(host+'/api/v1'+mediaPath,{headers:{Authorization:'Bearer '+employee2.token,'X-Acting-Party':employee2.acting_party_id}});
  let response=await download();assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
  const bytes=Buffer.from(await response.arrayBuffer());assert.equal(require('node:crypto').createHash('sha256').update(bytes).digest('hex'),file.content_sha256);
  duringRead=async()=>{ok(await call('POST','/engagement/mcn/staff/'+grant2.id+'/revoke',mcn,{reason:'Synthetic staff revocation during media transport'},grant2.object_version));};
  response=await download();assert.equal(duringRead,null);assert.equal(response.status,403);assert.ok((await response.json()).error);
  evidence.http.push({method:'GET',path:mediaPath,status:response.status,account_id:employee2.account_id,party_id:employee2.acting_party_id,record_id:message.id,check:'STAFF_REVOKED_DURING_MEDIA_READ'});
  Object.assign(evidence.records,{controlled_media_message_id:message.id,controlled_media_asset_id:file.id});
  assert.equal((await call('GET',conversation(),employee2)).status,403);assert.equal((await call('GET','/engagement/mcn/dashboard',employee2)).status,403);
  await webCheck(employee2,'/conversations/messages/'+order.id,'employee-revoked-conversation',{expectedStatus:403});
 });
 await check('removing and reinviting an employee does not resurrect the old scoped artist grant',async()=>{
  assert.equal(ok(await call('GET',conversation(),employee)).status,'OPEN');
  const [members]=await db.execute('SELECT object_version FROM party_memberships WHERE party_id=? AND account_id=?',[mcn.acting_party_id,employee.account_id]);
  const removal={party_id:mcn.acting_party_id,account_id:employee.account_id,expected_version:members[0].object_version,operation_key:key()};
  const removed=await S.parties.removeMember(mcn.ctx,removal);assert.equal(removed.current_status,'REVOKED');
  assert.equal((await call('GET',conversation(),employee)).status,403);
  const revoked=ok(await call('GET','/engagement/mcn/staff',mcn)).items.find(x=>x.id===grant.id);assert.equal(revoked.current_status,'REVOKED');
  assert.equal(revoked.object_version,grant.object_version+1);
  assert.deepEqual(await S.parties.removeMember(mcn.ctx,removal),removed);
  const [revocations]=await db.execute("SELECT id FROM engagement_audit WHERE record_id=? AND event_code='STAFF_REVOKED'",[grant.id]);assert.equal(revocations.length,1);
  const invitation=await S.parties.inviteMember(mcn.ctx,{party_id:mcn.acting_party_id,invitee_account_id:employee.account_id,expires_at:'2099-01-01T00:00:00.000Z',operation_key:key()});
  await S.parties.respondInvitation(employee.ctx,{party_id:mcn.acting_party_id,invitation_id:invitation.invitation_id,expected_version:1,decision:'ACCEPT',operation_key:key()});
  assert.equal((await call('GET',conversation(),employee)).status,403);
  assert.equal((await call('GET','/engagement/mcn/dashboard',employee)).status,403);
  const previous=ok(await call('GET','/engagement/mcn/staff',mcn)).items.find(x=>x.id===grant.id);assert.equal(previous.current_status,'REVOKED');
  // Simulate a historical grant left active by the prior removal implementation: current membership alone cannot restore it.
  await db.execute("UPDATE engagement_records SET current_status='ACTIVE' WHERE id=?",[previous.id]);
  try{assert.equal((await call('GET',conversation(),employee)).status,403);assert.equal((await call('GET','/engagement/mcn/dashboard',employee)).status,403);}
  finally{await db.execute("UPDATE engagement_records SET current_status='REVOKED' WHERE id=?",[previous.id]);}
  assert.equal(digest(ok(await call('GET','/trade/records/'+order.id,buyer)).data.contract),originalHash);
  grant=ok(await call('POST','/engagement/mcn/staff',mcn,{account_id:employee.account_id,person_ids:[person.id],actions:['COMMERCIAL_MESSAGES','READ_INCOME'],valid_until:'2099-01-01T00:00:00.000Z'}));
  assert.notEqual(grant.id,previous.id);assert.equal(ok(await call('GET',conversation(),employee)).status,'OPEN');
  assert.deepEqual(await S.parties.removeMember(mcn.ctx,removal),removed);assert.equal(ok(await call('GET',conversation(),employee)).status,'OPEN');
  assert.equal(ok(await call('GET','/engagement/mcn/staff',mcn)).items.find(x=>x.id===grant.id).current_status,'ACTIVE');
  assert.equal(ok(await call('GET','/engagement/mcn/dashboard',employee)).orders.length,0);
 });
 await check('same paid order enters seven-day handover with expiry, original-key recovery and bilateral acknowledgement',async()=>{
  const endedInput={decision:'END',reason:'Same paid order enters old agency handover'},endKey=key(),oldVersion=relation.object_version;
  relation=ok(await call('POST','/gigs/relations/'+relation.id+'/decision',seller,endedInput,oldVersion,seller.personal_party_id,endKey));
  assert.equal(ok(await call('POST','/gigs/relations/'+relation.id+'/decision',seller,endedInput,oldVersion,seller.personal_party_id,endKey)).id,relation.id);
  const route='/gigs/relations/'+relation.id+'/handover';
  const handover=ok(await call('GET',route,seller));assert.equal(handover.order_count,1);assert.equal(handover.items[0].order_id,order.id);assert.equal(handover.new_business_allowed,false);
  assert.equal(Date.parse(handover.deadline_at)-Date.parse(handover.started_at),7*86400000);
  assert.equal((await call('GET',route,other)).status,404);
  assert.equal(ok(await call('GET',conversation(),mcn)).status,'OPEN');
  assert.equal(ok(await call('GET',conversation(),employee)).status,'OPEN');
  const clock=require('../src/modules/artists/context'),now=clock.now;clock.now=async()=>handover.deadline_at;
  try{assert.equal(ok(await call('GET',route,seller)).period_status,'EXPIRED');assert.equal((await call('GET',conversation(),mcn)).error.code,'HANDOVER_NOT_ACTIVE');assert.equal((await call('GET',conversation(),employee)).status,403);}
  finally{clock.now=now;}
  const ack={order_id:order.id,note:'Agency acknowledges captured original paid order'},ackKey=key(),ackVersion=relation.object_version;
  relation=ok(await call('POST',route,mcn,ack,ackVersion,mcn.acting_party_id,ackKey));
  assert.equal(ok(await call('POST',route,mcn,ack,ackVersion,mcn.acting_party_id,ackKey)).object_version,relation.object_version);
  const pending=ok(await call('GET',route,seller));assert.equal(pending.items[0].status,'PENDING');assert.equal(Object.keys(pending.items[0].acknowledgements).length,1);
  assert.equal(ok(await call('GET',conversation(),mcn)).status,'OPEN');
  assert.equal(digest(ok(await call('GET','/trade/records/'+order.id,buyer)).data.contract),originalHash);
  evidence.records.handover_order_id=handover.items[0].order_id;evidence.records.handover_deadline_at=handover.deadline_at;
 });
 await check('artist withdrawal removes old agency live access without erasing contract or old income',async()=>{
  ok(await call('POST','/artists/people/'+person.id+'/records/'+delegation.id+'/withdrawals',seller,{reason:'Synthetic delegation withdrawal'},delegation.object_version));
  assert.equal((await call('GET',conversation(),mcn)).status,403);assert.equal((await call('GET',conversation(),employee)).status,403);
  assert.equal(ok(await call('GET','/engagement/mcn/dashboard',employee)).orders.length,0);
  assert.equal(ok(await call('GET','/engagement/mcn/dashboard',mcn)).orders[0].contract_sha256,originalHash);
  relation=ok(await call('POST','/gigs/relations/'+relation.id+'/handover',seller,{order_id:order.id,note:'Artist acknowledges same original order after revoking delegation'},relation.object_version));
  const h=ok(await call('GET','/gigs/relations/'+relation.id+'/handover',seller));assert.equal(h.items[0].status,'ACKNOWLEDGED');assert.equal(Object.keys(h.items[0].acknowledgements).length,2);
  assert.equal((await call('GET',conversation(),mcn)).status,403);

 });
 await check('changing agency cannot transfer historic order, commission or messages to new agency',async()=>{
  assert.equal(relation.current_status,'ENDED');
  newRelation=ok(await call('POST','/gigs/relations',other,relationBody(op,3000)));newRelation=ok(await call('POST','/gigs/relations/'+newRelation.id+'/decision',seller,{decision:'ACCEPT',reason:'Synthetic new agreement'},newRelation.object_version));
  ok(await call('POST','/artists/people/'+person.id+'/delegations',seller,{delegation:{organization_party_id:other.acting_party_id,relation_id:newRelation.id,actions:['READ_PROFILE'],valid_from:'2020-01-01T00:00:00.000Z',valid_until:'2099-01-01T00:00:00.000Z',evidence_asset_ids:[ce.id],terms:'Synthetic new agency permission'}}));
  assert.equal((await call('GET',conversation(),other)).status,404);assert.equal((await call('POST','/gigs/commissions',other,{order_id:order.id})).status,404);
  assert.equal(ok(await call('GET','/engagement/mcn/dashboard',other)).orders.length,0);
  const old=ok(await call('GET','/trade/records/'+order.id,buyer));assert.equal(digest(old.data.contract),originalHash);assert.equal(old.data.quote.commercial.relation.mcn_party_id,mcn.acting_party_id);
  await referralClick(other);const c=ok(await referralSync());assert.equal(c.current_status,'PENDING');assert.equal(c.data.attribution.referrer_party_id,referrer.personal_party_id);assert.equal((await call('POST','/engagement/referrals/sync',other,{order_id:order.id},null,other.personal_party_id)).status,404);
 });
 await check('partial refund after agency switch reverses original amounts once and does not rewrite original contract',async()=>{
  let refund=ok(await call('POST','/trade/refunds',buyer,{payment_id:payment.id,allocations:[{line_id:'commercial',amount_minor:5000}],reason:'Synthetic agreed partial refund after agency switch'}));assert.equal(ok(await call('GET',conversation(),buyer)).status,'FROZEN');assert.equal((await call('POST',conversation(),buyer,{kind:'TEXT',body:'Should not send during refund'})).status,409);refund=await review(refund,'trade');
  await S.trade.claim(reviewer.ctx,refund.id,null,'REFUND');const receipt={...config,payment_id:payment.id,refund_id:refund.id,transaction_id:refund.data.transaction_id,amount_minor:5000,currency:'CNY',status:'SUCCEEDED'};await S.trade.applyRefund(refund.id,receipt);await S.trade.applyRefund(refund.id,receipt);
  const c=ok(await call('POST','/gigs/commissions',mcn,{order_id:order.id}));assert.deepEqual(c.data.amounts,{net_minor:5001,supplier_minor:3121,platform_minor:1100,mcn_minor:780});assert.equal(c.data.contract_sha256,originalHash);assert.equal(c.data.relation.mcn_party_id,mcn.acting_party_id);
  const before=ok(await call('GET','/gigs/commissions/'+c.id+'/entries',mcn));ok(await call('POST','/gigs/commissions',mcn,{order_id:order.id}));assert.deepEqual(ok(await call('GET','/gigs/commissions/'+c.id+'/entries',mcn)),before);
  assert.equal(ok(await call('GET','/engagement/mcn/dashboard',mcn)).orders[0].mcn_accrual_minor,780);assert.equal(ok(await call('GET','/engagement/mcn/dashboard',other)).orders.length,0);
  evidence.records.refund_id=refund.id;evidence.records.commission_id=c.id;
  assert.equal(ok(await referralSync()).current_status,'PENDING'); // Partial refund without fulfillment does not earn or close the referral.

 });
 await check('remaining full refund archives same conversation and clears original accrual without transferring it',async()=>{
  assert.equal(ok(await call('GET',conversation(),buyer)).status,'OPEN');
  let refund=ok(await call('POST','/trade/refunds',buyer,{payment_id:payment.id,allocations:[{line_id:'commercial',amount_minor:5001}],reason:'Synthetic remainder refund'}));refund=await review(refund,'trade');await S.trade.claim(reviewer.ctx,refund.id,null,'REFUND');await S.trade.applyRefund(refund.id,{...config,payment_id:payment.id,refund_id:refund.id,transaction_id:refund.data.transaction_id,amount_minor:5001,currency:'CNY',status:'SUCCEEDED'});
  const c=ok(await call('POST','/gigs/commissions',mcn,{order_id:order.id}));assert.deepEqual(c.data.amounts,{net_minor:0,supplier_minor:0,platform_minor:0,mcn_minor:0});assert.equal(c.data.contract_sha256,originalHash);assert.equal(ok(await call('GET',conversation(),buyer)).status,'ARCHIVED');assert.equal((await call('POST',conversation(),buyer,{kind:'TEXT',body:'Cannot send after full refund'})).status,409);assert.equal(ok(await call('GET','/notices/records/'+supportCase.id,buyer)).order_id,order.id);evidence.records.final_refund_id=refund.id;
  const referral=ok(await referralSync());assert.equal(referral.current_status,'REVERSED');assert.equal(referral.data.amount_minor,0);assert.equal(referral.data.attribution.referrer_party_id,referrer.personal_party_id);assert.equal(referral.data.paid_out_minor,0);assert.equal(ok(await referralSync()).object_version,referral.object_version);
  const finance=priorHistory.writer('settlement/repository','createSettlementRepository',{resolvePrincipal:S.resolvePrincipal});
  let agreement=await finance.agreement(seller.ctx,{party_id:seller.personal_party_id,source_type:'ORDER',source_id:order.id,previous_agreement_id:null,environment:'PRODUCTION',rule_id:ruleId,rules:{version:'synthetic-commercial-zero',settlement_at:'2020-01-01T00:00:00.000Z',release_condition:'DELIVERY_ACCEPTED',terms:'Synthetic full-refund reconciliation',lines:[{line_id:'commercial',allocation:order.data.quote.marketplace_finance.allocation,deductions:[]}]},evidence_asset_id:proof.id,operation_key:key()});
  agreement=await finance.review(reviewer.ctx,{record_id:agreement.id,expected_version:agreement.object_version,decision:'APPROVED',reason:'Independent original agreement review',verification:{parties_verified:true,contract_verified:true,amount_verified:true,evidence_verified:true},operation_key:key()});
  for(const [u,party]of [[seller,seller.personal_party_id],[buyer,buyer.personal_party_id],[referrer,referrer.personal_party_id],[mcn,mcn.acting_party_id],[S.people.outsider,S.people.outsider.personal_party_id]])await finance.confirm(u.ctx,{party_id:party,record_id:agreement.id,expected_version:agreement.object_version,content_sha256:agreement.content_sha256,decision:'APPROVED',reason:'Confirm original refunded contract',operation_key:key()});
  await finance.settle(seller.ctx,{party_id:seller.personal_party_id,record_id:agreement.id,expected_version:agreement.object_version,period_reference:key(),note:'Synthetic original zero balance',operation_key:key()});assert.ok((await finance.balances(seller.ctx,{party_id:seller.personal_party_id,record_id:agreement.id})).items.every(x=>x.accrued_minor===0));
  evidence.records.referral={id:referral.id,referrer_party_id:referrer.personal_party_id,new_click_party_id:other.personal_party_id,amount_minor:0,status:referral.current_status,agreement_id:agreement.id,partial_refund_stayed_pending:true,original_contract_unchanged:true,actual_payout:false,synthetic_PRODUCTION_receipts:true};
  await webCheck(buyer,'/conversations/messages/'+order.id,'buyer-refunded-archived');await webCheck(mcn,'/engagement/dashboard','old-agency-refunded-income');await webCheck(other,'/engagement/dashboard','new-agency-no-old-income');
 });
 await check('ended relationships, restricted proofs and withdrawn public sources cannot be reused; original invitation recovers',async()=>{
  let cursor=null,found=[];const seen=new Set();do{const page=ok(await call('GET','/artists/people/'+person.id+'/delegation-options?kind=RELATION&limit=1'+(cursor?'&cursor='+cursor:''),seller));found.push(...page.items);cursor=page.next_cursor;if(cursor){assert.ok(!seen.has(cursor));seen.add(cursor);}}while(cursor);assert.deepEqual(found.map(r=>r.id),[newRelation.id]);
  const requestId=key(),executionId=key(),restrictionId=key(),empty=JSON.stringify({});
  // Synthetic administrative restriction only tests filtering; not a completed privacy request.
  await db.execute('INSERT INTO privacy_requests(id,account_id,request_json,request_sha256,response_due_on) VALUES (?,?,?,?,?)',[requestId,seller.account_id,empty,digest({}),'2099-01-01']);
  await db.execute("INSERT INTO privacy_executions(id,request_id,action_code,target_id,proposed_by,current_status,payload_json,payload_sha256) VALUES (?,?,?,?,?,'EXECUTED',?,?)",[executionId,requestId,'RESTRICT_CONTENT',ce.id,seller.account_id,empty,digest({})]);
  await db.execute("INSERT INTO content_restrictions(id,target_kind,target_id,execution_id) VALUES (?,'ASSET',?,?)",[restrictionId,ce.id,executionId]);
  assert.ok(!ok(await call('GET','/artists/people/'+person.id+'/delegation-options?kind=EVIDENCE',seller)).items.some(x=>x.id===ce.id));
  assert.equal((await call('POST','/artists/people/'+person.id+'/delegations',seller,{delegation:{organization_party_id:other.acting_party_id,relation_id:newRelation.id,actions:['READ_PROFILE'],valid_from:'2020-01-01T00:00:00.000Z',valid_until:'2099-01-01T00:00:00.000Z',evidence_asset_ids:[ce.id],terms:'Stale proof must fail'}})).error.code,'CONTENT_RESTRICTED');
  const requestKey=key(),body={...relationBody(mp),exclusive:false,source_listing_id:listing.id};const first=ok(await call('POST','/gigs/relations',mcn,body,null,mcn.acting_party_id,requestKey));
  ok(await call('POST','/artists/people/'+person.id+'/records/'+listing.id+'/withdrawals',seller,{reason:'Synthetic public withdrawal'},listing.object_version));
  assert.ok(!ok(await call('GET','/gigs/relation-options',mcn)).items.some(r=>r.listing_id===listing.id));assert.equal((await call('POST','/gigs/relations',mcn,body)).status,404);
  const replay=ok(await call('POST','/gigs/relations',mcn,body,null,mcn.acting_party_id,requestKey));assert.equal(replay.id,first.id);evidence.options={public_listing_id:listing.id,delegation_relations:found,restricted_asset_id:ce.id,recovered_invitation_id:replay.id};
 });
 await fs.mkdir(path.resolve(__dirname,'../../../../.local'),{recursive:true});await fs.writeFile(path.resolve(__dirname,'../../../../.local/commercial-referral-history-records.json'),JSON.stringify({synthetic_only:true,real_services:false,frontend_run:!!process.env.JX_INDEPENDENT_WEB,records:evidence.records,checks:evidence.checks,limits:['Agency, trade and referral steps HTTP; provider receipts and zero finance via repositories','Synthetic PRODUCTION-labelled receipts; no service/production use','No commercial fulfillment; full refund closes zero original referral, not actual payout or recovery']},null,2));

 await t.test('238 cutover preserves the original contracts, statuses and blocks fresh collection',async()=>{
  await priorHistory.verifyArchivedOrders();
 });
 } finally {
 if(browser)await browser.close();if(web)await new Promise(r=>web.httpServer.close(r));evidence.cleanup.browser_and_web_closed=true;if(server)await new Promise(r=>server.close(r));evidence.cleanup.server_stopped=true;if(db)await db.close();await control.query('DROP DATABASE IF EXISTS '+mysql.escapeId(name));evidence.cleanup.database_dropped=true;await control.end();
 if(process.env.JX_INDEPENDENT_EVIDENCE_DIR){await fs.mkdir(process.env.JX_INDEPENDENT_EVIDENCE_DIR,{recursive:true});await fs.writeFile(path.join(process.env.JX_INDEPENDENT_EVIDENCE_DIR,'agency-history-results.json'),JSON.stringify(evidence,null,2)+'\n');}
 }
});
