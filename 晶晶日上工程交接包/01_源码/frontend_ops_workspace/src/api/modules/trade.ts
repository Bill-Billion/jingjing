import { isCopyrightTerms, isCopyrightSnapshot, commercialUses, rightsList, type CopyrightTerms, type CopyrightSnapshot } from './rights'
import { ApiError, request, requestBytes, type ApiResult } from '../client'
import { snapshotContent, ruleContent, type RuleContent, type SnapshotContent } from './contracts'
import { validSupplyId, type SupplyIdentity } from './supply'
import { instant, minorInteger } from './licensing'
import { isRules, isMarketplaceAllocation, type MarketplaceAllocation, type Rules } from './finance'
import type { CustomizationQuoteSource } from './customization'
import { isGigRecord, isCommercialSnapshot, type CommercialSnapshot } from './gigs'
import { isDeliveryTerms, type DeliveryTerms } from './customizationDelivery'

export const tradeKinds = ['SPEC','QUOTE','ORDER','PAYMENT','REFUND','LEGACY'] as const
/** Known trade snapshot labels only; arbitrary rule content and stored values remain intact. */
export const tradeContractLabels: Readonly<Record<string,string>> = {
 customization_delivery:'原定制履约条款',preview_payment_order:'预览与中款顺序',acceptance_working_days:'最终成片验收工作日数',acceptance_calendar:'本单冻结验收日历',calendar_version:'日历版本',timezone:'约定时区',valid_from:'日历有效起日',valid_until:'日历有效止日',non_working_dates:'节假日休息日期',working_dates:'周末调休工作日期',acceptance_hours:'原明确收讫后确认期限（小时）',cancellation_terms:'取消与退款条款',customization_change:'原项目追加变更',case_id:'原工单编号',project_id:'原项目编号',description:'追加创作范围',original_order_id:'原成交订单',case_content_sha256:'原工单校验值',artist_service:'原数字人服务请求',service_id:'服务请求编号',person_id:'真人档案编号',service_sha256:'原服务内容指纹',service:'数字人服务约定',unit:'计费单位',rule_version:'原服务规则版本',source_ref:'规则来源',retry_limit:'约定重试次数',hosting_months:'托管月数',halo_level:'认证等级',failure_policy:'未交付退款约定',price_minor:'服务金额（人民币分）',customization:'原故事提交依据',customization_finance:'已批准的定制财务约定',request_id:'故事需求编号',submission_id:'正式提交编号',content_sha256:'内容校验值',model:'约定方式',platform_party_id:'平台签约主体',rounding:'尾差处理方式',rule_snapshot:'采用规则快照',product_profile:'商品分类',quote_id:'报价编号',quote_sha256:'报价内容指纹',quote:'原成交报价',lines:'服务明细',installments:'付款节点',total_minor:'总金额（人民币分）',currency:'币种',channel:'支付渠道',transaction_model:'交易责任方式',rule_id:'采用规则编号',expires_at:'报价截止时间',payment_window_minutes:'付款窗口（分钟）',license_reservation_id:'关联许可预留',review:'已保存审核意见',order_id:'订单编号',line_id:'明细编号',spec_id:'规格编号',spec_version:'规格记录版本',quantity:'数量',unit_minor:'单价（人民币分）',provider_party_id:'实际提供方主体',line_kind:'服务类型',specification:'原服务规格',title:'服务名称',version:'规格版本',service_tier:'服务档位',sample_seconds:'样片时长（秒）',final_seconds:'成片时长（秒）',revision_limit:'可修改次数',deliverables:'约定交付内容',terms:'原条款',decision:'审核结论',reason:'审核理由',account_id:'审核账号',key:'付款节点名称',trigger:'付款触发条件',allocations:'逐项分摊',amount_minor:'金额（人民币分）',apple_product_id:'Apple商品编号',
}
export type TradeKind = typeof tradeKinds[number]
export const lineKinds = { LICENSE:'许可', PRODUCTION:'制作', OTHER:'其他明确服务' } as const
export const triggers = { ORDER_ACCEPTED:'确认订单', SAMPLE_ACCEPTED:'当前样片版本验收', FINAL_ACCEPTED:'当前成片版本验收', CUSTOMIZATION_SCRIPT_CONFIRMED:'脚本／图纸确认后付中款40%', CUSTOMIZATION_INTERIM_CONFIRMED:'历史定制中间条件确认（补至累计90%）' } as const
export const artistServiceKinds = { AVATAR_CREATION:'首次创建数字人档案', AVATAR_HOSTING:'数字人托管', HALO_REVIEW:'认证资料审核' } as const
export interface ArtistServiceTerms { kind:keyof typeof artistServiceKinds; unit:'PERSON_FIRST'|'AVATAR_MONTH'|'HALO_APPLICATION'|'AVATAR'|'AVATAR_PERPETUAL'; rule_version:string; source_ref:string; retry_limit:number; hosting_months:number|null; halo_level:2|3|null; failure_policy:'REFUND_UNDELIVERED'|'REVIEW_FEE_NON_REFUNDABLE'|'NO_CASH_REFUND' }
interface SpecificationBase { copyright_terms?:CopyrightTerms; version:string; service_tier:string; deliverables:string[]; terms:string }
export type FilmSpecification = SpecificationBase & {service?:never;sample_seconds:number;final_seconds:number;revision_limit:number;customization_delivery?:DeliveryTerms}
export type StockLicense = {exclusive:false;acceptance_hours:number;aftercare_terms:string;acceptance_policy?:'CONTRACT_20261029'} & ({scope:'PERSONAL_NONCOMMERCIAL';territory:'WORLDWIDE';duration:'PERPETUAL';personal_social_sharing:true}|{scope:'COMMERCIAL_LIMITED';territory:string;duration:'FIXED_TERM';personal_social_sharing:false;commercial_uses:(keyof typeof commercialUses)[];valid_from:string;valid_until:string})
export interface OtherSpecification {copyright_terms?:never;version:string;terms:string;stock_license?:StockLicense;audition?:{version:string;accept_hours:number;acceptance_hours:number;photo_count:number;video_count:number;payment_window_minutes:number;terms:string};additional_terms?:string;service?:never;service_tier?:never;sample_seconds?:never;final_seconds?:never;revision_limit?:never;deliverables?:never;customization_delivery?:never}
export type Specification = OtherSpecification | FilmSpecification | (SpecificationBase & {service:ArtistServiceTerms;sample_seconds?:never;final_seconds?:never;revision_limit?:never;customization_delivery?:never})
export interface ArtistServiceSnapshot { service_id:string;person_id:string;avatar_id:string|null;service_sha256:string;kind:keyof typeof artistServiceKinds;spec_id:string;specification:Specification;price_minor:number }
export interface TradeArtistRequest { id:string }
export interface Review { decision:'APPROVED'|'REJECTED'; reason:string; account_id:string }
export interface ProductProfile { version:'V5'; type:'PRIVATE_CUSTOMIZATION'|'MANUAL_SAMPLE'|'STOCK_VIDEO'|'COMMERCIAL'|'AUDITION'|'AVATAR_CREATION'|'AVATAR_HOSTING'|'HALO_REVIEW' }
export interface CustomizationFinance { model:'V5_SELF_OPERATED'; platform_party_id:string; rounding:'HALF_UP_PLATFORM_REMAINDER'|'LARGEST_REMAINDER_PLATFORM_MAX_ONE_FEN'; rules:Rules; rule_snapshot:{content:RuleContent;current_status:'EFFECTIVE';effective_at:string} }
export interface SpecData { product_profile?:ProductProfile; title:string; provider_party_id:string; line_kind:keyof typeof lineKinds; unit_minor:number; currency:'CNY'; specification:Specification; review:Review|null }
export interface QuoteLine extends SpecData { line_id:string; spec_id:string; spec_version:number; quantity:number; total_minor:number }
export interface Allocation { line_id:string; amount_minor:number }
export interface Installment { key:string; trigger:keyof typeof triggers; allocations:Allocation[]; apple_product_id:string|null }
export interface CustomizationChange {project_id:string;case_id:string;description:string;original_order_id:string;case_content_sha256:string}
export interface ChangeQuoteContext {project_id:string;case_id:string;original_order_id:string;original_line_id:string;source:CustomizationQuoteSource;buyer_party_id:string;product_type:'PRIVATE_CUSTOMIZATION'|'MANUAL_SAMPLE'}
export interface MarketplaceFinance {allocation:MarketplaceAllocation;rule_snapshot:{content:RuleContent;current_status:string;effective_at:string};relation_snapshot:import('./gigs').GigRecord|null;captured_at:string}
export interface QuoteData { customization_copyright?:CopyrightSnapshot; marketplace_finance?:MarketplaceFinance; artist_service?:ArtistServiceSnapshot; customization?:CustomizationQuoteSource; customization_change?:CustomizationChange; customization_finance?:CustomizationFinance; commercial?:CommercialSnapshot; lines:QuoteLine[]; installments:Installment[]; total_minor:number; currency:'CNY'; channel:'ALIPAY'|'APPLE'|'CUSTODY'|'EXTERNAL'; commerce?:{mode:'SELF_OPERATED'|'EXTERNAL_CONTRACT'; simulation:boolean; funding?:'SELF_PREPAID'|'DIRECT';responsible_party_id:string;payee_party_id:string}; discount?:{hold_id:string;grant_id:string;original_quote_sha256:string;original_total_minor:number;original_lines:QuoteLine[];discount_minor:number;rule_snapshot:Record<string,unknown>;coverage:'FULL'|'PARTIAL';source_kind:string;refund_forfeit:true;cashable:false};stock_video?:{listing_id:string;offer_sha256:string;license:StockLicense};audition?:{booking_id:string;offer_sha256:string;person_id:string;avatar_id:string;appointment:Record<string,unknown>;performance_rights_granted:false};audition_supplement?:Record<string,unknown>;participation?:{agreement_id:string;agreement_sha256:string;project_id:string;candidate_id:string;terms:Record<string,unknown>;cast:Record<string,unknown>;avatar_id:string};cocreation?:Record<string,unknown>;manual_sample?:Record<string,unknown>; transaction_model:'DIRECT_SUPPLIER'|'PLATFORM_PRINCIPAL'; rule_id:string; expires_at:string; payment_window_minutes:number; license_reservation_id:string|null; review:Review|null; order_id?:string }
export interface OrderData { contract_facts?:{id:string;contract_sha256:string;payer_party_id:string;payee_party_id:string;currency:'CNY';key:string|null;amount_minor:number;status:'SUBMITTED'|'REJECTED'|'VERIFIED';evidence_asset_id:string;evidence_sha256:string;reason?:string;submitted_by:string}[]; quote:QuoteData; contract:SnapshotContent; buyer_acknowledged_by:string; financial:{received_minor:number;refunded_minor:number;net_minor:number}; cancel_reason?:string }
type PaymentProvider = 'ALIPAY' | 'APPLE' | 'CUSTODY'
export interface Proof { provider:PaymentProvider; environment:'SANDBOX'|'PRODUCTION'; app_id:string; merchant_id:string; currency:'CNY'; amount_minor:number; payment_id:string; transaction_id:string|null; status:string; product_id?:string|null; app_account_token?:string|null; refund_id?:string }
export interface PaymentData { funding?:'DIRECT'|'SELF_PREPAID'; provider:PaymentProvider; environment:'SANDBOX'|'PRODUCTION'; app_id:string; merchant_id:string; currency:'CNY'; amount_minor:number; config_revision:string; allocations:Allocation[]; installment_key:string; apple_product_id:string|null; title:string; payment_window_minutes:number; expires_at:string; checkout: {kind:'SIMULATED_PAYMENT';simulation:true;label:'SIMULATED - NO REAL MONEY';payment_id:string}|{kind:'ALIPAY_APP';order_string:string}|{kind:'APPLE_STOREKIT2';product_id:string;app_account_token:string}|null; transaction_id:string|null; proof:Proof|null }
export interface RefundData { funding?:'DIRECT'|'SELF_PREPAID'; provider:PaymentProvider; environment:'SANDBOX'|'PRODUCTION'; app_id:string; merchant_id:string; currency:'CNY'; amount_minor:number; payment_id:string; allocations:Allocation[]; transaction_id:string; apple_product_id:string|null; reason:string; review:Review|null; proof?:Proof }
export interface LegacyData { source_system:string; source_order_id:string; original_lines:{line_id:string;amount_minor:number;reported_status:'REPORTED_PAID'|'REPORTED_UNPAID'|'UNKNOWN'}[]; original_terms:string; evidence_asset_id:string; currency:'CNY'; payment_verified:false; review:Review|null }
interface Base { accounting?:{mode:string;contract_minor:number;channel_net_minor:number;prepaid_consumed_minor:number;legacy_net_minor:number;external_verified_minor:number}; id:string; buyer_party_id:string|null; merchant_party_id:string; parent_id:string|null; order_id:string|null; created_by:string|null; current_status:string; object_version:number; content_sha256:string }
export type TradeRecord = Base & ({kind:'SPEC';data:SpecData}|{kind:'QUOTE';data:QuoteData}|{kind:'ORDER';data:OrderData}|{kind:'PAYMENT';data:PaymentData}|{kind:'REFUND';data:RefundData}|{kind:'LEGACY';data:LegacyData})
export interface TradePage { items:TradeRecord[]; next_cursor:string|null }
export interface TradeWrite { path:string; body:unknown; version?:number; targetId?:string; resultKind:TradeKind; label:string }
export const statuses:Record<string,string> = {IN_REVIEW:'待独立审核',PUBLISHED:'已发布规格',REJECTED:'已拒绝',ACCEPTED:'已确认报价',OPEN:'待付款',PARTIALLY_PAID:'已收到部分款',PAID:'约定款项已收齐',PARTIALLY_REFUNDED:'已核实部分退款',REFUNDED:'已核实全部退款',PAYMENT_REVIEW_REQUIRED:'款项异常待人工核对',CANCELLED:'已取消',REWARD_FUNDED:'权益已承担费用，无现金付款',CREATED:'已建立付款记录',SUBMITTING:'正在提交或核实',PENDING:'等待渠道结果',UNKNOWN:'结果待核实',CLOSED:'付款已关闭',REQUESTED:'退款待独立复核',AWAITING_APPLE_REQUEST:'等待用户在 Apple 流程申请退款',SUCCEEDED:'已核实成功',FAILED:'已核实失败',NEEDS_REVIEW:'历史材料待独立核对',VERIFIED_REFERENCE_ONLY:'已核对历史材料，未追认渠道到账'}
export function tradeStatus(r:Pick<TradeRecord,'kind'|'current_status'> | TradeRecord) {
  if(r.kind==='ORDER'&&r.current_status==='OPEN'&&'data' in r&&r.data.quote.commerce?.mode==='EXTERNAL_CONTRACT')
    return externalProductionReady(r)?'外部合同各付款节点已核验':'外部合同待核验'
  if(r.current_status==='APPROVED')return r.kind==='REFUND'?'退款已批准，尚未退款':'报价已审，等待买方确认';if(r.current_status==='SUCCEEDED')return r.kind==='REFUND'?'退款已核实':'付款已核实到账';return statuses[r.current_status]||r.current_status }
export const money = (minor:number) => { const n=BigInt(minor),abs=n<0n?-n:n;return `${n<0n?'-':''}¥${(abs/100n).toLocaleString('zh-CN')}.${String(abs%100n).padStart(2,'0')}` }
export const amountInput = (v:string,min=1,max=900000000000) => {const n=minorInteger(v);return n!==null && n>=min && n<=max?n:null}
// Parse user-facing yuan as decimal text; never round extra decimals or use floating multiplication.
export function yuanInput(v:string,minimum:0|1=1):number|null {
 const text=v.trim(); if(!/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(text))return null
 const [whole,fraction='']=text.split('.'); const minor=BigInt(whole!)*100n+BigInt(fraction.padEnd(2,'0'))
 return minor>=BigInt(minimum)&&minor<=900000000000n?Number(minor):null
}
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)
const text=(v:unknown,max=2000):v is string=>typeof v==='string'&&v.trim().length>0&&v.length<=max
const integer=(v:unknown,min=1,max=900000000000)=>Number.isSafeInteger(v)&&Number(v)>=min&&Number(v)<=max
const nullableId=(v:unknown)=>v===null||validSupplyId(v)
const nullableText=(v:unknown)=>v===null||text(v,128)
const hash=(v:unknown)=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const rows=(v:unknown,guard:(x:unknown)=>boolean,max=30)=>Array.isArray(v)&&v.length>0&&v.length<=max&&v.every(guard)
const unique=(v:unknown[],key:(x:unknown)=>unknown)=>new Set(v.map(key)).size===v.length
const review=(v:unknown)=>v===null||obj(v)&&['APPROVED','REJECTED'].includes(String(v.decision))&&text(v.reason)&&validSupplyId(v.account_id)
export function isArtistServiceTerms(v:unknown):v is ArtistServiceTerms {
 if(!obj(v)||Object.keys(v).length!==8||!Object.hasOwn(artistServiceKinds,String(v.kind))||!text(v.rule_version,128)||!text(v.source_ref,128)||!integer(v.retry_limit,0,100)||!(v.failure_policy==='REFUND_UNDELIVERED'||v.rule_version==='CONTRACT_20261029'&&(v.kind==='HALO_REVIEW'?v.failure_policy==='REVIEW_FEE_NON_REFUNDABLE':v.failure_policy==='NO_CASH_REFUND')))return false
 if(v.failure_policy==='NO_CASH_REFUND')return v.rule_version==='CONTRACT_20261029'&&v.unit===(v.kind==='AVATAR_CREATION'?'AVATAR':'AVATAR_PERPETUAL')&&v.retry_limit===0&&v.hosting_months===null&&v.halo_level===null
 if(v.kind==='AVATAR_CREATION')return v.unit==='PERSON_FIRST'&&v.hosting_months===null&&v.halo_level===null
 if(v.kind==='AVATAR_HOSTING')return v.unit==='AVATAR_MONTH'&&integer(v.hosting_months,1,120)&&v.halo_level===null&&v.retry_limit===0
 return v.unit==='HALO_APPLICATION'&&[2,3].includes(Number(v.halo_level))&&typeof v.halo_level==='number'&&v.hosting_months===null&&v.retry_limit===0
}
export function isStockLicense(v:unknown):v is StockLicense {
 if(!obj(v)||v.exclusive!==false||!integer(v.acceptance_hours,1,720)||!text(v.aftercare_terms,8000)||v.acceptance_policy!==undefined&&(v.acceptance_policy!=='CONTRACT_20261029'||v.acceptance_hours!==48))return false
 if(v.scope==='PERSONAL_NONCOMMERCIAL')return v.territory==='WORLDWIDE'&&v.duration==='PERPETUAL'&&v.personal_social_sharing===true
 return v.scope==='COMMERCIAL_LIMITED'&&text(v.territory,100)&&v.duration==='FIXED_TERM'&&v.personal_social_sharing===false&&rightsList(v.commercial_uses,x=>typeof x==='string'&&Object.hasOwn(commercialUses,x),3)&&instant(v.valid_from)&&instant(v.valid_until)&&Date.parse(v.valid_until)>Date.parse(v.valid_from)
}
export function isSpecification(v:unknown):v is Specification {
 if(!obj(v)||!text(v.version,128)||!text(v.terms,8000)||v.copyright_terms!==undefined&&!isCopyrightTerms(v.copyright_terms))return false
 if(v.stock_license!==undefined)return Object.keys(v).length===3&&isStockLicense(v.stock_license)
 if(!text(v.service_tier,100)||!rows(v.deliverables,x=>text(x,500))||!unique(v.deliverables as unknown[],x=>x))return false
 return v.service!==undefined ? Object.keys(v).length===5&&isArtistServiceTerms(v.service) : integer(v.sample_seconds,0,100000)&&integer(v.final_seconds,0,100000)&&integer(v.revision_limit,0,100000)&&(v.customization_delivery===undefined||isDeliveryTerms(v.customization_delivery))
}
export const isFilmSpecification=(v:unknown):v is FilmSpecification=>isSpecification(v)&&!('stock_license'in v)&&!v.service&&typeof v.sample_seconds==='number'&&typeof v.final_seconds==='number'&&typeof v.revision_limit==='number'
export function isArtistServiceSnapshot(v:unknown):v is ArtistServiceSnapshot {return obj(v)&&Object.keys(v).length===8&&[v.service_id,v.person_id,v.spec_id].every(validSupplyId)&&(v.kind==='HALO_REVIEW'?v.avatar_id===null:validSupplyId(v.avatar_id))&&hash(v.service_sha256)&&Object.hasOwn(artistServiceKinds,String(v.kind))&&isSpecification(v.specification)&&v.specification.service?.kind===v.kind&&integer(v.price_minor)}
const sameSpecification=(a:Specification,b:Specification)=>a.version===b.version&&a.service_tier===b.service_tier&&a.terms===b.terms&&JSON.stringify(a.deliverables)===JSON.stringify(b.deliverables)&&!!a.service&&!!b.service&&(Object.keys(a.service) as (keyof ArtistServiceTerms)[]).every(k=>a.service![k]===b.service![k])
function artistQuote(v:Record<string,unknown>,ls:QuoteLine[],ins:Installment[]):boolean {
 if(v.artist_service===undefined)return ls.every(l=>!l.specification.service)
 const a=v.artist_service
 if(!isArtistServiceSnapshot(a)||v.customization!==undefined||v.commercial!==undefined||v.customization_finance!==undefined||v.license_reservation_id!==null||v.transaction_model!=='PLATFORM_PRINCIPAL'||ls.length!==1||ins.length!==1||ins[0]!.trigger!=='ORDER_ACCEPTED')return false
 const l=ls[0]!
 return l.spec_id===a.spec_id&&l.quantity===1&&l.total_minor===a.price_minor&&l.product_profile?.type===a.kind&&sameSpecification(l.specification,a.specification)
}
export const isProductProfile=(v:unknown):v is ProductProfile=>obj(v)&&Object.keys(v).length===2&&v.version==='V5'&&['PRIVATE_CUSTOMIZATION','MANUAL_SAMPLE','STOCK_VIDEO','COMMERCIAL','AUDITION','AVATAR_CREATION','AVATAR_HOSTING','HALO_REVIEW'].includes(String(v.type))
export const isCustomizationSource=(v:unknown):v is CustomizationQuoteSource=>obj(v)&&Object.keys(v).length===3&&validSupplyId(v.request_id)&&validSupplyId(v.submission_id)&&hash(v.content_sha256)
export function isCustomizationFinance(v:unknown):v is CustomizationFinance { return obj(v)&&Object.keys(v).length===5&&v.model==='V5_SELF_OPERATED'&&validSupplyId(v.platform_party_id)&&['HALF_UP_PLATFORM_REMAINDER','LARGEST_REMAINDER_PLATFORM_MAX_ONE_FEN'].includes(String(v.rounding))&&isRules(v.rules)&&v.rules.lines.every(l=>Array.isArray(l.shares)&&l.allocation===undefined)&&v.rules.release_condition==='DELIVERY_ACCEPTED'&&obj(v.rule_snapshot)&&Object.keys(v.rule_snapshot).length===3&&ruleContent(v.rule_snapshot.content)&&v.rule_snapshot.current_status==='EFFECTIVE'&&instant(v.rule_snapshot.effective_at) }
const spec=(v:unknown):v is SpecData=>obj(v)&&text(v.title,200)&&validSupplyId(v.provider_party_id)&&Object.hasOwn(lineKinds,String(v.line_kind))&&integer(v.unit_minor)&&v.currency==='CNY'&&isSpecification(v.specification)&&(!v.specification.service||obj(v.product_profile)&&v.product_profile.type===v.specification.service.kind)&&review(v.review)&&(v.product_profile===undefined||isProductProfile(v.product_profile))
const allocation=(v:unknown):v is Allocation=>obj(v)&&text(v.line_id,128)&&integer(v.amount_minor)
const allocations=(v:unknown):v is Allocation[]=>rows(v,allocation)&&unique(v as unknown[],x=>(x as Allocation).line_id)
function generatedLine(v:Record<string,unknown>,allowZero=false):boolean{if(!isProductProfile(v.product_profile)||!['AUDITION','COMMERCIAL'].includes(v.product_profile.type)||v.line_kind!=='OTHER'||v.spec_id!==undefined||v.spec_version!==undefined||v.review!==undefined||!text(v.title,200)||!validSupplyId(v.provider_party_id)||v.currency!=='CNY'||!integer(v.unit_minor,allowZero?0:1)||!obj(v.specification)||!text(v.specification.version,128)||!text(v.specification.terms,8000))return false;const spec=v.specification;if(v.product_profile.type==='COMMERCIAL')return Object.keys(spec).length===2;const a=spec.audition;return obj(a)&&text(a.version,128)&&text(a.terms,8000)&&integer(a.accept_hours,1,168)&&integer(a.acceptance_hours,1,720)&&integer(a.photo_count,1,30)&&integer(a.video_count,1,5)&&integer(a.payment_window_minutes,1,1440)&&(spec.additional_terms===undefined||text(spec.additional_terms,8000))}
const line=(v:unknown,allowZero=false):v is QuoteLine=>obj(v)&&((spec(v)&&validSupplyId(v.spec_id)&&integer(v.spec_version,1,100000))||(allowZero&&obj(v.specification)&&isFilmSpecification(v.specification)&&isProductProfile(v.product_profile)&&v.product_profile.type==='PRIVATE_CUSTOMIZATION'&&integer(v.unit_minor,0)&&validSupplyId(v.spec_id)&&integer(v.spec_version,1,100000)&&text(v.title,200)&&validSupplyId(v.provider_party_id)&&v.line_kind==='PRODUCTION'&&v.currency==='CNY'&&review(v.review))||generatedLine(v,allowZero))&&text(v.line_id,128)&&integer(v.quantity,1,10000)&&integer(v.total_minor,allowZero?0:1)&&v.total_minor===Number(v.unit_minor)*Number(v.quantity)
const installment=(v:unknown):v is Installment=>obj(v)&&text(v.key,128)&&Object.hasOwn(triggers,String(v.trigger))&&allocations(v.allocations)&&nullableText(v.apple_product_id)
const change=(v:unknown):v is CustomizationChange=>obj(v)&&Object.keys(v).length===5&&[v.project_id,v.case_id,v.original_order_id].every(validSupplyId)&&text(v.description,4000)&&hash(v.case_content_sha256)
export function isMarketplaceFinance(v:unknown,ruleId:unknown):v is MarketplaceFinance {
 if(!obj(v)||!isMarketplaceAllocation(v.allocation)||!obj(v.rule_snapshot)||!instant(v.captured_at)||!ruleContent(v.rule_snapshot.content))return false
 const content=v.rule_snapshot.content as RuleContent
 const a=v.allocation,r=v.relation_snapshot
 if(content.id!==ruleId||v.rule_snapshot.current_status!=='EFFECTIVE'||!instant(v.rule_snapshot.effective_at))return false
 return r===null ? a.mcn_party_id===null&&a.mcn_supply_bps===0 : isGigRecord(r)&&r.kind==='RELATION'&&r.current_status==='ACTIVE'&&r.owner_party_id===a.mcn_party_id&&r.counterparty_id===a.supplier_party_id&&r.data.v5_terms?.supply_share_bps===a.mcn_supply_bps
}
export function isQuoteData(v:unknown):v is QuoteData {
 if(!obj(v))return false
 const discount=v.discount,full=obj(discount)&&discount.coverage==='FULL'
 if(v.customization_copyright!==undefined&&!isCopyrightSnapshot(v.customization_copyright))return false
 if(v.marketplace_finance!==undefined&&(!isMarketplaceFinance(v.marketplace_finance,v.rule_id)||v.customization_finance!==undefined))return false
 if(!rows(v.lines,x=>line(x,full))||!Array.isArray(v.installments)||v.installments.length>20||(!full&&!rows(v.installments,installment,20))||(full&&v.installments.length!==0)||!integer(v.total_minor,full?0:1)||full&&v.total_minor!==0||v.currency!=='CNY'||!['ALIPAY','APPLE','CUSTODY','EXTERNAL'].includes(String(v.channel))||!['DIRECT_SUPPLIER','PLATFORM_PRINCIPAL'].includes(String(v.transaction_model))||!validSupplyId(v.rule_id)||!instant(v.expires_at)||!integer(v.payment_window_minutes,1,10080)||!nullableId(v.license_reservation_id)||!review(v.review)||v.order_id!==undefined&&!validSupplyId(v.order_id)||v.customization_change!==undefined&&(!change(v.customization_change)||!isCustomizationSource(v.customization))||v.commercial!==undefined&&!isCommercialSnapshot(v.commercial)||v.customization!==undefined&&!isCustomizationSource(v.customization)||v.customization_finance!==undefined&&(!isCustomizationFinance(v.customization_finance)||v.customization_finance.rule_snapshot.content.id!==v.rule_id))return false
 if(discount!==undefined&&(!obj(discount)||![discount.hold_id,discount.grant_id].every(validSupplyId)||!hash(discount.original_quote_sha256)||!integer(discount.original_total_minor)||!integer(discount.discount_minor)||discount.original_total_minor!==Number(v.total_minor)+Number(discount.discount_minor)||!['FULL','PARTIAL'].includes(String(discount.coverage))||!rows(discount.original_lines,x=>line(x))||!obj(discount.rule_snapshot)||discount.cashable!==false||discount.refund_forfeit!==true))return false
 if(v.stock_video!==undefined&&(!obj(v.stock_video)||!validSupplyId(v.stock_video.listing_id)||!hash(v.stock_video.offer_sha256)||!isStockLicense(v.stock_video.license)))return false
 if(v.audition!==undefined&&(!obj(v.audition)||![v.audition.booking_id,v.audition.person_id,v.audition.avatar_id].every(validSupplyId)||!hash(v.audition.offer_sha256)||v.audition.performance_rights_granted!==false||!obj(v.audition.appointment)))return false
 if(v.participation!==undefined&&(!obj(v.participation)||![v.participation.agreement_id,v.participation.project_id,v.participation.candidate_id,v.participation.avatar_id].every(validSupplyId)||!hash(v.participation.agreement_sha256)||!obj(v.participation.terms)||!obj(v.participation.cast)))return false
 const ls=v.lines as QuoteLine[],ins=v.installments as Installment[]
 if(ls.some(l=>!l.spec_id&&l.product_profile?.type==='COMMERCIAL')&&!v.participation||ls.some(l=>!l.spec_id&&l.product_profile?.type==='AUDITION')&&!v.audition&&!v.audition_supplement)return false
 return artistQuote(v,ls,ins)&&unique(ls,x=>(x as QuoteLine).line_id)&&unique(ins,x=>(x as Installment).key)&&ls.reduce((s,l)=>s+l.total_minor,0)===v.total_minor&&ls.every(l=>ins.flatMap(i=>i.allocations).filter(a=>a.line_id===l.line_id).reduce((s,a)=>s+a.amount_minor,0)===l.total_minor)&&ins.every(i=>i.allocations.every(a=>ls.some(l=>l.line_id===a.line_id)))
}
const quote=isQuoteData
const simulatedBinding = (v:Record<string,unknown>) =>
  v.environment === 'SANDBOX' && v.app_id === 'SIMULATED_ONLY' && v.merchant_id === 'SIMULATED_ONLY'
const channel = (v:Record<string,unknown>) =>
  (v.provider === 'CUSTODY' ? simulatedBinding(v) : ['ALIPAY','APPLE'].includes(String(v.provider))) &&
  ['SANDBOX','PRODUCTION'].includes(String(v.environment)) && text(v.app_id,200) &&
  text(v.merchant_id,200) && v.currency === 'CNY' && integer(v.amount_minor)
const proof=(v:unknown)=>obj(v)&&channel(v)&&validSupplyId(v.payment_id)&&nullableText(v.transaction_id)&&['PENDING','SUCCEEDED','CLOSED','REFUNDED','REVIEW_REQUIRED'].includes(String(v.status))&&(v.refund_id===undefined||validSupplyId(v.refund_id))&&(v.app_account_token===undefined||nullableId(v.app_account_token))
const checkout = (v:unknown,d:Record<string,unknown>,recordId:unknown) => {
  if (v === null) return true
  if (!obj(v)) return false
  if (v.kind === 'SIMULATED_PAYMENT') {
    return simulatedBinding(d) && v.simulation === true && v.label === 'SIMULATED - NO REAL MONEY' &&
      v.payment_id === recordId && validSupplyId(v.payment_id)
  }
  return d.provider !== 'CUSTODY' && (v.kind === 'ALIPAY_APP' && text(v.order_string,16000) ||
    v.kind === 'APPLE_STOREKIT2' && text(v.product_id,128) && validSupplyId(v.app_account_token))
}
export function isTradeRecord(v:unknown):v is TradeRecord{
 if(!obj(v)||!validSupplyId(v.id)||!validSupplyId(v.merchant_party_id)||![v.buyer_party_id,v.parent_id,v.order_id,v.created_by].every(nullableId)||!integer(v.object_version,1,100000)||!hash(v.content_sha256)||!obj(v.data))return false
 const d=v.data,s=String(v.current_status)
 switch(v.kind){
 case 'SPEC':return ['IN_REVIEW','PUBLISHED','REJECTED'].includes(s)&&spec(d)
 case 'QUOTE':return ['IN_REVIEW','APPROVED','REJECTED','ACCEPTED'].includes(s)&&quote(d)
 case 'ORDER':return ['OPEN','PARTIALLY_PAID','PAID','PARTIALLY_REFUNDED','REFUNDED','PAYMENT_REVIEW_REQUIRED','CANCELLED','REWARD_FUNDED'].includes(s)&&quote(d.quote)&&(s!=='REWARD_FUNDED'||d.quote.discount?.coverage==='FULL'&&d.quote.total_minor===0&&obj(d.financial)&&d.financial.received_minor===0&&d.financial.refunded_minor===0)&&snapshotContent(d.contract)&&validSupplyId(d.buyer_acknowledged_by)&&obj(d.financial)&&['received_minor','refunded_minor','net_minor'].every(k=>integer((d.financial as Record<string,unknown>)[k],0))&&Number(d.financial.net_minor)===Number(d.financial.received_minor)-Number(d.financial.refunded_minor)&&(d.cancel_reason===undefined||text(d.cancel_reason))
 case 'PAYMENT':return ['CREATED','SUBMITTING','PENDING','UNKNOWN','CLOSED','SUCCEEDED','REFUNDED','REVIEW_REQUIRED'].includes(s)&&channel(d)&&text(d.config_revision,128)&&allocations(d.allocations)&&text(d.installment_key,128)&&nullableText(d.apple_product_id)&&text(d.title,200)&&integer(d.payment_window_minutes,1,10080)&&instant(d.expires_at)&&checkout(d.checkout,d,v.id)&&nullableText(d.transaction_id)&&(d.proof===null||proof(d.proof))&&(d.allocations as Allocation[]).reduce((sum,a)=>sum+a.amount_minor,0)===d.amount_minor
 case 'REFUND':return ['REQUESTED','APPROVED','REJECTED','SUBMITTING','PENDING','UNKNOWN','AWAITING_APPLE_REQUEST','SUCCEEDED','FAILED'].includes(s)&&channel(d)&&validSupplyId(d.payment_id)&&allocations(d.allocations)&&text(d.transaction_id,128)&&nullableText(d.apple_product_id)&&text(d.reason)&&review(d.review)&&(d.proof===undefined||proof(d.proof))&&(d.allocations as Allocation[]).reduce((sum,a)=>sum+a.amount_minor,0)===d.amount_minor
 case 'LEGACY':return ['NEEDS_REVIEW','VERIFIED_REFERENCE_ONLY','REJECTED'].includes(s)&&text(d.source_system,128)&&text(d.source_order_id,128)&&rows(d.original_lines,x=>obj(x)&&text(x.line_id,128)&&integer(x.amount_minor,0)&&['REPORTED_PAID','REPORTED_UNPAID','UNKNOWN'].includes(String(x.reported_status)))&&unique(d.original_lines as unknown[],x=>(x as {line_id:string}).line_id)&&text(d.original_terms,8000)&&validSupplyId(d.evidence_asset_id)&&d.currency==='CNY'&&d.payment_verified===false&&review(d.review)
 default:return false
 }
}
const options=(i:SupplyIdentity,signal?:AbortSignal)=>({token:i.token,actingParty:i.partyId,cache:'no-store' as const,signal})
const visible=(r:TradeRecord,i:SupplyIdentity)=>!i.partyId||r.merchant_party_id===i.partyId||r.buyer_party_id===i.partyId
function checked<T>(r:ApiResult<unknown>,i:SupplyIdentity,guard:(v:unknown)=>v is T):T{if(!guard(r.data)||!r.meta?.request_id||r.meta.actor?.account_id!==i.accountId||r.meta.acting_party!==i.partyId)throw new ApiError({status:200,code:'UNEXPECTED_RESPONSE_SHAPE',message:'无法确认交易记录，请重新读取。',requestId:r.requestId});return r.data}
export function installmentName(quote:QuoteData,key:string) {
 const step=quote.installments.find(i=>i.key===key)
 if(!step)return '原合同节点待核对'
 const terms=quote.participation?.terms.installments
 const named=Array.isArray(terms)?terms.find(t=>t?.key===key):null
 return typeof named?.milestone==='string'&&named.milestone.trim()?named.milestone:triggers[step.trigger]
}
export interface QuoteRuleOption {id:string;rule_key:string;version:string;merchant_party_id:string;current_status:'EFFECTIVE'}
export async function customizationRules(i:SupplyIdentity,signal?:AbortSignal){
 const items:QuoteRuleOption[]=[],seen=new Set<string>()
 let cursor:string|null=null
 do{
  const params=new URLSearchParams({limit:'100'})
  if(cursor)params.set('cursor',cursor)
  const page:{items:QuoteRuleOption[];next_cursor:string|null}=checked(await request(`/trade/customization-rule-options?${params}`,options(i,signal)),i,
   (v):v is {items:QuoteRuleOption[];next_cursor:string|null}=>obj(v)&&Array.isArray(v.items)&&v.items.length<=100&&nullableId(v.next_cursor)&&
   v.items.every(r=>obj(r)&&validSupplyId(r.id)&&text(r.rule_key,100)&&text(r.version,64)&&r.merchant_party_id===i.partyId&&r.current_status==='EFFECTIVE'))
  for(const rule of page.items){
   if(seen.has(rule.id))throw new ApiError({status:200,code:'UNEXPECTED_RESPONSE_SHAPE',message:'规则分页重复，请重新读取。'})
   seen.add(rule.id);items.push(rule)
  }
  cursor=page.next_cursor
  if(cursor&&cursor!==page.items.at(-1)?.id)throw new ApiError({status:200,code:'UNEXPECTED_RESPONSE_SHAPE',message:'规则分页异常，请重新读取。'})
 }while(cursor)
 return items
}
export async function listTrade(i:SupplyIdentity,kind:TradeKind,cursor:string|null=null,signal?:AbortSignal){const q=new URLSearchParams({kind,limit:'20'});if(cursor)q.set('cursor',cursor);return checked(await request(`/trade/records?${q}`,options(i,signal)),i,(v):v is TradePage=>obj(v)&&Array.isArray(v.items)&&v.items.length<=100&&v.items.every(r=>isTradeRecord(r)&&r.kind===kind&&visible(r,i))&&nullableId(v.next_cursor))}
export async function getTrade(i:SupplyIdentity,id:string,kind?:TradeKind,signal?:AbortSignal){return checked(await request(`/trade/records/${encodeURIComponent(id)}`,options(i,signal)),i,(v):v is TradeRecord=>isTradeRecord(v)&&v.id===id&&(!kind||v.kind===kind)&&visible(v,i))}
export async function postTrade(i:SupplyIdentity,c:TradeWrite,key:string,signal?:AbortSignal){return checked(await request(c.path,{...options(i,signal),method:'POST',body:c.body,idempotencyKey:key,ifMatch:c.version}),i,(v):v is TradeRecord=>isTradeRecord(v)&&v.kind===c.resultKind&&visible(v,i)&&(!c.targetId||v.id===c.targetId||c.resultKind==='ORDER'&&v.parent_id===c.targetId))}
export const legacyBytes=(i:SupplyIdentity,recordId:string,assetId:string,signal?:AbortSignal)=>requestBytes(`/trade/legacy-orders/${encodeURIComponent(recordId)}/evidence/${encodeURIComponent(assetId)}/content`,options(i,signal))
export const tradeTitle=(r:TradeRecord)=>r.kind==='SPEC'||r.kind==='PAYMENT'?r.data.title:r.kind==='LEGACY'?`${r.data.source_system} · ${r.data.source_order_id}`:r.kind==='ORDER'?'保存的订单与合同':r.kind==='REFUND'?'逐付款明细退款':`报价 · ${money(r.data.total_minor)}`
/** Remaining amounts subtract requested and in-flight refunds too, preventing misleading availability. */
export function refundable(payment:TradeRecord,refunds:TradeRecord[]):Allocation[]{if(payment.kind!=='PAYMENT'||payment.current_status!=='SUCCEEDED')return [];return payment.data.allocations.map(a=>({...a,amount_minor:Math.max(0,a.amount_minor-refunds.filter(r=>r.kind==='REFUND'&&r.data.payment_id===payment.id&&!['REJECTED','FAILED'].includes(r.current_status)).reduce((sum,r)=>sum+(r.kind==='REFUND'?r.data.allocations.filter(x=>x.line_id===a.line_id).reduce((s,x)=>s+x.amount_minor,0):0),0))}))}
export function validRefund(payment:TradeRecord,refunds:TradeRecord[],allocs:Allocation[]):boolean{if(payment.kind!=='PAYMENT'||payment.current_status!=='SUCCEEDED'||!allocations(allocs))return false;const remaining=refundable(payment,refunds);if(!allocs.every(a=>a.amount_minor<=(remaining.find(x=>x.line_id===a.line_id)?.amount_minor||0)))return false;return payment.data.provider!=='APPLE'||allocs.length===payment.data.allocations.length&&allocs.every(a=>a.amount_minor===payment.data.allocations.find(x=>x.line_id===a.line_id)?.amount_minor)}

// Documentary milestones never contribute to cash receipts or prepaid balance.
export function externalProductionReady(order:TradeRecord, through?:number):boolean {
  if(order.kind!=='ORDER'||order.current_status!=='OPEN')return false
  const {quote,contract,contract_facts:facts,financial}=order.data
  if(quote.commerce?.mode!=='EXTERNAL_CONTRACT'||quote.channel!=='EXTERNAL'||
    !order.buyer_party_id||!contract.content_sha256||financial.refunded_minor!==0||!Array.isArray(facts))return false
  const end=through??quote.installments.length-1
  if(!Number.isInteger(end)||end<0||end>=quote.installments.length)return false
  const matches=(key:string|null,amount:number)=>facts.some(f=>f.key===key&&f.status==='VERIFIED'&&
    f.contract_sha256===contract.content_sha256&&f.payer_party_id===order.buyer_party_id&&
    f.payee_party_id===order.merchant_party_id&&f.currency==='CNY'&&f.amount_minor===amount)
  return matches(null,0)&&quote.installments.slice(0,end+1).every(step=>
    matches(step.key,step.allocations.reduce((sum,a)=>sum+a.amount_minor,0)))
}
