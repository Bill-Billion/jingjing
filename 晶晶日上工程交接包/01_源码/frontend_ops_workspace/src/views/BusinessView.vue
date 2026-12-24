<script setup lang="ts">
import Phase3Transfer from '@/components/Phase3Transfer.vue'
import AuditionDistanceOffer from '@/components/AuditionDistanceOffer.vue'
import {cocreationProductionContext} from '@/business/cocreationProduction'
import {validateFourForm,validateFourRead} from '@/business/fourPages'
import FourPageFacts from '@/components/business/FourPageFacts.vue'
import {validateSixForm,sixStates,infringementDetails} from '@/business/contractSix'
import {guardianCatalogueMessage,guardianPreviewAllowed} from '@/business/guardianAccess'
import RestUsage from '@/components/RestUsage.vue'
import ContractSixFacts from '@/components/business/ContractSixFacts.vue'
import {commercialReviewField,isCommercialListing} from '@/business/copyright'
import {isCopyrightTerms} from '@/api/modules/rights'
import { computed,nextTick,onMounted,onUnmounted,ref,watch } from 'vue'
import { onBeforeRouteLeave,onBeforeRouteUpdate,useRoute,useRouter } from 'vue-router'
import { useSessionStore } from '@/stores/session'
import { useBusiness } from '@/composables/useBusiness'
import { mcnDashboardView } from '@/business/presentation'
import { sourceFor,referenceOptions,readReferences,remedyReviewEvidence,poolReviewEvidence,type ReferenceOption,type ReferenceSource } from '@/business/references'
import { creationIssue,validateCreatedRoom,type CreationIssue } from '@/business/cocreationCreation'
import { auditionDisputeEvidence,auditionResolutionEvidenceReady } from '@/business/auditionDispute'
import PrivacyEvidenceReview from '@/components/business/PrivacyEvidenceReview.vue'
import RankingExplanation from '@/components/business/RankingExplanation.vue'
import OrganizationBatchPanel from '@/components/business/OrganizationBatchPanel.vue'
import {useOrganizationBatch} from '@/stores/organizationBatch'
import PrivacyCopyPanel from '@/components/business/PrivacyCopyPanel.vue'
import BusinessOverview from '@/components/business/BusinessOverview.vue'
import {drawState} from '@/business/lotteryDisplay'
import {championState} from '@/business/championDisplay'
import {useChampionNames} from '@/composables/useChampionNames'
import CollectionActions from '@/components/CollectionActions.vue'
import StockPublicMedia from '@/components/business/StockPublicMedia.vue'
import StockEligibility from '@/components/business/StockEligibility.vue'
import { useStockEligibility } from '@/composables/useStockEligibility'
import { domains } from '@/business'
import { BusinessFormError,encode,initial,pathFor,routeIds,uuid,type Domain,type Field,type FileAction,type Operation } from '@/business/model'
import { readBusiness,recordId,rowData,rowsOf,versionOf,type BusinessData } from '@/api/modules/business'
import { businessPrerequisite } from '@/business/prerequisites'
import { actionAvailability } from '@/business/availability'
import { clearBusinessLists,draftFingerprint,rememberBusinessList,restoreBusinessList } from '@/business/navigation'
import { directoryCity,normalizeDirectoryCity,setDirectoryCity } from '@/business/directoryCity'
import DirectoryCityControl from '@/components/business/DirectoryCityControl.vue'
import { labels,display } from '@/business/labels'
import { ApiError,asApiError } from '@/api/client'
import StateValue from '@/components/StateValue.vue'
import WorkspaceNav from '@/components/WorkspaceNav.vue'
import ApiErrorAlert from '@/components/ApiErrorAlert.vue'
import BusinessFields from '@/components/business/BusinessFields.vue'
import BusinessDetails from '@/components/business/BusinessDetails.vue'
import {useNoticeSubmissionContext,validateNoticeSubmission} from '@/composables/useNoticeSubmissionContext'
import NoticeRevisionHistory from '@/components/business/NoticeRevisionHistory.vue'
import CocreationInvites from '@/components/business/CocreationInvites.vue'
import '@/styles/supply.css'
import '@/styles/trade.css'
import '@/styles/business.css'
const session=useSessionStore(),route=useRoute(),router=useRouter()
// The outgoing view remains mounted briefly after useRoute changes to another page.
const initialDomain=domains[String(route.meta.domain)]!
const domain=computed<Domain>(previous=>domains[String(route.meta.domain)]||previous||initialDomain),section=computed(()=>domain.value.sections.find(s=>s.key===route.params.section)||domain.value.sections[0]!)
const ui=useBusiness(()=>({token:session.token,accountId:session.account?.id||'',partyId:session.selectedId,sessionTag:session.expiresAt||'',domain:domain.value.key}))
const chosenReferences=ref<BusinessData[]>([])
const reference=ref<Record<string,unknown>>({}),filters=ref<Record<string,unknown>>({}),draft=ref<Record<string,unknown>>({}),operationKey=ref(''),agreed=ref(false),loading=ref(true),selected=ref<BusinessData|null>(null),cursor=ref(''),fileUrl=ref(''),fileType=ref(''),fileText=ref(''),filePlayed=ref(false),fileSource=ref(''),notifyRead=ref(false),assetId=ref(''),timer=ref(0),now=ref(Date.now()),uploadFile=ref<File|null>(null),uploadPurpose=ref('RIGHTS_EVIDENCE'),uploaded=ref<BusinessData|null>(null)
let referenceRequest=0,listRequest=0,syncingCity=false
const invitationContext=ref<BusinessData|null>(null)
const creationVerifiedRequest=ref(''),creationProblem=ref<CreationIssue|null>(null)
const previousCursors=ref<string[]>([]),draftBaseline=ref('{}'),fieldErrors=ref<Record<string,string>>({}),errorField=ref('')
const dirty=computed(()=>!!operationKey.value&&(agreed.value||draftFingerprint(draft.value)!==draftBaseline.value))
const cityField=computed(()=>!route.params.recordId?section.value.query?.find(field=>field.key==='city'):undefined)
const localCity=ref(false),appliedDefaultCity=ref(directoryCity.value),lastReadCity=ref('')
const listKey=()=>JSON.stringify([session.account?.id,session.selectedId,session.expiresAt,domain.value.key,section.value.key])
function rememberList(){if(!route.params.recordId){const sameCity=!cityField.value||lastReadCity.value===String(filters.value.city||'');rememberBusinessList(listKey(),{filters:filters.value,cursor:sameCity?cursor.value:'',previous:sameCity?previousCursors.value:[],...cityField.value?{city:{local:localCity.value,defaultValue:appliedDefaultCity.value}}:{}})}}
function cleanDraft(){draftBaseline.value=draftFingerprint(draft.value);fieldErrors.value={};errorField.value=''}
const isAuditionThread = computed(() => domain.value.key === 'auditions' && section.value.key === 'messages')
const auditionThreadStatus = computed(() => isAuditionThread.value ? ui.data.value?.conversation_status : null)
const auditionCanSend = computed(() => !isAuditionThread.value || auditionThreadStatus.value === 'OPEN')
const actions=computed(()=>domain.value.operations.filter(o=>{
 if(o.sections&&!o.sections.includes(section.value.key))return false
 if(o.key==='message'&&!auditionCanSend.value)return false
 const record=selected.value||ui.data.value,kind=record?.kind,status=record?.current_status
 if(domain.value.key==='stock'&&o.key==='revision'&&(!record?.id||!['REJECTED','UNLISTED','LISTED'].includes(String(status))||rowData(record).rights_hold||rowData(record).revision_id||rowData(record).replaced_by_listing_id))return false
 if(domain.value.key==='conversations'&&record?.status&&record.status!=='OPEN'&&['message','contact'].includes(o.key))return false
 if(domain.value.key==='engagement'&&['staff','revoke','assign'].includes(o.key)&&!session.selected?.membership.roles.includes('OWNER'))return false
 if(domain.value.key==='participation'&&section.value.key==='reviews'&&record?.id){if(!['IN_REVIEW','INTERNAL_PENDING'].includes(String(status)))return false;return o.key===(kind==='INCOME_AGREEMENT'?'income-review':'review')}
 if(domain.value.key==='auditions'&&section.value.key==='reviews'&&kind){if(o.key==='review-offer')return kind==='OFFER';if(o.key==='review-supplement'||o.key==='supplement-refund')return kind==='SUPPLEMENT';return kind==='BOOKING'}
 return true
}))
const action=computed(()=>{
 const op=domain.value.operations.find(o=>o.key===operationKey.value&&(!o.sections||o.sections.includes(section.value.key)))
 const r=selected.value||ui.data.value
 if(domain.value.key==='stock'&&op?.key==='rights'&&isCommercialListing(r))return {...op,fields:op.fields.map(f=>f.key==='verification'?{...f,fields:[...(f.fields||[]),commercialReviewField()]}:f)}
 return op
})
const stockListing=computed(()=>domain.value.key==='stock'&&['listing','revision'].includes(action.value?.key||''))
const stockPeople=computed(()=>stockListing.value?[...new Set([draft.value.seller_person_id,...(Array.isArray(draft.value.participants)?draft.value.participants.map((p:BusinessData)=>p.person_id):[])].filter(uuid))]:[])
const stockPeopleLabels=computed(()=>stockPeople.value.map(id=>{const source=chosenReferences.value.find(row=>row.id===id||row.person_id===id);return{id,label:String(source?.person_name||source?.display_name||rowData(source||{}).display_name||`本次艺人 ${id}`)}}))
const stockAdmission=useStockEligibility(()=>({token:session.token,accountId:session.account?.id||'',partyId:session.selectedId,revision:session.revision,enabled:stockListing.value,people:stockPeople.value}))
const isCocreationMaterials=computed(()=>domain.value.key==='cocreation'&&section.value.key==='materials')
const isRoomCreation=computed(()=>domain.value.key==='cocreation'&&action.value?.key==='room')
const availability=(operation:Operation)=>actionAvailability(domain.value.key,operation,selected.value||ui.data.value,{accountId:session.account?.id||'',partyId:session.selectedId,membershipActive:session.selected?.membership.current_status==='ACTIVE',owner:!!session.selected?.membership.roles.includes('OWNER')})
const prerequisite=computed(()=>action.value?businessPrerequisite(domain.value.key,action.value.key):null)
const actionUnavailable=computed(()=>!!action.value&&(!actions.value.some(o=>o.key===action.value?.key)||availability(action.value).blocked))
const needsMaterials=(fields:Field[]):boolean=>fields.some(f=>/(?:asset_ids?|evidence_ids|file_ids?|photos|videos)$/.test(f.key)||!!f.fields&&needsMaterials(f.fields))
const organizationBatch=useOrganizationBatch()
const batchAction=computed(()=>domain.value.key==='stock'&&action.value?.key==='listing'?'STOCK_LISTING':domain.value.key==='engagement'&&action.value?.key==='assign'?'MCN_ASSIGNMENT':null)
const privacyCopyDirty=ref(false),privacyEvidenceReady=ref(false)
const privacyResponseReview=computed(()=>domain.value.key==='privacy'&&section.value.key==='operations'&&!!details.value?.request)
function preparedPrivacyCopy(file:File){uploadFile.value=file;uploadPurpose.value='REVIEW_EVIDENCE';ui.notice.value='同一申请的整理文件已带入下方上传，请先核对与脱敏；上传后选入答复，仍须另一岗位独立审核。'}
const materialPreparation=computed(()=>!!uploadFile.value||section.value.party!=='none'||domain.value.key==='media'&&section.value.key==='tasks'||!!action.value&&needsMaterials(action.value.fields))
const details=computed(()=>{const record=selected.value||(versionOf(ui.data.value)!==null||!rowsOf(ui.data.value).length?ui.data.value:null);return record&&domain.value.key==='engagement'&&section.value.key==='dashboard'?mcnDashboardView(record,session.account?.id||'',!!session.selected?.membership.roles.includes('OWNER')):record})
const isStockPurchase = computed(() => domain.value.key === 'stock' && section.value.key === 'purchases')
const stockFileBlocked = computed(() => {
 if (!isStockPurchase.value || !details.value) return ''
 const purchase = rowData(details.value)
 if (purchase.status === 'REVOKED') return '本单许可已撤销，请停止使用已保存的影片。'
 if (purchase.current_case_id || purchase.status === 'REFUND_REQUIRED') return '售后处理期间，正式影片暂不可取得。'
 const orderStatus = details.value.order_status
 const plan = purchase.refund_plan as BusinessData | undefined
 const retained = (orderStatus === 'PARTIALLY_REFUNDED' || orderStatus === 'REFUNDED') && plan?.license_action === 'KEEP'
 if (purchase.status !== 'ACTIVE' || (orderStatus !== 'PAID' && !retained)) return '付款及许可确认后可取得正式影片。'
 const license = purchase.license as BusinessData | undefined
 if (license?.scope === 'COMMERCIAL_LIMITED') {
  const start = Date.parse(String(license.valid_from))
  const end = Date.parse(String(license.valid_until))
  if (!Number.isFinite(start) || !Number.isFinite(end) || now.value < start || now.value >= end) {
   return '商用许可尚未生效或已到期，正式影片暂不可取得。'
  }
 }
 return ''
})
const refOptions=ref<Record<string,ReferenceOption[]>>({}),refCursor=ref<Record<string,string>>({}),referenceSources=ref<Record<string,string>>({}),refBusy=ref(false),referenceNotice=ref('')
const isAuditionDelivery=computed(()=>domain.value.key==='auditions'&&action.value?.key==='delivery')
const auditionMaterialPerson=computed(()=>{
 if(!isAuditionDelivery.value||!details.value||!action.value||availability(action.value).blocked)return null
 const id=(rowData(details.value).offer as BusinessData|undefined)?.person_id
 return typeof id==='string'&&uuid(id)?id:null
})

const isExposureBinding=computed(()=>domain.value.key==='redemption'&&action.value?.key==='bind'&&(rowData(details.value||{}).template as BusinessData|undefined)?.kind==='EXPOSURE')
const exposureBindingReady=computed(()=>!isExposureBinding.value||!refBusy.value&&uuid(draft.value.person_id)&&uuid(draft.value.avatar_id)&&(refOptions.value['bind-profile_id']||[]).some(o=>o.value===draft.value.profile_id&&o.record.person_id===draft.value.person_id))
const auditionDeliveryReady=computed(()=>{
 if(!isAuditionDelivery.value)return true
 if(refBusy.value||!details.value)return false
 const data=rowData(details.value),rules=data.rules as BusinessData|undefined,form=draft.value.delivery as BusinessData|undefined
 if(!rules||!form||!Number.isSafeInteger(rules.photo_count)||!Number.isSafeInteger(rules.video_count))return false
 const ids=(value:unknown)=>String(value||'').split(/[\s,，;；]+/).filter(Boolean)
 const photos=ids(form.photos),videos=ids(form.videos),consent=String(form.consent_id||'')
 const allowed=(key:string,values:string[])=>values.every(id=>(refOptions.value['delivery-delivery-'+key]||[]).some(o=>o.value===id))
 return photos.length===rules.photo_count&&videos.length===rules.video_count&&new Set([...photos,...videos]).size===photos.length+videos.length&&allowed('photos',photos)&&allowed('videos',videos)&&!!consent&&allowed('consent_id',[consent])
})
const selectedCreationRule=computed(()=>isRoomCreation.value?refOptions.value['room-rule_id']?.find(o=>o.value===draft.value.rule_id)?.record:null)
const creationReady=computed(()=>isRoomCreation.value&&uuid(draft.value.request_id)&&creationVerifiedRequest.value===draft.value.request_id&&refOptions.value['room-producer_party_id']?.some(o=>o.value===draft.value.producer_party_id)&&refOptions.value['room-rule_id']?.some(o=>o.value===draft.value.rule_id))
const championNames=useChampionNames(()=>({token:session.token,accountId:session.account?.id||'',partyId:session.selectedId,revision:session.revision,eventId:domain.value.key==='engagement'&&section.value.key==='competitions'?String(details.value?.id||''):'',city:String(details.value?.city||''),personIds:Array.isArray(details.value?.candidates)?(details.value!.candidates as BusinessData[]).map(c=>String(c.person_id||'')):[],enabled:domain.value.key==='engagement'&&section.value.key==='competitions',record:details.value}))
const currentId=computed(()=>details.value?recordId(details.value):'')
const distanceOffer=computed(()=>{
 const row=details.value
 if(domain.value.key!=='auditions'||section.value.key!=='offers'||row?.kind!=='OFFER'||
   !session.selected?.membership.roles.includes('OWNER')||session.selected.membership.current_status!=='ACTIVE'||
   session.selected.party.kind!=='PERSON'||row.owner_party_id!==session.selectedId||!uuid(currentId.value))return null
 const offer=rowData(row).offer as BusinessData|undefined
 if(offer?.mode!=='OFFLINE')return null
 return {eligible:row.current_status==='PUBLISHED'&&offer.public_booking===true,hasSlot:Array.isArray(offer.slots)&&offer.slots.some(slot=>Date.parse(String(slot?.ends_at))>now.value)}
})

const currentVersion=computed(()=>versionOf(details.value))
const auditionEvidenceRead=ref<string[]>([])
const isAuditionResolution=computed(()=>domain.value.key==='auditions'&&action.value?.key==='resolve')
const auditionEvidence=computed(()=>auditionDisputeEvidence(details.value))
const auditionEvidenceReady=computed(()=>!isAuditionResolution.value||auditionResolutionEvidenceReady(draft.value.evidence_asset_ids,auditionEvidence.value,auditionEvidenceRead.value))
const collectionLocked=ref(false)
const noticeSubmission=useNoticeSubmissionContext(()=>({enabled:domain.value.key==='notices'&&action.value?.key==='submission'&&uuid((draft.value.submission as BusinessData|undefined)?.notice_id),draft:draft.value,scope:route.fullPath}))
const locked=computed(()=>noticeSubmission.busy.value||collectionLocked.value||ui.busy.value||!!ui.pending.value||now.value<ui.retryAt.value||ui.conflict.value&&!ui.confirmed.value)
const fieldLabels=computed(()=>{const result:Record<string,string>={};const visit=(fs:Field[])=>fs.forEach(f=>{result[f.key]=f.label;if(f.fields)visit(f.fields)});domain.value.operations.forEach(o=>visit(o.fields));if(domain.value.key==='infringement')Object.assign(result,{history:'处理进度',action:'进度事项',message:'办理说明'});return result})
const actionFields=computed(()=>{const mapSix=(fs:Field[]):Field[]=>fs.map(f=>({...f,manual:['id','ids'].includes(f.type||'')&&f.key!=='disclosed_asset_ids',...(f.fields?{fields:mapSix(f.fields)}:{})}));const original=action.value?.fields||[],fs=['guardians','infringement','handover','daily-finance'].includes(domain.value.key)||domain.value.key==='privacy'&&section.value.key.startsWith('closure')?mapSix(original):original;if(domain.value.key!=='notices'||action.value?.key!=='submission')return fs;return fs.map(f=>f.key!=='submission'?f:{...f,fields:f.fields?.map(x=>x.key==='kind'?{...x,choices:x.choices?.filter(c=>(typeof c==='string'?c:c[0])!=='INVITATION')}:uuid((draft.value.submission as BusinessData|undefined)?.notice_id)&&['target_party_id','avatar_id'].includes(x.key)?{...x,readonly:true,hint:'读取本通告当前获准投稿授权后自动带入。'}:x)})})
function bindReferences(r:BusinessData){const id=recordId(r),d=rowData(r);if(!id)return;reference.value={...reference.value,record_id:id,...domain.value.key==='daily-finance'?{report_id:r.report_id||id}:{},...domain.value.key==='infringement'?{case_id:id}:{},...domain.value.key==='guardians'?{link_id:r.kind==='LINK'?id:r.parent_id||reference.value.link_id}:{},...uuid(r.listing_id)?{listing_id:r.listing_id}:{},...uuid(r.request_id)?{request_id:r.request_id}:domain.value.key==='privacy'&&section.value.key!=='files'||section.value.key.startsWith('manual-')?{request_id:id}:{},...uuid(r.order_id)?{order_id:r.order_id}:r.kind==='ORDER'?{order_id:id}:{},...uuid(r.project_id)?{project_id:r.project_id}:r.kind==='PROJECT'&&domain.value.key==='participation'?{project_id:id}:{},...r.action&&r.request_id?{execution_id:id}:{}}}
const referenceFields=computed(()=>isCocreationMaterials.value?[{key:'production_project_id',label:'本人获派的原制作项目',type:'id'} as Field]:[...new Set([...domain.value.key==='media'&&draft.value.source_kind==='PRODUCTION_VERSION'?['project_id']:[],...routeIds(section.value.path),...routeIds(action.value?.path||''),...(details.value?section.value.files||[]:[]).flatMap(f=>routeIds(f.path))])].filter(k=>!(domain.value.key==='media'&&action.value?.key==='task'&&k==='record_id')&&!['asset_id','message_id'].includes(k)&&!(['record_id','request_id','order_id','execution_id','link_id','case_id','report_id'].includes(k)&&details.value&&uuid(reference.value[k]))).map(key=>({key,label:key==='execution_id'?'已独立审核的执行记录':key==='project_id'?'原出品项目':key==='order_id'?'原成交订单':'本次办理的原记录',type:'id',manual:['guardians','infringement','handover','daily-finance'].includes(domain.value.key)||section.value.key.startsWith('closure')} as Field)))
const attachmentIds=computed(()=>{if(domain.value.key==='conversations')return rows.value.filter(r=>rowData(r).kind==='MEDIA').map(recordId);const found=new Set<string>();if(domain.value.key==='privacy'&&section.value.key==='files'&&details.value&&uuid(recordId(details.value)))found.add(recordId(details.value));const visit=(v:unknown,key='')=>{if(typeof v==='string'&&uuid(v)&&/(?:asset|file|photos|videos|materials)/.test(key))found.add(v);else if(Array.isArray(v))v.forEach(x=>visit(x,key));else if(v&&typeof v==='object')Object.entries(v).forEach(([k,x])=>visit(x,k))};visit(details.value);if(domain.value.key==='redemption'&&section.value.key==='reviews')for(const key of ['delivery-evidence_asset_id','finish-evidence_asset_id'])for(const option of refOptions.value[key]||[])if(uuid(option.value))found.add(option.value);return [...found]})
const hasList=computed(()=>!!ui.data.value&&Array.isArray(ui.data.value.items))
const rows=computed(()=>rowsOf(ui.data.value))
const title=(r:BusinessData)=>String(r.title||rowData(r).title||(r.notice as BusinessData|undefined)?.title||(rowData(r).notice as BusinessData|undefined)?.title||(rowData(r).template as BusinessData|undefined)?.title||labels[String(r.kind)]||section.value.label)
const guardianScope = computed(() => domain.value.key === 'guardians')
const guardianContent = computed(() => guardianScope.value && section.value.key === 'content')
const guardianCatalogueDenial = computed(() => section.value.key === 'catalog' && ui.error.value?.status === 403
  ? guardianCatalogueMessage(ui.error.value.code)
  : '')
let guardianFileTicket = 0
let guardianRechecking = false
let guardianResumePath = ''
let guardianPreview: {path:string; listing:string; rule:unknown} | null = null
function clearFile(){guardianFileTicket++;guardianPreview=null;ui.revoke();fileUrl.value=fileText.value=fileType.value=fileSource.value='';filePlayed.value=notifyRead.value=false}
function clearGuardianRead(problem: unknown) {
  clearFile()
  selected.value = null
  ui.data.value = ui.result.value = null
  agreed.value = false
  ui.error.value = asApiError(problem)
}
async function recheckGuardian() {
  if (!guardianScope.value || document.hidden || guardianRechecking || ui.busy.value) return
  const data = ui.data.value, prior = guardianPreview
  if (!data) return
  if (!prior && !uuid(route.params.recordId) &&
      !['usage','information','content'].includes(section.value.key)) return
  const snapshot = session.capture(), routePath = route.fullPath, fileTicket = guardianFileTicket
  const current = () => !document.hidden && session.current(snapshot,true) &&
    routePath === route.fullPath && data === ui.data.value && fileTicket === guardianFileTicket
  guardianRechecking = true
  try {
    const fresh = (await readBusiness(prior?.path || readPath(), {
      token: session.token, accountId: session.account?.id || '', actingParty: null,
    })).data
    if (!current()) return
    if (prior && !guardianPreviewAllowed(fresh, prior.listing, prior.rule)) {
      clearFile()
      selected.value = null
      ui.notice.value = '该项目已不在当前可查看的适龄预览中。'
    }
    if (fresh.id && fresh.id !== data.id) throw new ApiError({
      status: 200, code: 'UNEXPECTED_RESPONSE_SHAPE', message: '监护记录与当前页面不一致，请重新读取。',
    })
    if (versionOf(fresh) !== versionOf(data) || fresh.current_status !== data.current_status) {
      clearFile()
      agreed.value = false
    }
    ui.data.value = fresh
    if (selected.value === data) selected.value = fresh
  } catch (e) {
    if (current()) clearGuardianRead(e)
  } finally {
    guardianRechecking = false
  }
}
function guardianVisibility() {
  if (!guardianScope.value) return
  if (document.hidden) {
    clearFile()
    if (ui.data.value) {
      guardianResumePath = route.fullPath
      selected.value = null
      ui.data.value = ui.result.value = null
      agreed.value = false
    }
  } else if (guardianResumePath === route.fullPath) {
    guardianResumePath = ''
    void load()
  }
}
watch(() => [reference.value.link_id, reference.value.listing_id], () => {
  if (guardianContent.value) clearFile()
}, {flush:'sync'})

watch(stockFileBlocked, message => { if (message) clearFile() }, { flush: 'sync' })
const closedChat=computed(()=>domain.value.key==='conversations'&&ui.error.value?.code==='COMMERCIAL_CASE_CLOSED')
const closedCase=computed(()=>domain.value.key==='notices'&&details.value?.kind==='CASE'&&details.value.current_status==='CLOSED')
function reset(){stockAdmission.clear();creationVerifiedRequest.value='';creationProblem.value=null;listRequest++;syncingCity=true;referenceRequest++;refBusy.value=false;invitationContext.value=null;previousCursors.value=[];fieldErrors.value={};errorField.value='';draftBaseline.value='{}';ui.data.value=null;ui.result.value=null;chosenReferences.value=[];refOptions.value={};refCursor.value={};referenceSources.value={};referenceNotice.value='';selected.value=null;reference.value={...(isCocreationMaterials.value&&uuid(route.query.projectId)?{production_project_id:route.query.projectId}:{}),...Object.fromEntries(routeIds(section.value.detail||section.value.path).map(k=>[k,uuid(route.params.recordId)?route.params.recordId:''])),record_id:uuid(route.params.recordId)?route.params.recordId:'',request_id:uuid(route.params.recordId)?route.params.recordId:'',...domain.value.key==='daily-finance'?{report_id:route.params.recordId||route.query.reportId||''}:{},...section.value.path.includes(':order_id')?{order_id:route.params.recordId||''}:{},...section.value.path.includes(':project_id')?{project_id:route.params.recordId||''}:{}};filters.value=initial(section.value.query||[]);draft.value={};operationKey.value='';agreed.value=false;cursor.value='';assetId.value='';uploaded.value=null;uploadFile.value=null;clearFile();const position=restoreBusinessList(listKey(),cityField.value?directoryCity.value:undefined);if(position){filters.value=position.filters;cursor.value=position.cursor;previousCursors.value=position.previous}localCity.value=position?.city?.local||false;appliedDefaultCity.value=directoryCity.value;if(cityField.value&&!localCity.value)filters.value.city=directoryCity.value;
 const linkedCity = domain.value.key === 'auditions' && section.value.key === 'catalog' && cityField.value
  ? normalizeDirectoryCity(route.query.city)
  : null
 if (linkedCity) {
  localCity.value = true
  if (filters.value.city !== linkedCity) {
   filters.value.city = linkedCity
   cursor.value = ''
   previousCursors.value = []
  }
 }
 lastReadCity.value=String(filters.value.city||'');syncingCity=false}
watch(ui.securityRevision,()=>{if(ui.error.value)clearBusinessLists();reset()},{flush:'sync'})
watch(()=>[session.account?.id,session.selectedId,session.expiresAt],clearBusinessLists,{flush:'sync'})
function routeAction(){const key=typeof route.query.action==='string'?route.query.action:'';if(domain.value.operations.some(item=>item.key===key&&(!item.sections||item.sections.includes(section.value.key))))operationKey.value=key;if(isRoomCreation.value&&uuid(route.query.requestId)){draft.value.request_id=route.query.requestId;cleanDraft()}if(domain.value.key==='notices'&&key==='invitation'&&uuid(route.query.sourceListing)){const sub=draft.value.submission as BusinessData|undefined;if(sub)sub.source_listing_id=route.query.sourceListing;cleanDraft()}}
watch(()=>[route.fullPath,session.selectedId,session.revision],()=>{if(!domains[String(route.meta.domain)])return;reset();routeAction();if(!loading.value)void load()})
const privacyFileKey='response-result-evidence_asset_ids'
const selectedPrivacyFiles=()=>String((draft.value.result as BusinessData|undefined)?.evidence_asset_ids||'').split(/[\s,，]+/).filter(Boolean)
const latestPrivacyFile=computed(()=>refOptions.value[privacyFileKey]?.find(o=>o.value===uploaded.value?.id))
watch(operationKey,()=>{
 if(domain.value.key==='privacy'){
  clearReferenceFields('response-result-',['evidence_asset_ids'])
  referenceNotice.value=''
  if(operationKey.value==='response')uploadPurpose.value='REVIEW_EVIDENCE'
 }
 if(domain.value.key==='auditions'&&operationKey.value==='dispute-evidence'||domain.value.key==='redemption'&&operationKey.value==='submit-delivery-evidence')uploadPurpose.value='REVIEW_EVIDENCE';if(domain.value.key==='redemption'){clearReferenceFields(undefined,['evidence_asset_id']);assetId.value='';clearFile()}stockAdmission.clear();creationVerifiedRequest.value='';creationProblem.value=null;clearReferenceFields('room-',['request_id','producer_party_id','rule_id']);referenceRequest++;refBusy.value=false;invitationContext.value=null;draft.value=initial(action.value?.fields||[]);agreed.value=false;prefill();cleanDraft()},{flush:'sync'})
watch(()=>JSON.stringify([domain.value.key,currentId.value,currentVersion.value,auditionEvidence.value,session.revision]),()=>{auditionEvidenceRead.value=[];if(isAuditionResolution.value){refOptions.value={...refOptions.value,'resolve-evidence_asset_ids':[]};draft.value.evidence_asset_ids='';agreed.value=false}},{flush:'sync'})
watch(()=>filters.value.city,(next,previous)=>{if(cityField.value&&!syncingCity&&next!==previous)localCity.value=true},{flush:'sync'})
watch(directoryCity,()=>{if(!loading.value)void syncDefaultCity()})
async function syncDefaultCity(force=false){
 if(!cityField.value||!force&&(localCity.value||appliedDefaultCity.value===directoryCity.value))return
 if(ui.pending.value||dirty.value||privacyCopyDirty.value){ui.notice.value='目录默认城市已更新。当前未完成事项仍保留，处理后可选择“使用默认城市”。';return}
 syncingCity=true;filters.value.city=directoryCity.value;syncingCity=false
 localCity.value=false;appliedDefaultCity.value=directoryCity.value;cursor.value='';previousCursors.value=[];operationKey.value='';ui.data.value=null
 await load()
}
async function changeDefaultCity(value:string){
 if(value.trim()===directoryCity.value)return
 if(!allowDiscard('更改目录默认城市'))return
 try{
  if(cityField.value)encode([{...cityField.value,optional:true}],{city:value.trim()})
  setDirectoryCity(value)
  if(!localCity.value)operationKey.value=''
  await syncDefaultCity()
 }catch(e){showFormError(e,'filter')}
}
async function useDefaultCity(){if(!allowDiscard('恢复目录默认城市'))return;operationKey.value='';await syncDefaultCity(true)}

watch(()=>domain.value.key==='redemption'&&section.value.key==='reviews'?currentId.value:'',()=>{referenceRequest++;refBusy.value=false;clearReferenceFields(undefined,['evidence_asset_id']);assetId.value='';clearFile()},{flush:'sync'})
function clearReferenceFields(prefix:string|undefined,fields:string[]){
 const related=(key:string)=>fields.some(field=>prefix?key===prefix+field:key.endsWith('-'+field))
 refOptions.value=Object.fromEntries(Object.entries(refOptions.value).filter(([key])=>!related(key)))
 refCursor.value=Object.fromEntries(Object.entries(refCursor.value).filter(([key])=>!related(key)))
 referenceSources.value=Object.fromEntries(Object.entries(referenceSources.value).filter(([key])=>!related(key)))
}
function registerBoundReferences(prefix:string,record:BusinessData,captions:Record<string,string>,source='verified-context'){
 for(const [field,label]of Object.entries(captions)){
  const value=record[field];if(!uuid(value))continue
  const key=prefix+field,options=refOptions.value[key]||[]
  if(options.some(option=>option.value===value))continue
  refOptions.value={...refOptions.value,[key]:[...options,{value,label,record}]};refCursor.value[key]='';referenceSources.value[key]=source
 }
}
function clearCreationChoices(clearSelection=true){
 creationVerifiedRequest.value='';creationProblem.value=null;agreed.value=false
 clearReferenceFields('room-',['producer_party_id','rule_id'])
 if(clearSelection&&isRoomCreation.value){draft.value.producer_party_id='';draft.value.rule_id=''}
}
watch(()=>operationKey.value?draftFingerprint(draft.value):'',()=>{agreed.value=false},{flush:'sync'})
watch(()=>isRoomCreation.value?draft.value.request_id:'',()=>{
 referenceRequest++;refBusy.value=false;clearCreationChoices()
},{flush:'sync'})
async function creationChoices(source:ReferenceSource,field:string,current:()=>boolean){
 const options:ReferenceOption[]=[],seen=new Set<string>(),ids=new Set<string>();let cursor:string|undefined,unavailable:string|null=null
 do{
  const result=await readReferences(source,{token:session.token!,accountId:session.account?.id||'',partyId:session.selectedId},cursor)
  if(!current())return null
  for(const option of referenceOptions(result.items,field)){
   if(ids.has(option.value))throw new ApiError({status:200,code:'UNEXPECTED_RESPONSE_SHAPE',message:'建房选项分页返回重复记录，请重新读取。',requestMethod:'GET'})
   ids.add(option.value);options.push(option)
  }
  unavailable=typeof result.data.unavailable_reason==='string'?result.data.unavailable_reason:unavailable
  cursor=typeof result.data.next_cursor==='string'?result.data.next_cursor:undefined
  if(cursor){if(seen.has(cursor))throw new ApiError({status:200,code:'UNEXPECTED_RESPONSE_SHAPE',message:'建房选项分页没有前进，请重新读取。',requestMethod:'GET'});seen.add(cursor)}
 }while(cursor)
 return{options,unavailable}
}
async function readCreationStories(){
 if(!isRoomCreation.value||locked.value||refBusy.value||!session.token)return
 const snapshot=session.capture(),ticket=++referenceRequest,current=()=>ticket===referenceRequest&&session.current(snapshot,true)&&isRoomCreation.value
 const source=sourceFor('request_id',{},'cocreation',session.selectedId)!
 refBusy.value=true;referenceNotice.value='';creationProblem.value=null
 let readContext=false
 try{
  const result=await creationChoices(source,'request_id',current);if(!result||!current())return
  refOptions.value={...refOptions.value,'room-request_id':result.options};referenceSources.value['room-request_id']=source.path;refCursor.value['room-request_id']=''
  if(uuid(draft.value.request_id)){
   if(result.options.some(o=>o.value===draft.value.request_id))readContext=true
   else{draft.value.request_id='';creationProblem.value=creationIssue('CLIENT_COCREATION_STORY_REQUIRED','')}
  }
  if(!result.options.length)creationProblem.value=creationIssue('CLIENT_COCREATION_STORY_REQUIRED',draft.value.request_id)
  referenceNotice.value=result.options.length?'已读取本人的已提交与受理中故事。选择故事后核对当前承制方和规则。':'当前没有本人已正式提交的故事，可以先完成私人故事。'
 }catch(e){if(current()){refOptions.value['room-request_id']=[];clearCreationChoices();creationProblem.value=creationIssue(asApiError(e).code,draft.value.request_id);referenceNotice.value=asApiError(e).message}}
 finally{if(ticket===referenceRequest)refBusy.value=false}
 if(readContext&&current())await readCreationContext()
}
async function readCreationContext(){
 if(!isRoomCreation.value||locked.value||refBusy.value||!session.token)return
 const requestId=draft.value.request_id
 if(!uuid(requestId)){creationProblem.value=creationIssue('CLIENT_COCREATION_STORY_REQUIRED',requestId);return}
 const snapshot=session.capture(),ticket=++referenceRequest,current=()=>ticket===referenceRequest&&session.current(snapshot,true)&&isRoomCreation.value&&draft.value.request_id===requestId
 const producer=sourceFor('producer_party_id',{request_id:requestId},'cocreation',session.selectedId)!,rule=sourceFor('rule_id',{request_id:requestId},'cocreation',session.selectedId)!
 clearCreationChoices(false);refBusy.value=true;referenceNotice.value='';ui.error.value=null
 try{
  const [producers,rules]=await Promise.all([creationChoices(producer,'producer_party_id',current),creationChoices(rule,'rule_id',current)])
  if(!current()||!producers||!rules)return
  refOptions.value={...refOptions.value,'room-producer_party_id':producers.options,'room-rule_id':rules.options}
  referenceSources.value={...referenceSources.value,'room-producer_party_id':producer.path,'room-rule_id':rule.path}
  refCursor.value['room-producer_party_id']=refCursor.value['room-rule_id']=''
  if(!producers.options.some(o=>o.value===draft.value.producer_party_id))draft.value.producer_party_id=''
  if(!rules.options.some(o=>o.value===draft.value.rule_id))draft.value.rule_id=''
  creationVerifiedRequest.value=requestId
  const reason=producers.unavailable||(!producers.options.length?'CLIENT_COCREATION_PRODUCER_UNAVAILABLE':!rules.options.length?'CLIENT_COCREATION_RULE_UNAVAILABLE':'')
  creationProblem.value=reason?creationIssue(reason,requestId):null
  referenceNotice.value=reason?'':'本故事当前可建房，承制方与参加规则已读取。请明确选择并核对参加约定，提交时服务器会再次复核。'
 }catch(e){if(current()){
  const error=asApiError(e);clearCreationChoices()
  if([401,403,404].includes(error.status)&&error.code!=='CUSTOMIZATION_MERCHANT_FORBIDDEN'){clearReferenceFields('room-',['request_id']);chosenReferences.value=[];draft.value.request_id=''}
  creationProblem.value=creationIssue(error.code,requestId);referenceNotice.value=''
 }}
 finally{if(ticket===referenceRequest)refBusy.value=false}
}
function clearInvitationBinding(){
 invitationContext.value=null;const fields=['target_party_id','person_id','avatar_id','consent_id'],sub=draft.value.submission as BusinessData|undefined
 if(sub)for(const key of fields)sub[key]=''
 clearReferenceFields('invitation-submission-',fields)
}
watch(()=>{const sub=draft.value.submission as BusinessData|undefined;return JSON.stringify([sub?.person_id,sub?.notice_id])},()=>{if(action.value?.key!=='submission')return;clearReferenceFields('submission-submission-',['avatar_id','consent_id','target_party_id']);const sub=draft.value.submission as BusinessData|undefined;const ruleSource=referenceSources.value['submission-rule_id'];if(ruleSource?.startsWith('notice:')&&ruleSource!=='notice:'+sub?.notice_id){clearReferenceFields('submission-',['rule_id']);draft.value.rule_id=''}if(sub){sub.avatar_id='';sub.consent_id='';sub.target_party_id='';agreed.value=false}},{flush:'sync'})
watch(()=>isExposureBinding.value?draft.value.person_id:'',()=>{if(!isExposureBinding.value)return;referenceRequest++;refBusy.value=false;clearReferenceFields('bind-',['avatar_id','profile_id']);draft.value.avatar_id='';draft.value.profile_id='';agreed.value=false},{flush:'sync'})
function invitationSource(){const sub=draft.value.submission as BusinessData|undefined;return JSON.stringify([draft.value.rule_id,sub?.source_listing_id])}
watch(invitationSource,()=>{if(action.value?.key!=='invitation')return;referenceRequest++;refBusy.value=false;clearInvitationBinding();agreed.value=false},{flush:'sync'})
async function readInvitationContext(){
 if(locked.value||refBusy.value||action.value?.key!=='invitation')return
 const sub=draft.value.submission as BusinessData,rule=draft.value.rule_id,listing=sub.source_listing_id
 if(!uuid(rule)||!uuid(listing)){referenceNotice.value='先选择生效邀约规则与当前公开艺人。';return}
 const snapshot=session.capture(),source=invitationSource(),ticket=++referenceRequest;clearInvitationBinding();refBusy.value=true;ui.error.value=null
 try{const result=await readBusiness(`/notices/invitation-context?${new URLSearchParams({rule_id:rule,listing_id:listing})}`,{token:session.token,accountId:session.account?.id||'',actingParty:session.selectedId});if(ticket!==referenceRequest||!session.current(snapshot,true)||source!==invitationSource()||action.value?.key!=='invitation')return;const context=result.data;if(context.rule_id!==rule||context.listing_id!==listing||!['person_id','avatar_id','consent_id','target_party_id'].every(key=>uuid(context[key])))throw new ApiError({status:200,code:'UNEXPECTED_RESPONSE_SHAPE',message:'无法确认本次艺人邀约资格，请重新读取。',requestMethod:'GET'});invitationContext.value=context;const currentSub=draft.value.submission as BusinessData;Object.assign(currentSub,{person_id:context.person_id,avatar_id:context.avatar_id,consent_id:context.consent_id,target_party_id:context.target_party_id});registerBoundReferences('invitation-submission-',context,{person_id:String(context.display_name||'本艺人')+' · 本次邀约真人',avatar_id:'本次公开展示对应的数字人',consent_id:'本次已核对的公开展示授权',target_party_id:'本次邀约的艺人接收方'});registerBoundReferences('invitation-submission-',{...context,source_listing_id:context.listing_id},{source_listing_id:String(context.display_name||'当前公开艺人')+' · 本次公开来源'});referenceNotice.value=`已核对${String(context.display_name||'本艺人')}的当前邀约来源；提交时会再次核验。`}
 catch(e){if(ticket===referenceRequest&&session.current(snapshot,true)&&source===invitationSource()){ui.error.value=asApiError(e);clearInvitationBinding()}}finally{if(ticket===referenceRequest)refBusy.value=false}
}
function prefill(){if(!details.value||!action.value||isRoomCreation.value)return;const wasDirty=dirty.value;if(domain.value.key==='privacy'&&section.value.key==='preferences'&&!wasDirty){const p=details.value;draft.value={personalization:p.personalization,marketing:p.marketing,rest_reminder_minutes:p.rest_reminder_minutes,push_enabled:p.push_enabled,night_reminder_enabled:p.night_reminder_enabled,quiet_hours:p.quiet_hours?JSON.parse(JSON.stringify(p.quiet_hours)):null};}if(domain.value.key==='infringement'&&action.value.key.startsWith('deliver-')){const evidence=(details.value[action.value.key==='deliver-notice'?'notice':'counter'] as BusinessData|undefined)?.evidence_asset_ids;refOptions.value[action.value.key+'-disclosed_asset_ids']=(Array.isArray(evidence)?evidence:[]).filter(uuid).map(value=>({value,label:value,record:{id:value}}))}if(domain.value.key==='stock'&&action.value.key==='revision'){const d=rowData(details.value);draft.value={...draft.value,...JSON.parse(JSON.stringify(d)),rights_evidence_ids:Array.isArray(d.rights_evidence_ids)?d.rights_evidence_ids.join(', '):''};}const r=details.value,d=rowData(r),source={...d,...r};const id=currentId.value;const values:Record<string,unknown>={listing_id:domain.value.key==='stock'&&section.value.key==='catalog'?id:source.listing_id,offer_id:domain.value.key==='auditions'&&section.value.key==='catalog'?id:source.offer_id,booking_id:domain.value.key==='auditions'&&r.kind==='BOOKING'?id:source.booking_id,pool_id:section.value.key==='pools'?id:source.pool_id,stock_id:section.value.key==='catalog'&&domain.value.key==='redemption'?id:source.stock_id,content_sha256:r.content_sha256,proposal_sha256:source.proposal_sha256,result_sha256:source.result_sha256,source_sha256:(source.files as BusinessData|undefined)?.full_sha256,offer_sha256:source.offer_sha256||r.content_sha256,booking_sha256:r.content_sha256,rules_sha256:source.rules_sha256,template_sha256:source.template_sha256||r.content_sha256,rule_id:source.rule_id||(section.value.key==='rules'?id:undefined),rule_sha256:r.content_sha256,agreement_id:r.kind==='PARTICIPATION'?id:source.agreement_id,agreement_sha256:r.content_sha256,supplement_id:r.kind==='SUPPLEMENT'?id:source.supplement_id,supplement_sha256:r.content_sha256,event_id:domain.value.key==='engagement'&&section.value.key==='competitions'?id:source.event_id,case_id:source.current_case_id,participation_sha256:source.participation_sha256};if(domain.value.key==='stock'&&action.value.key==='listing'||domain.value.key==='auditions'&&action.value.key==='offer')values.rule_id=undefined;const fill=(fields:Field[],target:Record<string,unknown>)=>{for(const f of fields){if(target[f.key]===''&&values[f.key]!==undefined)target[f.key]=values[f.key];if(f.type==='group'&&target[f.key]&&typeof target[f.key]==='object')fill(f.fields||[],target[f.key] as Record<string,unknown>)}};fill(action.value.fields,draft.value);if(domain.value.key==='notices'&&action.value.key==='submission'&&r.owner_party_id){const v=draft.value.submission as BusinessData;v.notice_id=id;v.target_party_id=r.owner_party_id}if(!wasDirty)cleanDraft()}
async function loadChoices(input:{field:Field;context:Record<string,unknown>;key:string}){if(refBusy.value||locked.value||!session.token)return;if(domain.value.key==='redemption'&&action.value?.key==='remedy-review'&&input.field.key==='evidence_asset_id'){
 const original=details.value, snapshot=session.capture(), ticket=++referenceRequest
 const token=session.token,accountId=session.account?.id
 const current=()=>ticket===referenceRequest && session.current(snapshot,true) &&
   action.value?.key==='remedy-review' && original===details.value
 refOptions.value[input.key]=[]
 draft.value.evidence_asset_id=''
 agreed.value=false
 refBusy.value=true
 try{
  const options=await remedyReviewEvidence(original,async (kind,cursor)=>{
   if(!current())return {}
   const query=new URLSearchParams({kind,limit:'100'})
   if(cursor)query.set('cursor',cursor)
   return (await readBusiness('/redemption/queue?'+query,{token,accountId,actingParty:null})).data
  })
  if(current()){
   refOptions.value[input.key]=options
   referenceNotice.value=options.length?'仅可选择与本项补救相关的原供给方审核材料。提交时将核验材料用途及独审权限。':'未找到该权益的原供给方依据，请核对原库存和申请状态。'
  }
 }catch(e){if(current())referenceNotice.value=asApiError(e).message}
 finally{if(ticket===referenceRequest)refBusy.value=false}
 return
}
if(domain.value.key==='redemption'&&action.value?.key==='pool-review'&&input.field.key==='evidence_asset_id'){refOptions.value={...refOptions.value,[input.key]:poolReviewEvidence(details.value)};referenceNotice.value='';return;}if(isAuditionResolution.value&&input.field.key==='evidence_asset_ids'){refOptions.value={...refOptions.value,[input.key]:auditionEvidence.value.map(value=>({value,label:'\u672c\u5355\u5f53\u524d\u4e89\u8bae\u4f9d\u636e \u00b7 '+value.slice(-8),record:{id:value}}))};referenceNotice.value=auditionEvidence.value.length?'\u8bf7\u5148\u8bfb\u53d6\u5e76\u6838\u5bf9\u6240\u9009\u4f9d\u636e\u3002':'\u672c\u6b21\u4e89\u8bae\u672a\u9644\u53ef\u9009\u4f9d\u636e\uff0c\u6682\u4e0d\u80fd\u88c1\u5b9a\u3002';return}if(isRoomCreation.value&&['request_id','producer_party_id','rule_id'].includes(input.field.key)){if(input.field.key==='request_id')await readCreationStories();else await readCreationContext();return}const offer=rowData(details.value||{}).offer as BusinessData|undefined;const ctx={...reference.value,...draft.value,...input.context,stock_publication:domain.value.key==='stock'&&action.value?.key==='publish-sales',audition_delivery:isAuditionDelivery.value,audition_section:section.value.key,redemption_action:action.value?.key,engagement_action:action.value?.key,privacy_action:action.value?.key,delivery_person_id:offer?.person_id,delivery_avatar_id:offer?.avatar_id};const embedded:ReferenceOption[]=[];const own=session.parties.filter(p=>p.membership.current_status==='ACTIVE');if(/party_id$/.test(input.field.key))embedded.push(...own.map(p=>({value:p.party.id,label:p.party.display_name,record:p.party as unknown as BusinessData})));if(input.field.key==='target_id'&&['PROFILE_CORRECTION','ACCOUNT_CLOSURE'].includes(String(draft.value.action))&&session.account)embedded.push({value:session.account.id,label:session.account.display_name+' · 本人账号',record:session.account as unknown as BusinessData});const known=[...chosenReferences.value,...rows.value,...details.value?[details.value]:[],...uploaded.value?[uploaded.value]:[]];for(const r of known){const d=rowData(r);if(/party_id$/.test(input.field.key)){const collect=(value:unknown,depth=0)=>{if(depth>8||!value||typeof value!=='object')return;if(Array.isArray(value)){value.forEach(v=>collect(v,depth+1));return}const o=value as BusinessData;for(const [key,v]of Object.entries(o)){if(/(?:^party_id|_party_id)$/.test(key)&&uuid(v))embedded.push({value:v,label:String(o.display_name||o.name||title(r))+' · '+(labels[key]||'本原记录关联主体'),record:r});else if(v&&typeof v==='object')collect(v,depth+1)}};collect(r)}if(input.field.key==='project_id'&&Array.isArray(r.projects))for(const p of r.projects as BusinessData[])if(uuid(p.id))embedded.push({value:p.id,label:'本原委托的实际制作项目',record:p});if(input.field.key==='candidate_id'&&Array.isArray(r.candidates))for(const [i,candidate]of (r.candidates as BusinessData[]).entries())if(uuid(candidate.id))embedded.push({value:candidate.id,label:'本期已审候选人 '+(i+1)+' · '+(championNames.names.value[String(candidate.person_id)]||'公开名称暂未提供'),record:candidate});if(input.field.key==='member_id'&&Array.isArray(r.members))for(const [i,member]of(r.members as BusinessData[]).entries())if(uuid(member.member_id))embedded.push({value:member.member_id,label:'本房间实际参与人 '+(i+1),record:member});const direct=r[input.field.key]??d[input.field.key];if(Array.isArray(direct))for(const value of direct)if(uuid(value))embedded.push({value,label:input.field.label+' · 原获准资料',record:r});if(uuid(direct))embedded.push({value:direct,label:fieldLabels.value[input.field.key]||input.field.label,record:r});if(input.field.key==='message_id'&&String(r.kind).includes('MESSAGE')&&uuid(recordId(r)))embedded.push({value:recordId(r),label:'本单消息 · '+String(d.body||d.kind||'已发送内容').slice(0,40),record:r});if((input.field.key==='record_id'||input.field.key==='execution_id'||input.field.key==='request_id'&&domain.value.key==='privacy')&&uuid(recordId(r)))embedded.push({value:recordId(r),label:title(r),record:r});if(uploaded.value===r&&/(?:file_id|evidence_asset_ids?|material_asset_ids|source_id|asset_id|photos|videos)$/.test(input.field.key)&&uuid(recordId(r)))embedded.push({value:recordId(r),label:'本次刚上传的私有材料',record:r})}const privacyResponseChoice=domain.value.key==='privacy'&&section.value.key==='operations'&&action.value?.key==='response'&&input.field.key==='evidence_asset_ids';const authorityOnly=privacyResponseChoice||domain.value.key==='redemption'&&(['delivery','finish'].includes(String(action.value?.key))&&input.field.key==='evidence_asset_id'||isExposureBinding.value&&input.field.key==='profile_id')||domain.value.key==='notices'&&input.field.key==='consent_id'||domain.value.key==='stock'&&['spec_id','rule_id','avatar_id','consent_id'].includes(input.field.key)||domain.value.key==='auditions'&&(['rule_id','avatar_id','public_consent_id'].includes(input.field.key)||isAuditionDelivery.value&&['photos','videos','consent_id'].includes(input.field.key));if(authorityOnly)embedded.length=0;const source=sourceFor(input.field.key,ctx,domain.value.key,session.selectedId),snapshot=session.capture();const sourceKey=source?.path||'';if(referenceSources.value[input.key]!==sourceKey){refOptions.value={...refOptions.value,[input.key]:[]};if(referenceSources.value[input.key]!==sourceKey)refCursor.value[input.key]='';referenceSources.value[input.key]=sourceKey}if(authorityOnly)embedded.length=0;if(embedded.length)refOptions.value={...refOptions.value,[input.key]:[...new Map(embedded.map(x=>[x.value,x])).values()]};if(!source){if(embedded.length){referenceNotice.value='已列出当前原记录中的实际关联资料。';return}referenceNotice.value='当前接口未提供此项可公开选择的引用，请从本人的原记录办理，或由运营核对原交接资料。';return}const previousFiles=privacyResponseChoice?selectedPrivacyFiles():[]
 if(authorityOnly){refOptions.value[input.key]=[];refCursor.value[input.key]='';if(privacyResponseChoice){const result=draft.value.result as BusinessData|undefined;if(result)result.evidence_asset_ids='';agreed.value=false;}if(domain.value.key==='redemption'&&input.field.key==='evidence_asset_id'){draft.value.evidence_asset_id='';agreed.value=false;assetId.value='';clearFile()}if(isExposureBinding.value&&input.field.key==='profile_id'){draft.value.profile_id='';agreed.value=false}}const ticket=++referenceRequest;refBusy.value=true;referenceNotice.value='';try{const r=await readReferences(source,{token:session.token,accountId:session.account?.id||'',partyId:session.selectedId},refCursor.value[input.key]);if(ticket!==referenceRequest||!session.current(snapshot,true)||referenceSources.value[input.key]!==sourceKey)return;const options=referenceOptions(r.items,input.field.key);if(privacyResponseChoice||['stock','auditions'].includes(domain.value.key)){let more=typeof r.data.next_cursor==='string'?r.data.next_cursor:'';const seen=new Set<string>();while(more){if(seen.has(more)||(source.delivery||source.privacyResponseFiles)&&seen.size>=100)throw new Error('分页无效，请重新读取');seen.add(more);const next=await readReferences(source,{token:session.token,accountId:session.account?.id||'',partyId:session.selectedId},more);if(ticket!==referenceRequest||!session.current(snapshot,true)||referenceSources.value[input.key]!==sourceKey)return;options.push(...referenceOptions(next.items,input.field.key));more=typeof next.data.next_cursor==='string'?next.data.next_cursor:''}r.data.next_cursor=null}
 if(privacyResponseChoice){
  const result=draft.value.result as BusinessData|undefined
  if(result)result.evidence_asset_ids=previousFiles.filter(id=>options.some(o=>o.value===id)).join('\n')
  for(const o of options)if(o.value===uploaded.value?.id)o.label='刚上传 · '+o.label
 }
 refOptions.value={...refOptions.value,[input.key]:[...new Map([...(refOptions.value[input.key]||[]),...options].map(x=>[x.value,x])).values()]};refCursor.value[input.key]=typeof r.data.next_cursor==='string'?r.data.next_cursor:'';referenceNotice.value=options.length?'已读取当前身份获准选择的实际资料。':'当前没有获准选择的记录。'}catch(e){if(ticket===referenceRequest&&session.current(snapshot,true)&&referenceSources.value[input.key]===sourceKey){
 if(privacyResponseChoice&&[401,403,404].includes(asApiError(e).status)){ui.failure(e);return}
 if(isAuditionDelivery.value&&['photos','videos','consent_id'].includes(input.field.key)){clearReferenceFields('delivery-delivery-',['photos','videos','consent_id']);const delivery=draft.value.delivery as BusinessData|undefined;if(delivery){delivery.photos='';delivery.videos='';delivery.consent_id=''}agreed.value=false;const code=asApiError(e).code;referenceNotice.value=['MCN_EMPLOYEE_SCOPE_REQUIRED','ARTIST_DELEGATION_REQUIRED'].includes(code)?'当前缺少本艺人试镜或材料管理授权，请机构负责人核对后重试。':'本预约材料读取失败，原选择已清空，请检查权限或网络后重新读取。'}else referenceNotice.value=asApiError(e).message
 }}finally{if(ticket===referenceRequest)refBusy.value=false}}
function selectedReference({field,record,key}:{field:Field;record:BusinessData;key?:string}){
 chosenReferences.value=[...chosenReferences.value.filter(item=>recordId(item)!==recordId(record)),record]
 if(isRoomCreation.value&&['request_id','producer_party_id','rule_id'].includes(field.key)){agreed.value=false;if(field.key==='request_id')void readCreationContext();return}
 const data=rowData(record),source={...data,...record}
 for(const [name,target]of Object.entries({quote_id:'quote_sha256',rule_id:'rule_sha256',offer_id:'offer_sha256',listing_id:'offer_sha256',booking_id:'booking_sha256',stock_id:'template_sha256',pool_id:'rules_sha256',agreement_id:'agreement_sha256'})){
  if(field.key===name){const value=source[target]||source.content_sha256;if(typeof value==='string')draft.value={...draft.value,[target]:value}}
 }
 if(field.key==='person_id'||field.key==='seller_person_id')clearReferenceFields(key?.slice(0,-field.key.length),['avatar_id','consent_id','public_consent_id','artist_consent_ids','look_version_id','voice_version_id','previous_version_id'])
 if(domain.value.key==='stock'&&field.key==='spec_id'){clearReferenceFields(undefined,['rule_id']);draft.value={...draft.value,rule_id:'',...(action.value?.key==='publish-sales'&&uuid(source.seller_party_id)?{seller_party_id:source.seller_party_id}:{})}}
 if(domain.value.key==='auditions'&&field.key==='person_id'){clearReferenceFields(undefined,['rule_id']);draft.value.rule_id=''}
 if(domain.value.key==='notices'&&field.key==='consent_id'){
  const sub=draft.value.submission as BusinessData|undefined
  if(sub&&sub.person_id===record.person_id){
   if(uuid(record.notice_id)&&sub.notice_id===record.notice_id){
    draft.value={...draft.value,rule_id:record.rule_id,submission:{...sub,avatar_id:record.avatar_id,target_party_id:record.target_party_id,consent_id:record.consent_id}}
    registerBoundReferences('submission-submission-',record,{avatar_id:'本次获准投稿的数字人',target_party_id:'本通告接收方（本次授权已核对）'})
    registerBoundReferences('submission-',record,{rule_id:'本通告生效投稿规则（来自本次授权）'},'notice:'+record.notice_id)
   }else if(!uuid(sub.notice_id)&&!uuid(record.notice_id)&&uuid(record.avatar_id)&&uuid(data.grantee_party_id)){
    draft.value={...draft.value,submission:{...sub,avatar_id:record.avatar_id,target_party_id:data.grantee_party_id,consent_id:recordId(record)}}
    registerBoundReferences('submission-submission-',{...record,target_party_id:data.grantee_party_id},{avatar_id:'本次已审合作投稿授权关联的数字人',target_party_id:'本次已审合作投稿授权的接收方'})
   }
  }
 }
 if(['listing_id','offer_id','pool_id','stock_id'].includes(field.key)){selected.value=record;bindReferences(record)}
}
function readPath(){if(isCocreationMaterials.value)return `/cocreation/rooms/${reference.value.record_id}/materials?limit=20${cursor.value?'&after='+encodeURIComponent(cursor.value):''}`;const s=section.value,values={...reference.value};if(uuid(route.params.recordId))return pathFor(s.detail||s.path,{...values,...Object.fromEntries(routeIds(s.detail||s.path).map(k=>[k,route.params.recordId])),record_id:route.params.recordId,request_id:route.params.recordId});let path=pathFor(s.path,values);const query=new URLSearchParams(s.fixedQuery);for(const f of s.query||[]){if(filters.value[f.key]===undefined||filters.value[f.key]===null||filters.value[f.key]==='')continue;const v=encode([{...f,optional:true}],filters.value)[f.key];if(v!==undefined)query.set(f.key,String(v))}if(cursor.value&&(!s.query||!s.query.some(f=>f.key==='cursor')))query.set('cursor',cursor.value);return path+(query.size?'?'+query:'')}
async function load(){if(!domains[String(route.meta.domain)])return null;const request=++listRequest;lastReadCity.value=String(filters.value.city||'');rememberList();const snapshot=session.capture(),scopePath=route.fullPath,current=()=>request===listRequest&&session.current(snapshot,true)&&route.fullPath===scopePath;agreed.value=false;selected.value=null;clearFile();try{if(isCocreationMaterials.value){
 ui.data.value=null;reference.value.project_id='';
 const projectId=String(reference.value.production_project_id||'');if(!uuid(projectId))return null;
 const options={token:session.token,accountId:session.account?.id||'',actingParty:session.selectedId};
 const project=(await readBusiness('/production/records/'+projectId,options)).data;if(!current())return null;
 const flow=(await readBusiness('/production/projects/'+projectId+'/fulfillment',options)).data;if(!current())return null;
 const context=cocreationProductionContext(project,flow,{projectId,roomId:uuid(route.params.recordId)?String(route.params.recordId):undefined,partyId:session.selectedId,accountId:session.account?.id||''});
 reference.value={...reference.value,...context};const materials=await ui.load(readPath(),'required');if(!current()||!materials)return null;
 const items=rowsOf(materials);if(items.some(m=>m.kind!=='MEMBER'||m.parent_id!==context.record_id||!uuid(m.id)))throw new ApiError({status:200,code:'UNEXPECTED_RESPONSE_SHAPE',message:'返回材料与本次原共创房间不一致，已停止显示。'});
 const record={...materials,id:context.record_id,kind:'PRODUCTION_MATERIALS',project_id:context.project_id,order_id:context.order_id,members:items.map(m=>({member_id:m.id,person_id:rowData(m).person_id}))};
 ui.data.value=record;selected.value=record;bindReferences(record);prefill();return record;
 }if(!uuid(route.params.recordId)&&section.value.query?.some(f=>!f.optional&&(filters.value[f.key]===undefined||filters.value[f.key]===null||filters.value[f.key]==='')))return null;if(routeIds(section.value.path).some(k=>!uuid(reference.value[k]))&&!uuid(route.params.recordId))return null;let r=await ui.load(readPath(),section.value.party);if(r){try{validateFourRead(domain.value.key,section.value.key,r,session.selectedId)}catch(e){ui.data.value=null;r=null;ui.error.value=asApiError(e)}}if(!current()||guardianScope.value&&document.hidden){if(r&&ui.data.value===r)ui.data.value=null;if(current()&&guardianScope.value)guardianResumePath=scopePath;return null}if(r&&domain.value.key==='conversations'&&section.value.key==='contacts'){
 const contacts=r,order=String(reference.value.order_id||'');const thread=await ui.load(`/gigs/orders/${order}/conversation/messages`,section.value.party);if(!current()||!thread)return null;
 if(thread.order_id!==order||versionOf(thread)===null){ui.clear();ui.error.value=new ApiError({status:200,code:'UNEXPECTED_RESPONSE_SHAPE',message:'无法确认本联系卡对应的当前会话版本，请刷新核对。'});return null}
 if(thread.status!=='OPEN'){ui.clear();ui.error.value=new ApiError({status:409,code:'COMMERCIAL_CONVERSATION_'+String(thread.status),message:'会话状态已变化，联系卡暂不可查看，请刷新当前记录。'});return null}
 r={...contacts,object_version:thread.object_version,status:thread.status};ui.data.value=r
 }if(domain.value.key==='daily-finance'&&section.value.key==='facts'){if(r&&typeof r.source_fingerprint==='string')filters.value.source_fingerprint=r.source_fingerprint;else if(!r&&ui.error.value?.code==='RECONCILIATION_SOURCES_CHANGED'){cursor.value='';previousCursors.value=[];filters.value.source_fingerprint='';ui.notice.value='平台事实变化，原分页已清空；请重新读取当前列表。'}}if(r&&(uuid(route.params.recordId)||domain.value.key==='consumer'&&section.value.key==='settings'||domain.value.key==='privacy'&&section.value.key==='preferences')){selected.value=r;bindReferences(r);prefill()}if(r&&isRoomCreation.value&&uuid(route.query.requestId)&&!creationVerifiedRequest.value)await readCreationStories();return r}catch(e){if(current()){if(isCocreationMaterials.value){selected.value=null;ui.data.value=null;reference.value.project_id='';}showFormError(e,'filter');}return null}}
async function choose(r:BusinessData){if(isCocreationMaterials.value)return;if(domain.value.key==='handover'&&ui.data.value&&uuid(r.order_id)){if(!allowDiscard('选择另一笔交接旧单'))return;selected.value=ui.data.value;bindReferences(ui.data.value);operationKey.value='ack';draft.value.order_id=r.order_id;cleanDraft();return}if(domain.value.key==='cocreation'&&section.value.key==='invitations'&&uuid(rowData(r).room_id)){await router.push(`/cocreation/rooms/${rowData(r).room_id}`);return}const id=recordId(r);if(section.value.detail&&uuid(id)){rememberList();await router.push(`/${domain.value.key}/${section.value.key}/${id}`);return}if(!allowDiscard('查看另一条记录'))return;operationKey.value='';rememberList();if(!uuid(id)){selected.value=r;prefill();return}if(section.value.key==='messages'&&String(r.kind).includes('MESSAGE'))return;if(section.value.detail){await router.push(`/${domain.value.key}/${section.value.key}/${id}`);return}selected.value=r;bindReferences(r);prefill()}
async function readReference(){if(!allowDiscard('读取另一条记录'))return;operationKey.value='';if(!uuid(reference.value.record_id)&&!uuid(reference.value.request_id))return;const id=String(reference.value.record_id||reference.value.request_id);if(section.value.detail){const r=await ui.load(pathFor(section.value.detail,{...reference.value,...Object.fromEntries(routeIds(section.value.detail).map(k=>[k,id])),record_id:id,request_id:id}),section.value.party);if(r){selected.value=r;bindReferences(r);prefill()}}}
function roomCreationCommand(command:{path:string;method:string}|null|undefined){return command?.path==='/cocreation/rooms'&&command.method==='POST'}
async function finishCreatedRoom(record:BusinessData){
 selected.value=record;agreed.value=false;cleanDraft();operationKey.value=''
 await router.push(`/cocreation/rooms/${record.id}`)
}
function failedRoomCreation(body:Record<string,unknown>,originalDraft?:Record<string,unknown>){
 const error=ui.error.value;if(!error||ui.pending.value)return
 // A changed configured producer is a selection failure, not a new identity.
 // The common privacy guard has cleared all old server references already.
 if(error.code==='CUSTOMIZATION_MERCHANT_FORBIDDEN'&&!isRoomCreation.value){
  const deadline=new Date(String(body.deadline)),restored=originalDraft||{...body,...Number.isFinite(deadline.getTime())?{deadline:new Date(deadline.getTime()-deadline.getTimezoneOffset()*60000).toISOString().slice(0,-1)}:{}}
  operationKey.value='room';draft.value={...initial(action.value?.fields||[]),...restored}
 }
 clearCreationChoices();creationProblem.value=creationIssue(error.code,body.request_id)
}
async function unsubscribeMarketing(){
 if(locked.value||!details.value||currentVersion.value===null||!allowDiscard('关闭营销通知'))return
 const p=details.value,body={personalization:p.personalization,marketing:false,rest_reminder_minutes:p.rest_reminder_minutes,...typeof p.push_enabled==='boolean'?{push_enabled:p.push_enabled}:{},...typeof p.night_reminder_enabled==='boolean'?{night_reminder_enabled:p.night_reminder_enabled}:{},...p.quiet_hours?{quiet_hours:p.quiet_hours}:{}}
 const r=await ui.execute({method:'PATCH',path:'/privacy/preferences',party:'none',body,version:currentVersion.value,label:'关闭营销通知'})
 if(r){selected.value=r;window.dispatchEvent(new Event('privacy-preferences-changed'));operationKey.value='';cleanDraft()}
}
function fillContractPrizes(){const config=draft.value.config as Record<string,unknown>;if(!config||locked.value)return;config.source_profile='CONTRACT_20261029';config.prizes=[['priority','INTERVIEW_PRIORITY',100],['open','INTERVIEW_OPEN',900],['free','PRODUCTION_FREE',5],['credit1000','PRODUCTION_CREDIT',20],['credit500','PRODUCTION_CREDIT',50],['credit200','PRODUCTION_CREDIT',150],['credit100','PRODUCTION_CREDIT',300],['credit50','PRODUCTION_CREDIT',800],['exposure','EXPOSURE',1800],['points','POINT_BACK',3000],['none','NONE',2875]].map(([key,kind,weight])=>({key,kind,weight,estimated_cost_minor:''}));config.cost_basis={source_ref:'',single_consumption_minor:'',ten_consumption_minor:''}}
async function submit(queue=false){
 if(!action.value||locked.value||!agreed.value||actionUnavailable.value||prerequisite.value||stockListing.value&&(!stockAdmission.ready.value||stockAdmission.busy.value))return
 fieldErrors.value={};errorField.value=''
 const a=action.value,creating=isRoomCreation.value,snapshot=session.capture()
 try{
  if(!exposureBindingReady.value)throw new ApiError({status:400,code:'EXPOSURE_PROFILE_REQUIRED',message:'请重新读取并选择本人的有效公开资料。'})
  if(isAuditionDelivery.value&&!auditionDeliveryReady.value)throw new ApiError({status:400,code:'AUDITION_DELIVERY_OPTIONS_REQUIRED',message:'请重新读取本预约材料和授权，并按原约定数量选择。'})
  if(isAuditionResolution.value&&!auditionEvidenceReady.value)throw new ApiError({status:400,code:'AUDITION_EVIDENCE_READ_REQUIRED',message:'请先读取并核对本次争议所选依据，再确认处理。'})
  if(a.key==='invitation'&&!invitationContext.value)throw new ApiError({status:400,code:'CLIENT_INVITATION_CONTEXT_REQUIRED',message:'请先读取并核对本次艺人的当前邀约资格。'})
  if(creating&&!creationReady.value){creationProblem.value=creationIssue('CLIENT_COCREATION_CONTEXT_REQUIRED',draft.value.request_id);return}
  if(privacyResponseReview.value&&a.key==='response-review'&&draft.value.decision==='APPROVED'&&!privacyEvidenceReady.value)throw new ApiError({status:400,code:'ACTUAL_PRIVACY_FILE_REQUIRED',message:'先逐份读取并核对本版实际答复文件，再确认通过。'})
  const targetKey=a.path.includes(':case_id')?'case_id':a.path.includes(':link_id')?'link_id':a.path.includes(':execution_id')?'execution_id':a.path.includes(':request_id')?'request_id':a.path.includes(':record_id')?'record_id':'order_id'
  if(a.match&&(!details.value||currentVersion.value===null||!['consumer','daily-finance'].includes(domain.value.key)&&routeIds(a.path).length>0&&currentId.value!==String(reference.value[targetKey])))throw new ApiError({status:400,code:'CURRENT_RECORD_REQUIRED',message:'请先读取本次办理的原记录，核对最新状态与版本。'})
  if(domain.value.key==='stock'&&a.key==='receipt'&&(!filePlayed.value||!notifyRead.value||fileSource.value!==currentId.value))throw new ApiError({status:400,code:'ACTUAL_VIEW_REQUIRED',message:'先实际打开本片、读取本次通知，再明确确认取得文件。'})
  const originalDraft=JSON.parse(JSON.stringify(draft.value)) as Record<string,unknown>,body=encode(actionFields.value,draft.value)
  if(domain.value.key==='notices'&&a.key==='submission'&&uuid((body.submission as BusinessData|undefined)?.notice_id)){const bound=await noticeSubmission.prepare();if(!bound){if(session.current(snapshot,true)&&action.value===a)agreed.value=false;return}if(!session.current(snapshot,true)||action.value!==a||draftFingerprint(originalDraft)!==draftFingerprint(draft.value))return;Object.assign(body,bound)}
  validateSixForm(domain.value.key,a.key,body,details.value)
  validateFourForm(domain.value.key,a.key,body,details.value)
  if(body.copyright_terms!==undefined&&!isCopyrightTerms(body.copyright_terms))throw new ApiError({status:400,code:'CLIENT_COPYRIGHT_INVALID',message:'请核对版权许可：个人范围不能包含商业或发行，地域须明确。'})
  if(stockListing.value){const fingerprint=draftFingerprint(draft.value);if(!await stockAdmission.load()||!session.current(snapshot,true)||fingerprint!==draftFingerprint(draft.value)||action.value!==a)return}
  if(creating&&Date.parse(String(body.deadline))<=Date.now())throw new BusinessFormError({key:'deadline',label:'报名截止时间',hint:'请选择未来时间。'},['deadline'])
  if(queue){if(!batchAction.value)throw new Error('此项不支持批量');organizationBatch.add(batchAction.value,body);ui.notice.value='已加入当前机构批量清单，尚未发送。前往机构经营看板核对整批后提交。';agreed.value=false;cleanDraft();return}
  const canReadOrigin=uuid(route.params.recordId)||routeIds(section.value.path).every(k=>uuid(reference.value[k]))
  const r=await ui.execute({path:pathFor(a.path,reference.value),body,party:a.party,method:a.method||'POST',version:a.match?currentVersion.value!:undefined,label:a.label,readPath:creating?'/cocreation/rooms':canReadOrigin?readPath():undefined,readParty:creating?'required':section.value.party},(record,command)=>{if(creating)validateCreatedRoom(record,command.body);validateNoticeSubmission(record,command,session.selectedId)})
  if(!session.current(snapshot,true))return
  if(r){
   if(creating){await finishCreatedRoom(r);return}
   selected.value=await afterWrite(r);agreed.value=false;cleanDraft();const id=recordId(r);if(selected.value&&uuid(id))bindReferences(selected.value);prefill()
  }else if(creating)failedRoomCreation(body,originalDraft)
  else if(ui.error.value?.status===412||domain.value.key==='consumer'&&/^CONSUMER_LIMIT_/.test(ui.error.value?.code||'')||ui.error.value?.code==='LOTTERY_NOTICE_PERIOD'){const problem=ui.error.value;const r=await ui.load(readPath(),section.value.party);if(r)selected.value=r;ui.error.value=problem}
 }catch(e){showFormError(e,a.key)}
}
async function afterWrite(r:BusinessData){
 if(isAuditionThread.value)return ui.load(readPath(),section.value.party)
 if(domain.value.key==='privacy'&&section.value.key==='preferences')window.dispatchEvent(new Event('privacy-preferences-changed'))
 if(domain.value.key==='consumer'){const latest=await ui.load('/wallet/consumer-controls','required');if(latest){try{validateFourRead('consumer','settings',latest,session.selectedId)}catch(e){ui.data.value=null;ui.error.value=asApiError(e);return null}}return latest}
 if(domain.value.key==='daily-finance')return await ui.load(`/finance/daily-reconciliations/${r.id}`,'none')
 return domain.value.key==='handover'?(await ui.load(readPath(),section.value.party)):r
}
async function recover(){if(privacyResponseReview.value&&(ui.pending.value?.body as BusinessData|undefined)?.decision==='APPROVED'&&ui.pending.value?.path.endsWith('/review')&&details.value?.current_status==='AWAITING_REVIEW'&&!privacyEvidenceReady.value){ui.notice.value='恢复通过审核前，请重新读取本版实际文件。';return}
 const original=ui.pending.value,creating=roomCreationCommand(original),snapshot=session.capture()
 const r=await ui.execute(undefined,(record,command)=>{if(creating)validateCreatedRoom(record,command.body);validateNoticeSubmission(record,command,session.selectedId)})
 if(!session.current(snapshot,true))return
 if(r){if(creating){await finishCreatedRoom(r);return}selected.value=await afterWrite(r);if(selected.value)bindReferences(selected.value);agreed.value=false;prefill();cleanDraft()}
 else if(creating)failedRoomCreation((original?.body||{}) as Record<string,unknown>)
}
async function checkPending(){try{const p=readPath();const r=await ui.check(p,section.value.party);if(r)selected.value=r}catch(e){ui.error.value=asApiError(e)}}
async function openGuardianPreview(f: FileAction) {
  clearFile()
  if (document.hidden || ui.busy.value || ui.pending.value) return
  const page = ui.data.value, listing = String(reference.value.listing_id || '')
  const rule = page?.rule_id
  if (!page || !guardianPreviewAllowed(page, listing, rule)) {
    ui.notice.value = '请先读取当前适龄目录并选择其中的方案。'
    return
  }
  const path = readPath(), scope = session.capture(), routePath = route.fullPath
  const intent = guardianFileTicket
  const current = () => !document.hidden && guardianContent.value &&
    session.current(scope,true) && routePath === route.fullPath &&
    intent === guardianFileTicket
  try {
    const result = await ui.file(pathFor(f.path, reference.value), f.party, 'video/mp4')
    if (!result) return
    if (!current()) {
      URL.revokeObjectURL(result.url)
      return
    }
    guardianPreview = {path,listing,rule}
    fileUrl.value = result.url
    fileType.value = 'video/mp4'
  } catch (e) {
    if (current()) clearGuardianRead(e)
  }
}
async function openFile(f:FileAction){if(guardianContent.value)return openGuardianPreview(f);try{if(isStockPurchase.value&&stockFileBlocked.value)return;clearFile();const stockRead=isStockPurchase.value,clickedPath=route.fullPath,id=currentId.value||reference.value.record_id,requestedAsset=assetId.value,evidenceSession=session.capture(),disputeSnapshot=JSON.stringify([id,currentVersion.value,auditionEvidence.value]);if(domain.value.key==='auditions'&&f.path.includes('/dispute-evidence/'))auditionEvidenceRead.value=auditionEvidenceRead.value.filter(value=>value!==requestedAsset);const r=await ui.file(pathFor(f.path,{...reference.value,record_id:id,request_id:id,case_id:reference.value.case_id||id,listing_id:reference.value.listing_id||id,asset_id:assetId.value,message_id:assetId.value}),f.party,f.type||'application/octet-stream');if(!r)return;
 if (stockRead && f.observe) {
  if (route.fullPath !== clickedPath || !session.current(evidenceSession,true) || currentId.value !== id) return
  const latest = await load()
  if (!latest || route.fullPath !== clickedPath || !session.current(evidenceSession,true) || currentId.value !== id || stockFileBlocked.value) return
  fileUrl.value = ui.objectUrl(r.blob)
  fileType.value = f.type || 'application/octet-stream'
  fileSource.value = String(id)
  return
 }
 if(domain.value.key==='redemption'&&f.path.includes('/evidence/')&&(!session.current(evidenceSession,true)||requestedAsset!==assetId.value||String(id)!==String(currentId.value||reference.value.record_id))){clearFile();return}fileSource.value=String(id);fileUrl.value=r.url;fileType.value=f.type==='private-evidence'?r.blob.type.split(';')[0]!:f.type||'application/octet-stream';if(fileType.value==='application/octet-stream'){const head=new Uint8Array(await r.blob.slice(0,32).arrayBuffer());if(new TextDecoder().decode(head.slice(4,8))==='ftyp')fileType.value='video/mp4';else if(head[0]===137&&head[1]===80)fileType.value='image/png';else if(head[0]===255&&head[1]===216)fileType.value='image/jpeg'}if(fileType.value==='text/plain'){fileText.value=await r.blob.text();filePlayed.value=true}if(f.path.includes('/dispute-evidence/')&&(!session.current(evidenceSession,true)||requestedAsset!==assetId.value||disputeSnapshot!==JSON.stringify([currentId.value||reference.value.record_id,currentVersion.value,auditionEvidence.value]))){clearFile();return}if(domain.value.key==='auditions'&&f.path.includes('/dispute-evidence/')&&auditionEvidence.value.includes(requestedAsset)){auditionEvidenceRead.value=[...new Set([...auditionEvidenceRead.value,requestedAsset])]}}catch(e){ui.error.value=asApiError(e)}}
async function readNotification(){const n=details.value&&rowData(details.value).notification_event_id;if(typeof n!=='number'||!Number.isSafeInteger(n)||n<1||!filePlayed.value)return;const r=await ui.execute({path:`/operations/notifications/${n}/read`,body:{},method:'POST',party:'required',label:'读取本次交付通知',readPath:readPath(),readParty:section.value.party});if(r){const fresh=await ui.load(readPath(),section.value.party,true);if(fresh){selected.value=fresh;notifyRead.value=true}}}
function focusPrivacyFile(){
 const group=document.getElementById(privacyFileKey+'-field')
 const row=Array.from(group?.querySelectorAll('label')||[]).find(n=>n.textContent?.includes('刚上传'))
 row?.querySelector('input')?.focus()
 row?.scrollIntoView({block:'center'})
}
async function upload(){if(!uploadFile.value||locked.value)return;if(['guardians','privacy'].includes(domain.value.key)&&session.selected?.party.kind!=='PERSON'){ui.error.value=new ApiError({status:400,code:'PERSONAL_EVIDENCE_REQUIRED',message:'请先选择本人个人身份上传核验材料；业务操作仍按账号授权。'});return}const stockVideo=domain.value.key==='stock'&&uploadPurpose.value==='STOCK_VIDEO',productionFile=uploadPurpose.value==='PRODUCTION_FILE'&&domain.value.key==='cocreation'&&uuid(reference.value.project_id);if(uploadPurpose.value==='PRODUCTION_FILE'&&!productionFile)return;if(stockVideo&&(uploadFile.value.type!=='video/mp4'||uploadFile.value.size>50*1024*1024)){ui.error.value=new ApiError({status:400,code:'INVALID_STOCK_FILE',message:'现货视频须为MP4，且不超过50MiB。'});return}if(productionFile&&(uploadFile.value.type!=='video/mp4'||uploadFile.value.size>50*1024*1024)){ui.error.value=new ApiError({status:400,code:'INVALID_SNIPPET_FILE',message:'本人片段须为MP4，且不超过50MiB。'});return}if(!stockVideo&&!productionFile&&uploadFile.value.size>8*1024*1024){ui.error.value=new ApiError({status:400,code:'ASSET_TOO_LARGE',message:'私有依据当前上限为8MiB。'});return}const type=uploadFile.value.type||'application/octet-stream';const r=await ui.execute({path:productionFile?`/production/projects/${reference.value.project_id}/files?${new URLSearchParams({media_type:type})}`:stockVideo?'/stock/files':`/supply/assets?${new URLSearchParams({purpose:uploadPurpose.value,media_type:type})}`,rawBody:uploadFile.value,method:'POST',party:'required',label:'上传私有材料'});if(!r)return
 uploaded.value=r
 if(domain.value.key==='privacy'&&section.value.key==='operations'&&action.value?.key==='response'&&r.purpose==='REVIEW_EVIDENCE'&&r.current_status==='READY'){
  const field=action.value.fields.find(f=>f.key==='result')?.fields?.find(f=>f.key==='evidence_asset_ids')
  if(field)await loadChoices({field,key:privacyFileKey,context:{}})
 }
}
function allowDiscard(destination:string){
 if(collectionLocked.value){ui.notice.value='当前页面有操作结果待核对，请先恢复原操作。';return false}
 if(ui.pending.value){ui.notice.value='原请求正在办理或结果待核对，请先在本页完成核对。';return false}
 if((dirty.value||privacyCopyDirty.value)&&typeof window!=='undefined'&&!window.confirm(`当前“${action.value?.label||'办理事项'}”有未提交内容。${destination}可能改变当前办理内容，是否继续？`))return false
 return true
}
function chooseAction(key:string){const operation=actions.value.find(o=>o.key===key);if(!operation||availability(operation).blocked||key===operationKey.value||!allowDiscard('切换办理事项'))return;operationKey.value=key}
async function refresh(){if(!allowDiscard('刷新记录'))return;if(domain.value.key==='daily-finance'&&section.value.key==='facts'){cursor.value='';previousCursors.value=[];filters.value.source_fingerprint=''}await load()}
async function applyFilters(){if(!allowDiscard('重新筛选列表'))return;try{if(domain.value.key==='daily-finance'&&section.value.key==='facts')filters.value.source_fingerprint='';encode(section.value.query||[],filters.value);cursor.value='';previousCursors.value=[];operationKey.value='';await load()}catch(e){showFormError(e,'filter')}}
async function page(direction:'next'|'previous'){
 if(!allowDiscard('切换列表页'))return
 if(cityField.value&&lastReadCity.value!==String(filters.value.city||'')){await applyFilters();return}
 const old=cursor.value,history=[...previousCursors.value]
 if(direction==='next'){const next=ui.data.value?.next_cursor;if(typeof next!=='string'||!next||next===cursor.value)return;previousCursors.value.push(cursor.value);cursor.value=next}
 else{if(!previousCursors.value.length)return;cursor.value=previousCursors.value.pop()!}
 operationKey.value='';const request=listRequest+1,result=await load();if(request!==listRequest)return;if(!result&&ui.error.value?.code!=='RECONCILIATION_SOURCES_CHANGED'){cursor.value=old;previousCursors.value=history}rememberList()
}
async function changeParty(event:Event){const input=event.target as HTMLSelectElement;if(!allowDiscard('切换办理身份')){input.value=session.selectedId;return}clearBusinessLists();session.selectParty(input.value)}
async function logout(){if(!allowDiscard('退出登录'))return;clearBusinessLists();await session.logout();await router.push('/login')}
async function focusError(){await nextTick();if(typeof document==='undefined')return;const node=document.getElementById(errorField.value)||document.getElementById(errorField.value+'-field');node?.scrollIntoView({block:'center',behavior:'smooth'});node?.focus()}
function showFormError(error:unknown,prefix:string){ui.error.value=asApiError(error);if(error instanceof BusinessFormError){errorField.value=[prefix,...error.fieldPath].join('-');fieldErrors.value={[errorField.value]:error.message};void focusError()}}
function leave(){if(!allowDiscard('离开本页'))return false;rememberList();return true}onBeforeRouteLeave(leave);onBeforeRouteUpdate(leave)
function unload(e:BeforeUnloadEvent){if(ui.pending.value||dirty.value||privacyCopyDirty.value){e.preventDefault();e.returnValue=''}}
let guardianTimer: number
onMounted(async()=>{document.addEventListener('visibilitychange',guardianVisibility);guardianTimer=window.setInterval(()=>void recheckGuardian(),15000);championNames.activate();window.addEventListener('beforeunload',unload);timer.value=window.setInterval(()=>now.value=Date.now(),1000);try{await Promise.all([session.loadAccount(),session.loadParties()])}catch(e){ui.error.value=asApiError(e)}finally{loading.value=false;if(domains[String(route.meta.domain)]){reset();routeAction();await load()}}})
onUnmounted(()=>{document.removeEventListener('visibilitychange',guardianVisibility);window.clearInterval(guardianTimer);window.removeEventListener('beforeunload',unload);window.clearInterval(timer.value)})
</script>
<template><div class="supply-workspace editorial-workspace business-workspace" :data-gallery="`WEB-V5-${domain.key}`"><header class="supply-header"><RouterLink to="/workspace" class="supply-brand">晶晶日上</RouterLink><span>先锋电影刊物 · {{domain.title}}</span><div class="account-actions"><span class="account-name">{{session.account?.display_name||'当前账号'}}</span><button :disabled="collectionLocked" @click="logout">退出</button></div></header><div class="supply-layout"><aside class="supply-sidebar"><WorkspaceNav/><div class="supply-identity"><label for="business-party">当前办理身份</label><select id="business-party" :value="session.selectedId" :disabled="locked" @change="changeParty"><option v-for="p in session.parties" :key="p.party.id" :value="p.party.id">{{p.party.display_name}}</option></select><p v-if="section.party==='none'">本栏按当前账号权限读取；独立审核以岗位与回避关系核对。</p><button v-if="session.nextCursor" class="outline" :disabled="locked" @click="session.loadMoreParties">更多办理身份</button></div></aside><main class="supply-main"><div class="supply-heading"><div><p class="eyebrow">{{domain.journal}}</p><h1>{{domain.title}}</h1><p>{{domain.intro}}</p></div><button v-if="!closedChat" class="outline" :disabled="locked" @click="refresh">刷新当前记录</button></div><nav class="loaded-tabs" aria-label="本业务办理事项"><RouterLink v-for="s in domain.sections" :key="s.key" :to="`/${domain.key}/${s.key}`" :class="{active:section.key===s.key}">{{s.label}}</RouterLink></nav>
<DirectoryCityControl v-if="cityField" :city="directoryCity" :disabled="locked" @change="changeDefaultCity"/><p v-if="cityField" class="business-muted" role="status">{{localCity?'当前城市仅用于本页，默认城市变化不会覆盖。':'本页城市跟随目录默认城市，手动修改将仅用于本页。'}} <button v-if="localCity||appliedDefaultCity!==directoryCity" class="outline" :disabled="locked" @click="useDefaultCity">使用默认城市{{directoryCity?'：'+directoryCity:'（全部）'}}</button></p>
<RouterLink v-if="domain.key==='redemption'&&details?.kind==='GRANT'&&uuid(rowData(details).checkout_hold_id)" :to="`/redemption/holds/${rowData(details).checkout_hold_id}`" class="supply-inline-link">读取本券原占用的当前状态与版本</RouterLink>
<ApiErrorAlert :error="ui.error.value"/>
<RouterLink v-if="closedChat" to="/notices/cases">返回合作工单列表</RouterLink>
<p v-if="closedCase" class="supply-warning">合作工单已关闭，沟通已结束。原办理记录保留供核对。</p><p v-if="guardianCatalogueDenial" class="supply-warning" role="status">{{guardianCatalogueDenial}} <RouterLink to="/guardians/records">查看监护管理</RouterLink></p><button v-if="errorField" type="button" class="outline" @click="focusError">定位需要修改的字段</button><p v-if="referenceNotice" class="supply-notice" role="status">{{referenceNotice}}</p><p v-if="ui.notice.value" class="supply-notice" role="status">{{ui.notice.value}}</p><section v-if="ui.pending.value" class="supply-warning"><h2>原请求结果待核对</h2><p>{{ui.pending.value.label}}：保留原内容和原版本，先核对同一记录。</p><button :disabled="ui.busy.value" class="outline" @click="checkPending">核对原记录</button><button :disabled="ui.busy.value||!ui.pending.value.checked" class="primary" @click="recover">恢复同一次请求</button></section><label v-if="ui.conflict.value" class="supply-warning trade-check"><input v-model="ui.confirmed.value" type="checkbox">已刷新并核对最新记录，保留输入重新确认本次办理。</label>
<button v-if="domain.key==='privacy'&&section.key==='preferences'&&details?.marketing===true" class="outline" :disabled="locked" @click="unsubscribeMarketing">关闭营销通知</button><p v-if="domain.key==='privacy'&&section.key==='preferences'">外部推送供应商尚未连接；设置不代表手机已收到通知。必要站内消息仍可查看。</p><RestUsage v-if="domain.key==='privacy'&&section.key==='preferences'" summary/><p v-if="domain.note" class="business-intro">{{domain.note}}</p><p v-if="section.note" class="supply-warning">{{section.note}}</p><section v-if="!closedChat&&((!route.params.recordId&&section.query?.length)||referenceFields.length)" class="supply-card business-lookup"><h2>{{section.label}}</h2><form class="business-form" @submit.prevent="applyFilters"><BusinessFields v-if="section.query?.length&&!route.params.recordId" v-model="filters" :fields="section.query" :disabled="locked" prefix="filter" :errors="fieldErrors"/><BusinessFields v-if="referenceFields.length" v-model="reference" :fields="referenceFields" :disabled="locked" prefix="reference" :references="refOptions" :reference-busy="refBusy" @read-reference="loadChoices" @reference-selected="selectedReference"/><div class="supply-actions"><button class="outline" :disabled="locked" type="submit">读取当前列表</button><button v-if="section.detail&&!route.params.recordId" class="outline" :disabled="locked" type="button" @click="readReference">读取原记录</button></div></form></section>
<p v-if="loading||ui.busy.value" class="supply-empty" role="status">正在读取或核对当前获准内容……</p><section v-if="rows.length" class="supply-card"><div class="section-heading"><h2>{{section.label}}</h2><span class="business-muted">本页 {{rows.length}} 项</span></div><div class="business-records"><article v-for="(r,i) in rows" :key="recordId(r)||i"><div><p class="eyebrow">{{String(i+1).padStart(2,'0')}}</p><h3>{{title(r)}}</h3><StockPublicMedia v-if="domain.key==='stock'&&section.key==='catalog'" :record="r" :name="title(r)" :scope="route.fullPath" compact/><p v-if="typeof rowData(r).body==='string'" class="long-text">{{rowData(r).body}}</p><p v-if="r.effective_status||r.current_status||r.order_status||rowData(r).status"><span v-if="domain.key==='notices'&&r.kind==='CASE'&&r.current_status==='CLOSED'">合作工单已关闭</span><StateValue v-else :code="String((domain.key==='handover'?r.status:null)||r.effective_status||r.current_status||r.order_status||rowData(r).status||'')" :label="domain.key==='redemption'&&drawState(r)?drawState(r)!:domain.key==='handover'?(sixStates[String(r.status)]||display(r.status)):display(r.effective_status||r.current_status||r.order_status||rowData(r).status||'')"/></p><p class="identifier">{{recordId(r)}}</p></div><button v-if="!isCocreationMaterials&&!String(r.kind).includes('MESSAGE')" class="outline" :disabled="locked" @click="choose(r)">查看与办理</button></article></div></section><p v-else-if="hasList&&!ui.busy.value" class="supply-empty">当前没有获准展示的记录。</p>
<nav v-if="hasList&&(previousCursors.length||ui.data.value?.next_cursor)" class="business-pagination" aria-label="业务列表分页"><button class="outline" :disabled="locked||!previousCursors.length" @click="page('previous')">上一页</button><span>第 {{previousCursors.length+1}} 页</span><button class="outline" :disabled="locked||!ui.data.value?.next_cursor" @click="page('next')">下一页</button></nav><RouterLink v-if="route.params.recordId" :to="`/${domain.key}/${section.key}`" class="button-link outline">返回{{section.label}}列表</RouterLink>
<section v-if="details" class="supply-card business-current"><div class="section-heading"><h2>{{title(details)}}</h2><span v-if="currentVersion!==null" class="supply-badge">已读取版本 {{currentVersion}}</span></div><p v-if="details.effective_status||details.current_status||details.order_status||rowData(details).status" class="supply-badge"><span v-if="closedCase">合作工单已关闭</span><StateValue v-else :code="String(details.effective_status||details.current_status||details.order_status||rowData(details).status||'')" :label="domain.key==='redemption'&&drawState(details)?drawState(details)!:domain.key==='engagement'&&section.key==='competitions'&&championState(details)?championState(details)!:display(details.effective_status||details.current_status||details.order_status||rowData(details).status||'')"/></p><StockPublicMedia v-if="domain.key==='stock'&&section.key==='catalog'" :record="details" :name="title(details)" :scope="route.fullPath"/><FourPageFacts :record="details" :domain="domain.key" :section="section.key"/><ContractSixFacts v-if="details" :record="details" :domain="domain.key" :section="section.key"/><BusinessOverview :record="details" :domain="domain.key" :candidate-names="championNames.names.value"/><CollectionActions v-if="section.key==='catalog'&&['stock','notices'].includes(domain.key)&&currentId" :key="domain.key+currentId" :kind="domain.key==='stock'?'STOCK':'NOTICE'" :target-id="currentId" @lock="collectionLocked=$event"/><p v-if="domain.key==='stock'&&details.current_status==='REJECTED'" class="supply-warning">本版本已退回，请在下方原约定中核对两项审核的具体原因。可从下方“修改材料并重新提交”补正后重提；新版本仍须独立审核，原版本结论保留。</p><details class="business-source"><summary>核对原约定、权利与办理记录</summary><BusinessDetails :value="domain.key==='infringement'?infringementDetails(details):details" :field-labels="fieldLabels" :status-label="domain.key==='redemption'?drawState(details)??undefined:domain.key==='engagement'&&section.key==='competitions'?championState(details)??undefined:undefined"/></details><div class="supply-actions"><RouterLink v-if="uuid(details.order_id)||details.kind==='ORDER'&&uuid(details.id)" :to="`/trade/orders/${details.order_id||details.id}`" class="button-link outline">原订单与合同</RouterLink><RouterLink v-if="domain.key==='notices'&&section.key==='cases'&&details.kind==='CASE'&&!closedCase&&details.chat_enabled===true&&uuid(details.id)" :to="`/conversations/messages/${details.id}`" class="button-link outline">进入合作工单会话</RouterLink><RouterLink v-if="domain.key==='participation'&&uuid(reference.project_id)" :to="`/projects/projects/${reference.project_id}`" class="button-link outline">原出品项目与发行</RouterLink><RouterLink v-if="domain.key==='participation'" to="/finance/agreements" class="button-link outline">收入对账与到账</RouterLink><RouterLink v-if="uuid(rowData(details).quote_id)" :to="`/trade/quotes/${rowData(details).quote_id}`" class="button-link outline">读取正式报价</RouterLink></div></section>
<RankingExplanation v-if="domain.key==='engagement'&&section.key==='rankings'&&details&&uuid(details.snapshot_id||details.id)" :id="String(details.snapshot_id||details.id)"/>
<NoticeRevisionHistory v-if="domain.key==='notices'&&section.key==='reviews'&&details?.kind==='NOTICE'&&details.parent_id==null" :notice="details" :disabled="locked"/>
<OrganizationBatchPanel v-if="domain.key==='engagement'&&section.key==='dashboard'" @lock="collectionLocked=$event"/>
<PrivacyEvidenceReview v-if="privacyResponseReview&&details&&details.current_status==='AWAITING_REVIEW'" :request="details" :disabled="ui.busy.value" @ready="privacyEvidenceReady=$event"/>
<PrivacyCopyPanel v-if="domain.key==='privacy'&&section.key==='operations'&&details&&uuid(details.id)&&['QUERY','COPY'].includes(String((details.request as BusinessData)?.type))" :request="details" :disabled="locked" @prepared="preparedPrivacyCopy" @dirty="privacyCopyDirty=$event" @invalidated="uploadFile=null;uploaded=null"/>
<CocreationInvites v-if="domain.key==='cocreation'&&section.key==='invitations'&&!route.params.recordId" mode="claim"/><CocreationInvites v-if="domain.key==='cocreation'&&section.key==='rooms'&&details&&uuid(details.id)" mode="host" :room="String(details.id)" :version="currentVersion||undefined" :allowed="Array.isArray(details.allowed_actions)&&details.allowed_actions.includes('INVITE')"/>
<section v-if="stockFileBlocked" class="supply-card"><h2>正式影片</h2><p role="status">{{stockFileBlocked}}</p></section>
<section v-else-if="section.files?.length&&(details||domain.key==='conversations'&&rows.length)" class="supply-card"><h2>获准查看的文件</h2><label v-if="section.files.some(f=>/:asset_id|:message_id/.test(f.path))" for="business-asset">本记录列明的私有材料<select id="business-asset" v-model="assetId" :disabled="locked"><option value="">请选择本次实际材料</option><option v-for="id in attachmentIds" :key="id" :value="id">本次材料 · {{id.slice(0,8)}}</option></select></label><div class="supply-actions"><button v-for="f in section.files" :key="f.path" class="outline" :disabled="locked" @click="openFile(f)">{{f.label}}</button></div><video v-if="fileUrl&&fileType==='video/mp4'" :src="fileUrl" controls playsinline preload="metadata" :controlslist="guardianContent ? 'nodownload' : undefined" :disablepictureinpicture="guardianContent" @playing="filePlayed=true" @error="filePlayed=false;ui.notice.value='文件未能播放，尚未完成查看。'"/><img v-else-if="fileUrl&&fileType.startsWith('image/')" :src="fileUrl" alt="本次获准查看的实际私有材料" class="business-private-image" @load="filePlayed=true" @error="filePlayed=false"/><audio v-else-if="fileUrl&&fileType.startsWith('audio/')" :src="fileUrl" controls @playing="filePlayed=true" @error="filePlayed=false"/><p v-else-if="fileText" class="business-private-text">{{fileText}}</p><a v-else-if="fileUrl" :href="fileUrl" download="获准的私有材料" class="button-link outline">保存已取得的私有文件</a><button v-if="domain.key==='stock'&&section.key==='purchases'" :disabled="locked||!filePlayed" class="outline" @click="readNotification">读取本次交付通知</button><p v-if="fileUrl" class="business-muted">文件仅在本次获准会话中保留，切换身份或离开后清除。</p></section>
<details v-if="auditionMaterialPerson" class="supply-card">
  <summary>上传本次试镜取样视频</summary>
  <Phase3Transfer :key="currentId" :target="auditionMaterialPerson" purpose="AUDITION_VIDEO" :disabled="locked" @completed="referenceNotice='完整性已核实。请在原取样表单重新读取可选视频，按本次授权核对后选择。'"/>
</details>
<AuditionDistanceOffer v-if="distanceOffer" :key="currentId" :id="currentId" :eligible="distanceOffer.eligible" :has-slot="distanceOffer.hasSlot" :disabled="locked"/>
<section v-if="!closedChat&&!closedCase&&(actions.length||action)" class="supply-card"><h2>办理下一步</h2>
<p v-if="auditionThreadStatus==='ARCHIVED'" role="status">会话已归档，可回看和标记已读。</p>
<p v-else-if="auditionThreadStatus==='FROZEN'" role="status">会话已冻结，暂不可发送消息。</p><div class="business-actions"><div v-for="a in actions" :key="a.key" class="business-action-option"><button :class="operationKey===a.key?'primary selected':'outline'" :aria-pressed="operationKey===a.key" :disabled="locked||availability(a).blocked" @click="chooseAction(a.key)">{{a.label}}</button><small v-if="availability(a).blocked">{{availability(a).reason}}</small></div></div><form v-if="action&&(action.key!=='message'||auditionCanSend)" class="business-form" @submit.prevent="submit()"><h3>{{action.label}}</h3><section v-if="prerequisite" class="business-availability"><h4>{{prerequisite.title}}</h4><p>{{prerequisite.message}}</p><ol><li v-for="step in prerequisite.steps" :key="step">{{step}}</li></ol><div class="supply-actions"><RouterLink v-for="link in prerequisite.links" :key="link.to" :to="link.to" class="button-link outline">{{link.label}}</RouterLink></div></section><p class="business-availability">{{availability(action).reason}}</p><p v-if="dirty" class="business-draft-notice" role="status">有未提交内容。切换事项或离页前会再次确认；草稿仅保留在当前页面。</p><p v-if="actionUnavailable" class="supply-warning" role="status">当前记录状态或权限已变化，暂不能提交此项。输入仍保留，请核对原记录。</p><p v-if="action.party==='none'" class="supply-warning">此操作以独立岗位身份提交，服务器核对实际权限及回避关系。</p><p v-if="action.note">{{action.note}}</p><p v-if="domain.key==='notices'&&action.key==='submission'" class="business-muted">面向通告投递时，选择通告和具体人物，再读取本通告匹配授权。本人主动投递可不关联通告，从本人已审合作投稿授权带入接收方与数字人；机构受托人物仍须核对逐人办理范围。</p><section v-if="domain.key==='notices'&&action.key==='invitation'" class="business-availability"><p>选择当前公开艺人与规则后，核对本次邀约资格。合作意向须经独立审核，感兴趣后再进入客服与正式报价。</p><button type="button" class="outline" :disabled="locked||refBusy" @click="readInvitationContext">{{refBusy?'正在核对邀约资格…':'读取本次邀约资格'}}</button><p v-if="invitationContext">已核对：{{invitationContext.display_name}}。继续填写合作用途与内容。</p></section><section v-if="isRoomCreation" class="business-availability" data-testid="cocreation-creation-context"><h4>从本人已提交的故事发起</h4><p>使用本人个人身份选择已提交或受理中的故事，再核对本故事当前承制方与生效参加规则。有补件、报价、订单、人工样片或已有房间时，请沿原事项办理。</p><div class="supply-actions"><RouterLink to="/operations/customization/mine" class="button-link outline">继续本人的私人故事</RouterLink><button type="button" class="outline" :disabled="locked||refBusy||!uuid(draft.request_id)" @click="readCreationContext">{{refBusy?'正在核对建房选项…':'重新读取本故事承制方与规则'}}</button></div><p v-if="uuid(creationVerifiedRequest)&&creationVerifiedRequest===draft.request_id&&!creationProblem" role="status">建房目录已核对。请选择其中的承制方与参加规则，填写名称、用途、地区和未来截止时间。</p><div v-if="creationProblem" class="supply-warning" role="status"><p>{{creationProblem.message}}</p><div class="supply-actions"><RouterLink v-for="link in creationProblem.links" :key="link.to" :to="link.to" class="button-link outline">{{link.label}}</RouterLink></div></div></section><StockEligibility v-if="stockListing" :people="stockPeopleLabels" :entries="stockAdmission.entries.value" :errors="stockAdmission.errors.value" :busy="stockAdmission.busy.value" :ready="stockAdmission.ready.value" :disabled="locked" @read="stockAdmission.load"/><button v-if="domain.key==='redemption'&&action?.key==='pool'" type="button" class="outline" :disabled="locked" @click="fillContractPrizes">填入合同候选奖项（仍须逐项填写真实成本）</button><section v-if="isAuditionDelivery" class="business-muted"><p>请分别读取本预约可用照片、视频和本买方的取样授权，按原约定数量选择；取样不授予后续出演或商用权。材料须先由本人上传并关联到艺人，通用上传不会自动关联。</p><RouterLink class="button-link outline" to="/artists">前往艺人素材管理</RouterLink></section><p v-if="isAuditionResolution" class="business-muted">请在上方“获准查看的文件”逐一读取并核对本次争议的实际依据，再选择和确认处理。裁定依据限复核或本人同意材料；其他类型请发起方补交复核依据。</p><section v-if="domain.key==='notices'&&action.key==='submission'&&uuid((draft.submission as BusinessData|undefined)?.notice_id)" class="business-availability"><h4>核对本通告当前正文与规则</h4><button type="button" class="outline" :disabled="locked||refBusy" @click="noticeSubmission.read">读取当前正文与生效规则</button><p v-if="noticeSubmission.error.value" class="supply-warning">{{noticeSubmission.error.value}}</p><template v-if="noticeSubmission.notice.value&&noticeSubmission.rule.value"><p>通告版本 {{noticeSubmission.notice.value.object_version}} · 正文校验 {{noticeSubmission.notice.value.notice_sha256}}</p><BusinessDetails :value="noticeSubmission.notice.value.notice as BusinessData"/><p>生效规则校验 {{noticeSubmission.rule.value.content_sha256}}</p><BusinessDetails :value="noticeSubmission.rule.value.rule as BusinessData"/><label class="trade-check"><input v-model="noticeSubmission.confirmed.value" type="checkbox" :disabled="locked||refBusy">已阅读本版完整通告及生效规则，按此版本提交当前人物意向。</label></template><p>提交前重新核对本版。原请求待核时仍恢复原内容，不自动改为新版；过期或授权变化可能阻止恢复，不能据此认定从未提交。</p></section><BusinessFields v-model="draft" :fields="actionFields" :disabled="locked" :prefix="action.key" :errors="fieldErrors" :references="refOptions" :reference-busy="refBusy" @read-reference="loadChoices" @reference-selected="selectedReference"/><section v-if="isRoomCreation&&selectedCreationRule" class="business-availability" data-testid="cocreation-selected-rule"><h4>本次参加约定</h4><BusinessDetails :value="selectedCreationRule.rule as BusinessData" :field-labels="fieldLabels"/><p>建房后逐位邀请，每位参与人仍须独立确认人物、授权与本次材料；创建房间不代替参加或付款确认。</p></section><button v-if="batchAction&&organizationBatch.available" type="button" class="outline" :disabled="locked||!agreed||actionUnavailable||organizationBatch.frozen" @click="submit(true)">加入机构批量清单（暂不提交）</button><RouterLink v-if="batchAction&&organizationBatch.available" to="/engagement/dashboard" class="button-link outline">核对机构批量清单</RouterLink><label class="trade-check"><input v-model="agreed" type="checkbox" :disabled="locked">已阅读当前记录与本次约定，明确提交上述办理事项。</label><button type="submit" class="primary" :disabled="locked||!agreed||actionUnavailable||!!prerequisite||domain.key==='notices'&&action.key==='submission'&&uuid((draft.submission as BusinessData|undefined)?.notice_id)&&!noticeSubmission.ready.value||stockListing&&!stockAdmission.ready.value||isRoomCreation&&!creationReady||isAuditionDelivery&&!auditionDeliveryReady||isExposureBinding&&!exposureBindingReady||isAuditionResolution&&!auditionEvidenceReady||action.key==='invitation'&&!invitationContext||privacyResponseReview&&action.key==='response-review'&&draft.decision==='APPROVED'&&!privacyEvidenceReady||action.match&&currentVersion===null" :data-testid="`business-${action.key}`">{{action.label}}</button></form></section>
<details v-if="materialPreparation&&!closedChat&&!closedCase" class="supply-card business-upload"><summary>准备本次私有材料</summary><p>上传成功后，可在本次表单选择刚上传的实际材料。权利文件、取样及其他用途须与原授权一致。</p><label for="business-purpose">材料用途</label><select id="business-purpose" v-model="uploadPurpose" :disabled="locked||domain.key==='auditions'&&action?.key==='dispute-evidence'"><option value="RIGHTS_EVIDENCE">权利依据</option><option value="REVIEW_EVIDENCE">复核依据</option><option value="CONSENT_EVIDENCE">本人同意依据</option><option value="AVATAR_MATERIAL">本人数字人原始素材</option><option value="WORK_CONTENT">作品内容</option><option v-if="domain.key==='cocreation'&&uuid(reference.project_id)" value="PRODUCTION_FILE">本原制作项目的本人片段MP4（50MiB内）</option><option v-if="domain.key==='stock'" value="STOCK_VIDEO">现货预览或正式MP4（50MiB内）</option></select><label for="business-upload-file">选择本地文件</label><input id="business-upload-file" type="file" :disabled="locked" @change="uploadFile=($event.target as HTMLInputElement).files?.[0]||null"><button class="outline" :disabled="locked||!uploadFile" @click="upload">上传私有材料</button><BusinessDetails v-if="uploaded" :value="uploaded"/><p v-if="domain.key==='privacy'&&section.key==='operations'&&uploaded?.purpose==='REVIEW_EVIDENCE'&&uploaded?.current_status==='READY'" role="status">上传成功。<template v-if="action?.key!=='response'">请选择「登记逐项答复待独审」，读取可选已脱敏实际答复文件。</template>
 <template v-else-if="refBusy">正在核对本案候选文件。</template>
 <template v-else-if="latestPrivacyFile">
  {{selectedPrivacyFiles().includes(latestPrivacyFile.value)?'已选为本案附件，尚未提交。':'请在答复表单勾选「刚上传」的文件。'}}
  <button type="button" class="outline" @click="focusPrivacyFile">定位答复附件</button>
 </template>
 <template v-else>暂未确认文件可用，请重新读取可选已脱敏实际答复文件。</template>
 提交后仍须独立审核，实际交付以申请记录为准。</p></details>
</main></div></div></template>
