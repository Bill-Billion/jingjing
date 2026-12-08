'use strict';

const {randomUUID}=require('node:crypto');
const {id,shape,error,label}=require('../party/policy');
const {digest}=require('../governance/content');
const A=require('../artists/context');
const P=require('../artists/policy');
const {consentFor}=require('../artists/archive-materials');
const {artistScope,asset,reviewAccess,foundationValid}=require('./artist');
const S=require('./store');
const {createJobRepository}=require('../../infrastructure/jobs/repository');
const {createReadinessRepository,assertUsable}=require('../providers/readiness');
const replaceable=s=>s.state==='WAITING_SERVICE'||canRetry.includes(s.state)&&s.attempts.length<2;

const positions=['FRONT_HALF','FRONT_FULL','SIDE_HEAD'];
const open=['QUEUED','SUBMITTING','UNKNOWN','AUDIT_PENDING'];
const canRetry=['FAILED','REJECTED'];
const generationReady=async provider=>['VERIFIED','APPROVED_TRIAL'].includes(await provider.state());
function status(slots) {
  if (slots.every(s=>s.state==='APPROVED')) return 'DELIVERED';
  if (slots.some(s=>s.state==='AUDIT_PENDING')) return 'REVIEW';
  if (slots.some(s=>open.includes(s.state))) return 'IN_PROGRESS';
  if (slots.every(s=>s.state==='WAITING_SERVICE')) return 'WAITING_SERVICE';
  if (slots.some(s=>canRetry.includes(s.state)&&s.attempts.length<2)) return 'NEEDS_MATERIAL';
  return 'FAILED';
}
function view(r,review=false) {
  const visible=review||r.current_status==='DELIVERED';
  const allowed=new Set();
  if (review) for (const s of r.data.slots) {
    if (s.state==='AUDIT_PENDING'&&s.candidate?.decision==='PASS') allowed.add('APPROVE');
    if (s.state==='AUDIT_PENDING') allowed.add('RETURN');
    if (s.state==='AUDIT_PENDING'&&s.candidate?.decision==='PENDING'&&!s.candidate.moderation_job_id) allowed.add('RECHECK');
    if (canRetry.includes(s.state)&&s.attempts.length<2) allowed.add('REGENERATE');
  }
  return {id:r.id,person_id:r.data.person_id,avatar_id:r.scope_id,object_version:r.object_version,status:r.current_status,
    template_revision:'STUDIO_V1',source_version:r.data.source_version,max_attempts_per_position:2,
    slots:r.data.slots.map(s=>({position:s.position,state:s.state,candidate_asset_id:visible?s.candidate?.id||null:null,
      attempts:s.attempts.map(a=>({number:a.number,status:a.status,error_code:a.error_code||null,
        candidate_asset_id:visible&&a.number===s.attempts.length?s.candidate?.id||null:null}))})),
    allowed_actions:[...allowed],suggested_cover_asset_id:r.current_status==='DELIVERED'?
      r.data.slots.find(s=>s.position==='FRONT_HALF')?.candidate?.id||null:null,replaceable_positions:r.current_status==='RESTRICTED'?[]:r.data.slots.filter(replaceable).map(s=>s.position),...(review?{reference_assets:r.data.reference_assets}:{})};
}

async function validateGrant(tx,p,avatar,d,providerParty) {
  const grant=await A.load(tx,d.consent_id,'CONSENT');
  await consentFor(tx,p,d.consent_id,{avatar_id:avatar,feature:'FACE',purpose:'NEW_GENERATION',
    grantee:providerParty||grant.data.grantee_party_id},await A.now(tx));
}
async function validateSources(tx,p,avatar,d,providerParty) {
  await validateGrant(tx,p,avatar,d,providerParty);
  const files=[];
  for (const pos of positions) {
    const f=await asset(tx,p,d.reference_assets[pos],['image/jpeg']);
    if (f.byte_size>8388608) throw error('PORTRAIT_REFERENCE_TOO_LARGE',409);
    files.push(f);
  }
  return files;
}

async function reserve(tx,provider) {
  await tx.execute('INSERT IGNORE INTO phase3_image_budget(approved_budget_id,used_attempts) VALUES (?,0)',[provider.approvedId]);
  const [n]=await tx.execute('UPDATE phase3_image_budget SET used_attempts=used_attempts+1 WHERE approved_budget_id=? AND used_attempts<?',[provider.approvedId,provider.limit]);
  if (n.affectedRows!==1) throw error('PORTRAIT_BUDGET_EXHAUSTED',409);
}
function setSlot(s,state,patch={}) {
  const attempts=s.attempts.map((a,i)=>i===s.attempts.length-1?{...a,status:state,...patch}:a);
  return {...s,state,attempts};
}

async function queue(tx,db,provider,r,s) {
  await reserve(tx,provider);
  const number=s.attempts.length+1;
  const job=await createJobRepository(db).enqueue({
    task_type:'PHASE3_PORTRAIT',business_key:[r.id,s.position,number].join(':'),provider:'volcengine-ark',payload_ref:r.id,max_attempts:2,
  },tx);
  return {...s,state:'QUEUED',candidate:null,attempts:[...s.attempts,{number,status:'QUEUED',job_id:job.id,error_code:null}]};
}

function createPortraits({db,resolvePrincipal,provider,moderation}) {
  async function activate(tx,a,r) {
    if(r.current_status!=='WAITING_SERVICE')return r;
    const slots=[];
    for(const s of r.data.slots)slots.push(await queue(tx,db,provider,r,s));
    return S.save(tx,a,r,status(slots),{...r.data,generation_party_id:provider.party,slots});
  }
  async function existing(tx,ctx,i) {
    const a=await actor(tx,ctx),p=await artistScope(tx,a,i);
    await A.self(tx,a,p,i.party_id);
    const r=await S.find(tx,'PORTRAIT_GROUP',i.avatar_id);
    if(!r)throw error('PHASE3_RECORD_NOT_FOUND',404);
    return {a,p,r};
  }
  const actor=A.createActor(resolvePrincipal);
  return {
    async getPortraits(ctx,i) {
      return db.withTransaction(async tx=>{
        const a=await actor(tx,ctx),p=await artistScope(tx,a,i,'MANAGE_MATERIALS','FOR SHARE');
        const r=await S.find(tx,'PORTRAIT_GROUP',i.avatar_id);
        if (!r) return null;
        try { await validateSources(tx,p,i.avatar_id,r.data,provider.party); }
        catch (e) {
          if (![403,404,409].includes(e.status)) throw e;
          try { await validateGrant(tx,p,i.avatar_id,r.data,provider.party); }
          catch (grantError) {
            if (![403,404,409].includes(grantError.status)) throw grantError;
            return view({...r,current_status:'RESTRICTED'});
          }
          return {...view({...r,current_status:'RESTRICTED'}),replaceable_positions:r.data.slots.filter(replaceable).map(s=>s.position)};
        }
        return view(r);
      });
    },
    async requestPortraits(ctx,i) {
      shape(i.reference_assets,positions);
      const keys=positions.map(k=>id(i.reference_assets[k]));
      if (new Set(keys).size!==3) throw error('DISTINCT_PORTRAIT_REFERENCES_REQUIRED',400);
      const ready=await generationReady(provider);
      return db.withTransaction(async tx=>{
        const a=await actor(tx,ctx),p=await artistScope(tx,a,i);
        await A.self(tx,a,p,i.party_id);
        const base=await S.find(tx,'FOUNDATION',i.avatar_id);
        if (!base) throw error('PHASE3_FOUNDATION_REQUIRED',409);
        await foundationValid(tx,p,i.avatar_id,base.data);
        await validateSources(tx,p,i.avatar_id,i,provider.party);
        const options={reference_assets:i.reference_assets,consent_id:i.consent_id};
        await A.command(tx,a,'P3_PORTRAIT',i.avatar_id,i,async()=>{
          const earlier=await S.find(tx,'PORTRAIT_GROUP',i.avatar_id);
          if (earlier) throw error('PORTRAIT_GROUP_ALREADY_EXISTS',409);
          const slots=positions.map(position=>({position,state:'WAITING_SERVICE',attempts:[],candidate:null}));
          const r=await S.insert(tx,a,{kind:'PORTRAIT_GROUP',scope:i.avatar_id,party:p.owner_party_id,status:'WAITING_SERVICE',
            data:{...options,person_id:p.id,source_version:base.object_version,acting_party_id:i.party_id,slots},singleton:true});
          return {id:r.id};
        });
        const r=await S.find(tx,'PORTRAIT_GROUP',i.avatar_id);
        return view(ready?await activate(tx,a,r):r);
      });
    },
    async resumePortraits(ctx,i) {
      const ready=await generationReady(provider);
      return db.withTransaction(async tx=>{
        const {a,p,r}=await existing(tx,ctx,i);
        await validateSources(tx,p,r.scope_id,r.data,provider.party);
        if(!ready||r.current_status!=='WAITING_SERVICE')return view(r);
        const base=await S.find(tx,'FOUNDATION',r.scope_id);
        if(!base||base.object_version!==r.data.source_version)throw error('PORTRAIT_FOUNDATION_CHANGED',409);
        await foundationValid(tx,p,r.scope_id,base.data);
        await A.command(tx,a,'P3_PORTRAIT_RESUME',r.id,i,async()=>{
          S.match(r,i.expected_version);
          await activate(tx,a,r);
          return {id:r.id};
        });
        return view(await S.get(tx,'PORTRAIT_GROUP',r.id));
      });
    },
    async supplementPortraits(ctx,i) {
      shape(i.reference_assets,positions);
      const keys=Object.keys(i.reference_assets);
      if(!keys.length)throw error('INVALID_INPUT',400);
      keys.forEach(k=>id(i.reference_assets[k]));
      return db.withTransaction(async tx=>{
        const {a,p,r}=await existing(tx,ctx,i);
        await validateGrant(tx,p,r.scope_id,r.data,provider.party);
        await A.command(tx,a,'P3_PORTRAIT_SUPPLEMENT',r.id,i,async()=>{
          S.match(r,i.expected_version);
          if(keys.some(k=>!replaceable(r.data.slots.find(s=>s.position===k))))throw error('PORTRAIT_SUPPLEMENT_NOT_AVAILABLE',409);
          const reference_assets={...r.data.reference_assets,...i.reference_assets};
          if(new Set(Object.values(reference_assets)).size!==3)throw error('DISTINCT_PORTRAIT_REFERENCES_REQUIRED',400);
          const data={...r.data,reference_assets};
          for(const k of keys) {
            const file=await asset(tx,p,reference_assets[k],['image/jpeg']);
            if(file.byte_size>8388608)throw error('PORTRAIT_REFERENCE_TOO_LARGE',409);
          }
          await S.save(tx,a,r,r.current_status,data);
          return {id:r.id};
        });
        return view(await S.get(tx,'PORTRAIT_GROUP',r.id));
      });
    },
    async getPortraitsForReview(ctx,i) {
      return db.withTransaction(async tx=>{
        const a=await actor(tx,ctx),r=await S.get(tx,'PORTRAIT_GROUP',i.record_id),p=await reviewAccess(tx,a,r);
        await validateSources(tx,p,r.scope_id,r.data,provider.party);
        return view(r,true);
      });
    },
    async decidePortrait(ctx,i) {
      label(i.reason,2000);
      if (!positions.includes(i.position)||!['APPROVE','RETURN','REGENERATE','RECHECK'].includes(i.decision)) throw error('INVALID_REVIEW_DECISION',400);
      const ready=i.decision==='REGENERATE'&&await generationReady(provider);
      return db.withTransaction(async tx=>{
        const a=await actor(tx,ctx),r=await S.get(tx,'PORTRAIT_GROUP',i.record_id),p=await reviewAccess(tx,a,r);
        await validateSources(tx,p,r.scope_id,r.data,provider.party);
        await A.command(tx,a,'P3_PORTRAIT_REVIEW',r.id,i,async()=>{
          S.match(r,i.expected_version);
          const s=r.data.slots.find(x=>x.position===i.position);
          let next;
          if (i.decision==='REGENERATE') {
            if (!canRetry.includes(s.state)||s.attempts.length>=2) throw error('PORTRAIT_REGENERATION_NOT_AVAILABLE',409);
            if (!ready) throw error('PORTRAIT_PROVIDER_WAITING_APPROVAL',409);
            next=await queue(tx,db,provider,r,s);
          } else if(i.decision==='RECHECK') {
            if(s.state!=='AUDIT_PENDING'||s.candidate?.decision!=='PENDING'||s.candidate.moderation_job_id)
              throw error('PORTRAIT_RECHECK_NOT_AVAILABLE',409);
            const original=await A.one(tx,"SELECT status FROM platform_jobs WHERE id=? FOR SHARE",[s.attempts.at(-1).job_id]);
            if(!original||!['BLOCKED','FAILED','SUCCEEDED'].includes(original.status))throw error('PORTRAIT_RECHECK_NOT_AVAILABLE',409);
            if(!moderation)throw error('PORTRAIT_MODERATION_PENDING',409);
            if(moderation.ready)await moderation.ready();
            else await assertUsable(createReadinessRepository(db),moderation.identity,moderation.inspect());
            const job=await createJobRepository(db).enqueue({task_type:'PHASE3_PORTRAIT_RECHECK',
              business_key:s.candidate.id,provider:moderation.identity?.provider_code||'aliyun-green',payload_ref:r.id,max_attempts:2},tx);
            next={...s,candidate:{...s.candidate,moderation_job_id:job.id}};
          } else {
            if (s.state!=='AUDIT_PENDING'||i.decision==='APPROVE'&&s.candidate?.decision!=='PASS')
              throw error('PORTRAIT_CONTENT_REVIEW_REQUIRED',409);
            next=setSlot(s,i.decision==='APPROVE'?'APPROVED':'REJECTED',{reason:i.reason,reviewer:a.id});
          }
          const slots=r.data.slots.map(x=>x.position===i.position?next:x);
          const final=status(slots);
          if (final==='DELIVERED') for (const slot of slots) await publish(tx,a,p,r,slot.candidate);
          const savedGroup=await S.save(tx,a,r,final,{...r.data,slots});
          if (final==='DELIVERED'||i.decision==='RETURN')
            await require('../operations/events').publishEvent(tx,{domain:'SUPPLY',record_id:r.scope_id,event_id:randomUUID(),
              event_code:final==='DELIVERED'?'ARTIST_PORTRAITS_DELIVERED':'ARTIST_PORTRAITS_RETURNED',
              object_version:savedGroup.object_version,actor_account_id:a.id});
          return {id:r.id};
        });
        return view(await S.get(tx,'PORTRAIT_GROUP',r.id),true);
      });
    },
  };
}

async function publish(tx,a,p,r,c) {
  await tx.execute(`INSERT INTO supply_assets(id,owner_party_id,created_by,operation_hash,object_key,purpose,media_type,byte_size,content_sha256,current_status)
    VALUES(?,?,?,?,?,'AVATAR_MATERIAL','image/jpeg',?,?,'READY')`,
    [c.id,p.owner_party_id,a.id,digest(['PM04_PORTRAIT',r.id,c.id]),c.object_key,c.byte_size,c.content_sha256]);
  await tx.execute('INSERT INTO artist_asset_links(asset_id,person_id,acting_party_id) VALUES (?,?,?)',[c.id,p.id,p.owner_party_id]);
  await tx.execute('INSERT INTO phase3_portrait_artifacts(asset_id,group_id) VALUES(?,?)',[c.id,r.id]);
  await A.audit(tx,a,p,c.id,'PHASE3_PORTRAIT_PRIVATE_DELIVERY',1,{group:r.id,source_version:r.data.source_version});
}

async function findAttempt(tx,job,recheck=false) {
  const leased=await A.one(tx,`SELECT id FROM platform_jobs WHERE id=? AND status='RUNNING' AND lease_owner=?
    AND lease_token=? AND lease_until>CURRENT_TIMESTAMP(6) FOR SHARE`,[job.id,job.lease_owner,job.lease_token]);
  if (!leased) throw error('WORKER_LEASE_LOST',409);
  const r=await S.get(tx,'PORTRAIT_GROUP',job.payload_ref);
  const s=r.data.slots.find(x=>recheck?x.candidate?.moderation_job_id===job.id:x.attempts.at(-1)?.job_id===job.id);
  if (!s) throw error('PORTRAIT_JOB_MISMATCH',409);
  const a=await A.one(tx,"SELECT * FROM identity_accounts WHERE id=? AND current_status='ACTIVE' FOR SHARE",[r.created_by]);
  if (!a) throw error('ACCOUNT_NOT_ACTIVE',403);
  return {r,s,a};
}

function createPortraitHandlers({db,provider,storage,moderation}) {
  async function moderateCandidate(job,c,{recheck=false,body}={}) {
    const input={media_type:'image/jpeg',object_key:c.object_key,data_id:c.id};
    if(typeof moderation.resume!=='function')return moderation.run(input);
    const validate=()=>db.withTransaction(async tx=>{
      const {r,s,a}=await findAttempt(tx,job,recheck);
      if(s.state!=='AUDIT_PENDING'||s.candidate?.id!==c.id||s.candidate.content_sha256!==c.content_sha256)throw error('PORTRAIT_RECHECK_NOT_AVAILABLE',409);
      const person=await A.person(tx,r.data.person_id);
      await A.self(tx,a,person,r.data.acting_party_id);
      await validateSources(tx,person,r.scope_id,r.data,provider.party);
      await require('../privacy/restrictions').assertUnrestricted(tx,'ASSET',c.id);
      return a.id;
    });
    const accountId=await validate();
    Object.assign(input,{data_id:recheck?job.id:c.id,source_sha256:c.content_sha256,source_bytes:c.byte_size,account_id:accountId});
    const recovered=await moderation.resume(input);
    if(recovered)return recovered;
    await moderation.preflight(input);
    return moderation.run({...input,body:body||await storage.buffer(c.object_key),
      sign_private:async expires=>{await validate();return storage.sign(c.object_key,expires);}});
  }

  async function observe(job,next,candidate=null,code=null) {
    return db.withTransaction(async tx=>{
      const {r,s,a}=await findAttempt(tx,job);
      if (!['QUEUED','SUBMITTING','AUDIT_PENDING'].includes(s.state)||next==='UNKNOWN'&&s.candidate) return r;
      const slots=r.data.slots.map(x=>x===s?{...setSlot(s,next,{error_code:code}),candidate}:x);
      return S.save(tx,a,r,status(slots),{...r.data,slots});
    });
  }
  async function recover(job) {
    const grouped=await observe(job,'UNKNOWN',null,'PROVIDER_OUTCOME_UNKNOWN');
    const slot=grouped.data.slots.find(s=>s.attempts.at(-1)?.job_id===job.id);
    if (slot?.candidate?.moderation_receipt) return {status:'SUCCEEDED',result_ref:slot.candidate.id};
    return {status:'BLOCKED',error_code:slot?.candidate?'PORTRAIT_MODERATION_PENDING':'PROVIDER_OUTCOME_UNKNOWN'};
  }
  async function execute(job) {
    let reference,position;
    await provider.ready();
    try {
      const prepared=await db.withTransaction(async tx=>{
        const {r,s,a}=await findAttempt(tx,job);
        if (s.state!=='QUEUED') return null;
        const p=await A.person(tx,r.data.person_id);
        await A.self(tx,a,p,r.data.acting_party_id);
        const refs=await validateSources(tx,p,r.scope_id,r.data,provider.party);
        const slots=r.data.slots.map(x=>x===s?setSlot(s,'SUBMITTING'):x);
        await S.save(tx,a,r,status(slots),{...r.data,slots});
        return {file:refs[positions.indexOf(s.position)],position:s.position};
      });
      if (!prepared) return recover(job);
      position=prepared.position;
      reference=await storage.buffer(prepared.file.object_key);
      if (!Buffer.isBuffer(reference)||reference.length!==prepared.file.byte_size||A.sha(reference)!==prepared.file.content_sha256)
        throw error('PRIVATE_CONTENT_MISMATCH',409);
    } catch (e) {
      await observe(job,'FAILED',null,e.status<500?e.code:'PORTRAIT_REFERENCE_NOT_AVAILABLE');
      return {status:'BLOCKED',error_code:'PORTRAIT_REFERENCE_NOT_AVAILABLE'};
    }
    try {
      await db.withTransaction(async tx=>{
        const {r,a}=await findAttempt(tx,job);
        const p=await A.person(tx,r.data.person_id);
        await A.self(tx,a,p,r.data.acting_party_id);
        await validateSources(tx,p,r.scope_id,r.data,provider.party);
      });
      const result=await provider.submit(position,reference);
      if (result.invalid_request) {
        await observe(job,'FAILED',null,'PORTRAIT_PROVIDER_PARAMETER_REJECTED');
        return {status:'BLOCKED',error_code:'PORTRAIT_PROVIDER_PARAMETER_REJECTED'};
      }
      if (result.invalid_output) {
        await observe(job,'FAILED',null,'PORTRAIT_OUTPUT_FORMAT_INVALID');
        return {status:'BLOCKED',error_code:'PORTRAIT_OUTPUT_FORMAT_INVALID'};
      }
      const key='private/phase3/portraits/'+job.id,hash=A.sha(result.body),assetId=randomUUID();
      const saved=await storage.put(key,result.body,'image/jpeg');
      if (saved.sha256!==hash||saved.size!==result.body.length||saved.key!==key) throw error('PRIVATE_CONTENT_MISMATCH',503);
      const c={id:assetId,object_key:key,content_sha256:hash,byte_size:saved.size,
        provider_request_id:result.provider_request_id||null,decision:'PENDING'};
      // Once privately archived, keep the image even if moderation temporarily fails.
      await observe(job,'AUDIT_PENDING',c);
      let checked;
      try { checked=await moderateCandidate(job,c,{body:result.body}); }
      catch { return {status:'BLOCKED',error_code:'PORTRAIT_MODERATION_PENDING'}; }
      if (checked.automated!==true||!checked.provider_request_id||!['PASS','REVIEW','REJECT'].includes(checked.decision))
        return {status:'BLOCKED',error_code:'PORTRAIT_MODERATION_PENDING'};
      await observe(job,checked.decision==='REJECT'?'REJECTED':'AUDIT_PENDING',
        {...c,decision:checked.decision,moderation_receipt:checked.provider_request_id||null});
      return {status:'SUCCEEDED',result_ref:assetId};
    } catch { return recover(job); }
  }
  async function moderateAgain(job) {
    const c=await db.withTransaction(async tx=>{
      const {r,s,a}=await findAttempt(tx,job,true);
      if(s.state!=='AUDIT_PENDING'||s.candidate.decision!=='PENDING')throw error('PORTRAIT_RECHECK_NOT_AVAILABLE',409);
      const p=await A.person(tx,r.data.person_id);
      await A.self(tx,a,p,r.data.acting_party_id);
      await validateSources(tx,p,r.scope_id,r.data,provider.party);
      return s.candidate;
    });
    if(job.provider!==(moderation.identity?.provider_code||'aliyun-green'))return {status:'BLOCKED',error_code:'PORTRAIT_MODERATION_PENDING'};
    let checked;
    try{checked=await moderateCandidate(job,c,{recheck:true});}
    catch{return {status:'BLOCKED',error_code:'PORTRAIT_MODERATION_PENDING'};}
    if(checked.automated!==true||!checked.provider_request_id||!['PASS','REVIEW','REJECT'].includes(checked.decision))
      return {status:'BLOCKED',error_code:'PORTRAIT_MODERATION_PENDING'};
    return db.withTransaction(async tx=>{
      const {r,s,a}=await findAttempt(tx,job,true);
      const p=await A.person(tx,r.data.person_id);
      await validateSources(tx,p,r.scope_id,r.data,provider.party);
      if(s.state!=='AUDIT_PENDING'||s.candidate.id!==c.id)throw error('PORTRAIT_RECHECK_NOT_AVAILABLE',409);
      const candidate={...s.candidate,decision:checked.decision,moderation_receipt:checked.provider_request_id};
      const next=checked.decision==='REJECT'?setSlot(s,'REJECTED'):s;
      const slots=r.data.slots.map(x=>x===s?{...next,candidate}:x);
      await S.save(tx,a,r,status(slots),{...r.data,slots});
      return {status:'SUCCEEDED',result_ref:c.id};
    });
  }
  async function recoverReview(job) {
    return db.withTransaction(async tx=>{
      const {s}=await findAttempt(tx,job,true);
      if(s.candidate.moderation_receipt)return {status:'SUCCEEDED',result_ref:s.candidate.id};
      return {status:'BLOCKED',error_code:'PORTRAIT_MODERATION_PENDING'};
    });
  }
  return new Map([['PHASE3_PORTRAIT',{execute,recover}],['PHASE3_PORTRAIT_RECHECK',{execute:moderateAgain,recover:recoverReview}]]);
}

module.exports={createPortraits,createPortraitHandlers,validateSources};
