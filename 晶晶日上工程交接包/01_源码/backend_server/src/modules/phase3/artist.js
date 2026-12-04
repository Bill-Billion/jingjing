'use strict';

const {randomUUID}=require('node:crypto');
const {id,shape,error,label}=require('../party/policy');
const C=require('../artists/context');
const P=require('../artists/policy');
const {consentFor}=require('../artists/archive-materials');
const {assertUnrestricted}=require('../privacy/restrictions');
const records=require('./store');

const PHOTO=['image/jpeg','image/png','image/heic','image/heif','image/webp'];
const VOICE=['audio/wav','audio/mpeg','audio/mp4','audio/x-m4a'];

async function artistScope(tx,a,input,action='MANAGE_MATERIALS',lock='FOR UPDATE') {
  const person=await C.person(tx,input.person_id,lock);
  await C.authorize(tx,a,person,id(input.party_id),action);
  await C.avatar(tx,input.avatar_id,person);
  return person;
}

async function asset(tx,person,key,formats,purposes=['AVATAR_MATERIAL']) {
  await assertUnrestricted(tx,'ASSET',id(key));
  if (await C.one(tx,"SELECT asset_id FROM phase3_portrait_artifacts WHERE asset_id=? FOR SHARE",[key])) throw error('ORIGINAL_ARTIST_MATERIAL_REQUIRED',409);
  const file=await C.one(tx,`SELECT s.* FROM supply_assets s JOIN artist_asset_links l ON l.asset_id=s.id
    WHERE s.id=? AND l.person_id=? AND s.owner_party_id=? AND s.current_status='READY' FOR SHARE`,
    [key,person.id,person.owner_party_id]);
  if (!file||!formats.includes(file.media_type)||!purposes.includes(file.purpose)) throw error('PRIVATE_MATERIAL_NOT_READY',409);
  return file;
}

async function verifyVersion(tx,p,avatarId,key,kind,at) {
  const v=await C.load(tx,key,kind);
  if (v.person_id!==p.id||v.avatar_id!==avatarId||v.current_status!=='RECORDED') throw error('ARTIST_VARIANT_NOT_USABLE',409);
  const look=kind==='LOOK';
  await consentFor(tx,p,v.data.consent_id,{avatar_id:avatarId,feature:look?'FACE':'VOICE',purpose:'PRIVATE_ARCHIVE',grantee:p.owner_party_id},at);
  for (const key of v.data.material_asset_ids) await asset(tx,p,key,look?PHOTO:VOICE);
  return v;
}

async function foundationValid(tx,p,avatarId,input) {
  const at=await C.now(tx);
  P.adult(p,at);
  await verifyVersion(tx,p,avatarId,input.look_version_id,'LOOK',at);
  await verifyVersion(tx,p,avatarId,input.voice_version_id,'VOICE',at);
}

function foundationView(row) {
  return {avatar_id:row.scope_id,object_version:row.object_version,status:row.current_status,...row.data};
}

function cardView(r) {
  return {id:r.id,avatar_id:r.scope_id,person_id:r.data.person_id,object_version:r.object_version,status:r.current_status,material:r.data.material,review_note:r.data.review_note};
}

async function cardGrants(tx,p,avatarId) {
  const at=await C.now(tx);
  try { P.adult(p,at); }
  catch (e) {
    if (![403,409].includes(e.status)) throw e;
    return [];
  }
  const [rows]=await tx.execute(`SELECT * FROM artist_records
    WHERE person_id=? AND avatar_id=? AND kind='CONSENT' AND current_status='APPROVED'
      AND JSON_UNQUOTE(JSON_EXTRACT(data_json,'$.grantee_party_id'))=?
      AND JSON_CONTAINS(data_json,JSON_QUOTE('FACE'),'$.features')
      AND JSON_CONTAINS(data_json,JSON_QUOTE('PRIVATE_ARCHIVE'),'$.purposes')
      AND JSON_UNQUOTE(JSON_EXTRACT(data_json,'$.valid_from'))<=?
      AND JSON_UNQUOTE(JSON_EXTRACT(data_json,'$.valid_until'))>?
    ORDER BY created_at DESC,id DESC LIMIT 100 FOR SHARE`,[p.id,avatarId,p.owner_party_id,at,at]);
  return rows.map(raw=>{
    const grant=C.checked(raw);
    return {id:grant.id,valid_until:grant.data.valid_until};
  });
}

async function cardValid(tx,p,avatarId,material) {
  shape(material,['photo_asset_ids','document_asset_id','display_video_asset_id','consent_id','source_note']);
  P.list(material.photo_asset_ids,id,12);
  label(material.source_note,2000);
  const at=await C.now(tx);
  P.adult(p,at);
  await consentFor(tx,p,material.consent_id,{avatar_id:avatarId,feature:'FACE',purpose:'PRIVATE_ARCHIVE',grantee:p.owner_party_id},at);
  for (const key of material.photo_asset_ids) await asset(tx,p,key,PHOTO);
  if (material.document_asset_id!==null) await asset(tx,p,material.document_asset_id,['application/pdf']);
  if (material.display_video_asset_id!==null) await asset(tx,p,material.display_video_asset_id,['video/mp4']);
}

async function reviewAccess(tx,a,row) {
  const person=await C.person(tx,row.data.person_id);
  await C.operator(tx,a,'ARTIST_REVIEW_CONTENT',person,{created_by:row.created_by,counterparty_id:row.data.acting_party_id});
  return person;
}

async function checkedCard(tx,p,r) {
  try { await cardValid(tx,p,r.scope_id,r.data.material); }
  catch (e) {
    if (![403,404,409].includes(e.status)) throw e;
    throw error('PHASE3_CARD_MATERIAL_RESTRICTED',403);
  }
  return cardView(r);
}

function createArtistPhase3(db,resolvePrincipal) {
  const actor=C.createActor(resolvePrincipal);
  return {
    async getFoundation(ctx,input) {
      return db.withTransaction(async tx=>{
        const a=await actor(tx,ctx),p=await artistScope(tx,a,input,'READ_PROFILE','FOR SHARE');
        const r=await records.find(tx,'FOUNDATION',input.avatar_id);
        if (!r) return null;
        try { await foundationValid(tx,p,input.avatar_id,r.data); }
        catch (e) {
          if (![403,404,409].includes(e.status)) throw e;
          return {...foundationView(r),status:'RESTRICTED'};
        }
        return foundationView(r);
      });
    },
    async saveFoundation(ctx,input) {
      return db.withTransaction(async tx=>{
        const a=await actor(tx,ctx),p=await artistScope(tx,a,input);
        await C.verifiedAdultActor(tx,a);
        await foundationValid(tx,p,input.avatar_id,input);
        const previous=await records.find(tx,'FOUNDATION',input.avatar_id);
        return C.command(tx,a,'P3_FOUNDATION',input.avatar_id,input,async()=>{
          records.match(previous,input.expected_version);
          const data={person_id:p.id,look_version_id:input.look_version_id,voice_version_id:input.voice_version_id};
          const r=previous?await records.save(tx,a,previous,'READY',data):
            await records.insert(tx,a,{kind:'FOUNDATION',scope:input.avatar_id,party:p.owner_party_id,status:'READY',data,singleton:true});
          return foundationView(r);
        });
      });
    },
    async listCards(ctx,input) {
      const [after,limit]=records.pagination(input);
      return db.withTransaction(async tx=>{
        const a=await actor(tx,ctx),p=await artistScope(tx,a,input,'MANAGE_MATERIALS','FOR SHARE');
        const [rows]=await tx.execute("SELECT * FROM phase3_records WHERE kind='CARD_IMPORT' AND scope_id=? AND id>? ORDER BY id LIMIT ?",[input.avatar_id,after,limit+1]);
        const items=[];
        for (const raw of rows.slice(0,limit)) {
          const r=records.decode(raw);
          try { items.push(await checkedCard(tx,p,r)); }
          catch (e) { if (e.code!=='PHASE3_CARD_MATERIAL_RESTRICTED') throw e; }
        }
        return {items,next_cursor:rows.length>limit?rows[limit-1].id:null,
          ...(!after?{archive_grants:await cardGrants(tx,p,input.avatar_id)}:{})};
      });
    },
    async submitCard(ctx,input) {
      const {person_id,party_id,avatar_id,operation_key,replacement,...material}=input;
      return db.withTransaction(async tx=>{
        const a=await actor(tx,ctx),p=await artistScope(tx,a,input);
        await C.verifiedAdultActor(tx,a);
        await cardValid(tx,p,avatar_id,material);
        return C.command(tx,a,'P3_CARD',avatar_id,input,async()=>{
          if (replacement!==undefined) {
            shape(replacement,['record_id','object_version']);
            if(!Number.isSafeInteger(replacement.object_version)||replacement.object_version<1)throw error('INVALID_VERSION',400);
            const previous=await records.get(tx,'CARD_IMPORT',replacement.record_id);
            if(previous.scope_id!==avatar_id||previous.data.person_id!==person_id||previous.data.acting_party_id!==party_id)
              throw error('PHASE3_RECORD_NOT_FOUND',404);
            records.match(previous,replacement.object_version);
            if(previous.current_status!=='NEEDS_MATERIAL')throw error('REVIEW_NOT_PENDING',409);
            return cardView(await records.save(tx,a,previous,'IN_REVIEW',{...previous.data,material,review_note:null}));
          }
          const r=await records.insert(tx,a,{kind:'CARD_IMPORT',scope:avatar_id,party:p.owner_party_id,status:'IN_REVIEW',
            data:{person_id,acting_party_id:party_id,material,review_note:null}});
          return cardView(r);
        });
      });
    },
    async getCardForReview(ctx,input) {
      return db.withTransaction(async tx=>{
        const a=await actor(tx,ctx),r=await records.get(tx,'CARD_IMPORT',input.record_id);
        return checkedCard(tx,await reviewAccess(tx,a,r),r);
      });
    },
    async decideCard(ctx,input) {
      label(input.reason,2000);
      const statuses={APPROVE:'APPROVED',RETURN:'NEEDS_MATERIAL',REJECT:'REJECTED'};
      if (!Object.hasOwn(statuses,input.decision)) throw error('INVALID_REVIEW_DECISION',400);
      return db.withTransaction(async tx=>{
        const a=await actor(tx,ctx),r=await records.get(tx,'CARD_IMPORT',input.record_id),p=await reviewAccess(tx,a,r);
        await cardValid(tx,p,r.scope_id,r.data.material);
        return C.command(tx,a,'P3_CARD_REVIEW',r.id,input,async()=>{
          records.match(r,input.expected_version);
          if (r.current_status!=='IN_REVIEW') throw error('REVIEW_NOT_PENDING',409);
          const next=await records.save(tx,a,r,statuses[input.decision],{...r.data,review_note:input.reason});
          await require('../operations/events').publishEvent(tx,{domain:'SUPPLY',record_id:r.scope_id,event_id:randomUUID(),
            event_code:'ARTIST_CARD_'+next.current_status,object_version:next.object_version,actor_account_id:a.id});
          return cardView(next);
        });
      });
    },
  };
}

module.exports={createArtistPhase3,artistScope,asset,reviewAccess,foundationValid,cardValid,PHOTO,VOICE};
