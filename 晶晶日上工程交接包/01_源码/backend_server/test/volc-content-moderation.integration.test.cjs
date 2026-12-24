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
const {appId,modes,units,parseApproval,parseContract}=require('../src/modules/media/moderation-volc-contract');
const {createReadinessRepository,failure}=require('../src/modules/providers/readiness');

const digest=body=>createHash('sha256').update(body).digest('hex');
// Local trial limits plus minimized response examples from the supplied manuals.
const profiles=Object.fromEntries(Object.keys(modes).map(mode=>[mode,{
  max_bytes:mode==='text'?24000:1000000,max_characters:600,max_duration_ms:5000,max_width:640,max_height:480,
  audio_codecs:['pcm_s16le','aac'],video_codecs:['h264'],
}]));
const contract={app_id:appId,contract_version:'supplier-v2',evidence_ref:'supplier-manuals-20261208',
  fetch_ttl_seconds:60,modes:profiles};
const response=(Data,Code=0)=>({Result:{RequestId:'synthetic-result',Code,Data}});
const videoData=DataId=>({DataId,Decision:'PASS',
  VideoResults:{Decision:'PASS',ImageSliceCount:1,Frames:[{Offset:0,Text:'demo text',Decision:'PASS'}]}});
const signedKey='private/trial/immutable-sample';
const {signTosUrl}=require('../src/modules/providers/tos-presign');
const signedUrl=signTosUrl({bucket:'jingjing-private',endpoint:'tos-cn-shanghai.volces.com',region:'cn-shanghai',
  accessKeyId:'synthetic',accessKeySecret:'synthetic'},{key:signedKey,method:'GET',expires:60,issued:Date.parse('2026-12-07T00:00:00Z')});
const during=Date.parse('2026-12-07T00:00:00Z');
const deadline=Date.parse('2026-12-18T16:00:00Z');

test('official response envelopes distinguish final results, gateway errors and incomplete coverage',()=>{
  const text={modality:'text',data_id:'test-text'};
  assert.equal(parseReceipt(response({Decision:'PASS',TextCount:4,Results:[]}),text,{}).decision,'PASS');
  assert.equal(parseReceipt(response({Decision:'PASS',TextCount:4,DataId:'provider-text-id',Results:[]}),text,{}).decision,'PASS');
  assert.equal(parseReceipt(response({Decision:'PASS'}),text,{}).decision,'REVIEW');
  assert.throws(()=>parseReceipt({RequestId:'old',Code:0},text,{}),{code:'MODERATION_RESULT_UNKNOWN'});
  const gateway={...response({Decision:'PASS',TextCount:4}),ResponseMetadata:{Error:{Code:'AccessDenied',Message:'private details'}}};
  assert.throws(()=>parseReceipt(gateway,text,{}),{code:'VOLC_BUSINESS_SECURITY_GATEWAY_ERROR'});
  gateway.ResponseMetadata.Error.Code='InternalServiceTimeout';
  assert.throws(()=>parseReceipt(gateway,text,{}),{code:'PROVIDER_OUTCOME_UNKNOWN'});

  const image={modality:'image',data_id:'test-image'};
  const picture={DataId:digest(image.data_id),Decision:'PASS'};
  assert.equal(parseReceipt(response(picture),image,{}).decision,'REVIEW');
  assert.equal(parseReceipt(response({...picture,OcrText:'',OcrDetails:[]}),image,{}).decision,'PASS');
  const recognized=parseReceipt(response({...picture,OcrDetails:[{OcrFrameText:'synthetic private text'}]}),image,{});
  assert.equal(recognized.coverage.checks.image_ocr,true);
  assert.doesNotMatch(JSON.stringify(recognized),/synthetic private text/);

  const video={modality:'video',data_id:'trial-video'};
  const data=videoData(digest(video.data_id));
  const query={query:true};
  assert.equal(parseReceipt(response(data),video,{has_audio:true},query).decision,'REVIEW');
  assert.equal(parseReceipt(response(data),video,{has_audio:false},query).decision,'PASS');
  assert.equal(parseReceipt(response({...data,VideoResults:{...data.VideoResults,Frames:[]}}),video,{has_audio:false},query).decision,'REVIEW');
  data.AudioResults={Decision:'BLOCK'};
  assert.equal(parseReceipt(response(data),video,{has_audio:true},query).decision,'REJECT');
  assert.throws(()=>parseReceipt(response(data),{...video,data_id:'wrong'},{has_audio:true},query),{code:'MODERATION_RESULT_MISMATCH'});
  assert.equal(parseReceipt(response({},1006),video,{},query).pending,true);
  assert.equal(parseReceipt(response({PassThrough:''}),video,{}).pending,true);
  const audio={modality:'audio',data_id:'trial-audio'};
  assert.equal(parseReceipt(response({},1006),audio,{},query).pending,true);
  assert.equal(parseReceipt(response({},1008),audio,{}).pending,true);
  assert.equal(parseReceipt(response({},1008),video,{}).pending,true);
  assert.throws(()=>parseReceipt(response({},1005),audio,{},query),{code:'VOLC_CONTENT_PROVIDER_QUOTA_EXHAUSTED'});
  assert.throws(()=>parseReceipt({Result:{RequestId:'safe-request',Code:1001,Message:'url resource forbidden'}},audio,{}),
    {code:'VOLC_CONTENT_PRIVATE_FETCH_FAILED'});
  const sound=parseReceipt(response({DataId:digest(audio.data_id),Decision:'PASS',AudioText:'private transcript'}),audio,{},query);
  assert.equal(sound.decision,'PASS');
  assert.equal(parseReceipt(response({DataId:digest(audio.data_id),Decision:'PASS',
    Details:[{Decision:'PASS',FrameResults:[{Decision:'block'}]}]}),audio,{},query).decision,'REJECT');
  assert.doesNotMatch(JSON.stringify(sound),/private transcript/);
});

test('supplier file contract can admit the original 2 GB boundary and rejects an obsolete wire profile',()=>{
  const caps={...contract,modes:{...profiles,video:{...profiles.video,max_bytes:2000000000}}};
  assert.equal(parseContract(caps).modes.video.max_bytes,2000000000);
  assert.throws(()=>parseContract({...caps,modes:{...caps.modes,video:{...caps.modes.video,max_bytes:2000000001}}}),
    {code:'VOLC_CONTENT_CONTRACT_REQUIRED'});
  assert.throws(()=>parseContract({...contract,contract_version:undefined}),{code:'VOLC_CONTENT_CONTRACT_REQUIRED'});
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
  await run(ffmpeg,['-v','error','-f','lavfi','-i','color=s=256x256','-frames:v','1','-threads','1','-update','1','-y','image.jpg'],{cwd:pathRoot});
  const body={text:Buffer.from('Synthetic test text'),image:await fs.readFile(path.join(pathRoot,'image.jpg')),
    audio:await fs.readFile(path.join(pathRoot,'tone.wav')),video:await fs.readFile(path.join(pathRoot,'sample.mp4'))};
  const candidates=Object.entries(body).map(([modality,bytes])=>({modality,sha256:digest(bytes),
    debits:Object.fromEntries(modes[modality].units.map(u=>[u,1]))}));
  const budget={id:'synthetic-trial',app_id:appId,evidence_ref:'synthetic-approval',query_costs_included:true,database:location,
    expires_at:'2026-12-20T00:00:00Z',package_ends_at:Object.fromEntries(units.map(u=>[u,'2026-12-20T00:00:00Z'])),
    quota:Object.fromEntries(units.map(u=>[u,2])),samples:candidates,
    limits:{submissions:4,queries_per_item:2,once_per_sample:true}};
  assert.equal(parseApproval(budget).stop_at,deadline);
  assert.throws(()=>parseApproval({...budget,status:'PENDING_COST_VERIFICATION'}),{code:'VOLC_CONTENT_APPROVAL_REQUIRED'});
  for(const limits of [{...budget.limits,submissions:12},{...budget.limits,queries_per_item:9}])
    assert.throws(()=>parseApproval({...budget,limits}),{code:'VOLC_CONTENT_APPROVAL_REQUIRED'});
  assert.equal(parseApproval({...budget,package_ends_at:{...budget.package_ends_at,video_ocr:'2026-12-17T00:00:00Z'}}).stop_at,
    Date.parse('2026-12-16T00:00:00Z'));
  const local=async (file,value)=>{const p=path.join(pathRoot,file);await fs.writeFile(p,JSON.stringify(value));return p;};
  const env={NODE_ENV:'test',VOLC_CONTENT_TRIAL_ENABLED:'true',VOLC_CONTENT_CREDENTIAL_SOURCE:'app-server',
    VOLC_ACCESS_KEY_ID:'synthetic-app-server',VOLC_SECRET_ACCESS_KEY:'synthetic-app-server-key',
    VOLC_CONTENT_CONTRACT_FILE:await local('contract.json',contract),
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
      assert.equal(params.biztype,modes[mode].scene);
      assert.equal(params.account_id,'synthetic-owner');
      assert.equal(params.operate_time,during/1000);
      if(mode==='text'){
        assert.deepEqual(request.query,{aid:appId});
        assert.deepEqual(Object.keys(params).sort(),['account_id','biztype','operate_time','text']);
        assert.equal(params.text,body.text.toString());
        return response({Decision:'PASS',TextCount:[...params.text].length,Results:[]});
      }
      assert.equal(params.url,signedUrl);
      assert.match(params.data_id,/^[a-z0-9]{64}$/);
      if(mode==='audio')throw failure('PROVIDER_OUTCOME_UNKNOWN');
      if(mode==='image')return response({DataId:params.data_id,Decision:'PASS'});
      assert.equal(params.result_type,1);
      return response({PassThrough:''});
    }
    assert.equal(params.DataId,digest('synthetic-'+mode));
    if(phase==='pending')return response({},1006);
    if(mode==='audio')return response({DataId:params.DataId,Decision:'PASS',AudioText:'offline audio fixture',Details:[]});
    return response({...videoData(params.DataId),AudioResults:{Decision:'PASS',Details:[]}});
  };
  const repository=createReadinessRepository(database,{authorizeChange:async()=>true});
  const fresh=(patch={},clock=()=>during)=>createVolcModeration(trialDb,{...env,...patch},{repository,transport,now:clock});
  const provider=fresh();
  const setup={...provider.identity,config_revision:provider.inspect().config_revision,current_status:'CONFIGURED',
    expected_version:0,reason_code:'APPROVED_TRIAL'};
  const input=(mode,key=mode)=>({media_type:{text:'text/plain',image:'image/jpeg',audio:'audio/wav',video:'video/mp4'}[mode],
    data_id:'synthetic-'+key,account_id:'synthetic-owner',source_sha256:digest(body[mode]),source_bytes:body[mode].length,body:body[mode],object_key:signedKey,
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
    await assert.rejects(provider.run({...input('text'),account_id:undefined}),{code:'VOLC_CONTENT_ACCOUNT_REQUIRED'});
    const concurrent=await Promise.allSettled([provider.run(input('text')),fresh().run(input('text','parallel-text'))]);
    const winningIndex=concurrent.findIndex(item=>item.status==='fulfilled');
    assert.notEqual(winningIndex,-1);
    assert.equal(concurrent[winningIndex].value.decision,'PASS');
    assert.equal(concurrent[1-winningIndex].reason.code,'VOLC_CONTENT_SAMPLE_ALREADY_SUBMITTED');
    const originalText=input('text',winningIndex===0?'text':'parallel-text');
    assert.equal((await fresh().resume(originalText)).decision,'PASS');
    await assert.rejects(provider.run(originalText),{code:'VOLC_CONTENT_ALREADY_SUBMITTED'});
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
    assert.equal((await fresh().resume(sound)).decision,'PASS');
    await assert.rejects(provider.run(input('text','new-text-op')),{code:'VOLC_CONTENT_SAMPLE_ALREADY_SUBMITTED'});
    const [[trial]]=await database.execute('SELECT totals FROM volc_content_trials');
    const tally=typeof trial.totals==='string'?JSON.parse(trial.totals):trial.totals;
    assert.equal(tally.total,4);
    assert.deepEqual(tally.units,{text:1,image:1,image_ocr:1,audio:1,video_frames:1,video_ocr:1,video_audio:1});
    const [[record]]=await database.execute('SELECT inspection,queries,result FROM volc_content_attempts WHERE data_id=?',[sound.data_id]);
    assert.equal(record.queries,2);
    assert.doesNotMatch(JSON.stringify(record),/X-Tos-Signature|synthetic-image/);
    const updated=fresh({VOLC_CONTENT_APPROVAL_FILE:await local('updated.json',{...budget,id:'new-approval-label'})});
    await repository.record({...setup,config_revision:updated.inspect().config_revision,expected_version:1},{actor_ref:'synthetic-operator'});
    await assert.rejects(updated.run(input('text','reset-attempt')),{code:'VOLC_CONTENT_APPROVAL_CHANGED'});
    assert.equal(requests.filter(req=>req.method==='POST').length,4);

    // Q1-03: one isolated approval, two concurrent transport-free reservations.
    const {createTrialLedger}=require('../src/modules/media/moderation-volc-ledger');
    const paid={...parseApproval(budget),environment:'PRODUCTION',id:'prod-q1-isolated',
      billing:{mode:'POSTPAID',budget_fen:15},samples:candidates.map(s=>({...s,max_cost_fen:10}))};
    const ledger=createTrialLedger(trialDb,paid,'1'.repeat(64));
    const reserve=(i,id)=>ledger.start({data_id:id,modality:paid.samples[i].modality,
      source_sha256:paid.samples[i].sha256},paid.samples[i],{});
    const results=await Promise.allSettled([reserve(0,'q1-first'),reserve(1,'q1-second')]);
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
    assert.equal(results.find(r=>r.status==='rejected').reason.code,'VOLC_CONTENT_TRIAL_BUDGET');
    await assert.rejects(reserve(results[0].status==='fulfilled'?0:1,'q1-replay'),
      {code:'VOLC_CONTENT_SAMPLE_ALREADY_SUBMITTED'});
    const [[batch]]=await database.execute('SELECT totals FROM volc_content_trials WHERE approval_id=?',[paid.id]);
    const used=typeof batch.totals==='string'?JSON.parse(batch.totals):batch.totals;
    assert.equal(used.total,1);
    assert.equal(used.reserved_cost_fen,10);
    assert.equal(used.actual_cost_fen,undefined);
    const expired=createTrialLedger(trialDb,{...paid,stop_at:during},'1'.repeat(64));
    await assert.rejects(expired.resume({}),{code:'VOLC_CONTENT_TRIAL_ENDED'});
  } finally {
    await database.close();
  }
});
