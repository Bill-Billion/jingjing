'use strict';
const { createHash } = require('node:crypto');
const { createAdapter } = require('./adapter');
const { failure } = require('./readiness');
const { createLogger } = require('../../infrastructure/observability');
function objectKey(key) {
  if (typeof key !== 'string' || key.length > 512 || !/^private\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_./-]+$/.test(key) || key.split('/').some(s => !s || s === '.' || s === '..')) throw failure('INVALID_PRIVATE_OBJECT_KEY');
  return key;
}
function settings(env) {
  const values = { region:env.OSS_REGION, bucket:env.OSS_BUCKET, accessKeyId:env.OSS_ACCESS_KEY_ID, accessKeySecret:env.OSS_ACCESS_KEY_SECRET, stsToken:env.OSS_STS_TOKEN };
  const environment = ['SANDBOX','PRODUCTION'].includes(env.OSS_ENVIRONMENT) ? env.OSS_ENVIRONMENT : 'LOCAL';
  const configured = ['development','test','production'].includes(env.NODE_ENV)
    && environment === (env.NODE_ENV === 'production' ? 'PRODUCTION' : 'SANDBOX')
    && !env.OSS_ENDPOINT && /^oss-[a-z0-9-]+$/.test(values.region || '')
    && /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(values.bucket || '')
    && typeof values.accessKeyId === 'string' && values.accessKeyId.length > 0
    && typeof values.accessKeySecret === 'string' && values.accessKeySecret.length > 0;
  const config_revision = createHash('sha256').update(JSON.stringify({values,environment,adapter:'private-oss-v1'})).digest('hex');
  return { values, environment, configured, config_revision };
}
function createPrivateStorage({env=process.env, repository, authorize=async()=>false, clientFactory, logger=createLogger()}={}) {
  const config = settings(env); let client;
  function getClient() {
    if (!config.configured) throw failure('PROVIDER_NOT_CONFIGURED');
    if (!client) {
      const options = {...config.values, secure:true, authorizationV4:true, timeout:10000, retryMax:0};
      client = clientFactory ? clientFactory(options) : new (require('ali-oss'))(options);
    }
    return client;
  }
  const inspect = () => ({implemented:true, configured:config.configured, config_revision:config.config_revision});
  const adapter = createAdapter({provider:{provider_kind:'ObjectStorageProvider',provider_code:'aliyun-oss',capability_code:'private_assets',environment:config.environment},repository,inspect,logger,
    timeoutMs:120000,operations:{
      async put({key,body,contentType}) {
        const result = await getClient().put(key,body,{mime:contentType,headers:{'x-oss-object-acl':'private','x-oss-forbid-overwrite':'true'}});
        return {key,size:body.length,sha256:createHash('sha256').update(body).digest('hex'),provider_request_id:result?.res?.headers?.['x-oss-request-id']};
      },
      async get({key,missingOk=false}) {
        try { const result=await getClient().get(key); return {body:result.content,provider_request_id:result?.res?.headers?.['x-oss-request-id']}; }
        catch(e) { if(missingOk && e.code==='NoSuchKey' && e.status===404)return {body:null}; throw e; }
      },
      async sign({key,expires}) {
        const url=await getClient().signatureUrlV4('GET',expires,undefined,key);
        if (typeof url !== 'string' || !url.startsWith('https://')) throw failure('INVALID_PRIVATE_URL');
        return {url,expires};
      },
      async putFile({key,file,contentType},context) {
        const stream=require('node:fs').createReadStream(file,{signal:context.signal});
        const size=(await require('node:fs/promises').stat(file)).size;
        try {
          const result=await getClient().putStream(key,stream,{mime:contentType,contentLength:size,headers:{
            'Content-Length':String(size),'x-oss-object-acl':'private','x-oss-forbid-overwrite':'true'}});
          return {key,size,provider_request_id:result?.res?.headers?.['x-oss-request-id']};
        } finally { stream.destroy(); }
      },
      async begin({key,contentType}) {
        const result=await getClient().initMultipartUpload(key,{mime:contentType,headers:{'x-oss-object-acl':'private'}});
        return result.uploadId;
      },
      async parts({key,uploadId}) {
        const result=await getClient().listParts(key,uploadId,{'max-parts':1000});
        if (String(result.isTruncated).toLowerCase()==='true') throw failure('PRIVATE_CONTENT_MISMATCH');
        return result.parts;
      },
      async signPart({key,uploadId,number,size,deadline}) {
        const issued=Date.now(),expires=Math.min(120,Math.floor((Date.parse(deadline)-issued)/1000));
        const headers={'content-length':String(size)};
        if (!Number.isInteger(expires)||expires<1) throw failure('INVALID_URL_EXPIRY');
        const url=await getClient().signatureUrlV4('PUT',expires,{headers,queries:{uploadId,partNumber:number}},key,Object.keys(headers));
        if (typeof url!=='string'||!url.startsWith('https://')) throw failure('INVALID_PRIVATE_URL');
        return {url,headers,expires_at:new Date(issued+expires*1000).toISOString()};
      },
      async complete({key,uploadId,parts}) {
        return getClient().completeMultipartUpload(key,uploadId,parts,{headers:{'x-oss-forbid-overwrite':'true'}});
      },
      async abort({key,uploadId}) {
        try { await getClient().abortMultipartUpload(key,uploadId); }
        catch (e) { if (e.code!=='NoSuchUpload') throw e; }
      },
      async stream({key,range}) {
        const result=await getClient().getStream(key,{headers:range?{Range:range}:{}});
        return {stream:result.stream,headers:result.res?.headers||{}};
      },
      async remove({key,expectedSha256}) {
        if(!expectedSha256){const result=await getClient().delete(key);return {key,provider_request_id:result?.res?.headers?.['x-oss-request-id']};}
        let exists=true;
        try{
          const before=await getClient().get(key);
          if(!Buffer.isBuffer(before.content)||createHash('sha256').update(before.content).digest('hex')!==expectedSha256)throw failure('PRIVATE_CONTENT_MISMATCH');
        }catch(e){if(e.code==='NoSuchKey'&&e.status===404)exists=false;else throw e;}
        if(exists)await getClient().delete(key);
        try{await getClient().head(key);}
        catch(e){if(e.code==='NoSuchKey'&&e.status===404)return {key,current_object_absent:true,scope:'CURRENT_OBJECT_ONLY',versions_and_backups:'REVIEW_REQUIRED'};throw e;}
        throw failure('PRIVATE_OBJECT_STILL_PRESENT');
      },
    }});
  async function call(operation, input, context={}) {
    objectKey(input.key);
    let allowed;
    try { allowed = await authorize({operation,key:input.key,context}); }
    catch {
      logger.warn('private_asset_blocked', {...context,provider_code:'aliyun-oss',error_code:'PRIVATE_AUTHORIZATION_UNAVAILABLE'});
      throw failure('PRIVATE_AUTHORIZATION_UNAVAILABLE');
    }
    if (allowed !== true) {
      logger.warn('private_asset_blocked', {...context,provider_code:'aliyun-oss',error_code:'PRIVATE_ASSET_FORBIDDEN'});
      throw Object.assign(failure('PRIVATE_ASSET_FORBIDDEN'),{status:403});
    }
    return adapter.call(operation,input,context);
  }
  return Object.freeze({
    identity:adapter.identity, inspect,
    async put({key,body,contentType='application/octet-stream',isPrivate=true},context) {
      if (isPrivate !== true) throw failure('PRIVATE_STORAGE_ONLY');
      if (!Buffer.isBuffer(body) || body.length > 50*1024*1024) throw failure('INVALID_PRIVATE_BODY');
      if (!/^[a-zA-Z0-9.+-]+\/[a-zA-Z0-9.+-]+$/.test(contentType)) throw failure('INVALID_CONTENT_TYPE');
      return call('put',{key,body,contentType},context);
    },
    getBuffer(key,context) { return call('get',{key},context).then(result=>result.body); },
    // Only an explicit provider NoSuchKey is absence; timeouts and denied reads still fail.
    getBufferIfExists(key,context) { return call('get',{key,missingOk:true},context).then(result=>result.body); },
    signedUrl(key,{expires=300}={},context) {
      if (!Number.isInteger(expires) || expires < 1 || expires > 900) return Promise.reject(failure('INVALID_URL_EXPIRY'));
      return call('sign',{key,expires},context);
    },
    remove(key,context) { return call('remove',{key},context); },
    eraseCurrent(key,expectedSha256,context) {
      if(!/^[a-f0-9]{64}$/.test(expectedSha256||''))throw failure('INVALID_CONTENT_DIGEST');
      return call('remove',{key,expectedSha256},context);
    },
    putFile(key,file,contentType,context) { return call('putFile',{key,file,contentType},context); },
    begin(key,contentType,context) { return call('begin',{key,contentType},context); },
    parts(key,uploadId,context) { return call('parts',{key,uploadId},context); },
    signPart(key,uploadId,number,size,deadline,context) { return call('signPart',{key,uploadId,number,size,deadline},context); },
    complete(key,uploadId,parts,context) { return call('complete',{key,uploadId,parts},context); },
    abort(key,uploadId,context) { return call('abort',{key,uploadId},context); },
    stream(key,range,context) { return call('stream',{key,range},context); },
    publicUrl() { throw failure('PRIVATE_ASSET_HAS_NO_PUBLIC_URL'); },
  });
}
module.exports={createPrivateStorage,objectKey};
