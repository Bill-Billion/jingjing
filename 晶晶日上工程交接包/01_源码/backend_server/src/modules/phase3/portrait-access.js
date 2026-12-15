'use strict';

const A=require('../artists/context');
const {adult}=require('../artists/policy');
const {consentFor}=require('../artists/archive-materials');
const {error}=require('../party/policy');
const {decode}=require('./store');

const isGeneratedPortrait=key=>typeof key==='string'&&key.startsWith('private/phase3/portraits/');

async function assertCurrent(tx,assetId,avatarId) {
  // Old assets and production-file references never use the portrait namespace.
  const source=await A.one(tx,'SELECT object_key FROM supply_assets WHERE id=? FOR SHARE',[assetId]);
  if (!isGeneratedPortrait(source?.object_key)) return;
  const linked=await A.one(tx,`SELECT r.* FROM phase3_portrait_artifacts m JOIN phase3_records r ON r.id=m.group_id
    WHERE m.asset_id=? FOR SHARE`,[assetId]);
  if (!linked) throw error('PRIVATE_MATERIAL_NOT_READY',409);
  const group=decode(linked);
  if ((avatarId && group.scope_id!==avatarId)||group.kind!=='PORTRAIT_GROUP'||group.current_status!=='DELIVERED'||
      !group.data.slots.some(s=>s.state==='APPROVED'&&s.candidate?.id===assetId))
    throw error('PRIVATE_MATERIAL_NOT_READY',409);
  const p=await A.person(tx,group.data.person_id),at=await A.now(tx);
  adult(p,at);
  await consentFor(tx,p,group.data.consent_id,{avatar_id:group.scope_id,feature:'FACE',purpose:'NEW_GENERATION',
    grantee:group.data.generation_party_id},at);
}
module.exports={assertCurrent,isGeneratedPortrait};
