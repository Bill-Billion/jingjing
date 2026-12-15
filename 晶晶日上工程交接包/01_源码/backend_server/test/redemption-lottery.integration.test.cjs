'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),{randomUUID:key,randomBytes}=require('node:crypto'),mysql=require('mysql2/promise');
const {openDatabase}=require('../src/infrastructure/database'),{migrate}=require('../src/infrastructure/database/migrator'),{digest}=require('../src/modules/governance/content');
test('lottery actual HTTP: immutable odds, independent review, stock and atomic points',{skip:!process.env.JX_MYSQL_TEST_ENV_FILE},async t=>{
 const env=JSON.parse(await fs.readFile(process.env.JX_MYSQL_TEST_ENV_FILE,'utf8'));assert.equal(env.NODE_ENV,'test');assert.equal(env.MYSQL_HOST,'127.0.0.1');assert.equal(env.MYSQL_PORT,'33316');
 const name='jx_test_'+process.pid+'_'+randomBytes(6).toString('hex'),control=await mysql.createConnection({host:env.MYSQL_HOST,port:Number(env.MYSQL_PORT),user:env.MYSQL_USER,password:env.MYSQL_PASSWORD,database:env.MYSQL_DATABASE});let db,server,history;
 try{
  await control.query('CREATE DATABASE '+mysql.escapeId(name)+' CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin');db=await openDatabase({...env,MYSQL_DATABASE:name,MYSQL_CONNECTION_LIMIT:'4'});history=await require('./helpers/v3-history.cjs').beginHistory(db,env);
  const S=await require('./support/customization-delivery.cjs').seed(db),{producer,buyer,reviewer,outsider}=S.people;await S.actorCast(buyer);
  for(const u of [producer,reviewer,outsider])for(const action of ['REDEMPTION_REVIEW','WALLET_RULE_REVIEW','FINANCE_REVIEW'])await S.grant(u,action);
  const W=require('../src/modules/wallet/repository').createWalletRepository(db,{resolvePrincipal:S.resolvePrincipal});let wr=await W.createRule(producer.ctx,{rule:{...require('./helpers/wallet-rule.cjs'),free_awards:{REGISTER:100000,DAILY_CHECKIN:null,REVIEW:null,SHARE:null}},operation_key:key()});wr=await W.reviewRule(reviewer.ctx,{record_id:wr.id,expected_version:wr.object_version,decision:'APPROVE',reason:'synthetic',operation_key:key()});await W.open(buyer.ctx,{party_id:buyer.personal_party_id,rule_id:wr.id,rule_sha256:wr.content_sha256,operation_key:key()});
  server=require('../src/http/account-api').createAccountApi({db,secret:S.secret,supplyStorageFactory:S.storageFactory,supplyEnv:{CUSTOMIZATION_MERCHANT_PARTY_ID:S.org.party_id}}).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port+'/api/v1',fixtures=[];
  async function request(route,u,{body=null,party=true,version=null,operation=key()}={}){const response=await fetch(base+route,{method:body===null?'GET':'POST',headers:{Authorization:'Bearer '+u.token,...party?{'X-Acting-Party':u.acting_party_id}:{},...body!==null?{'Content-Type':'application/json','Idempotency-Key':operation}:{},...version?{'If-Match':'"'+version+'"'}:{}},...body!==null?{body:JSON.stringify(body)}:{}}),json=await response.json();fixtures.push({method:body===null?'GET':'POST',path:new URL(base+route).pathname,schema:response.status===200?(route.startsWith('/redemption')?'RedemptionResponse':route.startsWith('/wallet')?'WalletResponse':'TradeRecordResponse'):'ErrorResponse',value:json});if(response.status!==200)throw Object.assign(new Error(json.error?.code||JSON.stringify(json)),{code:json.error?.code});return json.data;}
  const {issue,verify}=await require('./helpers/v3-retired-issuer.cjs').issuance(history,S,request);

  const evidence=await S.upload(producer,'REVIEW_EVIDENCE');
  async function freeStock(capacity=20){let saved;const stop=new Error('synthetic quote only');await assert.rejects(S.newOrder({unitMinor:50000,beforeAccept:async d=>{saved=d;throw stop;}}),e=>e===stop);
   const template={version:'synthetic-free',source_ref:'synthetic-only',title:'synthetic reviewed film',kind:'PRODUCTION_FREE',valid_days:30,exchange_points:null,capacity,available_until:'2099-01-01T00:00:00.000Z',terms:'exact reviewed film, consume on start',production:{face_minor:50000,minimum_minor:50000,spec_ids:[saved.spec.id]},interview:null,exposure:null};
   let r=await request('/redemption/stock',producer,{body:{template,evidence_asset_ids:[S.proof.id]}});return request('/redemption/stock/'+r.id+'/review',reviewer,{party:false,version:r.object_version,body:{decision:'APPROVE',reason:'synthetic stock'}});
  }
  const config=prizes=>({version:'synthetic lottery v1',algorithm:'NINE_THEN_CONDITIONAL_TENTH_V1',single_points:300,ten_points:2700,prizes});
  const create=(stock,prizes=[{key:'free',kind:'PRODUCTION_FREE',weight:10000,estimated_cost_minor:50000}])=>issue('/redemption/pools',producer,{body:{config:config(prizes),bindings:prizes.map(p=>({key:p.key,stock_id:p.key==='free'?stock.id:null,point_back:p.kind==='POINT_BACK'?10:0})),starts_at:'2020-01-01T00:00:00.000Z',ends_at:'2099-01-01T00:00:00.000Z',terms:'synthetic; actual finite prizes; ten draw conditional guarantee',cost_limit_single_minor:50000,cost_limit_ten_minor:500000,evidence_asset_ids:[evidence.id]}});
  const review=(pool,who,channel)=>issue('/redemption/pools/'+pool.id+'/review',who,{party:false,version:pool.object_version,body:{channel,decision:'APPROVE',reason:'synthetic independent',evidence_asset_id:evidence.id}});
  const draw=(pool,count=10,operation=key(),who=buyer)=>issue('/redemption/draws',who,{operation,body:{pool_id:pool.id,rules_sha256:pool.data.rules_sha256,count}});
  // Advance only this isolated fixture's publication timestamps. Production has no bypass/clock override.
  async function ageNotice(p){const data=structuredClone(p.data),published=new Date(Date.now()-8*86400000).toISOString();data.publication_notice=require('../src/modules/redemption/lottery-policy').publicationNotice(published,data.ends_at);data.rules_sha256=require('../src/modules/redemption/lottery-policy').rulesHash(data);const content_sha256=digest(data);await db.execute('UPDATE redemption_records SET data_json=?,data_sha256=? WHERE id=?',[JSON.stringify(data),content_sha256,p.id]);return {...p,data,content_sha256};}
  let pool,stock,blockedTenOperation;
  await t.test('creator cannot approve; rules and finance require separate reviewers; unpublished draw denied',async()=>{
   stock=await freeStock();pool=await create(stock);await assert.rejects(draw(pool),{code:'LOTTERY_NOT_OPEN'});await assert.rejects(review(pool,producer,'RULES'),{code:'SELF_REVIEW_FORBIDDEN'});
   pool=await review(pool,reviewer,'RULES');await assert.rejects(review(pool,reviewer,'FINANCE'),{code:'INDEPENDENT_FINANCE_REVIEW_REQUIRED'});pool=await review(pool,outsider,'FINANCE');assert.equal(pool.current_status,'PUBLISHED');assert.equal(pool.data.prize_promises[0].template.production.face_minor,50000);
   const visible=await request('/redemption/pools/'+pool.id,buyer,{party:false});assert.equal(visible.distribution.prizes[0].single_probability,'1.000000000000000');assert.equal(visible.reviews,undefined);assert.equal(visible.evidence_asset_ids,undefined);
  });
  await t.test('newly reviewed pools publish seven-day notice before drawing; no points or stock deducted',async()=>{
   const before=await request('/wallet/summary',buyer);assert.equal(pool.data.publication_notice.days,7);
   const visible=await request('/redemption/pools/'+pool.id,buyer,{party:false});assert.deepEqual(visible.publication_notice,pool.data.publication_notice);
   await assert.rejects(draw(pool),{code:'LOTTERY_NOTICE_PERIOD'});assert.equal((await request('/wallet/summary',buyer)).available_points,before.available_points);
   assert.equal(Number((await db.execute("SELECT COUNT(*) n FROM redemption_records WHERE kind='DRAW' AND parent_id=?",[pool.id]))[0][0].n),0);
   const original=pool.data.rules_sha256;pool=await ageNotice(pool);assert.notEqual(pool.data.rules_sha256,original);
   await assert.rejects(draw({...pool,data:{...pool.data,rules_sha256:original}}),{code:'LOTTERY_NOT_OPEN'});
  });
  await t.test('pending refund reversal blocks single and ten draws without spending, issuing or reserving a command',async()=>{
   // Isolated negative-state fixture only. The real refund-to-shortfall transition
   // is independently covered by wallet-refund-entitlement-journey; this checks
   // the actual lottery HTTP gate even when other available points are sufficient.
   const [[row]]=await db.execute("SELECT * FROM wallet_records WHERE owner_party_id=? AND kind='EARNING' LIMIT 1",[buyer.personal_party_id]);assert(row);
   const original=typeof row.data_json==='string'?JSON.parse(row.data_json):row.data_json;
   const changed={...original,pending_shortfall:4};
   const counts=async()=>Object.fromEntries(await Promise.all(['redemption_records','redemption_commands','redemption_audit','wallet_records','wallet_audit'].map(async table=>[table,Number((await db.execute('SELECT COUNT(*) n FROM '+table))[0][0].n)])));
   const before=await counts(),balanceBefore=(await request('/wallet/summary',buyer)).available_points;assert(balanceBefore>=2700);
   blockedTenOperation=key();
   await db.execute("UPDATE wallet_records SET current_status='REVERSAL_PENDING',data_json=?,data_sha256=? WHERE id=?",[JSON.stringify(changed),digest(changed),row.id]);
   try{
    for(const [count,op]of [[1,key()],[10,blockedTenOperation]])await assert.rejects(draw(pool,count,op),{code:'POINTS_REVERSAL_PENDING'});
    const after=await request('/wallet/summary',buyer);assert.equal(after.points_pending_reversal,4);assert.equal(after.available_points,balanceBefore);
    assert.deepEqual(await counts(),before);
    const [[current]]=await db.execute('SELECT data_json FROM redemption_records WHERE id=?',[stock.id]);const data=typeof current.data_json==='string'?JSON.parse(current.data_json):current.data_json;assert.equal(data.issued,0);
   }finally{await db.execute('UPDATE wallet_records SET current_status=?,data_json=?,data_sha256=? WHERE id=?',[row.current_status,JSON.stringify(original),row.data_sha256,row.id]);}
   assert.equal((await request('/wallet/summary',buyer)).points_pending_reversal,0);
   assert.equal((await request('/wallet/summary',buyer)).available_points,balanceBefore);
  });
  await t.test('reviewers can actually inspect linked evidence; owner, unrelated file and corruption are rejected',async()=>{
   async function evidenceRead(who,asset=evidence.id){return fetch(base+'/redemption/records/'+pool.id+'/evidence/'+asset,{headers:{Authorization:'Bearer '+who.token}});}
   let response=await evidenceRead(reviewer);assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');assert.equal(await response.text(),'synthetic REVIEW_EVIDENCE');assert.equal((await evidenceRead(producer)).status,403);assert.equal((await evidenceRead(buyer)).status,403);assert.equal((await evidenceRead(outsider)).status,200);
   const other=await S.upload(producer,'REVIEW_EVIDENCE');assert.equal((await evidenceRead(reviewer,other.id)).status,404);
   const [[row]]=await db.execute('SELECT object_key FROM supply_assets WHERE id=?',[evidence.id]);const original=S.files.get(row.object_key);S.files.set(row.object_key,Buffer.from('synthetic corrupt'));assert.equal((await evidenceRead(reviewer)).status,503);S.files.set(row.object_key,original);
  });
  await t.test('retry keeps same winners; concurrent last ten stock succeeds only once; no stock no charge',async()=>{
   const op=blockedTenOperation,a=await draw(pool,10,op);assert.equal(a.data.results.length,10);assert.equal(new Set(a.data.results.map(x=>x.grant_id)).size,10);assert.equal(a.data.points,2700);assert.equal(a.current_status,'SETTLED');assert.deepEqual(await draw(pool,10,op),a);
   await assert.rejects(draw(pool,1,op),{code:'IDEMPOTENCY_CONFLICT'});
   const results=await Promise.allSettled([draw(pool),draw(pool)]);assert.equal(results.filter(x=>x.status==='fulfilled').length,1);assert.equal(results.find(x=>x.status==='rejected').reason.code,'LOTTERY_STOCK_NOT_READY');
   await assert.rejects(draw(pool,1),{code:'LOTTERY_STOCK_NOT_READY'});assert.equal(Number((await db.execute("SELECT COUNT(*) n FROM redemption_records WHERE kind='DRAW' AND parent_id=?",[pool.id]))[0][0].n),2);
   assert.equal(Number((await db.execute("SELECT SUM(JSON_EXTRACT(data_json,'$.points')) n FROM wallet_records WHERE kind='POINT_HOLD' AND owner_party_id=? AND current_status='SPENT'",[buyer.personal_party_id]))[0][0].n),5400);
   await assert.rejects(request('/redemption/draws/'+a.id,outsider),{code:'REDEMPTION_NOT_FOUND'});const mine=await request('/redemption/draws',buyer);assert.equal(mine.items.length,2);
  });
  await t.test('insufficient points rolls back draw, stock and command; retired version preserves old results',async()=>{
   stock=await freeStock();let p=await create(stock);p=await review(p,reviewer,'RULES');p=await review(p,outsider,'FINANCE');p=await ageNotice(p);
   const poor=await S.registerActor('synthetic insufficient');await S.actorCast(poor);await W.open(poor.ctx,{party_id:poor.personal_party_id,rule_id:wr.id,rule_sha256:wr.content_sha256,operation_key:key()});
   // Consume seeded test points through the normal points service, leaving 100.
   const use=require('../src/modules/wallet/points').createPointsService(db,{resolveUse:async()=>({party_id:poor.personal_party_id,purpose:'REDEMPTION',reference:'synthetic:spend',points:99900})});const held=await use.reserve(poor.ctx,{reference:'synthetic:spend'});await use.finish(poor.ctx,{hold_id:held.id,decision:'COMMIT'});
   await assert.rejects(draw(p,10,key(),poor),{code:'WALLET_POINTS_INSUFFICIENT'});assert.equal(Number((await db.execute("SELECT COUNT(*) n FROM redemption_records WHERE kind='DRAW' AND parent_id=?",[p.id]))[0][0].n),0);
   const current=(await request('/redemption/queue?kind=STOCK',reviewer,{party:false})).items.find(x=>x.id===stock.id);assert.equal(current.data.issued,0);
   pool=await request('/redemption/pools/'+pool.id+'/retirement',reviewer,{party:false,version:pool.object_version,body:{reason:'synthetic retire'}});await assert.rejects(draw(pool),{code:'LOTTERY_NOT_OPEN'});assert.equal((await request('/redemption/draws',buyer)).items.length,2);
  });
  await t.test('ten guarantee survives mostly no-win pool and records actual conditional draws',async()=>{
   stock=await freeStock(100);let p=await create(stock,[{key:'free',kind:'PRODUCTION_FREE',weight:1,estimated_cost_minor:50000},{key:'points',kind:'POINT_BACK',weight:4999,estimated_cost_minor:0},{key:'none',kind:'NONE',weight:5000,estimated_cost_minor:0}]);p=await review(p,reviewer,'RULES');p=await review(p,outsider,'FINANCE');p=await ageNotice(p);const d=await draw(p);assert.ok(d.data.results.some(x=>x.kind==='PRODUCTION_FREE'));assert.equal(d.data.rule_snapshot.rules_sha256,p.data.rules_sha256);assert.equal(d.data.results.length,10);const earnings=(await request('/wallet/records?kind=EARNING',buyer)).items;assert.equal(earnings.filter(x=>x.data.event_kind==='REWARD').length,d.data.results.filter(x=>x.point_earning_id).length);await request('/wallet/summary',buyer);
  });
  await t.test('new-contract pool cannot draw before a consumer policy is independently reviewed',async()=>{
   const s=await freeStock(20);let p=await create(s);p=await review(p,reviewer,'RULES');p=await review(p,outsider,'FINANCE');p=await ageNotice(p);
   // Isolate the launch gate only: mark this synthetic pool as new-contract in the test DB.
   // Actual candidate probabilities/bindings are separately validated before publication.
   const d={...p.data,config:{...p.data.config,source_profile:'CONTRACT_20261029'}};d.rules_sha256=require('../src/modules/redemption/lottery-policy').rulesHash(d);await db.execute('UPDATE redemption_records SET data_json=?,data_sha256=? WHERE id=?',[JSON.stringify(d),digest(d),p.id]);
   const before=(await W.summary(buyer.ctx,{party_id:buyer.personal_party_id})).available_points;await assert.rejects(draw({...p,data:d},1),{code:'CONSUMER_POLICY_NOT_CONFIGURED'});assert.equal((await W.summary(buyer.ctx,{party_id:buyer.personal_party_id})).available_points,before);assert.equal(Number((await db.execute("SELECT COUNT(*) n FROM redemption_records WHERE kind='DRAW' AND parent_id=?",[p.id]))[0][0].n),0);
  });
  await t.test('rational confirmation and participation limits precede point deduction; recovery returns original winners',async()=>{
   const R=require('../src/modules/wallet/risk').createConsumerRisk(db,{resolvePrincipal:S.resolvePrincipal});
   let rr=await R.createRule(producer.ctx,{rule:{version:'synthetic rational lottery',source_ref:'synthetic:37',message:'Synthetic rational participation',window_seconds:3600,trigger_count:2,large_recharge_minor:null,night:null,confirmation_seconds:600,lottery_window_max_draws:40,lottery_daily_points:100000},operation_key:key()});
   await R.reviewRule(reviewer.ctx,{record_id:rr.id,expected_version:rr.object_version,decision:'APPROVE',reason:'Synthetic only',operation_key:key()});
   const s=await freeStock(20);let p=await create(s);p=await review(p,reviewer,'RULES');p=await review(p,outsider,'FINANCE');p=await ageNotice(p);
   const before=(await W.summary(buyer.ctx,{party_id:buyer.personal_party_id})).available_points,op=key(),target={kind:'LOTTERY',pool_id:p.id,count:10,request_key:op};
   await assert.rejects(draw(p,10,op),{code:'CONSUMER_RISK_CONFIRMATION_REQUIRED'});assert.equal((await W.summary(buyer.ctx,{party_id:buyer.personal_party_id})).available_points,before);
   const v=await R.preview(buyer.ctx,{party_id:buyer.personal_party_id,target});await R.confirm(buyer.ctx,{party_id:buyer.personal_party_id,target,preview_sha256:v.preview_sha256,read_confirmed:true,operation_key:key()});
   const d=await draw(p,10,op);assert.deepEqual(await draw(p,10,op),d);assert.equal((await W.summary(buyer.ctx,{party_id:buyer.personal_party_id})).available_points,before-2700);
   await assert.rejects(draw(p,1),{code:'LOTTERY_PARTICIPATION_LIMIT'});
   const grants=(await db.execute("SELECT id FROM redemption_records WHERE kind='GRANT' AND owner_party_id=?",[buyer.personal_party_id]))[0];for(const result of d.data.results)assert(grants.some(g=>g.id===result.grant_id));
  });
  await t.test('same actual winning interview cancels pending schedule on extension and fallback without redrawing',async()=>{
   const buyer=await S.registerActor('synthetic prize remedy');const performer=await S.actorCast(buyer);await W.open(buyer.ctx,{party_id:buyer.personal_party_id,rule_id:wr.id,rule_sha256:wr.content_sha256,operation_key:key()});
   const template={version:'synthetic-expired-prize',source_ref:'synthetic-only',title:'synthetic interview with explicit fallback',kind:'INTERVIEW',valid_days:90,exchange_points:null,capacity:20,available_until:'2099-01-01T00:00:00.000Z',terms:'synthetic no-slot fallback 600, not a published commercial promise',production:null,interview:{channel:'OPEN',project_ref:'synthetic-project',batch_ref:'synthetic-batch',min_halo:1,purpose:'PRIVATE',territory:'CN',extension_days:30,fallback_points:600},exposure:null};
   let stock=await request('/redemption/stock',producer,{body:{template,evidence_asset_ids:[evidence.id]}});stock=await request('/redemption/stock/'+stock.id+'/review',reviewer,{party:false,version:stock.object_version,body:{decision:'APPROVE',reason:'synthetic stock'}});
   let p=await issue('/redemption/pools',producer,{body:{config:config([{key:'exposure',kind:'INTERVIEW_OPEN',weight:10000,estimated_cost_minor:100}]),bindings:[{key:'exposure',stock_id:stock.id,point_back:0}],starts_at:'2020-01-01T00:00:00.000Z',ends_at:'2099-01-01T00:00:00.000Z',terms:'synthetic guaranteed interview for recovery test',cost_limit_single_minor:100,cost_limit_ten_minor:1000,evidence_asset_ids:[evidence.id]}});
   p=await review(p,reviewer,'RULES');p=await review(p,outsider,'FINANCE');p=await ageNotice(p);
   const drawKey=key(),risk=require('../src/modules/wallet/risk').createConsumerRisk(db,{resolvePrincipal:S.resolvePrincipal}),target={kind:'LOTTERY',pool_id:p.id,count:1,request_key:drawKey};
   const riskPreview=await risk.preview(buyer.ctx,{party_id:buyer.personal_party_id,target});await risk.confirm(buyer.ctx,{party_id:buyer.personal_party_id,target,preview_sha256:riskPreview.preview_sha256,read_confirmed:true,operation_key:key()});
   const d=await draw(p,1,drawKey,buyer),snapshot=structuredClone(d.data),grantId=d.data.results[0].grant_id;
   let originalGrant=await request('/redemption/grants/'+grantId,buyer);

   const ownProof=await S.upload(buyer,'CONSENT_EVIDENCE');await S.grant(reviewer,'ARTIST_REVIEW_HALO');
   let halo=await performer.repo.requestHalo(buyer.ctx,{party_id:buyer.personal_party_id,person_id:performer.person.id,level:1,ownership_promise:true,evidence_asset_ids:[ownProof.id],service_id:null,operation_key:key()});
   await performer.repo.review(reviewer.ctx,{person_id:performer.person.id,record_id:halo.id,expected_version:halo.object_version,decision:'APPROVE',reason:'synthetic independent halo',operation_key:key()});
   originalGrant=await request('/redemption/grants/'+grantId+'/bind',buyer,{version:originalGrant.object_version,body:{person_id:performer.person.id,avatar_id:performer.avatar.id,cast:performer.roster.cast[0],profile_id:null}});
   await request('/redemption/grants/'+grantId+'/evidence-submissions',producer,{version:originalGrant.object_version,body:{asset_id:evidence.id,purpose:'SCHEDULE'}});
   const proposal=g=>request('/redemption/grants/'+grantId+'/deliveries',outsider,{party:false,version:g.object_version,body:{starts_at:new Date(Date.now()+3600000).toISOString(),ends_at:new Date(Date.now()+7200000).toISOString(),reference:'synthetic same-winning interview slot',evidence_asset_id:evidence.id}});
   const open=g=>request('/redemption/grants/'+grantId+'/remedies',buyer,{version:g.object_version,body:{reason:'synthetic no acceptable slot'}});
   const resolve=(r,decision,operation=key())=>request('/redemption/remedies/'+r.id+'/review',reviewer,{operation,party:false,version:r.object_version,body:{decision,reason:'independent same-winning remedy',evidence_asset_id:evidence.id}});
   const schedule1=await proposal(originalGrant),first=await open(originalGrant),extendKey=key();await resolve(first,'EXTEND_ONCE',extendKey);await resolve(first,'EXTEND_ONCE',extendKey);
   let g=await request('/redemption/grants/'+grantId,buyer);const schedule2=await proposal(g),second=await open(g),before=await request('/wallet/summary',buyer),returnKey=key();await resolve(second,'RETURN_POINTS',returnKey);await resolve(second,'RETURN_POINTS',returnKey);
   const RC=require('../src/modules/redemption/context');for(const s of [schedule1,schedule2])assert.equal((await db.withTransaction(tx=>RC.load(tx,s.id,'SCHEDULE'))).current_status,'CANCELLED');
   const after=await request('/wallet/summary',buyer);assert.equal(after.available_points-before.available_points,600);assert.equal(after.qualifying_growth,before.qualifying_growth);
   assert.deepEqual(await draw(p,1,drawKey,buyer),d);assert.deepEqual((await request('/redemption/draws/'+d.id,buyer)).data,snapshot);
   const WC=require('../src/modules/wallet/context'),stake=await db.withTransaction(tx=>WC.load(tx,d.data.hold_id,'POINT_HOLD'));assert.equal(stake.current_status,'SPENT');assert.equal(stake.data.points,300);
   await fs.writeFile(path.resolve(__dirname,'../../../../.local/lottery-pending-remedy-journey.json'),JSON.stringify({synthetic_only:true,pool_id:p.id,draw_id:d.id,grant_id:grantId,schedule_ids:[schedule1.id,schedule2.id],remedy_ids:[first.id,second.id],stake_points:300,fallback_points:600,cancelled_both_schedules:true,draw_and_stake_unchanged:true,no_frontend:true},null,2));
  });
  await t.test('same drawn interview expires then receives one reviewed fallback; retired-pool replay preserves original winners and stake',async()=>{
   const buyer=await S.registerActor('synthetic prize remedy');await S.actorCast(buyer);await W.open(buyer.ctx,{party_id:buyer.personal_party_id,rule_id:wr.id,rule_sha256:wr.content_sha256,operation_key:key()});
   const template={version:'synthetic-expired-prize',source_ref:'synthetic-only',title:'synthetic interview with explicit fallback',kind:'INTERVIEW',valid_days:90,exchange_points:null,capacity:20,available_until:'2099-01-01T00:00:00.000Z',terms:'synthetic no-slot fallback 600, not a published commercial promise',production:null,interview:{channel:'OPEN',project_ref:'synthetic-project',batch_ref:'synthetic-batch',min_halo:1,purpose:'PRIVATE',territory:'CN',extension_days:30,fallback_points:600},exposure:null};
   let stock=await request('/redemption/stock',producer,{body:{template,evidence_asset_ids:[evidence.id]}});stock=await request('/redemption/stock/'+stock.id+'/review',reviewer,{party:false,version:stock.object_version,body:{decision:'APPROVE',reason:'synthetic stock'}});
   let p=await issue('/redemption/pools',producer,{body:{config:config([{key:'exposure',kind:'INTERVIEW_OPEN',weight:10000,estimated_cost_minor:100}]),bindings:[{key:'exposure',stock_id:stock.id,point_back:0}],starts_at:'2020-01-01T00:00:00.000Z',ends_at:'2099-01-01T00:00:00.000Z',terms:'synthetic guaranteed interview for recovery test',cost_limit_single_minor:100,cost_limit_ten_minor:1000,evidence_asset_ids:[evidence.id]}});
   p=await review(p,reviewer,'RULES');p=await review(p,outsider,'FINANCE');p=await ageNotice(p);
   const drawKey=key(),risk=require('../src/modules/wallet/risk').createConsumerRisk(db,{resolvePrincipal:S.resolvePrincipal}),target={kind:'LOTTERY',pool_id:p.id,count:1,request_key:drawKey};
   const riskPreview=await risk.preview(buyer.ctx,{party_id:buyer.personal_party_id,target});await risk.confirm(buyer.ctx,{party_id:buyer.personal_party_id,target,preview_sha256:riskPreview.preview_sha256,read_confirmed:true,operation_key:key()});
   const d=await draw(p,1,drawKey,buyer),snapshot=structuredClone(d.data),grantId=d.data.results[0].grant_id;
   const originalGrant=await request('/redemption/grants/'+grantId,buyer);
   await request('/redemption/pools/'+p.id+'/retirement',reviewer,{party:false,version:p.object_version,body:{reason:'synthetic no more slots'}});
   const A=require('../src/modules/artists/context'),previous=A.now;A.now=async()=>new Date(Date.now()+91*86400000).toISOString();
   try{
    assert.equal((await request('/redemption/grants/'+grantId,buyer)).effective_status,'EXPIRED');
    const open=async(g,operation=key())=>request('/redemption/grants/'+g.id+'/remedies',buyer,{operation,version:g.object_version,body:{reason:'synthetic expired, no slot supplied'}});
    const reviewRemedy=(r,decision,operation=key(),who=reviewer)=>request('/redemption/remedies/'+r.id+'/review',who,{operation,party:false,version:r.object_version,body:{decision,reason:'synthetic independent remedy',evidence_asset_id:evidence.id}});
    const first=await open(originalGrant);await assert.rejects(reviewRemedy(first,'RETURN_POINTS',key(),producer),{code:'SELF_REVIEW_FORBIDDEN'});
    await reviewRemedy(first,'REJECT');let restored=await request('/redemption/grants/'+grantId,buyer);assert.equal(restored.current_status,'AVAILABLE');assert.equal(restored.effective_status,'EXPIRED');assert.equal(restored.data.expires_at,originalGrant.data.expires_at);
    const remedyKey=key(),remedy=await open(restored,remedyKey);assert.equal((await open(restored,remedyKey)).id,remedy.id);
    const before=await request('/wallet/summary',buyer),reviewKey=key();await reviewRemedy(remedy,'RETURN_POINTS',reviewKey);await reviewRemedy(remedy,'RETURN_POINTS',reviewKey);
    const after=await request('/wallet/summary',buyer);assert.equal(after.available_points-before.available_points,600);assert.equal(after.qualifying_growth,before.qualifying_growth);
    const granted=await request('/redemption/grants/'+grantId,buyer);assert.equal(granted.current_status,'POINTS_RETURNED');await assert.rejects(open(granted),{code:'REWARD_REMEDY_NOT_AVAILABLE'});
    assert.deepEqual(await draw(p,1,drawKey,buyer),d);await assert.rejects(draw(p,1,key(),buyer),{code:'LOTTERY_NOT_OPEN'});assert.deepEqual((await request('/redemption/draws/'+d.id,buyer)).data,snapshot);
    const WC=require('../src/modules/wallet/context'),stake=await db.withTransaction(tx=>WC.load(tx,d.data.hold_id,'POINT_HOLD'));assert.equal(stake.current_status,'SPENT');assert.equal(stake.data.points,300);
    await fs.writeFile(path.resolve(__dirname,'../../../../.local/pm01-lottery-remedy.json'),JSON.stringify({synthetic_only:true,pool_id:p.id,draw_id:d.id,grant_id:grantId,remedy_id:remedy.id,stake_points:300,fallback_points:600,grant_status:granted.current_status,original_draw_unchanged:true,duplicate_reward:false,limits:['synthetic guaranteed pool and fallback amounts','isolated expiry clock','no actual exposure delivery or frontend']},null,2));
   }finally{A.now=previous;}
  });
  await require('./support/lottery-interview-nonselection.cjs')({t,db,S,W,wr,request,issue,config,review,draw,ageNotice,evidence});
  await t.test('V3 replays only historical results and refuses new pools and draws',async()=>assert.ok(await verify()>0));
  await fs.writeFile(path.resolve(__dirname,'../../../../.local/redemption-lottery-http-fixtures.json'),JSON.stringify({synthetic_only:true,cases:fixtures},null,2));
 }finally{if(history)await history.stopApis();if(server)await new Promise(r=>server.close(r));if(db)await db.close();await control.query('DROP DATABASE IF EXISTS '+mysql.escapeId(name));await control.end();}
});
