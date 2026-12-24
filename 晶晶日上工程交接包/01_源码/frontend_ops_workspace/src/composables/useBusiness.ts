import {hasOriginalReceipt,originalResult} from '@/api/modules/originalOperation'
import {onConsumerRecovery} from '@/consumer/recovery'
import { onScopeDispose, ref, shallowRef, watch } from 'vue'
import { ApiError, asApiError, newIdempotencyKey, outcomeUnknown } from '@/api/client'
import { businessBytes, readBusiness, writeBusiness, type BusinessData } from '@/api/modules/business'
import type { PartyMode } from '@/business/model'
export interface BusinessContext {token:string|null;accountId:string;partyId:string;sessionTag:string;domain:string}
export interface BusinessCommand {path:string;body?:unknown;method:'POST'|'PATCH'|'PUT';party:PartyMode;version?:number;label:string;key:string;checked:boolean;rawBody?:Blob;readPath?:string;readParty?:PartyMode}
export function useBusiness(context:()=>BusinessContext){
 const data=shallowRef<BusinessData|null>(null),result=shallowRef<BusinessData|null>(null),error=shallowRef<ApiError|null>(null),busy=ref(false),notice=ref(''),pending=shallowRef<BusinessCommand|null>(null),conflict=ref(false),confirmed=ref(false),securityRevision=ref(0),retryAt=ref(0)
 let generation=0,readSequence=0,controller:AbortController|null=null,urls:string[]=[],disposed=false
 const snapshot=()=>JSON.stringify(context()),storageContext=()=>{const {token:_,...c}=context();return JSON.stringify(c)},key=()=>`ops.business.pending.${context().domain}`
 function revoke(){urls.forEach(URL.revokeObjectURL);urls=[]}
 function save(){try{if(pending.value){if(pending.value.rawBody)return;sessionStorage.setItem(key(),JSON.stringify({context:storageContext(),command:pending.value}))}else sessionStorage.removeItem(key())}catch{/* The in-memory original request remains available. */}}
 function clear(){generation++;readSequence++;controller?.abort();controller=null;data.value=result.value=null;error.value=null;pending.value=null;busy.value=false;notice.value='';conflict.value=confirmed.value=false;retryAt.value=0;revoke();securityRevision.value++}
 function restore(){if(!context().accountId)return;try{const v=JSON.parse(sessionStorage.getItem(key())||'null');if(v?.context===storageContext()&&v.command?.key&&typeof v.command.path==='string'&&v.command.path.startsWith('/')&&!v.command.path.startsWith('//'))pending.value=v.command;else sessionStorage.removeItem(key())}catch{sessionStorage.removeItem(key())}}
 watch(()=>snapshot(),(_,old)=>{if(old&&JSON.parse(old).accountId){try{sessionStorage.removeItem(`ops.business.pending.${JSON.parse(old).domain}`)}catch{/* old context has no recoverable request */}}clear();restore()},{immediate:true,flush:'sync'})
 function options(party:PartyMode){const c=context();if(!c.token)throw new ApiError({status:401,code:'SESSION_REQUIRED',message:'请重新登录。'});if(party==='required'&&!c.partyId)throw new ApiError({status:400,code:'ACTING_PARTY_REQUIRED',message:'请选择本次办理身份。'});return{token:c.token,accountId:c.accountId,actingParty:party==='none'?null:c.partyId||null}}
 function failure(e:unknown,path?:string){const value=asApiError(e);error.value=value
  if(value.code==='COMMERCIAL_CASE_CLOSED'&&context().domain==='conversations'&&pending.value){
   const scope=path?.match(/^\/gigs\/orders\/[^/]+\/conversation\//)?.[0]
   if(scope&&pending.value.path.startsWith(scope)){
    pending.value=null;save()
    notice.value='本工单已关闭，停止重发。此前操作结果请按原记录核对。'
   }
  }
  if(value.retryAfterAt)retryAt.value=value.retryAfterAt;if([401,403,404].includes(value.status)||/COMMERCIAL_CASE_CLOSED|CONSENT_(?:REQUIRED|WITHDRAWN)|OWNER_CHANGED|PERSONAL_DATA_RESTRICTED|RIGHTS_HOLD|CAST_SOURCE_CHANGED|REWARD_BINDING_MISMATCH/.test(value.code)){data.value=result.value=null;revoke();securityRevision.value++}if(value.status===412){conflict.value=true;confirmed.value=false;notice.value='原记录已变化。输入已保留，请刷新并核对后重新确认。'}return value}
 async function load(path:string,party:PartyMode,keepFile=false){const s=snapshot(),g=generation,ticket=++readSequence;controller?.abort();controller=new AbortController();busy.value=true;error.value=null;data.value=null;if(!keepFile)revoke();try{const r=await readBusiness(path,{...options(party),signal:controller.signal});if(!disposed&&s===snapshot()&&g===generation&&ticket===readSequence){data.value=r.data;return r.data}return null}catch(e){if(!disposed&&s===snapshot()&&g===generation&&ticket===readSequence)failure(e,path);return null}finally{if(s===snapshot()&&g===generation&&ticket===readSequence)busy.value=false}}
 async function execute(input?:Omit<BusinessCommand,'key'|'checked'>,validate?:(data:BusinessData,command:BusinessCommand)=>void){if(busy.value||Date.now()<retryAt.value)return null;if(input&&pending.value){notice.value='先核对并恢复上一项原请求。';return null}if(conflict.value&&!confirmed.value){notice.value='请先核对刷新后的记录。';return null}const c=input?{...input,body:input.body===undefined?undefined:JSON.parse(JSON.stringify(input.body)),key:newIdempotencyKey(),checked:false}:pending.value;if(!c)return null;if(!input&&!c.checked){notice.value='请先读取原记录，核对同一次操作。';return null}const s=snapshot(),g=generation;pending.value=c;save();busy.value=true;error.value=null;try{const recovered=input?null:await originalResult(c,options(c.party));if(s!==snapshot()||g!==generation||disposed)return null;const r=recovered?{data:recovered}:await writeBusiness(c.path,{...options(c.party),method:c.method,body:c.body,rawBody:c.rawBody,idempotencyKey:c.key,ifMatch:c.version});if(s!==snapshot()||g!==generation||disposed)return null;if(!recovered)validate?.(r.data,c);pending.value=null;save();result.value=r.data;data.value=r.data;conflict.value=confirmed.value=false;notice.value=`${c.label}已由服务器记录。`;return r.data}catch(e){if(s!==snapshot()||g!==generation||disposed)return null;const err=failure(e,c.path);if(!pending.value)return null;if(!outcomeUnknown(err)&&(!!input||!hasOriginalReceipt(c.path,c.method))){pending.value=null;save()}else{notice.value='原请求结果尚未确认。原内容、版本及请求标识已保留。';save()}return null}finally{if(s===snapshot()&&g===generation)busy.value=false}}
 async function check(path:string,party:PartyMode){
 const c=pending.value
 if(c&&hasOriginalReceipt(c.path,c.method)){
  if(busy.value)return null
  const s=snapshot(),g=generation;busy.value=true;error.value=null
  try{const r=await originalResult(c,options(c.party));if(s!==snapshot()||g!==generation||disposed)return null
   if(r){pending.value=null;data.value=result.value=r;notice.value='已确认原请求提交成功，现显示该记录当前状态。'}
   else{pending.value={...c,checked:true};notice.value='暂未观察到已提交回执，不能据此判定失败；保留原内容与编号继续核对。'}
   save();return r
  }catch(e){if(s===snapshot()&&g===generation&&!disposed)failure(e);return null}
  finally{if(s===snapshot()&&g===generation)busy.value=false}
 }
 const r=await load(pending.value?.readPath||path,pending.value?.readParty||party);if(r&&pending.value){pending.value={...pending.value,checked:true};save()}return r}
 async function file(path:string,party:PartyMode,type:string){if(busy.value||pending.value)return null;const s=snapshot(),g=generation;busy.value=true;error.value=null;revoke();try{const blob=await businessBytes(path,options(party),type);if(s!==snapshot()||g!==generation||disposed)return null;const url=URL.createObjectURL(blob);urls.push(url);return{blob,url}}catch(e){if(s===snapshot()&&g===generation)failure(e);return null}finally{if(s===snapshot()&&g===generation)busy.value=false}}
 const objectUrl=(blob:Blob)=>{const url=URL.createObjectURL(blob);urls.push(url);return url}
 const stopRecovery=onConsumerRecovery(e=>{const c=context(),p=pending.value;if(disposed||!c.token||e.accountId!==c.accountId||e.partyId!==c.partyId||p?.key!==e.key||p.path!==e.path)return;pending.value=null;save();error.value=null;notice.value='原消费已恢复，请核对最新记录。';if(p.readPath)void load(p.readPath,p.readParty||p.party)})
 onScopeDispose(()=>{stopRecovery();disposed=true;generation++;controller?.abort();revoke()})
 return{data,result,error,busy,notice,pending,conflict,confirmed,securityRevision,retryAt,failure,load,execute,check,file,clear,revoke,restore,objectUrl}
}
