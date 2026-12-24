'use strict';
const {identityConfig,ready}=require('../providers/volc-controlled');

const {randomUUID,createHash}=require('node:crypto');
const {error,id,ref,shape}=require('../party/policy');
const {adultCertificate}=require('../auth/ordinary-identity');
const {createNativeIdentityProvider}=require('../providers/volc-identity-native');
const C=require('./context');

const consentVersion='PM04_ACTIVE_LIVENESS_TRIAL_V1';
const ongoing=new Set(['STARTING','READY','UNKNOWN']);
const latestSql=`SELECT * FROM artist_native_identity_sessions WHERE trial_id=? AND account_id=? AND person_id=?
  ORDER BY created_at DESC,id DESC LIMIT 1`;
function config(env){
 const batch=env.PM04_NATIVE_IDENTITY_TRIAL_ID;
 const role=env.PM04_NATIVE_IDENTITY_ROLE;
 const ends=Date.parse(env.PM04_NATIVE_IDENTITY_ENDS_AT||'');
 const limit=Number(env.PM04_NATIVE_IDENTITY_MAX_ATTEMPTS);
 const accounts=(env.PM04_NATIVE_IDENTITY_ACCOUNT_IDS||'').split(',').map(v=>v.trim()).filter(Boolean);
 const credentials={accessKeyId:env.VOLC_ACCESS_KEY_ID?.trim(),secretKey:env.VOLC_SECRET_ACCESS_KEY?.trim()};
 if(env.NODE_ENV!=='test'||env.PM04_NATIVE_IDENTITY_ENABLED!=='true'||!batch||!/^[A-Za-z0-9_-]{1,96}$/.test(batch)
   ||!/^trn:iam::\d+:role\/[A-Za-z0-9_-]+$/.test(role||'')||!Number.isFinite(ends)
   ||!Number.isInteger(limit)||limit<1||limit>3||!accounts.length||accounts.length>3
   ||!accounts.every(x=>/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(x))
   ||!credentials.accessKeyId||!credentials.secretKey)return null;
 const revision=createHash('sha256').update(JSON.stringify([batch,role,ends,limit,[...new Set(accounts)].sort(),credentials.accessKeyId])).digest('hex');
 return {batch,role,ends,limit,allowed:new Set(accounts),credentials,revision};
}
function dto(available,row,now){
 return {available,session:row?{id:row.id,status:ongoing.has(row.outcome)&&Number(row.expires_ms)<=now?'EXPIRED':row.outcome,
  expires_at:new Date(Number(row.expires_ms)).toISOString(),artist_record_id:row.artist_record_id||null}:null};
}
function createArtistNativeIdentity({db,repo,resolvePrincipal,secure,env={},providerFactory=createNativeIdentityProvider,now=Date.now}){
 const cfg=env.NODE_ENV==='production'?identityConfig(env,db,'NATIVE',consentVersion):config(env);
 const provider=cfg&&providerFactory(cfg);
 const actor=C.createActor(resolvePrincipal);
 const active=(account)=>Boolean(cfg?.allowed.has(account)&&now()<cfg.ends);
 const canStart=(account)=>active(account)&&now()+16*60000<=cfg.ends;
 async function owner(tx,ctx,person,party){
  const a=await actor(tx,ctx);const p=await C.person(tx,person);
  await C.authorize(tx,a,p,party);
  await C.self(tx,a,p,party);
  return {a,p};
 }
 function requireTestScope(a,p,ctx){
  if(!active(a.id)||!secure||p.age_band==='MINOR')throw error('NATIVE_IDENTITY_UNAVAILABLE',403);
  const authenticated=Number(ctx.account?.authenticated_ms);
  if(ctx.account?.id!==a.id||!Number.isFinite(authenticated)||authenticated<1||
    authenticated>now()||now()-authenticated>86400000)throw error('NATIVE_IDENTITY_PHONE_LOGIN_REQUIRED',403);
 }
 async function expire(tx,a,p){
  if(!cfg)return;
  await tx.execute(`UPDATE artist_native_identity_sessions SET outcome='EXPIRED',token_box=NULL,subject_mac=NULL
   WHERE trial_id=? AND account_id=? AND person_id=? AND outcome IN ('STARTING','READY','UNKNOWN') AND expires_ms<=?`,[cfg.batch,a.id,p.id,now()]);
 }
 return {
  async read(ctx,{person,party}){
   return db.withTransaction(async tx=>{
    const {a,p}=await owner(tx,ctx,person,party);
    if(!cfg?.allowed.has(a.id))return dto(false,null,now());
    await expire(tx,a,p);
    const row=await C.one(tx,latestSql,[cfg.batch,a.id,p.id]);
    const trial=await C.one(tx,'SELECT revision,used_attempts FROM artist_native_identity_trials WHERE id=?',[cfg.batch]);
    return dto(canStart(a.id)&&await ready(tx,cfg)&&p.age_band!=='MINOR'&&(!trial||(trial.revision===cfg.revision&&trial.used_attempts<cfg.limit)),row,now());
   });
  },
  async start(ctx,{person,party,key,input}){
   shape(input,['name','id_number','consent_version']);
   const name=typeof input.name==='string'?input.name.trim():'';
   const number=typeof input.id_number==='string'?input.id_number.trim().toUpperCase():'';
   ref(key);
   if(input.consent_version!==consentVersion)throw error('NATIVE_IDENTITY_CONSENT_REQUIRED',400);
   if(!name||name.length>80||/[\x00-\x1f\x7f]/.test(name)||!/^\d{17}[0-9X]$/.test(number)||!adultCertificate(number,now()))
    throw error('NATIVE_IDENTITY_ADULT_INPUT_REQUIRED',400);
   const saved=await db.withTransaction(async tx=>{
    const {a,p}=await owner(tx,ctx,person,party);requireTestScope(a,p,ctx);
    if(!canStart(a.id)||!await ready(tx,cfg))throw error('NATIVE_IDENTITY_UNAVAILABLE',403);
    await tx.execute('INSERT INTO artist_native_identity_trials(id,revision) VALUES (?,?) ON DUPLICATE KEY UPDATE id=id',[cfg.batch,cfg.revision]);
    const trial=await C.one(tx,'SELECT * FROM artist_native_identity_trials WHERE id=? FOR UPDATE',[cfg.batch]);
    if(trial.revision!==cfg.revision)throw error('NATIVE_IDENTITY_UNAVAILABLE',403);
    await expire(tx,a,p);
    const prior=await C.one(tx,'SELECT * FROM artist_native_identity_sessions WHERE account_id=? AND operation_key=?',[a.id,key]);
    if(prior){
     if(prior.person_id!==p.id||prior.trial_id!==cfg.batch)throw error('IDEMPOTENCY_CONFLICT',409);
     return {row:prior};
    }
    const previous=await C.one(tx,latestSql,[cfg.batch,a.id,p.id]);
    if(previous&&(ongoing.has(previous.outcome)||previous.outcome==='VERIFIED'))return {row:previous};
    if(trial.used_attempts>=cfg.limit)throw error('NATIVE_IDENTITY_TRIAL_LIMIT',429);
    const row={id:randomUUID(),outcome:'STARTING',expires_ms:Math.min(now()+15*60000,cfg.ends)};
    await tx.execute(`INSERT INTO artist_native_identity_sessions
     (id,trial_id,account_id,person_id,operation_key,consent_version,subject_mac,expires_ms) VALUES (?,?,?,?,?,?,?,?)`,
      [row.id,cfg.batch,a.id,p.id,key,consentVersion,secure.digest('volcengine-artist-id-v1',number),row.expires_ms]);
    await tx.execute('UPDATE artist_native_identity_trials SET used_attempts=used_attempts+1 WHERE id=?',[cfg.batch]);
    return {row,submit:true};
   });
   const row=saved.row;
   if(!saved.submit)return dto(active(ctx.account.id),row,now());
   try {
    if(!await ready(db,cfg)||!active(ctx.account.id)||now()>=row.expires_ms)throw error('NATIVE_IDENTITY_UNAVAILABLE',403);
    const result=await provider.start({name,number});
    const expires=Math.min(row.expires_ms,Date.parse(result.credentials.expires));
    const [updated]=await db.execute(`UPDATE artist_native_identity_sessions SET outcome='READY',expires_ms=?,token_box=?
      WHERE id=? AND outcome='STARTING' AND expires_ms>?`,
     [expires,secure.seal(result.token,row.id),row.id,now()]);
    if(updated.affectedRows===1&&active(ctx.account.id)&&await ready(db,cfg))return {...dto(active(ctx.account.id),{...row,outcome:'READY',expires_ms:expires},now()),
      capture:{token:result.token,client_config:result.clientConfig,access_key:result.credentials.accessKeyId,
       secret_key:result.credentials.secretKey,session_token:result.credentials.sessionToken}};
   }catch{
    await db.execute("UPDATE artist_native_identity_sessions SET outcome='UNKNOWN' WHERE id=? AND outcome='STARTING'",[row.id]);
   }
   return dto(active(ctx.account.id),{...row,outcome:'UNKNOWN'},now());
  },
  async query(ctx,{person,party,session}){
   const reservation=await db.withTransaction(async tx=>{
    const {a,p}=await owner(tx,ctx,person,party);
    if(!cfg?.allowed.has(a.id))throw error('NATIVE_IDENTITY_UNAVAILABLE',403);
    await expire(tx,a,p);
    const row=await C.one(tx,`SELECT * FROM artist_native_identity_sessions
      WHERE id=? AND trial_id=? AND account_id=? AND person_id=? FOR UPDATE`,[id(session),cfg.batch,a.id,p.id]);
    if(!row)throw error('NATIVE_IDENTITY_NOT_FOUND',404);
    if(row.outcome!=='READY'||row.queries>=6||Number(row.next_query_ms)>now())return {row};
    requireTestScope(a,p,ctx);
    const trial=await C.one(tx,'SELECT revision FROM artist_native_identity_trials WHERE id=?',[cfg.batch]);
    if(trial?.revision!==cfg.revision||!await ready(tx,cfg))throw error('NATIVE_IDENTITY_UNAVAILABLE',403);
    await tx.execute('UPDATE artist_native_identity_sessions SET queries=queries+1,next_query_ms=? WHERE id=?',[now()+15000,row.id]);
    return {row,lookup:true};
   });
   const row=reservation.row;
   if(!reservation.lookup)return dto(active(ctx.account.id),row,now());
   let verdict;
   try{if(await ready(db,cfg)&&active(ctx.account.id)&&now()<Number(row.expires_ms))verdict=await provider.query(secure.open(row.token_box,row.id));}catch{}
   if(!verdict||!await ready(db,cfg)||!active(ctx.account.id)||now()>=Number(row.expires_ms))return dto(active(ctx.account.id),row,now());
   let outcome='REJECTED',recordId=null;
   if(verdict.matched){
    const art=await repo.prepareIdentity(ctx,{person_id:person,party_id:party,session_ref:row.id,operation_key:row.id});
    const result=await repo.applyIdentity(art.id,{request_key:art.data.request_key,person_id:person,status:'VERIFIED',
      issuer:'volcengine-native-identity',subject_fingerprint:row.subject_mac,age_band:'ADULT',
      valid_until:new Date(cfg.ends).toISOString(),evidence_ref:verdict.requestId,liveness_verified:true,phone_verified:true});
    outcome=result.current_status==='VERIFIED'?'VERIFIED':'REJECTED';
    recordId=result.id;
   }
   await db.execute(`UPDATE artist_native_identity_sessions SET outcome=?,receipt_ref=?,artist_record_id=?,token_box=NULL,subject_mac=NULL
     WHERE id=? AND outcome='READY'`,[outcome,verdict.requestId,recordId,row.id]);
   return dto(active(ctx.account.id),await C.one(db,'SELECT * FROM artist_native_identity_sessions WHERE id=?',[row.id]),now());
  },
 };
}
module.exports={createArtistNativeIdentity,consentVersion};
