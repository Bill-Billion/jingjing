 'use strict';
const express=require('express');
const {randomUUID}=require('node:crypto');
const {createAuthRepository}=require('../modules/auth/repository');
const {createPartyRepository}=require('../modules/party/repository');
const {createGovernanceRepository}=require('../modules/governance/repository');
const {createReadinessRepository}=require('../modules/providers/readiness');
const {createBusinessGate}=require('../modules/governance/business-gate');
const {createSupplyRouter}=require('./supply-routes');
const {createLicensingRouter}=require('./licensing-routes');
const {createOperationsRouter,mysqlReady}=require('./operations');
const {error,shape,ref,id,version}=require('../modules/party/policy');
function createAccountApi({db,secret,sms,authSettings={},allowedOrigins=[],governanceEnvironment='SANDBOX',governanceBindings={},supplyEnv={},supplyStorageFactory,tradeEnv=supplyEnv,tradeProvidersFactory,productionProviderFactory,artistIdentityProviderFactory,nativeIdentityProviderFactory,ordinaryIdentityTransport,ordinaryIdentityNow,sandboxSigning}) {
 const auth=createAuthRepository(db,{secret,sms,settings:authSettings});
 const principals=new WeakMap();
 const party=createPartyRepository(db,{resolvePrincipal:async req=>principals.get(req)||null});
 // Public governance routes are read only. Privileged writes use the authenticated service.
 const governance=createGovernanceRepository(db,{resolvePrincipal:async req=>principals.get(req)||null});
 const gate=createBusinessGate({governance,readiness:createReadinessRepository(db),environment:governanceEnvironment,bindings:governanceBindings});
 const app=express();app.disable('x-powered-by');app.disable('etag');app.set('trust proxy',false);app.set('query parser','simple');
 const wrap=fn=>(req,res,next)=>Promise.resolve().then(()=>fn(req,res)).catch(next);
 app.use((req,res,next)=>{
  req.requestId=randomUUID();res.set('X-Request-Id',req.requestId);res.set('Cache-Control','no-store');
  try{if(req.get('X-Request-Id'))req.requestId=ref(req.get('X-Request-Id'));res.set('X-Request-Id',req.requestId);next();}catch(e){next(e);}
 });
 app.use((req,res,next)=>{
  const origin=req.get('Origin');
  if(origin&&allowedOrigins.includes(origin)){res.set('Access-Control-Allow-Origin',origin);res.vary('Origin');res.set('Access-Control-Allow-Headers','Authorization, Content-Type, X-Request-Id, X-Acting-Party, Idempotency-Key, If-Match, Range');res.set('Access-Control-Allow-Methods','GET,POST,PUT,PATCH,DELETE,OPTIONS');res.set('Access-Control-Expose-Headers','X-Request-Id, ETag, Retry-After, Content-Range, Accept-Ranges, Content-Length, Content-Disposition');}
  if(req.method==='OPTIONS'){if(!origin||!allowedOrigins.includes(origin))return next(error('ORIGIN_NOT_ALLOWED',403));return res.status(204).end();}next();
 });
 const trade=require('./trade-routes').createTradeRouters({db,resolvePrincipal:async req=>principals.get(req)||null,env:tradeEnv,providersFactory:tradeProvidersFactory,storageFactory:supplyStorageFactory});
 app.use('/api/v1/trade/notifications',trade.callbacks);
 app.use('/api/v1/trade',express.json({limit:'64kb',strict:true}));
 app.use('/api/v1/licensing',express.json({limit:'64kb',strict:true}));
 app.use('/api/v1/directory',express.json({limit:'64kb',strict:true}));
 app.use('/api/v1/product-catalog',express.json({limit:'64kb',strict:true}));
 app.use('/api/v1/notices',express.json({limit:'64kb',strict:true}));
 app.use('/api/v1/stock',express.json({limit:'64kb',strict:true}));
 app.use('/api/v1/redemption',express.json({limit:'128kb',strict:true}));
 app.use('/api/v1/engagement',express.json({limit:'128kb',strict:true}));
 app.use('/api/v1/wallet',express.json({limit:'64kb',strict:true}));
 app.use('/api/v1/auditions',express.json({limit:'64kb',strict:true}));
 app.use('/api/v1/supply',express.json({limit:'64kb',strict:true}));
 app.use('/api/v1/finance',express.json({limit:'128kb',strict:true}));
 app.use('/api/v1/projects',express.json({limit:'128kb',strict:true}));
 app.use('/api/v1/customization-requests',express.json({limit:'64kb',strict:true}));
 app.use('/api/v1/operations/customization-requests',express.json({limit:'64kb',strict:true}));
 app.use(express.json({limit:'16kb',strict:true}));
 app.use(createOperationsRouter({databaseReady:mysqlReady(db)}));
 const meta=req=>({request_id:req.requestId,actor:req.account?{account_id:req.account.id}:null,acting_party:req.actingParty||null});
 function reply(req,res,data,status=200){res.status(status).json({meta:meta(req),data});}
 const key=req=>ref(req.get('Idempotency-Key'));
 function expected(req){const value=req.get('If-Match');if(!value)throw error('EXPECTED_VERSION_REQUIRED',428);if(!/^"[1-9][0-9]*"$/.test(value))throw error('INVALID_VERSION',400);return version(Number(value.slice(1,-1)));}
 function acting(req){const header=req.get('X-Acting-Party');if(!header)throw error('ACTING_PARTY_REQUIRED',400);id(header);if(header!==req.params.party_id)throw error('ACTING_PARTY_MISMATCH',403);req.actingParty=header;return header;}
 function page(req,scope){
  shape(req.query,['cursor','limit']);const limit=req.query.limit===undefined?20:Number(req.query.limit);
  if(!Number.isInteger(limit)||limit<1||limit>100||Array.isArray(req.query.limit))throw error('INVALID_LIMIT',400);
  let after='';if(req.query.cursor!==undefined){try{
   if(typeof req.query.cursor!=='string'||req.query.cursor.length>512)throw Error();
   const [encoded,mac,extra]=req.query.cursor.split('.');if(extra||!encoded||!mac||!/^[a-f0-9]{64}$/.test(mac))throw Error();
   if(!auth.secure.matches(auth.secure.digest('cursor',[req.account.id,scope,encoded]),mac))throw Error();
   after=id(Buffer.from(encoded,'base64url').toString('utf8'));
  }catch{throw error('INVALID_CURSOR',400);}}
  return {after,limit};
 }
 function pageData(req,scope,rows,limit,identity,transform=x=>x){const more=rows.length>limit,items=rows.slice(0,limit);let next=null;
  if(more){const encoded=Buffer.from(identity(items.at(-1))).toString('base64url');next=encoded+'.'+auth.secure.digest('cursor',[req.account.id,scope,encoded]);}
  return {items:items.map(transform),next_cursor:next};
 }
 const partyData=p=>({id:p.party_id,kind:p.kind,display_name:p.display_name,current_status:p.current_status,object_version:p.object_version,capabilities:p.capabilities.map(c=>({code:c.code,current_status:c.current_status,allowed_actions:[]})),allowed_actions:p.allowed_actions});
 const membershipData=(p,accountId)=>({id:p.membership_id,account_id:accountId,party_id:p.party_id,current_status:'ACTIVE',roles:[p.role],object_version:p.membership_version,allowed_actions:[]});
 app.post('/api/v1/auth/sms-challenges',wrap(async(req,res)=>reply(req,res,await auth.challenge(req.body,key(req),req.socket.remoteAddress))));
 app.post('/api/v1/auth/sessions',wrap(async(req,res)=>{const data=await auth.login(req.body,key(req),req.socket.remoteAddress);req.account={id:data.account.id};reply(req,res,data);}));
 app.use('/api/v1',(req,res,next)=>{
  Promise.resolve().then(async()=>{
   const header=req.get('Authorization');if(!header||!/^Bearer [A-Za-z0-9_-]{43}$/.test(header))throw error('AUTHENTICATION_REQUIRED',401);
   req.token=header.slice(7);req.account=await auth.resolve(req.token,{allowRevoked:req.method==='DELETE'&&req.path==='/auth/sessions/current',allowInactiveStatus:req.method==='GET'&&req.path==='/me'});principals.set(req,{subject_ref:req.account.subject_ref,request_id:req.requestId});
  }).then(()=>next(),next);
 });
 app.use('/api/v1/me/phone-changes',require('./phone-change-routes').createPhoneChangeRouter({phoneChanges:auth.phoneChanges}));
 app.use('/api/v1',(req,res,next)=>require('../modules/guardians/gate').enforce(db,req.account,req.path,req.method).then(()=>next(),next));
 const ordinaryIdentity=require('../modules/auth/ordinary-identity').createOrdinaryIdentity({
  db,secure:auth.secure,env:supplyEnv,transport:ordinaryIdentityTransport,now:ordinaryIdentityNow,
 });
 app.get('/api/v1/me/identity-verification',wrap(async(req,res)=>{
  shape(req.query,[]);if(req.get('X-Acting-Party'))throw error('ACTING_PARTY_NOT_ALLOWED',400);
  reply(req,res,await ordinaryIdentity.read(req.account.id));
 }));
 app.post('/api/v1/me/identity-verification',wrap(async(req,res)=>{
  shape(req.query,[]);if(req.get('X-Acting-Party'))throw error('ACTING_PARTY_NOT_ALLOWED',400);
  reply(req,res,await ordinaryIdentity.submit(req.account.id,req.body,key(req)));
 }));
 app.use('/api/v1',require('./phase3-routes').createPhase3Router({db,resolvePrincipal:async req=>principals.get(req)||null,env:supplyEnv,storageFactory:supplyStorageFactory}));
 app.use('/api/v1/guardians',require('./guardian-routes').createGuardianRouter({db,resolvePrincipal:async req=>principals.get(req)||null,env:supplyEnv,storageFactory:supplyStorageFactory}));
 app.use('/api/v1/me/business',require('./personal-center-routes').createPersonalCenterRouter({db,resolvePrincipal:async req=>principals.get(req)||null,secret}));
 app.use('/api/v1/me/collections',require('./collections-routes').createCollectionsRouter({db,resolvePrincipal:async req=>principals.get(req)||null,secret,env:supplyEnv}));
 app.get('/api/v1/me',wrap(async(req,res)=>{res.set('ETag','"'+req.account.object_version+'"');reply(req,res,auth.accountData(req.account));}));
 app.delete('/api/v1/auth/sessions/current',wrap(async(req,res)=>{shape(req.body||{},[]);key(req);reply(req,res,await auth.revoke(req.token));}));
 app.get('/api/v1/me/parties',wrap(async(req,res)=>{
  const scope='parties',p=page(req,scope),rows=await party.listParties(req,{after:p.after,limit:p.limit+1});
  reply(req,res,pageData(req,scope,rows,p.limit,x=>x.party_id,x=>({party:partyData(x),membership:membershipData(x,req.account.id)})));
 }));
 app.get('/api/v1/me/parties/:party_id',wrap(async(req,res)=>{
  shape(req.query,[]);if(req.get('X-Acting-Party'))throw error('ACTING_PARTY_NOT_ALLOWED',400);
  const row=await party.getMembership(req,req.params.party_id);
  reply(req,res,{party:partyData(row),membership:membershipData(row,req.account.id)});
 }));
 app.post('/api/v1/organizations',wrap(async(req,res)=>{shape(req.body,['display_name']);reply(req,res,await party.createOrganization(req,{display_name:req.body.display_name,operation_key:key(req)}));}));
 app.get('/api/v1/parties/:party_id',wrap(async(req,res)=>{
  const partyId=acting(req),rows=await party.listParties(req,{partyId,limit:1});if(!rows.length)throw error('PARTY_NOT_FOUND',404);
  res.set('ETag','"'+rows[0].object_version+'"');reply(req,res,partyData(rows[0]));
 }));
 app.patch('/api/v1/parties/:party_id',wrap(async(req,res)=>{
  const partyId=acting(req);shape(req.body,['display_name']);
  const data=await party.changeDisplayName(req,{party_id:partyId,display_name:req.body.display_name,operation_key:key(req),expected_version:expected(req)});
  res.set('ETag','"'+data.object_version+'"');reply(req,res,data);
 }));
 app.post('/api/v1/parties/:party_id/capabilities',wrap(async(req,res)=>{
  const partyId=acting(req);shape(req.body,['code']);const row=await party.requestCapability(req,{party_id:partyId,code:req.body.code,operation_key:key(req)});
  reply(req,res,{code:row.code,current_status:row.current_status,allowed_actions:[]});
 }));
 app.get('/api/v1/me/invitations',wrap(async(req,res)=>{
  const scope='invitations',p=page(req,scope),rows=await party.listInvitations(req,{after:p.after,limit:p.limit+1});
  reply(req,res,pageData(req,scope,rows,p.limit,x=>x.id,x=>({invitation_id:x.id,party_id:x.party_id,inviter_account_id:x.inviter_account_id,current_status:x.current_status,object_version:x.object_version,expires_at:x.expires_at.replace(' ','T')+'Z'})));
 }));
 app.get('/api/v1/parties/:party_id/members',wrap(async(req,res)=>{
  const partyId=acting(req),scope='members:'+partyId,p=page(req,scope),rows=await party.listMembers(req,partyId,{after:p.after,limit:p.limit+1});reply(req,res,pageData(req,scope,rows,p.limit,x=>x.id));
 }));
 app.get('/api/v1/parties/:party_id/representatives',wrap(async(req,res)=>{
  const partyId=acting(req),scope='representatives:'+partyId,p=page(req,scope),rows=await party.listRepresentations(req,partyId,{after:p.after,limit:p.limit+1});reply(req,res,pageData(req,scope,rows,p.limit,x=>x.id));
 }));
 app.post('/api/v1/parties/:party_id/representatives',wrap(async(req,res)=>{
  const partyId=acting(req);shape(req.body,['account_id','scope','expires_at']);reply(req,res,await party.offerRepresentation(req,{party_id:partyId,...req.body,operation_key:key(req)}));
 }));
 app.post('/api/v1/parties/:party_id/representatives/:representation_id/actions',wrap(async(req,res)=>{
  const partyId=acting(req);shape(req.body,['action']);reply(req,res,await party.actRepresentation(req,{party_id:partyId,representation_id:id(req.params.representation_id),action:req.body.action,expected_version:expected(req),operation_key:key(req)}));
 }));
 app.post('/api/v1/parties/:party_id/invitations',wrap(async(req,res)=>{
  const partyId=acting(req);shape(req.body,['invitee_account_id','expires_at']);reply(req,res,await party.inviteMember(req,{party_id:partyId,...req.body,operation_key:key(req)}));
 }));
 app.post('/api/v1/parties/:party_id/invitations/:invitation_id/responses',wrap(async(req,res)=>{
  const partyId=acting(req);id(req.params.invitation_id);shape(req.body,['decision']);reply(req,res,await party.respondInvitation(req,{party_id:partyId,invitation_id:req.params.invitation_id,decision:req.body.decision,expected_version:expected(req),operation_key:key(req)}));
 }));
 app.post('/api/v1/parties/:party_id/invitations/:invitation_id/revocations',wrap(async(req,res)=>{
  const partyId=acting(req);id(req.params.invitation_id);shape(req.body||{},[]);reply(req,res,await party.revokeInvitation(req,{party_id:partyId,invitation_id:req.params.invitation_id,expected_version:expected(req),operation_key:key(req)}));
 }));
 app.delete('/api/v1/parties/:party_id/members/:account_id',wrap(async(req,res)=>{
  const partyId=acting(req);id(req.params.account_id);shape(req.body||{},[]);reply(req,res,await party.removeMember(req,{party_id:partyId,account_id:req.params.account_id,expected_version:expected(req),operation_key:key(req)}));
 }));
 function contentParty(req){
  const value=req.get('X-Acting-Party');if(!value)throw error('ACTING_PARTY_REQUIRED',400);
  req.actingParty=id(value);return req.actingParty;
 }
 // Sensitive content is always returned after a fresh permission check, never as an implicit 304.
 function contentReply(req,res,data){res.status(200).type('application/json').end(JSON.stringify({meta:meta(req),data}));}
 app.get('/api/v1/contract-snapshots/:snapshot_id/content',wrap(async(req,res)=>{
  shape(req.query,[]);
  const data=await governance.readSnapshotForParty(req,{snapshot_id:req.params.snapshot_id,party_id:contentParty(req)});
  contentReply(req,res,data);
 }));
 app.get('/api/v1/contract-snapshots/:snapshot_id/business-readiness',wrap(async(req,res)=>{
  shape(req.query,['action']);
  const data=await gate.check(req,{snapshot_id:req.params.snapshot_id,party_id:contentParty(req),action:req.query.action});
  contentReply(req,res,data);
 }));
 app.get('/api/v1/rule-versions/:rule_version_id/content',wrap(async(req,res)=>{
  shape(req.query,['snapshot_id']);id(req.params.rule_version_id);id(req.query.snapshot_id);
  const saved=await governance.readSnapshotForParty(req,{snapshot_id:req.query.snapshot_id,party_id:contentParty(req)});
  const data=saved.rule_contents.find(rule=>rule.id===req.params.rule_version_id);
  if(!data)throw error('RULE_NOT_FOUND',404);
  contentReply(req,res,data);
 }));
 if(governanceEnvironment==='SANDBOX' && sandboxSigning?.belongsTo(db)) {
  const signingPath='/api/v1/testing/esign/:snapshot_id';
  const signingScope=req=>{
   if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress))throw error('NOT_FOUND',404);
   return {snapshot_id:id(req.params.snapshot_id),party_id:contentParty(req)};
  };
  app.get(signingPath,wrap(async(req,res)=>{
   shape(req.query,[]);
   reply(req,res,await sandboxSigning.read(governance,req,signingScope(req)));
  }));
  app.post(signingPath,wrap(async(req,res)=>{
   shape(req.query,[]);shape(req.body,['snapshot_sha256']);
   try {
    reply(req,res,await sandboxSigning.start(governance,req,signingScope(req),req.body.snapshot_sha256,key(req)));
   } catch(e) {
    if(e.code!=='PROVIDER_OUTCOME_UNKNOWN')throw e;
    res.status(503).json({meta:meta(req),error:{code:e.code,message:'模拟回执结果未知，请读取原记录再核对',retryable:true,details:[]}});
   }
  }));
  app.post(signingPath+'/reconcile',wrap(async(req,res)=>{
   shape(req.query,[]);shape(req.body||{},[]);
   reply(req,res,await sandboxSigning.reconcile(governance,req,signingScope(req)));
  }));
 }
 app.use('/api/v1',require('./customization-routes').createCustomizationRouter({db,resolvePrincipal:async req=>principals.get(req)||null,secret,env:supplyEnv,storageFactory:supplyStorageFactory}));
 app.use('/api/v1/media',require('./media-routes').createMediaRouter({db,resolvePrincipal:async req=>principals.get(req)||null,env:supplyEnv,storageFactory:supplyStorageFactory}));
 app.use('/api/v1/privacy',require('./privacy-routes').createPrivacyRouter({db,resolvePrincipal:async req=>principals.get(req)||null,env:supplyEnv,storageFactory:supplyStorageFactory}));
 app.use('/api/v1/invoices',require('./invoice-routes').createInvoiceRouter({db,resolvePrincipal:async req=>principals.get(req)||null,env:supplyEnv,storageFactory:supplyStorageFactory}));
 app.use('/api/v1/infringement',require('./infringement-routes').createInfringementRouter({db,resolvePrincipal:async req=>principals.get(req)||null,env:supplyEnv,storageFactory:supplyStorageFactory}));
 app.use('/api/v1/support',require('./support-routes').createSupportRouter({db,resolvePrincipal:async req=>principals.get(req)||null,env:supplyEnv,storageFactory:supplyStorageFactory}));
 app.use('/api/v1/operations',require('./business-operations-routes').createBusinessOperationsRouter({db,resolvePrincipal:async req=>principals.get(req)||null}));
 app.use('/api/v1/finance/daily-reconciliations',require('./reconciliation-routes').createReconciliationRouter({db,resolvePrincipal:async req=>principals.get(req)||null,env:supplyEnv,storageFactory:supplyStorageFactory}));
 app.use('/api/v1/finance',require('./settlement-routes').createSettlementRouter({db,resolvePrincipal:async req=>principals.get(req)||null,env:supplyEnv,storageFactory:supplyStorageFactory}));
 app.use('/api/v1/projects',require('./projects-routes').createProjectsRouter({db,resolvePrincipal:async req=>principals.get(req)||null,env:supplyEnv,storageFactory:supplyStorageFactory}));
 app.use('/api/v1/production',require('./production-routes').createProductionRouter({db,resolvePrincipal:async req=>principals.get(req)||null,env:supplyEnv,storageFactory:supplyStorageFactory,providerFactory:productionProviderFactory,artistIdentityProviderFactory}));
 app.use('/api/v1/gigs',require('./gigs-routes').createGigsRouter({db,resolvePrincipal:async req=>principals.get(req)||null,env:supplyEnv,storageFactory:supplyStorageFactory}));
 app.use('/api/v1/trade',trade.router);
 app.use('/api/v1/discovery',require('./discovery-routes').createDiscoveryRouter({db,resolvePrincipal:async req=>principals.get(req)||null,secret}));
 app.use('/api/v1/directory',require('./directory-routes').createDirectoryRouter({db,resolvePrincipal:async req=>principals.get(req)||null,env:supplyEnv,storageFactory:supplyStorageFactory}));
 app.use('/api/v1/product-catalog',require('./product-catalog-routes').createProductCatalogRouter({db,resolvePrincipal:async req=>principals.get(req)||null}));
 app.use('/api/v1/notices',require('./notices-routes').createNoticesRouter({db,resolvePrincipal:async req=>principals.get(req)||null,env:supplyEnv,storageFactory:supplyStorageFactory}));
 app.use('/api/v1/stock',require('./stock-routes').createStockRouter({db,resolvePrincipal:async req=>principals.get(req)||null,env:supplyEnv,storageFactory:supplyStorageFactory}));
 app.use('/api/v1/engagement',require('./engagement-routes').createEngagementRouter({db,resolvePrincipal:async req=>principals.get(req)||null,env:supplyEnv,storageFactory:supplyStorageFactory}));
 app.use('/api/v1/redemption',require('./redemption-routes').createRedemptionRouter({db,resolvePrincipal:async req=>principals.get(req)||null,env:supplyEnv,storageFactory:supplyStorageFactory}));
 app.use('/api/v1/cocreation',require('./cocreation-routes').createCocreationRouter({db,resolvePrincipal:async req=>principals.get(req)||null,env:supplyEnv,storageFactory:supplyStorageFactory,customizationMerchantPartyId:tradeEnv.CUSTOMIZATION_MERCHANT_PARTY_ID||null}));
 app.use('/api/v1/wallet',require('./recharge-refund-routes').createRechargeRefundRouter({db,env:supplyEnv,storageFactory:supplyStorageFactory,resolvePrincipal:async req=>principals.get(req)||null}));
 app.use('/api/v1/wallet',require('./wallet-routes').createWalletRouter({db,resolvePrincipal:async req=>principals.get(req)||null}));
 app.use('/api/v1/auditions',require('./auditions-routes').createAuditionsRouter({db,resolvePrincipal:async req=>principals.get(req)||null,env:supplyEnv,storageFactory:supplyStorageFactory}));
 app.use('/api/v1/licensing',createLicensingRouter({db,resolvePrincipal:async req=>principals.get(req)||null,env:supplyEnv,storageFactory:supplyStorageFactory}));
 app.use('/api/v1/artists',require('./artist-routes').createArtistRouter({db,resolvePrincipal:async req=>principals.get(req)||null,env:supplyEnv,storageFactory:supplyStorageFactory,identityProviderFactory:artistIdentityProviderFactory,nativeIdentityProviderFactory,secure:auth.secure}));
 app.use('/api/v1/supply',createSupplyRouter({db,resolvePrincipal:async req=>principals.get(req)||null,env:supplyEnv,storageFactory:supplyStorageFactory}));
 app.use((req,res,next)=>next(error('NOT_FOUND',404)));
 app.use((e,req,res,next)=>{
  // Never expose SQL, upstream bodies, phone, code, token or request body.
  const client=Number.isInteger(e.status)&&e.status>=400&&e.status<500;
  const safeCode=typeof e.code==='string'&&/^[A-Z][A-Z0-9_]*$/.test(e.code);
  const status=e.type==='entity.parse.failed'?400:e.type==='entity.too.large'?413:client?e.status:503;
  const code=e.type==='entity.parse.failed'?'INVALID_JSON':e.type==='entity.too.large'?'BODY_TOO_LARGE':((client&&safeCode)||['SMS_NOT_READY','SMS_CHALLENGE_UNAVAILABLE','COMMIT_OUTCOME_UNKNOWN','CUSTODY_PROVIDER_NOT_CONNECTED'].includes(e.code)?e.code:'SERVICE_UNAVAILABLE');
  // Retry the original operation only; this flag never proves a failed commit or authorizes a new key.
  const retryable=['IDEMPOTENCY_IN_PROGRESS','COMMIT_OUTCOME_UNKNOWN','RATE_LIMITED'].includes(code);
  if(code==='RATE_LIMITED'&&Number.isSafeInteger(e.retryAfter)&&e.retryAfter>0)res.set('Retry-After',String(e.retryAfter));
  const message=code==='CUSTODY_PROVIDER_NOT_CONNECTED'?'资金托管服务尚未接通，暂不能充值':code==='RATE_LIMITED'?'请求过于频繁，请等待后重试':retryable?'操作结果尚未确认，请稍后重试原请求':status===503?'服务暂不可用，请稍后核对状态':'请求未通过校验或权限检查';
  // Only known form roots/field identifiers and fixed reason codes may leave this boundary.
  // Never reflect a story answer, SQL, provider response or arbitrary thrown details.
  const formReasons=['REQUIRED','INVALID_CHOICE','TOO_LONG','INVALID_TYPE','ATTACHMENT_NOT_SUPPORTED','ATTACHMENT_SUBMISSION_NOT_READY','UNKNOWN_FIELD','TOO_LARGE'];
  const details=code==='CUSTOMIZATION_VALIDATION_FAILED'&&Array.isArray(e.details)
   ?e.details.slice(0,40).filter(d=>d&&typeof d.field==='string'&&/^(answers|responses)(?:\.[a-z][a-z0-9_]{0,63})?$/.test(d.field)&&formReasons.includes(d.reason)).map(d=>({field:d.field,reason:d.reason}))
   :code==='NOTICE_NOT_OPEN'&&e.noticeWithdrawn===true?[{field:'notice',reason:'WITHDRAWN'}]:[];
  res.status(status).json({meta:meta(req),error:{code,message,retryable,details}});
 });
 return app;
}
module.exports={createAccountApi};
