'use strict';

const {randomUUID}=require('node:crypto');
const {id,label,error}=require('../party/policy');
const A=require('../artists/context');
const P=require('../artists/policy');
const {consentFor}=require('../artists/archive-materials');
const {asset,PHOTO,VOICE}=require('./artist');
const records=require('./store');

async function projectVersions(tx,p) {
  const flow=await require('../production/customization-state').get(tx,p);
  if (flow?.cast?.length) return flow.cast.flatMap(c=>
    [c.look_version_id,c.voice_version_id].filter(Boolean).map(variant_id=>({variant_id,avatar_id:c.avatar_id,consent_ids:c.artist_consent_ids})));
  const {dto}=require('../projects/checks'),S=require('../projects/participation-state');
  const [rows]=await tx.execute(`SELECT pl.* FROM project_records pl JOIN project_records pr ON pr.id=pl.project_id
    WHERE pl.kind='PLAN' AND pr.kind='PROJECT' AND pr.owner_party_id=? AND pr.current_status<>'CANCELLED'
      AND JSON_UNQUOTE(JSON_EXTRACT(pr.data_json,'$.current_plan_id'))=pl.id
      AND JSON_UNQUOTE(JSON_EXTRACT(pl.data_json,'$.production_project_id'))=? FOR SHARE`,[p.data.buyer_party_id,p.id]);
  const result=[];
  for (const raw of rows) {
    for (const entry of dto(raw).data.participation?.agreements||[]) {
      const {r}=await S.current(tx,entry.id);
      if(r.content_sha256!==entry.content_sha256)throw error('PARTICIPATION_PLAN_CHANGED',409);
      for(const variant_id of [r.data.cast.look_version_id,r.data.cast.voice_version_id].filter(Boolean))
        result.push({variant_id,avatar_id:r.data.avatar_id,consent_ids:null});
    }
  }
  return result;
}

async function checkMaterial(tx,p,item,options) {
  const matched=options.find(x=>x.variant_id===id(item.variant_id));
  if (!matched||matched.consent_ids&&!matched.consent_ids.includes(item.consent_id)) throw error('PROJECT_MATERIAL_NOT_IN_CAST',409);
  const r=await A.load(tx,item.variant_id);
  if (!['LOOK','VOICE'].includes(r.kind)||r.avatar_id!==matched.avatar_id||r.current_status!=='RECORDED'||!r.data.material_asset_ids.includes(id(item.asset_id)))
    throw error('PROJECT_MATERIAL_NOT_IN_CAST',409);
  const person=await A.person(tx,r.person_id),at=await A.now(tx),feature=r.kind==='LOOK'?'FACE':'VOICE';
  P.adult(person,at);
  await consentFor(tx,person,r.data.consent_id,{avatar_id:r.avatar_id,feature,purpose:'PRIVATE_ARCHIVE',grantee:person.owner_party_id},at);
  const grant=await consentFor(tx,person,item.consent_id,{avatar_id:r.avatar_id,feature,purpose:'PROJECT_PRODUCTION',grantee:p.data.producer_party_id},at);
  if (!grant.data.territories.includes(p.data.territory)) throw error('ARTIST_CONSENT_REQUIRED',409);
  return asset(tx,person,item.asset_id,feature==='FACE'?PHOTO:VOICE);
}

function permittedAction(p,r,a,party) {
  if(p.current_status==='ACCEPTED')return [];
  const merchant=party===p.data.merchant_party_id;
  const producer=party===p.data.producer_party_id&&a.id===p.data.assignee_account_id;
  if (r.data.mode==='DIRECT'&&producer) return ['RECEIVED','REQUEST_SUPPLEMENT'];
  if (r.data.mode==='OPERATOR_ASSISTED'&&merchant) return ['ASSISTED_DISPATCH','ASSISTED_RECEIPT','REQUEST_SUPPLEMENT'];
  return [];
}

function view(p,r,a,party,materials=r.data.materials) {
  return {project_id:p.id,order_id:p.order_id,object_version:r.object_version,mode:r.data.mode,
    external_team_label:party===p.data.buyer_party_id?null:r.data.external_team_label,materials,
    events:r.data.events,allowed_actions:permittedAction(p,r,a,party)};
}

function handoverMethods({db,actor,locked,access,usable,insert}) {
  async function scope(tx,ctx,i,role='read') {
    const a=await actor(tx,ctx),p=await locked(tx,i.record_id,'PROJECT');
    await access(tx,a,p,i.party_id,role);
    return {a,p};
  }
  async function materials(tx,p,r,party) {
    if (![p.data.merchant_party_id,p.data.producer_party_id].includes(party)) return [];
    const options=await projectVersions(tx,p),available=[];
    for (const x of r.data.materials) {
      try { await checkMaterial(tx,p,x,options);available.push(x); }
      catch (e) { if (![403,404,409].includes(e.status)) throw e; }
    }
    return available;
  }
  async function uploadProject(tx,ctx,i,a) {
    const {p}=await scope(tx,ctx,{record_id:i.target_id,party_id:i.party_id});
    if(p.current_status==='ACCEPTED')throw error('FINAL_ALREADY_ACCEPTED',409);
    const r=await records.find(tx,'HANDOVER',p.id);
    const assisted=r?.data.mode==='OPERATOR_ASSISTED'&&i.party_id===p.data.merchant_party_id;
    await access(tx,a,p,i.party_id,assisted?'merchant':'producer');
    await usable(tx,p,{artistPurpose:'PROJECT_PRODUCTION'});
    return {p,assisted};
  }
  return {
    async p3Assignees(ctx,i) {
      const [after,limit]=records.pagination(i);
      return db.withTransaction(async tx=>{
        const {p}=await scope(tx,ctx,i,'merchant');
        await A.activeParty(tx,p.data.producer_party_id);
        const [rows]=await tx.execute(`SELECT a.id account_id,a.display_name,m.role_code FROM party_memberships m
          JOIN identity_accounts a ON a.id=m.account_id WHERE m.party_id=? AND m.current_status='ACTIVE'
          AND a.current_status='ACTIVE' AND a.id>? ORDER BY a.id LIMIT ?`,[p.data.producer_party_id,after,limit+1]);
        return {items:rows.slice(0,limit),next_cursor:rows.length>limit?rows[limit-1].account_id:null};
      });
    },
    async p3Get(ctx,i) {
      return db.withTransaction(async tx=>{
        const {a,p}=await scope(tx,ctx,i),r=await records.find(tx,'HANDOVER',p.id);
        if (!r) return null;
        if (i.party_id!==p.data.merchant_party_id&&
            (i.party_id!==p.data.producer_party_id||a.id!==p.data.assignee_account_id||r.data.mode!=='DIRECT'))
          return {...view(p,r,a,i.party_id,[]),events:[]};
        return view(p,r,a,i.party_id,await materials(tx,p,r,i.party_id));
      });
    },
    async p3Save(ctx,i) {
      if (!['DIRECT','OPERATOR_ASSISTED'].includes(i.mode)||!Array.isArray(i.materials)||!i.materials.length||i.materials.length>30)
        throw error('INVALID_PROJECT_HANDOVER',400);
      if (i.mode==='DIRECT'&&i.external_team_label!==null) throw error('INVALID_PROJECT_HANDOVER',400);
      if (i.mode==='OPERATOR_ASSISTED') label(i.external_team_label,120);
      const seen=new Set();
      for (const m of i.materials) {
        require('../party/policy').shape(m,['asset_id','variant_id','consent_id','title']);
        id(m.asset_id);id(m.variant_id);id(m.consent_id);label(m.title,120);
        if (seen.has(m.asset_id)) throw error('INVALID_PROJECT_HANDOVER',400);
        seen.add(m.asset_id);
      }
      return db.withTransaction(async tx=>{
        const {a,p}=await scope(tx,ctx,i,'merchant');
        if(p.current_status==='ACCEPTED')throw error('FINAL_ALREADY_ACCEPTED',409);
        await usable(tx,p,{paid:false,artistPurpose:'PROJECT_PRODUCTION'});
        const lockedRecord=await records.find(tx,'HANDOVER',p.id);
        const opts=await projectVersions(tx,p);
        for (const x of i.materials) await checkMaterial(tx,p,x,opts);
        await A.command(tx,a,'P3_HANDOVER',p.id,i,async()=>{
          records.match(lockedRecord,i.expected_version);
          const data={mode:i.mode,external_team_label:i.external_team_label,materials:i.materials,events:lockedRecord?.data.events||[]};
          if (lockedRecord) await records.save(tx,a,lockedRecord,'RECORDED',data);
          else await records.insert(tx,a,{kind:'HANDOVER',scope:p.id,party:i.party_id,status:'RECORDED',data,singleton:true});
          return {project_id:p.id};
        });
        const r=await records.find(tx,'HANDOVER',p.id);
        return view(p,r,a,i.party_id,await materials(tx,p,r,i.party_id));
      });
    },
    async p3Event(ctx,i) {
      label(i.note,2000);
      if (!['RECEIVED','REQUEST_SUPPLEMENT','ASSISTED_DISPATCH','ASSISTED_RECEIPT'].includes(i.action))
        throw error('INVALID_PROJECT_HANDOVER',400);
      if (!Array.isArray(i.asset_ids)||i.asset_ids.length>30||new Set(i.asset_ids).size!==i.asset_ids.length)
        throw error('INVALID_PROJECT_HANDOVER',400);
      i.asset_ids.forEach(id);
      if (i.action!=='REQUEST_SUPPLEMENT'&&!i.asset_ids.length) throw error('INVALID_PROJECT_HANDOVER',400);
      return db.withTransaction(async tx=>{
        const {a,p}=await scope(tx,ctx,i),r=await records.find(tx,'HANDOVER',p.id);
        if (!r) throw error('PHASE3_RECORD_NOT_FOUND',404);
        const role=i.action.startsWith('ASSISTED_')||r.data.mode==='OPERATOR_ASSISTED'?'merchant':'producer';
        await access(tx,a,p,i.party_id,role);
        await usable(tx,p,{artistPurpose:'PROJECT_PRODUCTION'});
        if (!permittedAction(p,r,a,i.party_id).includes(i.action)) throw error('PROJECT_HANDOVER_ACTION_FORBIDDEN',403);
        const active=await materials(tx,p,r,i.party_id);
        if(p.current_status==='ACCEPTED')throw error('FINAL_ALREADY_ACCEPTED',409);
        if (i.asset_ids.some(k=>!active.some(x=>x.asset_id===k))) throw error('PROJECT_MATERIAL_NOT_IN_CAST',409);
        await A.command(tx,a,'P3_HANDOVER_EVENT',p.id,i,async()=>{
          records.match(r,i.expected_version);
          const events=r.data.events;
          if (i.action==='ASSISTED_RECEIPT'&&i.asset_ids.some(assetId=>!events.some(e=>e.action==='ASSISTED_DISPATCH'&&e.asset_ids.includes(assetId))))
            throw error('PROJECT_HANDOVER_DISPATCH_REQUIRED',409);
          if (events.length>=100) throw error('PROJECT_HANDOVER_HISTORY_LIMIT',409);
          const event={id:randomUUID(),action:i.action,asset_ids:i.asset_ids,note:i.note,actor_account_id:a.id,recorded_at:await A.now(tx)};
          await records.save(tx,a,r,'RECORDED',{...r.data,events:[...events,event]});
          await require('../operations/events').publishEvent(tx,{domain:'PRODUCTION',record_id:p.id,event_id:event.id,
            event_code:'PROJECT_'+i.action,object_version:p.object_version,actor_account_id:a.id});
          return {project_id:p.id};
        });
        return view(p,await records.find(tx,'HANDOVER',p.id),a,i.party_id,active);
      });
    },
    async p3Material(ctx,i) {
      return db.withTransaction(async tx=>{
        const {p}=await scope(tx,ctx,i,'producer');
        if(p.current_status==='ACCEPTED')throw error('FINAL_ALREADY_ACCEPTED',409);
        await usable(tx,p,{artistPurpose:'PROJECT_PRODUCTION'});
        const r=await records.find(tx,'HANDOVER',p.id),m=r?.data.materials.find(x=>x.asset_id===i.asset_id);
        if (!m||r.data.mode!=='DIRECT') throw error('PROJECT_MATERIAL_NOT_FOUND',404);
        return checkMaterial(tx,p,m,await projectVersions(tx,p));
      });
    },
    async p3TransferAccess(ctx,i,tx) {
      const a=await actor(tx,ctx);
      return (await uploadProject(tx,ctx,i,a)).p;
    },
    async p3RegisterFile(ctx,i,tx,data) {
      const a=await actor(tx,ctx);
      const {p,assisted}=await uploadProject(tx,ctx,i,a);
      return insert(tx,a,'FILE',p.id,p.order_id,'READY',{...data,upload_origin:assisted?'OPERATOR_ASSISTED':'DIRECT'});
    }
  };
}

module.exports={handoverMethods};
