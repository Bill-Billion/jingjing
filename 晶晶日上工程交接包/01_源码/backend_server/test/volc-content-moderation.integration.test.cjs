'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {createHash,randomBytes}=require('node:crypto');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const mysql=require('mysql2/promise');
const {openDatabase}=require('../src/infrastructure/database');
const {migrate}=require('../src/infrastructure/database/migrator');
const {run}=require('../src/modules/media/marking');
const {createVolcModeration,parseReceipt}=require('../src/modules/media/moderation-volc');
const {appId,modes,units,parseApproval,covered}=require('../src/modules/media/moderation-volc-contract');
const {createReadinessRepository,failure}=require('../src/modules/providers/readiness');

const digest=body=>createHash('sha256').update(body).digest('hex');
// Deliberately synthetic contract. Tenant-specific wire fields are supplied by the operator.
const profiles=Object.fromEntries(Object.entries(modes).map(([mode,config])=>[mode,{
  scene:config.scene,service:config.service,success_code:0,pending_codes:[7001],
  parameters:{content:mode==='text'?'Text':'Url',data_id:'DataId',scene:'BizType'},
  fixed_parameters:mode==='audio'?{SyntheticFlag:true}:undefined,
  max_bytes:1000000,max_characters:600,max_duration_ms:5000,max_width:640,max_height:480,
  audio_codecs:['pcm_s16le','aac'],video_codecs:['h264'],
  coverage:Object.fromEntries(config.units.map(unit=>[unit,{path:'Checks.'+unit,equals:[true]}])),
}]));
const signedKey='private/trial/immutable-sample';
const {signTosUrl}=require('../src/modules/providers/tos-presign');
const signedUrl=signTosUrl({bucket:'jingjing-private',endpoint:'tos-cn-shanghai.volces.com',region:'cn-shanghai',
  accessKeyId:'synthetic',accessKeySecret:'synthetic'},{key:signedKey,method:'GET',expires:60,issued:Date.parse('2026-12-07T00:00:00Z')});
const during=Date.parse('2026-12-07T00:00:00Z');
const deadline=Date.parse('2026-12-18T16:00:00Z');

test('missing OCR or sound coverage never passes, and linked rejection remains a rejection',()=>{
  assert.equal(covered({Details:[]},{path:'Details',equals:'nonempty_array'}),false);
  assert.equal(covered({Details:[{}]},{path:'Details',equals:'nonempty_array'}),true);
  const video={modality:'video',data_id:'trial-video'};
  const result={RequestId:'synthetic-result',Code:0,
    Data:{DataId:video.data_id,Decision:'PASS',Checks:{video_frames:true,video_ocr:true}}};
  assert.equal(parseReceipt(result,video,profiles.video,{has_audio:true},{query:true}).decision,'REVIEW');
  assert.equal(parseReceipt(result,video,profiles.video,{has_audio:false},{query:true}).decision,'PASS');
  result.Data.AudioResults={Decision:'BLOCK'};
  assert.equal(parseReceipt(result,video,profiles.video,{has_audio:true},{query:true}).decision,'REJECT');
  assert.throws(()=>parseReceipt(result,{...video,data_id:'wrong'},profiles.video,{has_audio:true},{query:true}),{code:'MODERATION_RESULT_MISMATCH'});
});

test('Volcengine trial keeps four modalities, seven quotas and same-id recovery in isolation',{
  skip:!process.env.JX_MYSQL_TEST_ENV_FILE||!process.env.JX_TEST_FFMPEG||!process.env.JX_TEST_FFPROBE,
},async t=>{
  const base=JSON.parse(await fs.readFile(process.env.JX_MYSQL_TEST_ENV_FILE,'utf8'));
  assert.equal(base.MYSQL_HOST,'127.0.0.1');
  assert.equal(base.NODE_ENV,'test');
  const dbName='jx_test_volc_content_'+randomBytes(6).toString('hex');
  const pathRoot=await fs.mkdtemp(path.join(os.tmpdir(),'jx-test-volc-content-'));
  t.after(()=>fs.rm(pathRoot,{recursive:true,force:true}));
  const control=await mysql.createConnection({host:base.MYSQL_HOST,port:Number(base.MYSQL_PORT),user:base.MYSQL_USER,password:base.MYSQL_PASSWORD});
  t.after(async()=>{await control.query('DROP DATABASE IF EXISTS '+mysql.escapeId(dbName));await control.end();});
  await control.query('CREATE DATABASE '+mysql.escapeId(dbName)+' CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin');
  const database=await openDatabase({...base,MYSQL_DATABASE:dbName});
  await migrate(database);
  const [[location]]=await database.execute('SELECT DATABASE() AS name,@@server_uuid AS server_uuid');
  const ffmpeg=process.env.JX_TEST_FFMPEG;
  await run(ffmpeg,['-v','error','-f','lavfi','-i','sine=d=1','-c:a','pcm_s16le','-y','tone.wav'],{cwd:pathRoot});
  await run(ffmpeg,['-v','error','-f','lavfi','-i','color=s=320x180:d=1','-f','lavfi','-i','sine=d=1',
    '-c:v','libx264','-c:a','aac','-threads','2','-shortest','-y','sample.mp4'],{cwd:pathRoot});
  const body={text:Buffer.from('Synthetic test text'),image:Buffer.from('synthetic-image-transport-only'),
    audio:await fs.readFile(path.join(pathRoot,'tone.wav')),video:await fs.readFile(path.join(pathRoot,'sample.mp4'))};
  const candidates=Object.entries(body).map(([modality,bytes])=>({modality,sha256:digest(bytes),
    debits:Object.fromEntries(modes[modality].units.map(u=>[u,1]))}));
  const budget={id:'synthetic-trial',app_id:appId,evidence_ref:'synthetic-approval',query_costs_included:true,database:location,
    expires_at:'2026-12-20T00:00:00Z',package_ends_at:Object.fromEntries(units.map(u=>[u,'2026-12-20T00:00:00Z'])),
    quota:Object.fromEntries(units.map(u=>[u,2])),samples:candidates};
  assert.equal(parseApproval(budget).stop_at,deadline);
  assert.equal(parseApproval({...budget,package_ends_at:{...budget.package_ends_at,video_ocr:'2026-12-17T00:00:00Z'}}).stop_at,
    Date.parse('2026-12-16T00:00:00Z'));
  const local=async (file,value)=>{const p=path.join(pathRoot,file);await fs.writeFile(p,JSON.stringify(value));return p;};
  const env={NODE_ENV:'test',VOLC_CONTENT_TRIAL_ENABLED:'true',VOLC_CONTENT_CREDENTIAL_SOURCE:'app-server',
    VOLC_ACCESS_KEY_ID:'synthetic-app-server',VOLC_SECRET_ACCESS_KEY:'synthetic-app-server-key',
    VOLC_CONTENT_CONTRACT_FILE:await local('contract.json',{app_id:appId,evidence_ref:'synthetic-spec',fetch_ttl_seconds:60,modes:profiles}),
    VOLC_CONTENT_APPROVAL_FILE:await local('approval.json',budget),TOS_BUCKET:'jingjing-private',TOS_REGION:'cn-shanghai',
    TOS_ENVIRONMENT:'SANDBOX',MEDIA_FFPROBE:process.env.JX_TEST_FFPROBE};
  // Only fix the ledger deadline clock. All row locks, writes and other queries use MySQL.
  const trialDb={execute:(...args)=>database.execute(...args),withTransaction:fn=>database.withTransaction(tx=>fn({
    execute:(sql,values)=>sql.startsWith('SELECT CAST(UNIX_TIMESTAMP(')?Promise.resolve([[{ms:during}]]):tx.execute(sql,values),
  }))};
  const requests=[];
  let phase='normal';
  const transport=async (credentials,request)=>{
    assert.deepEqual(credentials,{accessKeyId:'synthetic-app-server',secretKey:'synthetic-app-server-key'});
    requests.push(request);
    const mode=Object.keys(modes).find(k=>[modes[k].submit[0],modes[k].query?.[0]].includes(request.action));
    const params=request.body?JSON.parse(request.body.Parameters):request.query;
    assert.equal(request.body?.AppId??request.query.AppId,appId);
    assert.equal(request.body?.Service??request.query.Service,modes[mode].service);
    if(request.body){
      assert.equal(params.BizType,modes[mode].scene);
      if(mode==='text'){assert.equal(request.query.aid,appId);assert.equal(params.Text,body.text.toString());}
      else assert.equal(params.Url,signedUrl);
      if(mode==='audio'){assert.equal(params.SyntheticFlag,true);throw failure('PROVIDER_OUTCOME_UNKNOWN');}
    }
    if(request.method==='GET'&&phase==='pending')return {Code:7001,RequestId:'synthetic-query-pending'};
    const checks=Object.fromEntries(modes[mode].units.map(u=>[u,true]));
    if(mode==='image')delete checks.image_ocr;
    return {Code:0,RequestId:'synthetic-'+request.action,Data:{DataId:params.DataId,Decision:'PASS',Checks:checks}};
  };
  const repository=createReadinessRepository(database,{authorizeChange:async()=>true});
  const fresh=(patch={},clock=()=>during)=>createVolcModeration(trialDb,{...env,...patch},{repository,transport,now:clock});
  const provider=fresh();
  const setup={...provider.identity,config_revision:provider.inspect().config_revision,current_status:'CONFIGURED',
    expected_version:0,reason_code:'APPROVED_TRIAL'};
  const input=(mode,key=mode)=>({media_type:{text:'text/plain',image:'image/jpeg',audio:'audio/wav',video:'video/mp4'}[mode],
    data_id:'synthetic-'+key,source_sha256:digest(body[mode]),source_bytes:body[mode].length,body:body[mode],object_key:signedKey,
    sign_private:async seconds=>{assert.equal(seconds,60);return {url:signedUrl};}});
  try {
    const dedicated={VOLC_CONTENT_ACCESS_KEY_ID:'synthetic-dedicated',VOLC_CONTENT_ACCESS_KEY_SECRET:'synthetic-dedicated-key'};
    const dedicatedProvider=fresh({...dedicated,VOLC_CONTENT_CREDENTIAL_SOURCE:undefined});
    assert.equal(dedicatedProvider.inspect().configured,true);
    assert.notEqual(dedicatedProvider.inspect().config_revision,provider.inspect().config_revision);
    assert.equal(fresh({VOLC_CONTENT_CREDENTIAL_SOURCE:undefined}).inspect().configured,false);
    assert.equal(fresh({...dedicated,VOLC_SECRET_ACCESS_KEY:''}).inspect().configured,false);
    assert.equal(fresh({VOLC_CONTENT_CREDENTIAL_SOURCE:'other'}).inspect().configured,false);
    await assert.rejects(provider.run(input('text')),{code:'PROVIDER_NOT_VERIFIED'});
    await repository.record(setup,{actor_ref:'synthetic-operator'});
    await assert.rejects(fresh({NODE_ENV:'production'}).run(input('text')),{code:'PROVIDER_NOT_CONFIGURED'});
    await assert.rejects(fresh({},()=>deadline).run(input('text')),{code:'VOLC_CONTENT_TRIAL_ENDED'});
    assert.equal(requests.length,0);
    assert.equal((await provider.run(input('text'))).decision,'PASS');
    assert.equal((await fresh().resume(input('text'))).decision,'PASS');
    await assert.rejects(provider.run(input('text')),{code:'VOLC_CONTENT_ALREADY_SUBMITTED'});
    await assert.rejects(provider.run({...input('image'),sign_private:async()=>({url:'https://invalid.example/no'})}),{code:'VOLC_CONTENT_PRIVATE_FETCH_REQUIRED'});
    assert.equal((await provider.run(input('image'))).decision,'REVIEW');
    const sound=input('audio');
    assert.equal((await provider.run(sound)).pending,true);
    assert.equal((await fresh().resume(sound)).pending,true);
    assert.equal(requests.length,3);
    const due=id=>database.execute('UPDATE volc_content_attempts SET next_query_at=CURRENT_TIMESTAMP(6) WHERE data_id=?',[id]);
    await due(sound.data_id);
    phase='pending';
    assert.equal((await fresh().resume(sound)).pending,true);
    await due(sound.data_id);
    phase='normal';
    assert.equal((await fresh().resume(sound)).decision,'PASS');
    assert.equal(requests.filter(req=>req.action==='AsyncAudioRisk').length,1);
    const video=input('video');
    assert.equal((await provider.run(video)).pending,true);
    await due(video.data_id);
    assert.equal((await provider.resume(video)).coverage.checks.video_audio,true);
    const settled=await Promise.allSettled(['parallel-a','parallel-b'].map(id=>fresh().run(input('text',id))));
    assert.equal(settled.filter(s=>s.status==='fulfilled').length,1);
    assert.equal(settled.find(s=>s.status==='rejected').reason.code,'VOLC_CONTENT_TRIAL_BUDGET');
    const [[trial]]=await database.execute('SELECT totals FROM volc_content_trials');
    const tally=typeof trial.totals==='string'?JSON.parse(trial.totals):trial.totals;
    assert.equal(tally.total,5);
    assert.deepEqual(tally.units,{text:2,image:1,image_ocr:1,audio:1,video_frames:1,video_ocr:1,video_audio:1});
    const [[record]]=await database.execute('SELECT inspection,queries,result FROM volc_content_attempts WHERE data_id=?',[sound.data_id]);
    assert.equal(record.queries,2);
    assert.doesNotMatch(JSON.stringify(record),/X-Tos-Signature|synthetic-image/);
    const updated=fresh({VOLC_CONTENT_APPROVAL_FILE:await local('updated.json',{...budget,id:'new-approval-label'})});
    await repository.record({...setup,config_revision:updated.inspect().config_revision,expected_version:1},{actor_ref:'synthetic-operator'});
    await assert.rejects(updated.run(input('text','reset-attempt')),{code:'VOLC_CONTENT_APPROVAL_CHANGED'});
    assert.equal(requests.filter(req=>req.method==='POST').length,5);
  } finally {
    await database.close();
  }
});
