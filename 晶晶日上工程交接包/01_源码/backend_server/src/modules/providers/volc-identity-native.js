'use strict';

const {Signer,sts}=require('@volcengine/openapi');
const {error}=require('../party/policy');

const mobileActions=['cv:CertInit','cv:CertSDKUpload','cv:CertAuth','cv:CertVerify'];
const serverActions=['cv:CertToken','cv:CertVerifyQuery'];
const policy=actions=>({Statement:[{Effect:'Allow',Action:actions,Resource:['*']}]});
const requestId=value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/.test(value);
const opaque=(value,max,min=1)=>typeof value==='string'&&value.length>=min&&value.length<=max&&!/[\u0000-\u001f]/.test(value);

async function assumeRole(credentials,role,actions){
 const client=new sts.StsService({...credentials,host:'sts.volcengineapi.com',region:'cn-north-1'});
 try{
  const response=await client.AssumeRole({RoleTrn:role,RoleSessionName:'jingjing-native-identity',
    DurationSeconds:900,Policy:JSON.stringify(policy(actions))},{timeout:8000});
  const c=response.Result?.Credentials;
  const principal=response.Result?.AssumedRoleUser?.Trn;
  const account=role.split('::')[1].split(':')[0],name=role.split('/').at(-1);
  if(principal!==`trn:sts::${account}:assumed-role/${name}/jingjing-native-identity`
    ||!opaque(c?.AccessKeyId,256)||!opaque(c?.SecretAccessKey,256)||!opaque(c?.SessionToken,8192)
    ||!Number.isFinite(Date.parse(c.ExpiredTime))||Date.parse(c.ExpiredTime)<=Date.now())throw Error();
  return {accessKeyId:c.AccessKeyId,secretKey:c.SecretAccessKey,sessionToken:c.SessionToken,expires:c.ExpiredTime};
 }catch{throw error('NATIVE_IDENTITY_STS_UNAVAILABLE',503);}
}

async function visual(credentials,action,data) {
 const host='visual.volcengineapi.com';
 const req={headers:{host,'content-type':'application/json'},params:{Action:action,Version:'2022-08-31'},
  method:'POST',pathname:'/',region:'cn-north-1',body:JSON.stringify(data)};
 new Signer(req,'cv').addAuthorization(credentials);
 const url=new URL('https://'+host+'/');
 for(const [k,v] of Object.entries(req.params))url.searchParams.set(k,String(v));
 const response=await fetch(url,{method:req.method,headers:req.headers,body:req.body,redirect:'error',signal:AbortSignal.timeout(10000)});
 if(!response.ok){await response.body?.cancel();throw error('NATIVE_IDENTITY_PROVIDER_UNAVAILABLE',503);}
 let size=0;const chunks=[];
 for await(const chunk of response.body){
  size+=chunk.length;if(size>64*1024)throw error('NATIVE_IDENTITY_PROVIDER_UNAVAILABLE',503);
  chunks.push(chunk);
 }
 return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function createNativeIdentityProvider({credentials,role,assume=assumeRole,send=visual}){
 let current;
 async function withServerRole(){
  if(!current||Date.parse(current.expires)<=Date.now()+30000)current=await assume(credentials,role,serverActions);
  return current;
 }
 return {
  async start({name,number}){
   const mobile=await assume(credentials,role,mobileActions);
   const response=await send(await withServerRole(),'CertToken',{req_key:'cert_pro_token',ref_source:'1',
     idcard_name:name,idcard_no:number,sts_token:mobile.sessionToken,max_liveness_trial:1});
   const data=response?.data;
   if(response?.code!==10000||!requestId(response.request_id)||!opaque(data?.byted_token,4096)
     ||!opaque(data?.client_config,60000,0))throw error('NATIVE_IDENTITY_TOKEN_UNAVAILABLE',503);
   return {token:data.byted_token,clientConfig:data.client_config,credentials:mobile};
  },
  async query(token){
   const response=await send(await withServerRole(),'CertVerifyQuery',{
    req_key:'cert_pro_verify_query',byted_token:token,omit_data:true,include_idcard_data:false,
   });
   const data=response?.data;
   if(response?.code!==10000||!requestId(response.request_id)||typeof data?.result!=='boolean')return null;
   if(data.result!==true)return {matched:false,requestId:response.request_id};
   if(data.source_comp_details?.alive!==true||
     (data.verify_algorithm_base_resp&&data.verify_algorithm_base_resp.status_code!==0))return null;
   return {matched:true,requestId:response.request_id};
  },
 };
}

module.exports={createNativeIdentityProvider,policy,mobileActions,serverActions};
