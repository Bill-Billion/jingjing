'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const http=require('node:http');const express=require('express');
const {createAdapter,methods}=require('../src/modules/providers/adapter');
const {createPrivateStorage}=require('../src/modules/providers/private-storage');
const {createLogger,requestContext}=require('../src/infrastructure/observability');
const {createOperationsRouter}=require('../src/http/operations');
const silent=createLogger(()=>{});
const provider={provider_kind:'PaymentProvider',provider_code:'test-only',capability_code:'pay',environment:'SANDBOX'};
const inspection={implemented:true,configured:true,config_revision:'revision1'};
function verifiedRepo(revision='revision1',environment='SANDBOX') {return {read:async()=>({current_status:environment+'_VERIFIED',config_revision:revision,object_version:1,verification_history:[{environment,verified_state:environment+'_VERIFIED',config_revision:revision,object_version:1,evidence_ref:'synthetic-evidence'}]})};}
test('all declared provider interfaces fail closed without implementations',async()=>{
 assert.deepEqual(Object.keys(methods).sort(),[...require('../src/modules/providers/readiness').kinds].sort());
 for(const kind of Object.keys(methods)){
  const adapter=createAdapter({provider:{...provider,provider_kind:kind},logger:silent});
  assert.deepEqual(await adapter.inspect(),{implemented:false,configured:false});
  await assert.rejects(adapter.call(methods[kind][0],{}),{code:'PROVIDER_OPERATION_NOT_IMPLEMENTED'});
 }
});
test('configuration alone, wrong environment, stale proof and disabled status never call a provider',async()=>{
 let calls=0;const operations={create:async()=>{calls++;return {};}};
 for(const [repo,inspect,env,code] of [
  [verifiedRepo(),{implemented:false},'SANDBOX','PROVIDER_NOT_IMPLEMENTED'],
  [verifiedRepo(),{implemented:true,configured:false},'SANDBOX','PROVIDER_NOT_CONFIGURED'],
  [{read:async()=>null},inspection,'SANDBOX','PROVIDER_NOT_VERIFIED'],
  [verifiedRepo(),inspection,'LOCAL','PROVIDER_ENVIRONMENT_NOT_VERIFIED'],
  [verifiedRepo(),inspection,'PRODUCTION','PROVIDER_NOT_VERIFIED'],
  [verifiedRepo('old'),inspection,'SANDBOX','PROVIDER_CONFIGURATION_CHANGED'],
  [{read:async()=>({...await verifiedRepo().read(),object_version:2})},inspection,'SANDBOX','VERIFICATION_EVIDENCE_REQUIRED'],
  [{read:async()=>({...await verifiedRepo().read(),current_status:'DISABLED_BY_PRODUCT'})},inspection,'SANDBOX','PROVIDER_NOT_VERIFIED'],
  [{read:async()=>{throw new Error('password raw-body');}},inspection,'SANDBOX','PROVIDER_STATE_UNAVAILABLE'],
 ]){
  const adapter=createAdapter({provider:{...provider,environment:env},repository:repo,inspect:()=>inspect,operations,logger:silent});
  await assert.rejects(adapter.call('create',{}),{code});
 }
 assert.equal(calls,0);
});
test('timeout reports unknown outcome, aborts and never automatically repeats payment',async()=>{
 let calls=0,signal;const lines=[];
 const adapter=createAdapter({provider,repository:verifiedRepo(),inspect:()=>inspection,logger:createLogger(line=>lines.push(JSON.parse(line))),timeoutMs:10,
  operations:{create:async(input,context)=>{calls++;signal=context.signal;return new Promise(()=>{});}}});
 await assert.rejects(adapter.call('create',{}, {request_id:'req-1',actor:'actor-1',acting_party:'party-1',job_id:'job-1',payment_tx_id:'pay-1'}),{code:'PROVIDER_OUTCOME_UNKNOWN'});
 assert.equal(calls,1);assert.equal(signal.aborted,true);assert.equal(lines.at(-1).request_id,'req-1');assert.equal(lines.at(-1).job_id,'job-1');
});
test('provider error bodies and logger metadata do not leak credentials or private URLs',async()=>{
 const lines=[];const logger=createLogger(line=>lines.push(line));
 const adapter=createAdapter({provider,repository:verifiedRepo(),inspect:()=>inspection,logger,operations:{create:async()=>{throw new Error('secret-credential https://private/link');}}});
 await assert.rejects(adapter.call('create',{}),error=>error.message==='PROVIDER_CALL_FAILED');
 logger.error('private https://link',{password:'secret-credential',body:{idCard:'123'},url:'https://private/link',actor:'actor-1',provider_request_id:'request-oss-1'});
 assert.doesNotMatch(lines.join('\n'),/secret-credential|https:|idCard|password/);assert.equal(JSON.parse(lines.at(-1)).actor,'actor-1');
});
const tosEnv={NODE_ENV:'test',TOS_ENVIRONMENT:'SANDBOX',TOS_REGION:'cn-shanghai',TOS_BUCKET:'jx-synthetic-test',TOS_ACCESS_KEY_ID:'synthetic-id',TOS_ACCESS_KEY_SECRET:'synthetic-secret'};
function privateFixture(options={}) {
 let api;const calls=[];const client={
  putObject:async(input)=>{calls.push(input);return {requestId:'tos-1'};},
  getObjectV2:async()=>({data:{content:Buffer.from('private')}}),deleteObject:async()=>({}),
 };
 api=createPrivateStorage({env:tosEnv,repository:{read:async()=>verifiedRepo(api.inspect().config_revision).read()},authorize:async()=>true,clientFactory:()=>client,logger:silent,...options});
 return {api,calls,client};
}
test('private files require permission and verified configuration, never local fallback',async()=>{
 let created=0;const forbidden=privateFixture({authorize:async()=>false,clientFactory:()=>{created++;throw Error('must not run');}});
 await assert.rejects(forbidden.api.put({key:'private/party-1/a',body:Buffer.from('private')}),{code:'PRIVATE_ASSET_FORBIDDEN'});
 const unverified=privateFixture({repository:{read:async()=>null},clientFactory:()=>{created++;throw Error('must not run');}});
 await assert.rejects(unverified.api.put({key:'private/party-1/a',body:Buffer.from('private')}),{code:'PROVIDER_NOT_VERIFIED'});
 const missing=privateFixture({env:{NODE_ENV:'test'},clientFactory:()=>{created++;throw Error('must not run');}});
 await assert.rejects(missing.api.put({key:'private/party-1/a',body:Buffer.from('private')}),{code:'PROVIDER_NOT_CONFIGURED'});assert.equal(created,0);
 assert.throws(()=>forbidden.api.publicUrl(),{code:'PRIVATE_ASSET_HAS_NO_PUBLIC_URL'});
});
test('private TOS writes enforce private ACL and no overwrite; scoped URLs expire and calls are checked every time',async()=>{
 const checked=[];const {api,calls}=privateFixture({authorize:async(input)=>{checked.push(input);return input.context.acting_party==='party-1';}});
 const context={acting_party:'party-1'},key='private/party-1/asset.bin';
 const result=await api.put({key,body:Buffer.from('private')},context);
 assert.equal(result.size,7);assert.equal(result.sha256.length,64);assert.equal(result.url,undefined);
 assert.equal(result.provider_request_id,'tos-1');assert.deepEqual(calls[0],{key,body:Buffer.from('private'),contentLength:7,contentType:'application/octet-stream',acl:'private',serverSideEncryption:'AES256',forbidOverwrite:true});
 assert.equal((await api.getBuffer(key,context)).toString(),'private');
 assert.equal((await api.signedUrl(key,{expires:60},context)).expires,60);
 await api.remove(key,context);assert.deepEqual(checked.map(x=>x.operation),['put','get','sign','remove']);
 await assert.rejects(api.signedUrl(key,{expires:901},context),{code:'INVALID_URL_EXPIRY'});
 await assert.rejects(api.signedUrl(key,{},{}),{code:'PRIVATE_ASSET_FORBIDDEN'});
 for(const bad of ['public/party-1/file','private/party-1/../file','private/party-1/a//b'])await assert.rejects(api.put({key:bad,body:Buffer.from('x')},context),{code:'INVALID_PRIVATE_OBJECT_KEY'});
 await assert.rejects(api.put({key,body:Buffer.from('x'),isPrivate:false},context),{code:'PRIVATE_STORAGE_ONLY'});
});
test('TOS rejects stale readiness and signs HTTPS downloads over the browser-accessible endpoint',async()=>{
 const first=privateFixture().api.inspect();
 const changed=privateFixture({env:{...tosEnv,TOS_ACCESS_KEY_SECRET:'changed-synthetic-secret'},repository:verifiedRepo(first.config_revision)}).api;
 await assert.rejects(changed.put({key:'private/party-1/file',body:Buffer.from('x')}),{code:'PROVIDER_CONFIGURATION_CHANGED'});
 for (const endpoint of ['https://tos-cn-shanghai.volces.com','tos-cn-beijing.volces.com','other.example.com']) {
  assert.equal(privateFixture({env:{...tosEnv,TOS_ENDPOINT:endpoint}}).api.inspect().configured,false);
 }
 const {api}=privateFixture({env:{...tosEnv,TOS_ENDPOINT:'tos-cn-shanghai.ivolces.com'}});
 const url=new URL((await api.signedUrl('private/party-1/file')).url);
 assert.equal(api.identity.provider_code,'volcengine-tos');assert.equal(url.protocol,'https:');
 assert.equal(url.hostname,'jx-synthetic-test.tos-cn-shanghai.volces.com');assert.equal(url.pathname,'/private/party-1/file');
 assert.equal(url.searchParams.get('X-Tos-Expires'),'300');assert.ok(url.searchParams.get('X-Tos-Signature'));
});
test('TOS presigner matches the vendor V4 example and binds upload ID, part number and length',async()=>{
 const {signTosUrl}=require('../src/modules/providers/tos-presign');
 const sample=signTosUrl({bucket:'examplebucket',endpoint:'tos-cn-beijing.volces.com',region:'cn-beijing',
  accessKeyId:'testAK',accessKeySecret:'testSK'},{key:'exampleobject',method:'GET',issued:Date.UTC(2022,0,1),expires:86400});
 assert.equal(new URL(sample).searchParams.get('X-Tos-Signature'),'353aa55583eceb222aad4bdcb70d4045a202a4af9a3096f25a656b82c8ec2f56');
 const {api}=privateFixture({env:{...tosEnv,TOS_STS_TOKEN:'synthetic+/=token'}});
 const key='private/phase3/sample', uploadId='sample+/=upload', deadline=new Date(Date.now()+30_000).toISOString();
 const first=await api.signPart(key,uploadId,1,1024,deadline);
 const url=new URL(first.url);
 assert.equal(url.searchParams.get('X-Tos-SignedHeaders'),'content-length;host');
 assert.equal(url.searchParams.get('X-Tos-Security-Token'),'synthetic+/=token');
 assert.equal(url.searchParams.get('uploadId'),uploadId);
 assert.equal(url.searchParams.get('partNumber'),'1');
 assert.ok(Number(url.searchParams.get('X-Tos-Expires'))<=30);
 assert.deepEqual(first.headers,{'content-length':'1024'});
 assert.ok(Date.parse(first.expires_at)<=Date.parse(deadline));
 for(const [id,number,size] of [['different',1,1024],[uploadId,2,1024],[uploadId,1,1025]]){
  const changed=new URL((await api.signPart(key,id,number,size,deadline)).url);
  assert.notEqual(changed.searchParams.get('X-Tos-Signature'),url.searchParams.get('X-Tos-Signature'));
 }
 await assert.rejects(api.signPart(key,uploadId,1,1024,new Date(Date.now()-1000).toISOString()),{code:'PROVIDER_CALL_FAILED'});
});

test('pinned TOS SDK emits the expected private object and multipart HTTP requests offline',async(t)=>{
 const {TosClient}=require('@volcengine/tos-sdk');
 const {Readable}=require('node:stream');
 const calls=[];
 const key='private/phase3/sample';
 const etag='"0123456789abcdef0123456789abcdef"';
 let truncated=false,abortCode,readCode;
 let ignoreRange=false;
 const {api}=privateFixture({clientFactory(options){
  const client=new TosClient(options);
  client.opts.requestAdapter=async request=>{
   const {baseURL,url,method,params,headers,data}=request;
   calls.push({url,method,params,headers,data});
   assert.equal(new URL(url,baseURL).hostname,'jx-synthetic-test.tos-cn-shanghai.volces.com');
   assert.match(headers.authorization,/^TOS4-HMAC-SHA256 /);
   if((method==='delete'&&abortCode)||(method==='get'&&readCode)){
    const data=method==='get'?Readable.from([Buffer.from(JSON.stringify({Code:readCode}))]):{Code:abortCode};
    const response={status:404,headers:{'x-tos-request-id':'mock-request'},data};
    throw Object.assign(Error('mock missing'),{response,isAxiosError:true});
   }
   let body={};
   let status=200;
   const responseHeaders={'x-tos-request-id':'mock-request'};
   if(method==='post'&&params.uploads==='')body={UploadId:'sample-upload'};
   if(method==='get'&&params.uploadId)body={IsTruncated:truncated,Parts:[{PartNumber:1,Size:9,ETag:etag}]};
   if(method==='get'&&!params.uploadId){
    status=headers.range&&!ignoreRange?206:200;
    Object.assign(responseHeaders,{'content-length':'3','content-range':'bytes 0-2/9'});
    body=Readable.from([Buffer.from('abc')]);
   }
   if(method==='delete')status=204;
   if (method==='put'&&data instanceof Readable) {
    const chunks=[];
    for await(const chunk of data)chunks.push(chunk);
    assert.equal(Buffer.concat(chunks).toString(),Number(headers['content-length'])===12?'private file':'abc');
   }
   return {status,data:body,headers:responseHeaders,config:request};
  };
  return client;
 }});
 assert.equal((await api.put({key,body:Buffer.from('abc')})).provider_request_id,'mock-request');
 assert.equal(await api.begin(key,'application/octet-stream'),'sample-upload');
 assert.deepEqual(await api.parts(key,'sample-upload'),[{PartNumber:1,Size:9,ETag:etag}]);
 await api.complete(key,'sample-upload',[{number:1,etag}]);
 const range=await api.stream(key,'bytes=0-2');
 assert.equal(range.headers['content-range'],'bytes 0-2/9');
 for await(const part of range.stream)assert.equal(part.toString(),'abc');
 assert.equal((await api.getBuffer(key)).toString(),'abc');
 await api.abort(key,'sample-upload');
 abortCode='NoSuchUpload';
 await api.abort(key,'sample-upload');
 abortCode='NoSuchBucket';
 await assert.rejects(api.abort(key,'sample-upload'),{code:'PROVIDER_CALL_FAILED'});
 ignoreRange=true;
 await assert.rejects(api.stream(key,'bytes=0-2'),{code:'PROVIDER_CALL_FAILED'});
 truncated=true;
 await assert.rejects(api.parts(key,'sample-upload'),{code:'PROVIDER_CALL_FAILED'});
 for(const request of calls.slice(0,2)){
  assert.equal(request.headers['x-tos-acl'],'private');
  assert.equal(request.headers['x-tos-server-side-encryption'],'AES256');
  assert.equal(request.headers['x-tos-forbid-overwrite'],'true');
 }
 assert.equal(Number(calls[0].headers['content-length']),3);
 assert.equal(calls[2].params['max-parts'],1000);
 assert.equal(calls[3].headers['x-tos-forbid-overwrite'],'true');
 assert.deepEqual(JSON.parse(calls[3].data),{Parts:[{ETag:etag,PartNumber:1}]});
 assert.equal(calls[4].headers.range,'bytes=0-2');
 readCode='NoSuchKey';
 assert.equal(await api.getBufferIfExists(key),null);
 assert.equal((await api.eraseCurrent(key,'a'.repeat(64))).current_object_absent,true);
 readCode='NoSuchBucket';
 await assert.rejects(api.getBufferIfExists(key),{code:'PROVIDER_CALL_FAILED'});
 const fs=require('node:fs/promises'),path=require('node:path');
 const root=await fs.mkdtemp(path.join(require('node:os').tmpdir(),'jx-offline-tos-'));
 const file=path.join(root,'private.txt');
 t.after(async()=>{await fs.unlink(file);await fs.rmdir(root);});
 await fs.writeFile(file,'private file');
 assert.deepEqual(await api.putFile(key,file,'text/plain'),{key,size:12,provider_request_id:'mock-request'});
});

function get(server,route,headers={}) {return new Promise((resolve,reject)=>{http.get({hostname:'127.0.0.1',port:server.address().port,path:route,headers},res=>{let text='';res.on('data',x=>text+=x);res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:JSON.parse(text)}));}).on('error',reject);});}
test('health stays up, readiness reflects actual dependencies, and concurrent request IDs stay separate',async(t)=>{
 const lines=[];const logger=createLogger(line=>lines.push(JSON.parse(line)));let state='no';
 const app=express();app.use(requestContext(logger));app.use(createOperationsRouter({timeoutMs:15,databaseReady:async()=>{if(state==='hang')return new Promise(()=>{});if(state==='error')throw Error('private-db-password');return state==='yes';}}));
 app.get('/correlate',async(req,res)=>{await new Promise(resolve=>setTimeout(resolve,5));logger.info('inside_request');res.json({id:req.requestId});});
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 assert.equal((await get(server,'/health')).body.data.current_status,'UP');
 for(const value of ['no','error','hang']){state=value;const result=await get(server,'/ready');assert.equal(result.status,503);assert.equal(result.body.data.current_status,'NOT_READY');assert.equal(result.headers['cache-control'],'no-store');}
 state='yes';assert.equal((await get(server,'/ready')).status,200);
 const results=await Promise.all([get(server,'/correlate',{'X-Request-Id':'forged','X-Acting-Party':'forged'}),get(server,'/correlate')]);
 assert.notEqual(results[0].body.id,results[1].body.id);
 for(const result of results){assert.equal(result.headers['x-request-id'],result.body.id);assert.ok(lines.some(x=>x.event==='inside_request'&&x.request_id===result.body.id));}
 assert.doesNotMatch(JSON.stringify(lines),/forged|private-db-password/);
});

test('TOS failures never produce a successful or public result; revocation is checked before each read',async()=>{
 let allowed=true,calls=0;const lines=[];
 const {api}=privateFixture({authorize:async()=>allowed,logger:createLogger(line=>lines.push(line)),clientFactory:()=>({getObjectV2:async()=>{calls++;throw Error('upstream secret-credential private-object');}})});
 await assert.rejects(api.getBuffer('private/party-1/file'),{code:'PROVIDER_CALL_FAILED'});
 allowed=false;await assert.rejects(api.getBuffer('private/party-1/file'),{code:'PRIVATE_ASSET_FORBIDDEN'});assert.equal(calls,1);
 assert.ok(lines.some(x=>x.includes('private_asset_blocked')));assert.doesNotMatch(lines.join('\n'),/secret-credential|private-object/);
 const broken=privateFixture({authorize:async()=>{throw Error('authorization secret-credential');}}).api;
 await assert.rejects(broken.getBuffer('private/party-1/file'),{code:'PRIVATE_AUTHORIZATION_UNAVAILABLE'});
 const misconfigured=privateFixture({env:{...tosEnv,NODE_ENV:'production'}}).api;
 assert.equal(misconfigured.inspect().configured,false);
});

test('legacy photo upload returns a clear failure and never creates a record when private storage is unavailable',async(t)=>{
 const fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
 const filename=path.resolve(__dirname,'../routes/humans.js'),realRequire=Module.createRequire(filename);
 const config=realRequire('../config'),oldEnv=config.env,oldOss=config.upload.oss.enabled;config.env='test';config.upload.oss.enabled=false;
 t.after(()=>{config.env=oldEnv;config.upload.oss.enabled=oldOss;});
 let writes=0;const auth=(req,res,next)=>{req.userId=1;next();};auth.optionalAuth=auth;
 const loaded=new Module(filename);loaded.filename=filename;
 loaded.require=(id)=>id==='../db'?{prepare:()=>{writes++;throw Error('must not create a record');}}:id==='../middleware/auth'?auth:realRequire(id);
 loaded._compile(fs.readFileSync(filename,'utf8'),filename);
 const app=express();app.use(loaded.exports);const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 const boundary='jx-test-boundary';const body=Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="name"\r\n\r\nTest\r\n--${boundary}\r\nContent-Disposition: form-data; name="photo"; filename="test.jpg"\r\nContent-Type: image/jpeg\r\n\r\nsynthetic-file\r\n--${boundary}--\r\n`);
 const result=await new Promise((resolve,reject)=>{
  const req=http.request({hostname:'127.0.0.1',port:server.address().port,path:'/',method:'POST',headers:{'Content-Type':`multipart/form-data; boundary=${boundary}`,'Content-Length':body.length}},res=>{let text='';res.on('data',x=>text+=x);res.on('end',()=>resolve({status:res.statusCode,body:JSON.parse(text)}));});
  req.on('error',reject);req.end(body);
 });
 assert.equal(result.status,503);assert.equal(result.body.code,'PRIVATE_STORAGE_UNAVAILABLE');assert.equal(writes,0);assert.equal(server.listening,true);
});

test('verified erasure confirms only the exact current object; access errors and changed bytes never pass',async()=>{
 const body=Buffer.from('synthetic personal material'),hash=require('node:crypto').createHash('sha256').update(body).digest('hex');
 for(const mode of ['present','already-absent','forbidden','changed','still-present']){
  let removed=false,calls=0;
  const missing=()=>Object.assign(Error('synthetic missing'),{code:'NoSuchKey',statusCode:404});
  const client={
   async getObjectV2({dataType}){
    if(mode==='already-absent' || (removed && mode!=='still-present'))throw missing();
    if(mode==='forbidden')throw Object.assign(Error('synthetic denied'),{code:'AccessDenied',statusCode:403});
    return {data:{content:dataType==='stream'?require('node:stream').Readable.from(body):mode==='changed'?Buffer.from('different'):body}};
   },
   async deleteObject(){calls++;removed=true;},
  };
  const {api}=privateFixture({clientFactory:()=>client});
  if(['present','already-absent'].includes(mode)){const r=await api.eraseCurrent('private/person/material',hash);assert.equal(r.current_object_absent,true);assert.equal(r.scope,'CURRENT_OBJECT_ONLY');assert.equal(r.versions_and_backups,'REVIEW_REQUIRED');assert.equal(calls,mode==='present'?1:0);}
  else{await assert.rejects(api.eraseCurrent('private/person/material',hash));if(['forbidden','changed'].includes(mode))assert.equal(calls,0);}
 }
});


test('private missing-object probe distinguishes exact absence from denied or uncertain reads',async()=>{
 const {api,client}=privateFixture();const key='private/party-1/probe';
 assert.equal((await api.getBufferIfExists(key)).toString(),'private');
 client.getObjectV2=async()=>{throw Object.assign(Error('synthetic absent'),{code:'NoSuchKey',statusCode:404});};
 assert.equal(await api.getBufferIfExists(key),null);
 await assert.rejects(api.getBuffer(key),{code:'PROVIDER_CALL_FAILED'});
 for(const cause of [{code:'NoSuchBucket',statusCode:404},{code:'AccessDenied',statusCode:403},{code:'NoSuchKey',statusCode:503},{code:'ETIMEDOUT'}]){
  client.getObjectV2=async()=>{throw Object.assign(Error('synthetic provider failure'),cause);};
  await assert.rejects(api.getBufferIfExists(key),{code:'PROVIDER_CALL_FAILED'});
 }
 await assert.rejects(privateFixture({authorize:async()=>false}).api.getBufferIfExists(key),{code:'PRIVATE_ASSET_FORBIDDEN'});
});
