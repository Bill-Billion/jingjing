"use strict";
const {randomUUID:key}=require('node:crypto');
async function seedDirectory(db){
 const S=await require('./notices-seed.cjs').seedNotices(db),{seller,buyer,reviewer,outsider}=S;
 const artistScope={person_id:seller.person.id,party_id:seller.personal_party_id},until='2099-01-01T00:00:00.000Z';
 const reviewArtist=r=>S.artists.review(reviewer.ctx,{person_id:seller.person.id,record_id:r.id,expected_version:r.object_version,decision:'APPROVE',reason:'synthetic public invitation fixture',operation_key:key()});
 await require('../../src/modules/governance/operator-access').maintainOperatorGrant(db,{account_id:reviewer.account_id,action:'ARTIST_REVIEW_CONTENT',enabled:true,expected_version:0,expires_at:null,authority_ref:'synthetic:notices',reason:'isolated only'});
 const publicConsent=await reviewArtist(await S.artists.declareConsent(seller.ctx,{...artistScope,avatar_id:S.avatar.id,consent:{features:['FACE'],purposes:['PRIVATE_ARCHIVE','PUBLIC_DISPLAY'],grantee_party_id:seller.personal_party_id,territories:['WORLDWIDE'],valid_from:'2020-01-01T00:00:00.000Z',valid_until:until,terms:'synthetic public invitation consent',evidence_asset_ids:[S.evidence.id]},operation_key:key()}));
 const artistAssets=require('../../src/modules/works/assets').createSupplyAssets({db,repository:require('../../src/modules/artists/assets').createArtistAssetsRepository(db,{resolvePrincipal:S.resolvePrincipal}),storageFactory:S.storageFactory});
 const material=await artistAssets.upload(seller.ctx,{...artistScope,purpose:'AVATAR_MATERIAL',media_type:'image/png',body:Buffer.from('synthetic public image'),operation_key:key()});
 const look=await S.artists.createVariant(seller.ctx,{...artistScope,avatar_id:S.avatar.id,kind:'LOOK',variant:{previous_version_id:null,display_name:'synthetic public look',material_asset_ids:[material.id],consent_id:publicConsent.id},operation_key:key()});
 const halo=await reviewArtist(await S.artists.requestHalo(seller.ctx,{...artistScope,level:1,ownership_promise:true,evidence_asset_ids:[S.evidence.id],operation_key:key()}));
 await require('./trusted-identity.cjs').seedAdultIdentity(db,S.resolvePrincipal,outsider); // Explicit normal hosting merchant, not a registration default.
 const merchant=await S.parties.createOrganization(outsider.ctx,{display_name:'synthetic hosting merchant',operation_key:key()});
 // A current directory entry needs a live entitlement, never a new paid hosting charge.
 const contractPolicy='CONTRACT_20261029';
 const services=require('../../src/modules/artists/services').createArtistServices(db,{
  resolvePrincipal:S.resolvePrincipal,merchantPartyId:merchant.party_id,contractPolicy});
 const hosting=await services.requestFree(seller.ctx,{...artistScope,avatar_id:S.avatar.id,
  kind:'AVATAR_HOSTING',rule_version:contractPolicy,operation_key:key()});
 require('node:assert/strict').equal(hosting.data.price_minor,0);
 const listingBody={display_name:'synthetic public artist',city:'synthetic-city',introduction:'synthetic public invitation fixture',tags:['synthetic'],consent_id:publicConsent.id,look_version_id:look.id,voice_version_id:null,audition_public:false,preview_asset_ids:[material.id]};
 const listing=await reviewArtist(await S.artists.submitListing(seller.ctx,{...artistScope,avatar_id:S.avatar.id,listing:listingBody,operation_key:key()}));

 return {...S,publicListing:listing,publicConsent,hosting};
}
module.exports={seedDirectory};
