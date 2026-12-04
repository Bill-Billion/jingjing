'use strict';

const express=require('express');
const {id,shape,ref,error}=require('../modules/party/policy');
const A=require('../modules/artists/context');
const {createArtistPhase3,reviewAccess,cardValid,asset,PHOTO}=require('../modules/phase3/artist');
const {createPortraits,validateSources}=require('../modules/phase3/portraits');
const {createPortraitProvider}=require('../modules/phase3/portrait-provider');
const {createTransfers}=require('../modules/phase3/transfers');
const {createStorage,sendPrivate}=require('../modules/phase3/storage');
const {createModerationProvider}=require('../modules/media/moderation-provider');
const S=require('../modules/phase3/store');
const {createReadinessRepository,assertUsable}=require('../modules/providers/readiness');
const {createProductionRepository}=require('../modules/production/repository');

function createPhase3Router({db,resolvePrincipal,env,storageFactory}) {
  const router=express.Router(),storage=createStorage(db,env,storageFactory);
  const artist=createArtistPhase3(db,resolvePrincipal),provider=createPortraitProvider(db,env);
  const moderation=createModerationProvider(db,env),portraits=createPortraits({db,resolvePrincipal,provider,moderation});
  const production=createProductionRepository(db,{resolvePrincipal});
  const approved=env.PM04_PRIVATE_MULTIPART_APPROVED==='true';
  const transfers=createTransfers({db,resolvePrincipal,production,storage,approved,ffprobe:env.MEDIA_FFPROBE});
  const actor=A.createActor(resolvePrincipal);
  const wrap=fn=>(req,res,next)=>Promise.resolve().then(()=>fn(req,res)).catch(next);

  function envelope(req,res,data) {
    return res.set('Cache-Control','no-store').json({meta:{request_id:req.requestId,actor:{account_id:req.account.id},
      acting_party:req.actingParty||null},data});
  }
  function input(req,fields=[],options={}) {
    const {write=false,account=false,version=false,initial=false,page=false,kind=false,mode=false,optional=[]}=options;
    const result={};
    if (account) {
      if (req.get('X-Acting-Party')) throw error('ACTING_PARTY_NOT_ALLOWED',400);
    } else {
      if (!req.get('X-Acting-Party')) throw error('ACTING_PARTY_REQUIRED',400);
      result.party_id=req.actingParty=id(req.get('X-Acting-Party'));
    }
    for (const [k,v] of Object.entries(req.params)) result[k]=id(v);
    shape(req.query,[...(page?['cursor','limit']:[]),...(kind?['kind']:[]),...(mode?['mode']:[])]);
    if (page) {
      if (req.query.limit!==undefined&&!/^[1-9][0-9]{0,2}$/.test(req.query.limit)) throw error('INVALID_LIMIT',400);
      result.after=req.query.cursor===undefined?'':id(req.query.cursor);
      result.limit=req.query.limit===undefined?20:Number(req.query.limit);
    }
    if (kind) result.kind=req.query.kind;
    if (mode) result.mode=req.query.mode;
    if (write) {
      shape(req.body,[...fields,...optional]);
      if (fields.some(field=>!Object.hasOwn(req.body,field))) throw error('INVALID_INPUT',400);
      Object.assign(result,req.body,{operation_key:ref(req.get('Idempotency-Key'))});
    }
    if (version) {
      const raw=req.get('If-Match');
      if (!raw) throw error('EXPECTED_VERSION_REQUIRED',428);
      if (!(initial?/^"(0|[1-9][0-9]*)"$/:/^"[1-9][0-9]*"$/).test(raw)) throw error('INVALID_VERSION',400);
      result.expected_version=Number(raw.slice(1,-1));
      if (result.expected_version>=4294967295) throw error('INVALID_VERSION',400);
    }
    return result;
  }
  function mount(method,path,work,fields=[],options={}) {
    router[method](path,wrap(async(req,res)=>envelope(req,res,await work(req,input(req,fields,{...options,write:method!=='get'})))));
  }

  const assetScope='/artists/people/:person_id/avatars/:avatar_id';
  const ops='/artists/phase3',version={version:true},initial={...version,initial:true},account={account:true};
  mount('get',assetScope+'/foundation',artist.getFoundation);
  mount('put',assetScope+'/foundation',artist.saveFoundation,['look_version_id','voice_version_id'],initial);
  mount('get',assetScope+'/card-imports',artist.listCards,[],{page:true});
  mount('post',assetScope+'/card-imports',artist.submitCard,['photo_asset_ids','document_asset_id','display_video_asset_id','consent_id','source_note'],{optional:['replacement']});
  mount('get',ops+'/card-imports/:record_id',artist.getCardForReview,[],account);
  mount('post',ops+'/card-imports/:record_id/decisions',artist.decideCard,['decision','reason'],{...account,...version});
  mount('get',assetScope+'/portraits',portraits.getPortraits);
  mount('post',assetScope+'/portraits',portraits.requestPortraits,['reference_assets','consent_id']);
  mount('post',assetScope+'/portraits/supplements',portraits.supplementPortraits,['reference_assets'],version);
  mount('post',assetScope+'/portraits/resume',portraits.resumePortraits,[],version);
  mount('get',ops+'/portrait-groups/:record_id',portraits.getPortraitsForReview,[],account);
  mount('post',ops+'/portrait-groups/:record_id/decisions',portraits.decidePortrait,['position','decision','reason'],{...account,...version});

  mount('get',ops+'/reviews',async(ctx,i)=>{
    if (!['CARD_IMPORT','PORTRAIT_GROUP'].includes(i.kind)) throw error('INVALID_REVIEW_KIND',400);
    const [after,limit]=S.pagination(i);
    return db.withTransaction(async tx=>{
      const a=await actor(tx,ctx);
      await A.operator(tx,a,'ARTIST_REVIEW_CONTENT');
      const [rows]=await tx.execute(`SELECT * FROM phase3_records WHERE kind=? AND id>? AND current_status IN
        ('IN_REVIEW','NEEDS_MATERIAL','REVIEW','IN_PROGRESS','WAITING_SERVICE') ORDER BY id LIMIT ?`,[i.kind,after,limit+1]);
      const items=[];
      for (const row of rows.slice(0,limit)) {
        const r=S.decode(row);
        try {
          const p=await reviewAccess(tx,a,r);
          items.push({id:r.id,kind:r.kind,person_id:p.id,avatar_id:r.scope_id,subject_name:p.display_name,
            object_version:r.object_version,status:r.current_status});
        } catch (e) { if (e.code!=='SELF_REVIEW_FORBIDDEN') throw e; }
      }
      return {items,next_cursor:rows.length>limit?rows[limit-1].id:null};
    });
  },[],{...account,page:true,kind:true});

  router.get(ops+'/review-assets/:record_id/:asset_id',wrap(async(req,res)=>{
    const i=input(req,[],account);
    const read=()=>db.withTransaction(async tx=>{
      const a=await actor(tx,req);
      await A.operator(tx,a,'ARTIST_REVIEW_CONTENT');
      const r=S.decode(await A.one(tx,"SELECT * FROM phase3_records WHERE id=? AND kind IN ('CARD_IMPORT','PORTRAIT_GROUP') FOR SHARE",[i.record_id]));
      if (!r) throw error('PHASE3_RECORD_NOT_FOUND',404);
      const p=await reviewAccess(tx,a,r);
      if (r.kind==='CARD_IMPORT') {
        const m=r.data.material;
        await cardValid(tx,p,r.scope_id,m);
        const types=m.photo_asset_ids.includes(i.asset_id)?PHOTO:m.document_asset_id===i.asset_id?['application/pdf']:m.display_video_asset_id===i.asset_id?['video/mp4']:null;
        if (types) return asset(tx,p,i.asset_id,types);
      } else {
        const refs=await validateSources(tx,p,r.scope_id,r.data,provider.party);
        const reference=refs.find(x=>x.id===i.asset_id);
        if (reference) return reference;
        const c=r.data.slots.map(s=>s.candidate).find(x=>x?.id===i.asset_id);
        if (c) {
          await require('../modules/privacy/restrictions').assertUnrestricted(tx,'ASSET',i.asset_id);
          return {...c,media_type:'image/jpeg'};
        }
      }
      throw error('PRIVATE_MATERIAL_NOT_FOUND',404);
    });
    await sendPrivate(req,res,storage,await read(),read);
  }));

  mount('get',ops+'/services',async(ctx,i)=>{
    const a=await actor(db,ctx);
    await A.reader(db,a,i.party_id);
    const moderationInspection=moderation.inspect();
    let content_review='NOT_CONFIGURED';
    if (moderationInspection.configured) {
      content_review='APPROVED_NOT_VERIFIED';
      try {
        await assertUsable(createReadinessRepository(db),moderation.identity,moderationInspection);
        content_review='VERIFIED';
      } catch (e) {
        if (!['PROVIDER_NOT_VERIFIED','PROVIDER_CONFIGURATION_CHANGED','VERIFICATION_EVIDENCE_REQUIRED'].includes(e.code)) throw e;
      }
    }
    return {storage:await storage.state(approved),image_generation:await provider.state(),content_review};
  });

  const project='/production/projects/:record_id';
  mount('get',project+'/assignee-options',production.p3Assignees,[],{page:true});
  mount('get',project+'/handover/material-options',production.p3MaterialOptions,[],{page:true,mode:true});
  mount('get',project+'/handover',production.p3Get);
  mount('put',project+'/handover',production.p3Save,['mode','materials','external_team_label'],initial);
  mount('post',project+'/handover/events',production.p3Event,['action','asset_ids','note'],version);
  router.get(project+'/handover/materials/:asset_id/content',wrap(async(req,res)=>{
    const i=input(req),read=()=>production.p3Material(req,i);
    await sendPrivate(req,res,storage,await read(),read);
  }));

  const transfer='/media/transfers';
  mount('post',transfer,transfers.start,['target_kind','target_id','purpose','media_type','byte_size','content_sha256']);
  mount('get',transfer+'/:record_id',transfers.get);
  mount('post',transfer+'/:record_id/parts',transfers.part,['part_number'],version);
  mount('post',transfer+'/:record_id/complete',transfers.complete,[],version);
  mount('post',transfer+'/:record_id/cancel',transfers.cancel,[],version);
  return router;
}

module.exports={createPhase3Router};
