'use strict';
const {identityConfig,ready}=require('../providers/volc-controlled');

const {randomUUID,createHash}=require('node:crypto');
const {error,ref,shape}=require('../party/policy');
const {transmit}=require('../providers/volc-business-security');
const {createTwoFactorVerifier}=require('../providers/volc-identity-two-factor');

const consentVersion='PM04_TWO_FACTOR_TRIAL_20261208';
const cutoff=Date.parse('2026-12-19T00:00:00+08:00');
const selectLatest=`SELECT id,outcome FROM ordinary_identity_attempts
  WHERE account_id=? AND trial_id=? ORDER BY created_at DESC,id DESC LIMIT 1`;
const summary=(available,row)=>({available,outcome:row?.outcome||'NOT_STARTED',attempt_id:row?.id||null});
const one=async(db,sql,args)=>(await db.execute(sql,args))[0][0]||null;

function adultCertificate(no, now) {
  const dob=`${no.slice(6,10)}-${no.slice(10,12)}-${no.slice(12,14)}`;
  const date=new Date(dob+'T00:00:00Z');
  if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==dob)return false;
  const weights=[7,9,10,5,8,4,2,1,6,3,7,9,10,5,8,4,2];
  if(no[17]!=='10X98765432'[weights.reduce((sum,w,i)=>sum+w*Number(no[i]),0)%11])return false;
  const local=new Date(now+8*3600000).toISOString().slice(0,10);
  return Number(local.slice(0,4))-Number(dob.slice(0,4))-(local.slice(5)<dob.slice(5)?1:0)>=18;
}

function readConfig(env) {
  const id=env.PM04_ORDINARY_IDENTITY_TRIAL_ID;
  const ends=Date.parse(env.PM04_ORDINARY_IDENTITY_ENDS_AT||'');
  const limit=Number(env.PM04_ORDINARY_IDENTITY_MAX_ATTEMPTS);
  const allowed=(env.PM04_ORDINARY_IDENTITY_ACCOUNT_IDS||'').split(',').map(x=>x.trim()).filter(Boolean);
  const credentials={accessKeyId:env.VOLC_ACCESS_KEY_ID?.trim(),secretKey:env.VOLC_SECRET_ACCESS_KEY?.trim()};
  if(env.NODE_ENV!=='test'||env.PM04_ORDINARY_IDENTITY_ENABLED!=='true'||!id||!/^[A-Za-z0-9_-]{1,96}$/.test(id)
    ||!Number.isFinite(ends)||ends>cutoff||!Number.isInteger(limit)||limit<1||limit>6
    ||!allowed.length||allowed.length>6||!allowed.every(x=>/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(x))
    ||!credentials.accessKeyId||!credentials.secretKey)return null;
  const revision=createHash('sha256').update(JSON.stringify([id,ends,limit,[...new Set(allowed)].sort(),credentials.accessKeyId])).digest('hex');
  return {id,ends,limit,allowed:new Set(allowed),credentials,revision};
}

function createOrdinaryIdentity({db,secure,env={},transport=transmit,now=Date.now}) {
  const config=env.NODE_ENV==='production'?identityConfig(env,db,'ORDINARY',consentVersion):readConfig(env);
  const inScope=account=>config?.allowed.has(account);
  const open=()=>now()<config.ends;
  const verify=config&&createTwoFactorVerifier({now,send:request=>transport(config.credentials,request,10000)});

  return {
    async read(account) {
      if(!inScope(account))return summary(false);
      const [row,trial]=await Promise.all([
        one(db,selectLatest,[account,config.id]),
        one(db,'SELECT settings_sha,used_attempts FROM ordinary_identity_trials WHERE id=?',[config.id])
      ]);
      return summary(open()&&await ready(db,config)&&(!trial||trial.settings_sha===config.revision&&trial.used_attempts<config.limit),row);
    },
    async submit(account,input,operationKey) {
      if(!inScope(account))throw error('ORDINARY_IDENTITY_TRIAL_UNAVAILABLE',403);
      operationKey=ref(operationKey);
      shape(input,['name','id_number','consent_version']);
      const name=typeof input.name==='string'?input.name.trim():'';
      const no=typeof input.id_number==='string'?input.id_number.trim().toUpperCase():'';
      if(input.consent_version!==consentVersion)throw error('ORDINARY_IDENTITY_CONSENT_REQUIRED',400);
      if(!name||name.length>80||/[\x00-\x1f\x7f]/.test(name)||!/^\d{17}[0-9X]$/.test(no)||!adultCertificate(no,now()))
        throw error('ORDINARY_IDENTITY_INPUT_INVALID',400);
      const mac=secure.digest('ordinary-identity-command-v1',[account,operationKey,name,no,consentVersion]);
      const reservation=await db.withTransaction(async tx=>{
        if(!open()||!await ready(tx,config))throw error('ORDINARY_IDENTITY_TRIAL_UNAVAILABLE',403);
        await tx.execute(`INSERT INTO ordinary_identity_trials(id,settings_sha) VALUES(?,?)
          ON DUPLICATE KEY UPDATE id=id`,[config.id,config.revision]);
        const trial=await one(tx,'SELECT settings_sha,used_attempts FROM ordinary_identity_trials WHERE id=? FOR UPDATE',[config.id]);
        if(trial.settings_sha!==config.revision)throw error('ORDINARY_IDENTITY_TRIAL_UNAVAILABLE',403);
        const existing=await one(tx,'SELECT id,outcome,trial_id,request_mac FROM ordinary_identity_attempts WHERE account_id=? AND operation_key=?',[account,operationKey]);
        if(existing){
          if(existing.trial_id!==config.id||!secure.matches(existing.request_mac,mac))throw error('IDEMPOTENCY_CONFLICT',409);
          return {existing};
        }
        const latest=await one(tx,selectLatest,[account,config.id]);
        if(latest&&latest.outcome!=='MISMATCH')return {existing:latest};
        if(trial.used_attempts>=config.limit)throw error('ORDINARY_IDENTITY_TRIAL_LIMIT',429);
        const attemptId=randomUUID();
        // Reserve before dispatch. A lost response or process exit cannot create a second vendor call.
        await tx.execute(`INSERT INTO ordinary_identity_attempts
          (id,trial_id,account_id,operation_key,request_mac,consent_version) VALUES(?,?,?,?,?,?)`,
          [attemptId,config.id,account,operationKey,mac,consentVersion]);
        await tx.execute('UPDATE ordinary_identity_trials SET used_attempts=used_attempts+1 WHERE id=?',[config.id]);
        return {attemptId};
      });
      if(reservation.existing){
        const state=await this.read(account);
        return summary(state.available,reservation.existing);
      }
      let result;
      try { if(await ready(db,config)&&open())result=await verify({name,idNumber:no}); }
      catch { /* The reserved request remains UNKNOWN. Never retry here. */ }
      if(result)await db.execute('UPDATE ordinary_identity_attempts SET outcome=?,provider_request_id=? WHERE id=?',
        [result.outcome,result.provider_request_id,reservation.attemptId]);
      const state=await this.read(account);
      return summary(state.available,{id:reservation.attemptId,outcome:result?.outcome||'UNKNOWN'});
    },
  };
}

module.exports={createOrdinaryIdentity,consentVersion,adultCertificate};
