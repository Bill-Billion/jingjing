'use strict';
const { createHash } = require('node:crypto');
const { createReadStream } = require('node:fs');
const { stat } = require('node:fs/promises');
const { signTosUrl } = require('./tos-presign');
const { createAdapter } = require('./adapter');
const { failure } = require('./readiness');
const { createLogger } = require('../../infrastructure/observability');
function objectKey(key) {
  if (typeof key !== 'string' || key.length > 512 || !/^private\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_./-]+$/.test(key) || key.split('/').some(s => !s || s === '.' || s === '..')) throw failure('INVALID_PRIVATE_OBJECT_KEY');
  return key;
}
const providerCode = 'volcengine-tos';

function settings(env) {
  const region = env.TOS_REGION;
  const publicEndpoint = 'tos-' + region + '.volces.com';
  const endpoint = env.TOS_ENDPOINT || publicEndpoint;
  const values = {
    region, endpoint, bucket:env.TOS_BUCKET, accessKeyId:env.TOS_ACCESS_KEY_ID?.trim(),
    accessKeySecret:env.TOS_ACCESS_KEY_SECRET?.trim(), stsToken:env.TOS_STS_TOKEN?.trim() || undefined,
  };
  const environment = ['SANDBOX','PRODUCTION'].includes(env.TOS_ENVIRONMENT) ? env.TOS_ENVIRONMENT : 'LOCAL';
  const configured = ['development','test','production'].includes(env.NODE_ENV)
    && environment === (env.NODE_ENV === 'production' ? 'PRODUCTION' : 'SANDBOX')
    && /^cn-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(region || '')
    && [publicEndpoint,'tos-' + region + '.ivolces.com'].includes(endpoint)
    && /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(values.bucket || '')
    && Boolean(values.accessKeyId && values.accessKeySecret);
  const config_revision = createHash('sha256').update(JSON.stringify({values,environment,adapter:'private-tos-v1'})).digest('hex');
  return { values, publicEndpoint, environment, configured, config_revision };
}

function missing(error, code) { return error.statusCode === 404 && error.code === code; }

async function getObject(client, input) {
  try { return await client.getObjectV2(input); }
  catch (error) {
    // The SDK uses a Node stream for GET, including JSON error bodies.
    const body = error.data;
    if (body?.destroy) {
      try {
        if (error.statusCode === 404 && error.requestId && !error.code) {
          const chunks = [];
          let size = 0;
          for await (const chunk of body) {
            size += chunk.length;
            if (size > 16384) break;
            chunks.push(chunk);
          }
          if (size <= 16384 && JSON.parse(Buffer.concat(chunks)).Code === 'NoSuchKey') error.code = 'NoSuchKey';
        }
      } catch {
        // A failed or malformed error body cannot prove that a key is missing.
      } finally { body.destroy(); }
    }
    throw error;
  }
}
function privateObject(key, contentType) {
  return { key, contentType, acl:'private', serverSideEncryption:'AES256' };
}

function createPrivateStorage({env=process.env, repository, authorize=async()=>false, clientFactory, logger=createLogger()}={}) {
  const config = settings(env);
  let client;
  function getClient() {
    if (!config.configured) throw failure('PROVIDER_NOT_CONFIGURED');
    if (!client) {
      const options = {...config.values, secure:true, enableVerifySSL:true, connectionTimeout:10000,
        requestTimeout:120000, maxRetryCount:0, enableOptimizeMethodBehavior:false};
      client = clientFactory ? clientFactory(options) : new (require('@volcengine/tos-sdk').TosClient)(options);
    }
    return client;
  }
  function signUrl({key, method, expires, issued=Date.now(), uploadId, number, size}) {
    const credentials = {...config.values, endpoint:config.publicEndpoint};
    return signTosUrl(credentials, {key, method, expires, issued, uploadId, number, size});
  }
  const inspect = () => ({implemented:true, configured:config.configured, config_revision:config.config_revision});
  const provider = {provider_kind:'ObjectStorageProvider',provider_code:providerCode,capability_code:'private_assets',environment:config.environment};
  const adapter = createAdapter({provider,repository,inspect,logger,timeoutMs:120000,operations:{
    async put({key,body,contentType}) {
      const result = await getClient().putObject({...privateObject(key,contentType),body,
        contentLength:body.length,forbidOverwrite:true});
      return {key,size:body.length,sha256:createHash('sha256').update(body).digest('hex'),provider_request_id:result.requestId};
    },
    async get({key,missingOk=false}) {
      try {
        const result = await getObject(getClient(),{key,dataType:'buffer'});
        return {body:result.data.content,provider_request_id:result.requestId};
      } catch (error) {
        if (missingOk && missing(error,'NoSuchKey')) return {body:null};
        throw error;
      }
    },
    async sign({key,expires}) {
      return {url:signUrl({key,method:'GET',expires}),expires};
    },
    async putFile({key,file,contentType},context) {
      const {size} = await stat(file);
      const body = createReadStream(file,{signal:context.signal});
      try {
        const result = await getClient().putObject({...privateObject(key,contentType),body,
          contentLength:size,forbidOverwrite:true});
        return {key,size,provider_request_id:result.requestId};
      } finally { body.destroy(); }
    },
    async begin({key,contentType}) {
      const {data} = await getClient().createMultipartUpload({...privateObject(key,contentType),forbidOverwrite:true});
      return data.UploadId;
    },
    async parts({key,uploadId}) {
      const {data} = await getClient().listParts({key,uploadId,maxParts:1000});
      if (data.IsTruncated !== false || !Array.isArray(data.Parts)) throw failure('PRIVATE_CONTENT_MISMATCH');
      return data.Parts;
    },
    async signPart({key,uploadId,number,size,deadline}) {
      const issued = Math.floor(Date.now()/1000)*1000;
      const expires = Math.min(120, Math.floor((Date.parse(deadline)-issued)/1000));
      if (!Number.isInteger(expires) || expires<1 || issued+expires*1000<=Date.now()) throw failure('INVALID_URL_EXPIRY');
      if (!Number.isInteger(number) || number<1 || number>10000 || !Number.isSafeInteger(size) || size<1
        || typeof uploadId !== 'string' || !uploadId) throw failure('INVALID_PRIVATE_PART');
      const url = signUrl({key,method:'PUT',expires,issued,uploadId,number,size});
      return {url,headers:{'content-length':String(size)},expires_at:new Date(issued+expires*1000).toISOString()};
    },
    async complete({key,uploadId,parts}) {
      return getClient().completeMultipartUpload({key,uploadId,
        parts:parts.map(({number,etag})=>({partNumber:number,eTag:etag})),forbidOverwrite:true});
    },
    async abort({key,uploadId}) {
      try { await getClient().abortMultipartUpload({key,uploadId}); }
      catch (error) { if (!missing(error,'NoSuchUpload')) throw error; }
    },
    async stream({key,range}) {
      const result = await getObject(getClient(),{key,dataType:'stream',range});
      if (result.statusCode !== (range ? 206 : 200)) {
        result.data.content.destroy();
        throw failure('PRIVATE_CONTENT_MISMATCH');
      }
      return {stream:result.data.content,headers:result.headers};
    },
    async remove({key,expectedSha256}) {
      const store = getClient();
      if (!expectedSha256) {
        const result = await store.deleteObject({key});
        return {key,provider_request_id:result.requestId};
      }
      let exists = true;
      try {
        const {data:{content}} = await getObject(store,{key,dataType:'buffer'});
        if (!Buffer.isBuffer(content) || createHash('sha256').update(content).digest('hex')!==expectedSha256) throw failure('PRIVATE_CONTENT_MISMATCH');
      } catch (error) {
        if (!missing(error,'NoSuchKey')) throw error;
        exists = false;
      }
      if (exists) await store.deleteObject({key});
      try {
        // HEAD has no error body. GET distinguishes a missing object from a missing bucket.
        const {data:{content}} = await getObject(store,{key,dataType:'stream'});
        content.destroy();
      } catch (error) {
        if (missing(error,'NoSuchKey')) return {key,current_object_absent:true,scope:'CURRENT_OBJECT_ONLY',versions_and_backups:'REVIEW_REQUIRED'};
        throw error;
      }
      throw failure('PRIVATE_OBJECT_STILL_PRESENT');
    },
  }});
  async function call(operation, input, context={}) {
    objectKey(input.key);
    let allowed;
    try { allowed = await authorize({operation,key:input.key,context}); }
    catch {
      logger.warn('private_asset_blocked', {...context,provider_code:providerCode,error_code:'PRIVATE_AUTHORIZATION_UNAVAILABLE'});
      throw failure('PRIVATE_AUTHORIZATION_UNAVAILABLE');
    }
    if (allowed !== true) {
      logger.warn('private_asset_blocked', {...context,provider_code:providerCode,error_code:'PRIVATE_ASSET_FORBIDDEN'});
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
