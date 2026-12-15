'use strict';

const {randomUUID}=require('node:crypto');
const {id,error}=require('../party/policy');
const {digest}=require('../governance/content');
const A=require('../artists/context');
const P=require('../artists/policy');
const M=require('./media');
const S=require('./store');

const pendingCode='PROVIDER_WAITING_APPROVAL';
const current=(r,parts=[])=>({id:r.id,object_version:r.object_version,status:r.current_status,part_size:M.PART,
  received_parts:parts.map(p=>({part_number:p.number,byte_size:p.bytes})),expires_at:r.data.expires_at,
  file:r.data.file||null,reason_code:r.data.reason_code||null});

function createTransfers({db,resolvePrincipal,production,storage,approved=false,ffprobe}) {
  const actor=A.createActor(resolvePrincipal);
  async function guard(tx,ctx,a,i) {
    if (i.target_kind==='PRODUCTION') return production.p3TransferAccess(ctx,i,tx);
    const person=await A.person(tx,i.target_id,'FOR UPDATE');
    await A.authorize(tx,a,person,i.party_id,'MANAGE_MATERIALS');
    const at=await A.now(tx);
    P.adult(person,at);
    await A.verifiedAdultActor(tx,a);
    return person;
  }
  const state=async (ctx,i,fn)=>db.withTransaction(async tx=>{
    const a=await actor(tx,ctx);
    const hint=await A.one(tx,"SELECT * FROM phase3_records WHERE id=? AND kind='TRANSFER'",[id(i.record_id)]);
    if (!hint||hint.created_by!==a.id) throw error('PHASE3_RECORD_NOT_FOUND',404);
    const data=S.decode(hint).data;
    if (i.party_id!==data.party_id) throw error('PHASE3_RECORD_NOT_FOUND',404);
    await guard(tx,ctx,a,data);
    return fn(tx,a,await S.get(tx,'TRANSFER',i.record_id));
  });
  function live(r,at) {
    if (r.data.expires_at<=at) throw error('TRANSFER_EXPIRED',409);
  }
  async function observedParts(r) {
    return M.normalizedParts(await storage.parts(r.data.object_key,r.data.upload_id),r.data.byte_size);
  }
  async function setObservation(ctx,i,old,next,data) {
    return state(ctx,i,async(tx,a,r)=>{
      if (r.object_version!==old.object_version) return r;
      return S.save(tx,a,r,next,{...r.data,...data});
    });
  }
  async function startProvider(ctx,i,row) {
    if (row.current_status!=='INITIALIZING') return row;
    let upload;
    try {
      upload=await storage.begin(row.data.object_key,row.data.media_type);
      if (typeof upload!=='string'||!upload.length) throw error('TRANSFER_INITIALIZATION_UNKNOWN',409);
    } catch (e) {
      const rejected=['PROVIDER_NOT_CONFIGURED','PROVIDER_NOT_VERIFIED','PROVIDER_CONFIGURATION_CHANGED',
        'PROVIDER_ENVIRONMENT_NOT_VERIFIED','VERIFICATION_EVIDENCE_REQUIRED'].includes(e.code);
      return setObservation(ctx,i,row,rejected?'WAITING_SERVICE':'UNKNOWN',
        {reason_code:rejected?e.code:'TRANSFER_INITIALIZATION_UNKNOWN'});
    }
    return setObservation(ctx,i,row,'UPLOADING',{upload_id:upload,reason_code:null});
  }
  async function attach(ctx,tx,a,r) {
    const d=r.data,info={object_key:d.object_key,media_type:d.media_type,byte_size:d.byte_size,content_sha256:d.content_sha256,
      phase3_transfer_id:r.id,declared_purpose:d.purpose};
    let record;
    if (d.target_kind==='PRODUCTION') record=await production.p3RegisterFile(ctx,d,tx,info);
    else {
      const person=await guard(tx,ctx,a,d),key=randomUUID();
      await tx.execute(`INSERT INTO supply_assets(id,owner_party_id,created_by,operation_hash,object_key,purpose,media_type,byte_size,content_sha256,current_status)
        VALUES(?,?,?,?,?,'AVATAR_MATERIAL',?,?,?,'READY')`,
      [key,person.owner_party_id,a.id,digest(['PM04_MULTIPART',r.id]),d.object_key,d.media_type,d.byte_size,d.content_sha256]);
      await tx.execute('INSERT INTO artist_asset_links(asset_id,person_id,acting_party_id) VALUES (?,?,?)',[key,person.id,d.party_id]);
      await A.audit(tx,a,person,key,'ASSET_TRANSFER_VERIFIED',1,{sha256:d.content_sha256});
      record={id:key};
    }
    return {record_id:record.id,target_kind:d.target_kind,integrity:'VERIFIED',moderation:'PENDING'};
  }
  return {
    async start(ctx,i) {
      M.checkInput(i);id(i.target_id);
      const ready=await storage.state(approved)==='VERIFIED';
      const {r,fresh}=await db.withTransaction(async tx=>{
        const a=await actor(tx,ctx),target=await guard(tx,ctx,a,i);
        const command=await A.command(tx,a,'P3_TRANSFER_START',i.target_id,i,async()=>{
          const at=await A.now(tx),objectId=randomUUID();
          const data={...i,operation_key:undefined,owner_account_id:a.id,object_key:'private/phase3/'+objectId,
            expires_at:new Date(Date.parse(at)+4*3600000).toISOString(),reason_code:pendingCode};
          delete data.operation_key;
          const row=await S.insert(tx,a,{kind:'TRANSFER',scope:target.id,party:i.party_id,status:'WAITING_SERVICE',data});
          return {id:row.id};
        });
        let row=await S.get(tx,'TRANSFER',command.id),fresh=false;
        live(row,await A.now(tx));
        if (ready&&row.current_status==='WAITING_SERVICE') {
          row=await S.save(tx,a,row,'INITIALIZING',{...row.data,reason_code:null});fresh=true;
        }
        return {r:row,fresh};
      });
      return current(fresh?await startProvider(ctx,{record_id:r.id,party_id:i.party_id},r):r);
    },
    async get(ctx,i) {
      const r=await state(ctx,i,async(_tx,_a,row)=>row);
      if (!approved||r.current_status!=='UPLOADING') return current(r);
      const parts=await observedParts(r);
      const now=await state(ctx,i,async(_tx,_a,row)=>row);
      return current(now,now.object_version===r.object_version?parts:[]);
    },
    async part(ctx,i) {
      const r=await state(ctx,i,async(tx,a,row)=>{
        live(row,await A.now(tx));S.match(row,i.expected_version);
        M.expectedPart(row.data.byte_size,i.part_number);
        await A.command(tx,a,'P3_TRANSFER_PART',row.id,i,async()=>({part_number:i.part_number}));
        if (!approved||row.current_status!=='UPLOADING') throw error('TRANSFER_NOT_UPLOADABLE',409);
        return row;
      });
      const size=M.expectedPart(r.data.byte_size,i.part_number);
      const part=await storage.signPart(r.data.object_key,r.data.upload_id,i.part_number,size,r.data.expires_at);
      await state(ctx,i,async(tx,_a,row)=>{live(row,await A.now(tx));S.match(row,r.object_version);});
      return {part_number:i.part_number,method:'PUT',...part};
    },
    async complete(ctx,i) {
      const reservation=await state(ctx,i,async(tx,a,r)=>{
        live(r,await A.now(tx));
        let action=false;
        await A.command(tx,a,'P3_TRANSFER_COMPLETE',r.id,i,async()=>{
          S.match(r,i.expected_version);
          if (!approved||r.current_status!=='UPLOADING') throw error('TRANSFER_NOT_UPLOADABLE',409);
          action=true;
          await S.save(tx,a,r,'VERIFYING',r.data);
          return {id:r.id};
        });
        return {row:await S.get(tx,'TRANSFER',r.id),action};
      });
      const r=reservation.row;
      const recover=r.current_status==='VERIFYING'&&!reservation.action||
        r.current_status==='UNKNOWN'&&r.data.reason_code==='TRANSFER_COMPLETION_UNKNOWN';
      if (!approved||!reservation.action&&!recover) return current(r);
      let stream;
      try {
        if (!recover) {
          const parts=await observedParts(r);
          if (parts.length!==Math.ceil(r.data.byte_size/M.PART)) {
            return current(await setObservation(ctx,i,r,'UPLOADING',{reason_code:'TRANSFER_PARTS_MISSING'}),parts);
          }
          await storage.complete(r.data.object_key,r.data.upload_id,parts);
        }
        stream=await storage.stream(r.data.object_key);
        await M.verifyStream(stream,r.data,{ffprobe});
      } catch (e) {
        stream?.destroy();
        if (recover&&r.current_status==='VERIFYING'&&!stream) return current(r);
        const failed=['INVALID_VOICE_DURATION','UNRECOGNIZED_TRANSFER_FORMAT','PRIVATE_CONTENT_MISMATCH','INVALID_TRANSFER_PART_SIZE'].includes(e.code);
        return current(await setObservation(ctx,i,r,failed?'FAILED':'UNKNOWN',{reason_code:failed?e.code:'TRANSFER_COMPLETION_UNKNOWN'}));
      }
      return state(ctx,i,async(tx,a,fresh)=>{
        if (fresh.object_version!==r.object_version) return current(fresh);
        live(fresh,await A.now(tx));
        const file=await attach(ctx,tx,a,fresh);
        return current(await S.save(tx,a,fresh,'COMPLETE',{...fresh.data,file,reason_code:null}));
      });
    },
    async cancel(ctx,i) {
      const {r,abort}=await state(ctx,i,async(tx,a,r)=>{
        let abort=false;
        await A.command(tx,a,'P3_TRANSFER_CANCEL',r.id,i,async()=>{
          S.match(r,i.expected_version);
          if (['VERIFYING','INITIALIZING','COMPLETE'].includes(r.current_status)) throw error('TRANSFER_NOT_CANCELLABLE',409);
          abort=!!r.data.upload_id;
          await S.save(tx,a,r,'CANCELLED',{...r.data,reason_code:abort?'TRANSFER_ABORT_PENDING':null});
          return {id:r.id};
        });
        return {r:await S.get(tx,'TRANSFER',r.id),abort};
      });
      if (!approved||!abort&&r.data.reason_code!=='TRANSFER_ABORT_PENDING') return current(r);
      try { await storage.abort(r.data.object_key,r.data.upload_id); }
      catch { return current(r); }
      return current(await setObservation(ctx,i,r,'CANCELLED',{reason_code:null}));
    },
  };
}

module.exports={createTransfers};
