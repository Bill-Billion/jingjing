import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import vue from '@vitejs/plugin-vue'
import { createSSRApp, effectScope, h, reactive } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { createPinia } from 'pinia'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
const root=fileURLToPath(new URL('..',import.meta.url)),server=await createServer({root,configFile:false,plugins:[vue()],resolve:{alias:{'@':`${root}/src`}},server:{middlewareMode:true},appType:'custom'})
const originalFetch=globalThis.fetch,id=n=>`${String(n).padStart(8,'0')}-0000-4000-8000-000000000001`,who={token:'production-private-test',accountId:id(1),partyId:id(2)},reviewer={...who,partyId:null},hash='a'.repeat(64)
const spec=()=>({version:'真实规格版本',service_tier:'实际档位',sample_seconds:27,final_seconds:91,revision_limit:3,deliverables:['按原订单交付'],terms:'原条款 <script>private</script>'})
const base=(kind,n,status,data)=>({id:id(n),kind,project_id:kind==='PROJECT'?null:id(10),order_id:id(20),created_by:id(1),current_status:status,object_version:1,content_sha256:hash,data})
const project=()=>base('PROJECT',10,'READY',{line_id:'原制作明细',buyer_party_id:id(3),merchant_party_id:id(2),producer_party_id:id(2),script_version_id:id(30),license_project_id:null,assignee_account_id:id(1),purpose:'COMMERCIAL',territory:'CN',consent_ids:[id(31)],evidence_asset_id:id(32),specification:spec(),quantity:1,contract_sha256:hash,current:{},accepted:{},revisions:{},change_requests:0,review:null})
const file=()=>base('FILE',11,'READY',{object_key:'private/no-public-url',media_type:'text/plain',byte_size:7,content_sha256:hash})
const version=()=>base('VERSION',12,'APPROVED',{stage:'SCRIPT',revision:1,file_id:id(11),preview_file_id:id(11),basis_version_id:null,note:'当前剧本 <script>private</script>',review:null})
const feedback=()=>base('FEEDBACK',13,'RECORDED',{version_id:id(12),stage:'SCRIPT',decision:'ACCEPT',note:'本版明确客户决定',checklist:{script_reviewed:true}})
const gen=()=>base('GENERATION',14,'QUEUED',{operation:'RENDER',avatar_id:id(34),asset_id:id(15),consent_id:id(31),provider_code:'PRIVATE_PROVIDER',environment:'SANDBOX',config_revision:'actual-config',script_version_id:id(12),upstream_task_id:null,job_id:id(35),result:null})
const asset=()=>base('DIGITAL_ASSET',15,'DELETE_REQUIRED',{avatar_id:id(34),consent_id:id(31),provider_code:'PRIVATE_PROVIDER',environment:'SANDBOX',config_revision:'actual-config',upstream_asset_ref:'actual-private-ref',asset_type:'LONG_LIVED_AVATAR'})
const readiness=()=>({provider_code:'UNIMPLEMENTED',environment:'SANDBOX',config_revision:'not-configured',current_status:'NOT_ENABLED',reason_code:'PROVIDER_NOT_IMPLEMENTED'})
const job=()=>({record_id:id(14),job_id:id(35),current_status:'BLOCKED',attempts:1,last_error:'GENERATION_OUTCOME_UNKNOWN'})
const response=(data,i=who)=>new Response(JSON.stringify({meta:{request_id:'production-test',actor:{account_id:i.accountId},acting_party:i.partyId},data}),{status:200,headers:{'Content-Type':'application/json'}})
const failure=(status,code)=>new Response(JSON.stringify({error:{code,message:'test',retryable:false,details:[]}}),{status,headers:{'Content-Type':'application/json'}})
const routeMiss=(options,party=null)=>{
  const request_id=options.headers['X-Request-Id']
  return new Response(JSON.stringify({
    meta:{request_id,actor:{account_id:who.accountId},acting_party:party},
    error:{code:'NOT_FOUND',message:'请求未通过校验或权限检查',retryable:false,details:[]},
  }),{status:404,headers:{'Content-Type':'application/json','X-Request-Id':request_id}})
}
const merchantAccess=(role='OWNER')=>({
  party:{id:who.partyId,kind:'ORGANIZATION',display_name:'原商家',current_status:'ACTIVE',object_version:1,capabilities:[],allowed_actions:[]},
  membership:{id:id(80),account_id:who.accountId,party_id:who.partyId,current_status:'ACTIVE',roles:[role],object_version:1,allowed_actions:[]},
})
const defer=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}}
const tests=[],test=(name,run)=>tests.push({name,run})
try{
 const api=await server.ssrLoadModule('/src/api/modules/production.ts'),{useProduction}=await server.ssrLoadModule('/src/composables/useProduction.ts'),{loginRedirect}=await server.ssrLoadModule('/src/router/loginRedirect.ts'),{productionRoutes}=await server.ssrLoadModule('/src/router/productionRoutes.ts')
 const {externalProductionReady}=await server.ssrLoadModule('/src/api/modules/trade.ts')
 test('外部制作凭证逐节点核对原合同、付款双方、金额和审核结果，平台零实收不替代付款',()=>{
  const fact=(key,amount_minor)=>({key,amount_minor,status:'VERIFIED',payer_party_id:id(1),payee_party_id:id(2),contract_sha256:'a'.repeat(64),currency:'CNY'})
  const order={kind:'ORDER',current_status:'OPEN',buyer_party_id:id(1),merchant_party_id:id(2),data:{
   quote:{channel:'EXTERNAL',commerce:{mode:'EXTERNAL_CONTRACT'},installments:[3000,4000,3001].map((n,i)=>({key:String(i),allocations:[{amount_minor:n}]}))},
   financial:{refunded_minor:0,net_minor:0},contract:{content_sha256:'a'.repeat(64)},contract_facts:[fact(null,0),fact('0',3000),fact('1',4000)]}}
  assert.equal(externalProductionReady(order,1),true)
  assert.equal(externalProductionReady(order),false)
  order.data.contract_facts.push(fact('2',3001))
  assert.equal(externalProductionReady(order),true)
  for(const delta of [{status:'SUBMITTED'},{amount_minor:3999},{contract_sha256:'b'.repeat(64)},{payer_party_id:id(4)},{payee_party_id:id(3)}]){
   const copy=structuredClone(order);Object.assign(copy.data.contract_facts[2],delta)
   assert.equal(externalProductionReady(copy),false)
  }
  order.data.contract_facts.shift()
  assert.equal(externalProductionReady(order),false)
 })
 const state=(admin=false)=>{const context=reactive({...admin?reviewer:who,revision:0,scope:'production'}),scope=effectScope(),ui=scope.run(()=>useProduction(()=>context));return {ui,context,scope}}
 const command=()=>({path:`/production/projects/${id(10)}/versions`,body:{stage:'SCRIPT',file_id:id(11),preview_file_id:id(11),note:'真实原版本说明'},version:2,targetId:id(10),projectId:id(10),resultKind:'VERSION',label:'提交当前阶段版本'})
 test('负责人候选保留分页与有效空列表，识别旧路由前核对真实响应范围',async()=>{
   const member={account_id:id(6),display_name:'当前制作成员',role_code:'MEMBER'}
   for (const empty of [false,true]) {
     const calls=[]
     globalThis.fetch=async(url,options)=>{
       const query=new URL(url,'https://local.invalid').searchParams
       assert.equal(options.headers['X-Acting-Party'],who.partyId)
       calls.push(query.get('cursor'))
       return response(query.has('cursor')?{items:[member],next_cursor:null}:{items:[],next_cursor:empty?null:id(4)})
     }
     assert.deepEqual(await api.productionAssignmentOptions(who,id(10),new AbortController().signal),
       {mode:'choices',members:empty?[]:[member]})
     assert.deepEqual(calls,empty?[null]:[null,id(4)])
   }
   for(const reply of [
     ()=>new Response('Not found',{status:404}),
     ()=>failure(404,'NOT_FOUND'),
     options=>routeMiss(options,who.partyId),
     ()=>failure(404,'PRODUCTION_NOT_FOUND'),
     ()=>failure(403,'PRODUCTION_MERCHANT_REQUIRED'),
     ()=>failure(401,'AUTHENTICATION_REQUIRED'),
   ]) {
     const {ui,scope}=state()
     ui.detail.value=project()
     let reads=0
     globalThis.fetch=async(_url,options)=>{reads++;return reply(options)}
     await ui.read('assignment-options',(i,signal)=>api.productionAssignmentOptions(i,id(10),signal))
     assert.equal(reads,1)
     assert.equal(ui.detail.value,null)
     assert.ok(ui.error.value)
     scope.stop()
   }
 })
 test('原换人路由按候选或旧服务的已核权项目提交，旧身份与旧版本不可沿用',async()=>{
   const descriptor=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage')
   Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{getItem:()=>null,setItem:()=>{},removeItem:()=>{}}})
   try {
     const {useSessionStore}=await server.ssrLoadModule('/src/stores/session.ts')
     const candidate={account_id:id(6),display_name:'当前制作成员',role_code:'MEMBER'}
     for (const scenario of ['choices','empty','legacy','revoked','demoted']) {
       const pinia=createPinia(), session=useSessionStore(pinia)
       session.token=who.token
       session.account={id:who.accountId,display_name:'制作商家',current_status:'ACTIVE',object_version:1,allowed_actions:[]}
       session.parties=[merchantAccess()]
       session.selectParty(who.partyId)
       const path=`/production/projects/${id(10)}/assignment`
       const router=createRouter({history:createMemoryHistory(),routes:[...productionRoutes,{path:'/:pathMatch(.*)*',component:{render:()=>null}}]})
       await router.push(path)
       await router.isReady()
       let reads=0, checks=0
       const writes=[]
       globalThis.fetch=async (url,options)=>{
         if (url===`/api/v1${path}` && options.method==='POST') {
           writes.push(options)
           return response({...project(),object_version:9})
         }
         if (url.includes('/assignee-options?')) {
           if (scenario==='choices' || scenario==='empty') return response({items:scenario==='choices'?[candidate]:[],next_cursor:null})
           return routeMiss(options)
         }
         if (url.endsWith('/records/'+id(10))) {
           reads++
           if (scenario==='revoked' && reads>1) return failure(404,'PRODUCTION_NOT_FOUND')
           return response({...project(),object_version:reads===1?1:8})
         }
         if (url.endsWith('/me/parties/'+who.partyId)) {
           checks++
           assert.equal(options.headers['X-Acting-Party'],undefined)
           assert.equal(options.cache,'no-store')
           return response(merchantAccess(scenario==='demoted'?'MEMBER':'OWNER'),reviewer)
         }
         assert.match(url,/\/records\?/)
         return response({items:[],next_cursor:null})
       }
       let vm
       const app=createSSRApp({render:()=>h(RouterView)}).use(pinia).use(router)
       app.mixin({async serverPrefetch(){
         if(this.$options.__name!=='ProductionView') return
         vm=this.$.setupState
         await vm.loadPage()
         vm.initializing=false
       }})
       const html=(await renderToString(app)).split('<main')[1]
       assert.equal(reads,['legacy','revoked','demoted'].includes(scenario)?2:1)
       assert.equal(checks,['legacy','demoted'].includes(scenario)?1:0,scenario)
       if (scenario==='legacy') assert.match(html,/<input[^>]*data-testid="production-new-assignee"/)
       if (scenario==='choices') {
         assert.match(html,/<select[^>]*data-testid="production-new-assignee"/)
         assert.match(html,/当前制作成员/)
       }
       if (scenario==='empty') assert.match(html,/当前制作方没有可选成员/)
       if (scenario==='revoked'||scenario==='demoted') assert.doesNotMatch(html,/data-testid="production-new-assignee"/)
       vm.assignmentAccount=candidate.account_id
       vm.assignmentReason='  当前制作任务交接  '
       await vm.assign()
       await new Promise(setImmediate)
       assert.equal(vm.pageLoading,false)
       assert.equal(writes.length,['legacy','choices'].includes(scenario)?1:0)
       if (writes.length) {
         assert.equal(writes[0].headers['If-Match'],scenario==='legacy'?'"8"':'"1"')
         assert.equal(writes[0].headers['X-Acting-Party'],who.partyId)
         assert.ok(writes[0].headers['Idempotency-Key'])
         assert.deepEqual(JSON.parse(writes[0].body),{assignee_account_id:candidate.account_id,reason:'当前制作任务交接'})
       }
       session.token=null
     }
   } finally {
     if(descriptor) Object.defineProperty(globalThis,'sessionStorage',descriptor)
     else delete globalThis.sessionStorage
   }
 })
 test('六类真实制作DTO、可用状态及job按真实字段核验，拒绝假ready/publicURL',()=>{for(const f of [project,file,version,feedback,gen,asset])assert.ok(api.isProductionRecord(f()));assert.ok(api.isReadiness(readiness()));assert.ok(api.isJob(job()));for(const mutate of [r=>r.data.contract_sha256='fake',r=>r.data.quantity=0,r=>r.data.current={FAKE:id(12)},r=>r.data.specification.revision_limit=1.5]){const p=project();mutate(p);assert.equal(api.isProductionRecord(p),false)}assert.equal(api.isReadiness({...readiness(),current_status:'READY'}),false);assert.equal(api.isJob({...job(),current_status:'COMPLETE'}),false);assert.equal(api.isProductionRecord({...file(),data:{publicURL:'https://untrusted'}}),false)})
 test('项目列表及五类记录仅真实kind/cursor/limit，主体和reviewer头准确no-store',async()=>{const calls=[];globalThis.fetch=async(url,o)=>{calls.push({url,o});return response({items:[],next_cursor:null},o.headers['X-Acting-Party']?who:reviewer)};await api.listProduction(who,undefined,undefined,id(90));for(const kind of ['FILE','VERSION','FEEDBACK','GENERATION','DIGITAL_ASSET'])await api.listProduction(reviewer,id(10),kind);assert.equal(calls[0].url,`/api/v1/production/projects?limit=20&cursor=${id(90)}`);assert.ok(calls.slice(1).every(c=>c.o.headers['X-Acting-Party']===undefined));assert.ok(calls.every(c=>c.o.cache==='no-store'));globalThis.fetch=async()=>response({items:[{...version(),project_id:id(99)}],next_cursor:null});await assert.rejects(api.listProduction(who,id(10),'VERSION'),e=>e.code==='UNEXPECTED_RESPONSE_SHAPE')})
 test('全部写接口显式body、原版本和key；独立核验与恢复不传party，retry无If-Match',async()=>{const commands=[{path:'/production/projects',resultKind:'PROJECT',body:{order_id:id(20),line_id:'原制作明细',script_version_id:id(30),license_project_id:null,assignee_account_id:id(1),purpose:'COMMERCIAL',territory:'CN',consent_ids:[],evidence_asset_id:id(32)},record:project()},{path:`/production/projects/${id(10)}/assignment`,targetId:id(10),version:5,resultKind:'PROJECT',body:{assignee_account_id:id(4),reason:'真实变更原因'},record:project()}, {...command(),record:version()},{path:`/production/versions/${id(12)}/feedback`,targetId:id(12),projectId:id(10),version:3,resultKind:'FEEDBACK',body:{decision:'REQUEST_CHANGES',note:'具体修改',checklist:null},record:feedback()},{path:`/production/records/${id(12)}/reviews`,targetId:id(12),version:2,resultKind:'VERSION',body:{decision:'APPROVED',reason:'实际审片',verification:{script_reviewed:true}},record:version(),admin:true},{path:`/production/projects/${id(10)}/generation`,targetId:id(10),projectId:id(10),version:8,resultKind:'GENERATION',body:{operation:'CREATE_LONG_LIVED',avatar_id:id(34),asset_id:null,consent_id:id(31)},record:gen()},{path:`/production/generations/${id(14)}/retry`,targetId:id(14),projectId:id(10),resultKind:'GENERATION',body:{reason_ref:'actual-handling-ref'},record:gen(),admin:true}];for(const c of commands){let call;globalThis.fetch=async(url,o)=>{call={url,o};return response(c.record,c.admin?reviewer:who)};await api.postProduction(c.admin?reviewer:who,{...c,label:'真实操作'},'same-key');assert.deepEqual(JSON.parse(call.o.body),c.body);assert.equal(call.o.headers['Idempotency-Key'],'same-key');assert.equal(call.o.headers['If-Match'],c.version?`"${c.version}"`:undefined);assert.equal(call.o.headers['X-Acting-Party'],c.admin?undefined:id(2))}})
 test('上传原始私有Blob不转公开地址，技术大小及五种格式约束',async()=>{let call;const blob=new Blob(['private']);globalThis.fetch=async(url,o)=>{call={url,o};return response(file())};await api.postProduction(who,{path:`/production/projects/${id(10)}/files?media_type=text%2Fplain`,blob,mediaType:'text/plain',resultKind:'FILE',projectId:id(10),label:'上传'},'original-upload');assert.equal(call.o.body,blob);assert.equal(call.o.headers['Content-Type'],'application/octet-stream');assert.equal(api.MAX_FILE_BYTES,52428800);assert.deepEqual(Object.keys(api.fileMedia),['text/plain','video/mp4','audio/mpeg','image/png','application/pdf']);const bad=file();bad.data.byte_size=52428801;assert.equal(api.isProductionRecord(bad),false)})
 test('503与断流均保留原body/key/version，先核对再同key重放，路由不可离开',async()=>{for(const broken of [()=>failure(503,'SERVICE_UNAVAILABLE'),()=>{throw Error('network')},()=>({ok:true,status:200,headers:new Headers(),text:async()=>{throw Error('stream')}})]){const {ui,scope}=state(),calls=[];let posts=0;globalThis.fetch=async(url,o)=>{calls.push({url,o});return o.method==='POST'?++posts===1?broken():response(version()):response(url.includes('?')?{items:[],next_cursor:null}:url.endsWith(id(12))?version():project())};const c=command();await ui.write(c);assert.equal(ui.pending.value.state,'unknown');assert.equal(ui.canNavigate(),false);c.body.note='later-mutation';await ui.retry();assert.equal(posts,1);await ui.checkPending();assert.ok(ui.pending.value.checked);await ui.retry();assert.equal(posts,2);const writes=calls.filter(c=>c.o.method==='POST');assert.equal(writes[0].o.body,writes[1].o.body);assert.equal(writes[0].o.headers['Idempotency-Key'],writes[1].o.headers['Idempotency-Key']);assert.equal(writes[1].o.headers['If-Match'],'"2"');assert.equal(ui.pending.value,null);scope.stop()}})
 test('上传503保留同一个Blob，核对文件列表后原键重放，不新选File',async()=>{const {ui,scope}=state(),blob=new Blob(['private']),calls=[];let posts=0;globalThis.fetch=async(url,o)=>{calls.push({url,o});return o.method==='POST'?++posts===1?failure(503,'SERVICE_UNAVAILABLE'):response(file()):response(url.includes('?')?{items:[file()],next_cursor:null}:file())};await ui.write({path:`/production/projects/${id(10)}/files?media_type=text%2Fplain`,blob,resultKind:'FILE',projectId:id(10),label:'上传'});assert.equal(ui.pending.value.command.blob,blob);await ui.checkPending();await ui.retry();const writes=calls.filter(c=>c.o.method==='POST');assert.equal(writes.length,2);assert.ok(writes.every(c=>c.o.body===blob));assert.equal(writes[0].o.headers['Idempotency-Key'],writes[1].o.headers['Idempotency-Key']);scope.stop()})
 test('POST已知结果ID后刷新失败只GET，不重建版本/反馈/任务',async()=>{const {ui,scope}=state();let posts=0;globalThis.fetch=async(url,o)=>o.method==='POST'?(posts++,response(version())):failure(503,'SERVICE_UNAVAILABLE');await ui.write(command());assert.equal(ui.pending.value.resultId,id(12));globalThis.fetch=async()=>response(version());await ui.retry();assert.equal(posts,1);assert.equal(ui.pending.value,null);scope.stop()})
 test('412重新读取实际项目，清旧决定与版本，不自动重放',async()=>{const {ui,scope}=state();let posts=0;globalThis.fetch=async(url,o)=>o.method==='POST'?(posts++,failure(412,'VERSION_CONFLICT')):response({...project(),object_version:9});await ui.write(command());assert.equal(ui.pending.value,null);assert.equal(ui.conflictRevision.value,1);assert.equal(ui.detail.value.object_version,9);await ui.retry();assert.equal(posts,1);scope.stop()})
 test('失权和新定制明确撤权清私有记录、文件payload、预览URL；晚回复不可恢复',async()=>{const originalURL=globalThis.URL.createObjectURL,originalRevoke=globalThis.URL.revokeObjectURL;let revokes=0;globalThis.URL.createObjectURL=()=> 'blob:private-test';globalThis.URL.revokeObjectURL=()=>revokes++;try{for(const [status,code] of [[401,'PRODUCTION_NOT_FOUND'],[403,'PRODUCTION_NOT_FOUND'],[404,'PRODUCTION_NOT_FOUND'],...['ARTIST_CONSENT_REQUIRED','ARTIST_HOSTING_REQUIRED','CUSTOMIZATION_CAST_SOURCE_CHANGED','PERSONAL_DATA_RESTRICTED','CUSTOMIZATION_CHANGE_PAYMENT_REVERSED'].map(code=>[409,code])]){const {ui,scope}=state();ui.detail.value=project();ui.rows.value=[version()];ui.objectUrl(new Blob(['private']));globalThis.fetch=async()=>failure(status,code);await ui.write(command());assert.equal(ui.detail.value,null);assert.deepEqual(ui.rows.value,[]);assert.equal(ui.pending.value,null);scope.stop()}assert.equal(revokes,8)}finally{globalThis.URL.createObjectURL=originalURL;globalThis.URL.revokeObjectURL=originalRevoke}})
 test('身份A→B→A、会话修订、路由及注销忽略迟到读写和上传回调',async()=>{for(const change of [c=>{c.partyId=id(99);c.partyId=id(2)},c=>c.token=null,c=>c.revision++,c=>c.scope='other']){const {ui,context,scope}=state(),late=defer();globalThis.fetch=()=>late.promise;const reading=ui.loadRecord(id(10));change(context);late.resolve(response(project()));await reading;assert.equal(ui.detail.value,null);scope.stop()}const {ui,context,scope}=state(),late=defer();globalThis.fetch=()=>late.promise;const writing=ui.write(command(),()=>assert.fail('late callback'));context.partyId=id(99);late.resolve(response(version()));await writing;assert.equal(ui.pending.value,null);scope.stop()})
 test('同身份更换记录旧403不得清新记录，所有分页拒绝循环',async()=>{const {ui,scope}=state(),a=defer(),b=defer();let n=0;globalThis.fetch=()=>++n===1?a.promise:b.promise;const first=ui.loadRecord(id(10)),second=ui.loadRecord(id(12));a.resolve(failure(403,'PRODUCTION_PARTY_FORBIDDEN'));await first;b.resolve(response(version()));await second;assert.equal(ui.detail.value.id,id(12));globalThis.fetch=async()=>response({items:[version()],next_cursor:id(99)});await ui.loadAll(id(10),'VERSION');assert.equal(ui.error.value.code,'UNEXPECTED_RESPONSE_SHAPE');scope.stop()})
 test('剧本→样片→粗剪→成片只按当前前阶段验收开放，旧验收不开放新版本',()=>{const p=project();assert.equal(api.canStage(p,'SCRIPT'),true);assert.equal(api.canStage(p,'SAMPLE'),false);p.data.current.SCRIPT=id(12);p.data.accepted.SCRIPT=id(12);assert.equal(api.canStage(p,'SAMPLE'),true);p.data.current.SCRIPT=id(99);assert.equal(api.canStage(p,'SAMPLE'),false);assert.equal(api.canStage({...p,current_status:'ACCEPTED'},'SCRIPT'),false);assert.equal(api.canStage({...p,current_status:'IN_REVIEW'},'SCRIPT'),false)})
 test('内部审片不代客户验收；指定当前版本、真实逐项检查才可验收',()=>{const p=project(),v=version();assert.equal(api.currentApproved(p,v),false);p.data.current.SCRIPT=v.id;assert.equal(api.currentApproved(p,v),true);assert.equal(api.currentApproved(p,{...v,current_status:'IN_REVIEW'}),false);assert.equal(api.currentApproved(p,{...v,id:id(99)}),false);assert.equal(api.checkedStage('SCRIPT',{}),null);assert.deepEqual(api.checkedStage('SCRIPT',{script_reviewed:true}),{script_reviewed:true});assert.equal(api.checkedStage('FINAL',{script_reviewed:true}),null);assert.deepEqual(api.checkedStage('FINAL',{script_reviewed:true,specification_reviewed:true,audio_reviewed:true,branding_reviewed:true}),{script_reviewed:true,specification_reviewed:true,audio_reviewed:true,branding_reviewed:true})})
 test('15接口中的证据/preview/final都为受控字节，HTML/publicURL拒绝且不缓存',async()=>{const calls=[];globalThis.fetch=async(url,o)=>{calls.push({url,o});return new Response('private',{headers:{'Content-Type':'application/octet-stream'}})};assert.equal(await(await api.productionEvidence(reviewer,id(10))).text(),'private');await api.productionContent(who,id(12),'preview');await api.productionContent(who,id(12),'final');assert.equal(calls[0].url,`/api/v1/production/projects/${id(10)}/evidence`);assert.equal(calls[0].o.headers['X-Acting-Party'],undefined);assert.equal(calls[1].url,`/api/v1/production/versions/${id(12)}/content?variant=preview`);assert.equal(calls[2].url,`/api/v1/production/versions/${id(12)}/content?variant=final`);assert.ok(calls.every(c=>c.o.cache==='no-store'));globalThis.fetch=async()=>new Response('<html>fake</html>',{headers:{'Content-Type':'text/html'}});await assert.rejects(api.productionContent(who,id(12),'preview'),e=>e.code==='UNEXPECTED_RESPONSE_SHAPE')})
 test('生成可用状态和实际job分开查询，不把排队/BLOCKED/删除请求当完成',async()=>{const calls=[];globalThis.fetch=async(url,o)=>{calls.push({url,o});return response(url.endsWith('/job')?job():readiness())};const r=await api.productionReadiness(who,id(10)),j=await api.productionJob(who,id(14));assert.equal(r.current_status,'NOT_ENABLED');assert.equal(j.current_status,'BLOCKED');assert.equal(calls[0].url,`/api/v1/production/projects/${id(10)}/generation-readiness`);assert.equal(calls[1].url,`/api/v1/production/generations/${id(14)}/job`);assert.equal(api.productionStatus(version()),'内部审片已通过');
 const original=version(),revision=version(),proj=project(),change=feedback()
 revision.id=id(88);change.id=id(89);change.data.decision='REQUEST_CHANGES';original.data.last_feedback_id=change.id
 proj.data.current={SCRIPT:original.id};proj.data.accepted={}
 assert.equal(api.versionDecision(proj,original,[]),'当前版 · 尚未验收')
 assert.equal(api.versionDecision(proj,original,[change]),'当前版 · 客户要求修改')
 proj.data.current.SCRIPT=revision.id;proj.data.accepted.SCRIPT=revision.id
 assert.equal(api.versionDecision(proj,original,[change,feedback()]),'历史版 · 曾验收，后要求修改')
 assert.equal(api.versionDecision(proj,revision,[change,feedback()]),'当前版 · 已验收')
 assert.equal(api.versionDecision(proj,original,[{...feedback(),project_id:id(90)}]),'历史版 · 非当前验收依据')
 assert.match(api.productionStatus(gen()),/未完成生成/);assert.match(api.productionStatus(asset()),/尚未删除/);assert.match(api.productionStatus({...asset(),current_status:'DELETED'}),/实际删除确认/)})
 test('真实SSR事实组件转义剧本和原条款；上传空白无商业默认，实际检查默认不勾选',async()=>{const {default:Panel}=await server.ssrLoadModule('/src/components/ProductionRecordPanel.vue'),{default:Upload}=await server.ssrLoadModule('/src/components/ProductionUpload.vue');for(const r of [project(),version(),gen()]){const html=await renderToString(createSSRApp({render:()=>h(Panel,{record:r})}));assert.equal(html.includes('<script>private</script>'),false);if(r.kind!=='GENERATION')assert.ok(html.includes('&lt;script&gt;private&lt;/script&gt;'));assert.ok(html.includes('<details'))}const upload=await renderToString(createSSRApp({render:()=>h(Upload,{disabled:false})}));assert.ok(upload.includes('50 MiB'));assert.ok(upload.includes('production-file'));assert.ok(upload.includes('待选择'));assert.equal(upload.includes('checked'),false)})
 test('所有实际新路由/原订单桥接安全登录返回、共享66项菜单且唯一高亮',async()=>{const oldWindow=globalThis.window,oldStorage=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');globalThis.window={setInterval:()=>0,clearInterval:()=>{},addEventListener:()=>{},removeEventListener:()=>{}};Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{getItem:()=>null,setItem:()=>{},removeItem:()=>{}}});try{for(const path of ['/production/projects','/production/projects/new',`/production/orders/${id(20)}/new`,`/production/projects/${id(10)}`,`/production/projects/${id(10)}/assignment`,`/production/projects/${id(10)}/generation`,`/production/projects/${id(10)}/versions`,'/production/versions',`/production/versions/${id(12)}`,'/production/reviews/projects',`/production/reviews/projects/${id(10)}`,`/production/reviews/versions/${id(12)}`,`/production/reviews/generations/${id(14)}`]){assert.equal(loginRedirect(path),path);const router=createRouter({history:createMemoryHistory(),routes:[...productionRoutes,{path:'/:pathMatch(.*)*',component:{render:()=>null}}]}),app=createSSRApp({render:()=>h(RouterView)}).use(createPinia()).use(router);await router.push(path);await router.isReady();assert.ok(router.currentRoute.value.name);const html=await renderToString(app),nav=html.match(/<nav\b[^>]*aria-label="工作区导航"[^>]*>([\s\S]*?)<\/nav>/)?.[1];assert.ok(nav);const links=[...nav.matchAll(/<a\b([^>]*)>/g)];assert.equal(links.length,80);assert.deepEqual(links.filter(([,attrs])=>attrs.includes('aria-current="page"')).map(([,attrs])=>attrs.match(/href="([^"]+)"/)?.[1]),[path.startsWith('/production/reviews/')?'/production/reviews/projects':'/production/projects']);for(const label of ['制作项目','制作独立核验','商品规格','报价订单','付款退款','账号与机构','供给申请','许可办理'])assert.ok(nav.includes(label))}for(const bad of ['/production/projects/new?ready=true','/production/projects/bad','/production/reviews/files','//external/production/projects','/production/admin','/production/orders/new'])assert.equal(loginRedirect(bad),'/workspace')}finally{if(oldWindow===undefined)delete globalThis.window;else globalThis.window=oldWindow;if(oldStorage)Object.defineProperty(globalThis,'sessionStorage',oldStorage);else delete globalThis.sessionStorage}})
 test('通用制作新建阻止新定制订单进入旧流程，保留旧订单可建制作的实际组件判断',async()=>{
  const prior=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage'),storage=new Map();Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)}})
  try{const {useSessionStore}=await server.ssrLoadModule('/src/stores/session.ts');for(const custom of [false,true]){const pinia=createPinia(),session=useSessionStore(pinia);session.token=who.token;session.account={id:id(1),display_name:'制作商家',current_status:'ACTIVE',object_version:1,allowed_actions:[]};session.parties=[{party:{id:id(2),kind:'ORGANIZATION',display_name:'原商家',current_status:'ACTIVE',object_version:1,capabilities:[],allowed_actions:[]},membership:{id:id(80),account_id:id(1),party_id:id(2),current_status:'ACTIVE',roles:['OWNER'],object_version:1,allowed_actions:[]}}];session.selectParty(id(2));const order={id:id(20),kind:'ORDER',merchant_party_id:id(2),current_status:'OPEN',data:{quote:{lines:[{line_id:'original',line_kind:'PRODUCTION',title:'真实制作',total_minor:10000,provider_party_id:id(2)}],license_reservation_id:null,...(custom?{customization:{request_id:id(90),submission_id:id(91),content_sha256:hash}}:{})}}};const router=createRouter({history:createMemoryHistory(),routes:[...productionRoutes,{path:'/:pathMatch(.*)*',component:{render:()=>null}}]});await router.push(`/production/orders/${id(20)}/new`);await router.isReady();let vm;const app=createSSRApp({render:()=>h(RouterView)}).use(pinia).use(router);app.mixin({created(){if(this.$options.__name==='ProductionView'){vm=this.$.setupState;vm.initializing=false;Object.assign(vm.form,{order:id(20),line:'original',script:id(30),assignee:id(1),evidence:id(32),purpose:'COMMERCIAL',territory:'CN',consents:'',license:''});vm.sourceOrder=order}}});const html=await renderToString(app);assert.equal(vm.productionLines.length,custom?0:1);assert.equal(!!vm.createValid,!custom);if(custom){assert.ok(html.includes('data-testid="production-customization-closed"'));assert.match(html,/<button[^>]*disabled[^>]*data-testid="production-create"/)}session.token=null}}
  finally{if(prior)Object.defineProperty(globalThis,'sessionStorage',prior);else delete globalThis.sessionStorage}
 })
 for(const {name,run}of tests){await run();console.log(`✓ ${name}`)}console.log(`\n${tests.length} production checks passed.`)
}finally{globalThis.fetch=originalFetch;await server.close()}
