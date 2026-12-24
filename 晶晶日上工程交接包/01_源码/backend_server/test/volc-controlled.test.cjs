'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {mkdtemp,writeFile,rm}=require('node:fs/promises');
const {join}=require('node:path');
const {tmpdir}=require('node:os');
const {validationDatabase,identityConfig,ready}=require('../src/modules/providers/volc-controlled');
const ordinary=require('../src/modules/auth/ordinary-identity');
const native=require('../src/modules/artists/native-identity');
const {units,modes,appId,parseProductionApproval,parseApproval}=require('../src/modules/media/moderation-volc-contract');
const {createVolcModeration}=require('../src/modules/media/moderation-volc');
const {createTrialLedger}=require('../src/modules/media/moderation-volc-ledger');

const account=randomUUID(),server=randomUUID();
const now=()=>Date.parse('2027-01-02T10:00:00Z');
const ends='2027-01-02T11:00:00Z';
const base={NODE_ENV:'production',PM04_VOLC_CONTROLLED:'true',HOST:'127.0.0.1',PORT:'3106',
  MYSQL_DATABASE:validationDatabase,PM04_VOLC_SERVER_UUID:server,
  VOLC_ACCESS_KEY_ID:'synthetic',VOLC_SECRET_ACCESS_KEY:'synthetic'};
function fixture(kind){
  const prefix='PM04_'+kind+'_IDENTITY_PRODUCTION_';
  const env={...base,[prefix+'ENABLED']:'true',[prefix+'ACCOUNT_IDS']:account,
    [prefix+'APPROVAL_ID']:'prod-synthetic',[prefix+'ENDS_AT']:ends,[prefix+'MAX_ATTEMPTS']:'1',
    PM04_NATIVE_IDENTITY_ROLE:'trn:iam::123456:role/jingjing-identity'};
  const db={database:validationDatabase,async execute(sql){
    if(sql.includes('@@server_uuid'))return [[{db_name:this.database,server_uuid:server}]];
    if(sql.includes('readiness_history'))return [[{...this.row,recorded_at:'2027-01-02 10:00:00',evidence_ref:this.ref}]];
    if(sql.includes('provider_readiness'))return [[this.row]];
    assert.match(sql,/^SELECT .* FROM ordinary_identity_/);return [[]];
  }};
  const config=values=>identityConfig({...env,...values},db,kind,
    (kind==='NATIVE'?native:ordinary).consentVersion);
  return {env,db,config,prefix};
}
for(const kind of ['ORDINARY','NATIVE']){
  test(kind+' requires a separate approved scope, matching database and current verification',async()=>{
    const {env,db,config,prefix}=fixture(kind);
    for(const override of [{PM04_VOLC_CONTROLLED:'false'},{NODE_ENV:'test'},{HOST:'0.0.0.0'},
      {MYSQL_DATABASE:'another'},{DEBUG:'yes'},{[prefix+'MAX_ATTEMPTS']:'7'},
      {[prefix+'APPROVAL_ID']:'historic'},{[prefix+'ACCOUNT_IDS']:'*'},
      {['PM04_'+kind+'_IDENTITY_ENABLED']:'true'}])assert.equal(config(override),null);
    if(kind==='NATIVE')assert.equal(config({PM04_NATIVE_IDENTITY_ROLE:'trn:iam::123456:role/other'}),null);
    const cfg=config();
    assert.equal(await ready(db,cfg),false);
    db.row={current_status:'SANDBOX_VERIFIED',config_revision:cfg.revision,object_version:1};
    assert.equal(await ready(db,cfg),false);
    db.row.current_status='PRODUCTION_VERIFIED';
    assert.equal(await ready(db,cfg),false);
    db.ref='synthetic-proof';
    assert.equal(await ready(db,cfg),true);
    for(const override of [{VOLC_SECRET_ACCESS_KEY:'rotated'},{[prefix+'MAX_ATTEMPTS']:'2'},
      {[prefix+'ACCOUNT_IDS']:randomUUID()},{PM04_VOLC_SERVER_UUID:randomUUID()}])
      assert.equal(await ready(db,config(override)),false);
    if(kind==='ORDINARY'){
      const api=ordinary.createOrdinaryIdentity({db,env,now,transport:assert.fail});
      assert.equal((await api.read(account)).available,true);
      assert.equal((await api.read(randomUUID())).available,false);
      assert.equal((await ordinary.createOrdinaryIdentity({db,env,now:()=>Date.parse(ends)}).read(account)).available,false);
      db.row.current_status='DISABLED_BY_PRODUCT';
      assert.equal((await api.read(account)).available,false);
    }
  });
}

test('production moderation isolates historic quotas, sample scope and authorization',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'volc-control-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const file=async(name,value)=>{
    const path=join(folder,name);await writeFile(path,JSON.stringify(value));return path;
  };
  const contract={app_id:appId,contract_version:'supplier-v2',evidence_ref:'synthetic',
    fetch_ttl_seconds:60,modes:Object.fromEntries(Object.keys(modes).map(m=>[m,{max_bytes:20000,
      max_characters:400,max_duration_ms:3000,max_width:512,max_height:512,audio_codecs:['aac'],video_codecs:['h264']}]))};
  const budget={id:'prod-synthetic',app_id:appId,environment:'PRODUCTION',status:'AUTHORIZED',
    evidence_ref:'synthetic',query_costs_included:true,expires_at:ends,
    database:{name:validationDatabase,server_uuid:server},
    limits:{submissions:1,queries_per_item:0,once_per_sample:true},
    samples:[{modality:'text',sha256:'b'.repeat(64),debits:{text:1}}],
    quota:Object.fromEntries(units.map(u=>[u,u==='text'?1:0])),
    package_ends_at:Object.fromEntries(units.map(u=>[u,'2027-01-06T00:00:00Z']))};
  const free={...budget,billing:{mode:'FREE_PACKAGE',budget_fen:0,basis_ref:'synthetic-package'}};
  assert.throws(()=>parseProductionApproval(budget),{code:'VOLC_CONTENT_APPROVAL_REQUIRED'});
  assert.equal(parseProductionApproval(free).stop_at,Date.parse(ends));
  const {package_ends_at,...rest}=budget;
  const paid={...rest,billing:{mode:'POSTPAID',basis_ref:'synthetic-rate',service_status:'ACTIVE',budget_fen:15},
    samples:budget.samples.map(s=>({...s,max_cost_fen:10}))};
  for(const invalid of [{...paid,package_ends_at},{...paid,samples:budget.samples},
    {...paid,expires_at:undefined},{...paid,billing:{...paid.billing,basis_ref:''}},
    {...paid,billing:{...paid.billing,service_status:'DISABLED'}},
    {...paid,billing:{...paid.billing,budget_fen:9}}])
    assert.throws(()=>parseProductionApproval(invalid),{code:'VOLC_CONTENT_APPROVAL_REQUIRED'});
  assert.throws(()=>parseApproval({...paid,environment:'SANDBOX',id:'old'}));
  const approval=parseProductionApproval(paid);
  assert.equal(approval.stop_at,Date.parse(ends));
  assert.throws(()=>parseApproval(budget));
  assert.throws(()=>parseProductionApproval({...paid,status:undefined}));
  assert.throws(()=>parseProductionApproval({...paid,limits:{...paid.limits,once_per_sample:false}}));
  assert.equal(parseApproval({...budget,id:'old',environment:'SANDBOX'}).stop_at,Date.parse('2026-12-18T16:00:00Z'));
  const env={...base,VOLC_CONTENT_CREDENTIAL_SOURCE:'app-server',MEDIA_MODERATION_PROVIDER:'volcengine-content-risk',
    VOLC_CONTENT_PRODUCTION_ENABLED:'true',TOS_BUCKET:'jingjing-private',TOS_REGION:'cn-shanghai',
    TOS_ENVIRONMENT:'PRODUCTION',MEDIA_FFPROBE:'synthetic',VOLC_CONTENT_CONTRACT_FILE:await file('contract',contract),
    VOLC_CONTENT_PRODUCTION_APPROVAL_FILE:await file('approval',paid)};
  const db={database:validationDatabase};
  let row;
  const create=extra=>createVolcModeration(db,{...env,...extra},{repository:{read:async()=>row},now,transport:assert.fail});
  for(const change of [{TOS_ENVIRONMENT:'SANDBOX'},{VOLC_CONTENT_TRIAL_ENABLED:'true'},{PM04_VOLC_CONTROLLED:'false'}])
    assert.equal(create(change).inspect().configured,false);
  const moderator=create();
  const {config_revision}=moderator.inspect();
  row={current_status:'CONFIGURED',config_revision,reason_code:'APPROVED_TRIAL'};
  await assert.rejects(moderator.ready(),{code:'PROVIDER_NOT_VERIFIED'});
  row={current_status:'PRODUCTION_VERIFIED',object_version:2,config_revision,verification_history:[
    {verified_state:'PRODUCTION_VERIFIED',environment:'PRODUCTION',config_revision,evidence_ref:'synthetic',object_version:2}]};
  const input={data_id:'synthetic',media_type:'text/plain',source_bytes:1,source_sha256:'b'.repeat(64)};
  await moderator.preflight(input);
  await assert.rejects(moderator.preflight({...input,source_sha256:'a'.repeat(64)}),{code:'VOLC_CONTENT_SAMPLE_NOT_APPROVED'});
  await assert.rejects(create({VOLC_SECRET_ACCESS_KEY:'rotated'}).ready(),{code:'PROVIDER_CONFIGURATION_CHANGED'});
  const ids=[];
  db.withTransaction=fn=>fn({execute:async(sql,args)=>{
    if(sql.includes('@@server_uuid'))return [[{db_name:validationDatabase,server_uuid:server}]];
    assert.match(sql,/INSERT IGNORE INTO volc_content_trials/);ids.push(args[0]);throw Error('stop');
  }});
  for(const plan of [approval,{...approval,environment:'SANDBOX',id:'old'}])
    await assert.rejects(createTrialLedger(db,plan,config_revision).start(),/stop/);
  assert.deepEqual(ids,[approval.id,'PM04-T2B-1094477-20261207']);
});
