<script setup lang="ts">
import { onUnmounted,ref } from 'vue'
import { ApiError, asApiError } from '@/api/client'
import { getTrade, listTrade, money, refundable, tradeStatus, type TradeRecord } from '@/api/modules/trade'
import type { SupplyIdentity } from '@/api/modules/supply'
import ApiErrorAlert from './ApiErrorAlert.vue'

const props=defineProps<{record:Extract<TradeRecord,{kind:'REFUND'}>;identity:SupplyIdentity}>()
const payment=ref<Extract<TradeRecord,{kind:'PAYMENT'}>>()
const refunded=ref<number>(),remaining=ref<number>(),busy=ref(false),error=ref<ApiError|null>(null)
const controller=new AbortController()
onUnmounted(()=>controller.abort())
const mismatch=()=>new ApiError({status:200,code:'UNEXPECTED_RESPONSE_SHAPE',message:'无法确认原付款与本次申请一致，请重新读取。'})
// Independent refund review alone does not grant access to payment records.
async function read(){
 if(busy.value)return
 const {record:r,identity:i}=props
 busy.value=true
 error.value=null
 payment.value=refunded.value=remaining.value=undefined
 try{
  const p=await getTrade(i,r.data.payment_id,'PAYMENT',controller.signal)
  if(p.kind!=='PAYMENT'||!r.order_id||p.order_id!==r.order_id||p.buyer_party_id!==r.buyer_party_id||
     p.merchant_party_id!==r.merchant_party_id||p.data.provider!==r.data.provider||
     p.data.environment!==r.data.environment||p.data.merchant_id!==r.data.merchant_id||p.data.app_id!==r.data.app_id)throw mismatch()
  payment.value=p
  const related:TradeRecord[]=[],seen=new Set<string>()
  let cursor:string|null=null
  do{
   const page=await listTrade(i,'REFUND',cursor,controller.signal)
   for(const row of page.items){
    if(row.kind!=='REFUND'||row.data.payment_id!==p.id)continue
    if(row.order_id!==r.order_id||row.buyer_party_id!==r.buyer_party_id||row.merchant_party_id!==r.merchant_party_id||related.some(x=>x.id===row.id))throw mismatch()
    related.push(row)
   }
   cursor=page.next_cursor
   if(cursor&&seen.has(cursor))throw mismatch()
   if(cursor)seen.add(cursor)
  }while(cursor)
  if(!related.some(x=>x.id===r.id&&x.content_sha256===r.content_sha256&&x.object_version===r.object_version))throw mismatch()
  refunded.value=related.reduce((n,x)=>n+(x.kind==='REFUND'&&x.current_status==='SUCCEEDED'?x.data.amount_minor:0),0)
  if(p.current_status==='SUCCEEDED')remaining.value=refundable(p,related).reduce((n,x)=>n+x.amount_minor,0)
 }catch(e){if(!controller.signal.aborted)error.value=asApiError(e)}
 finally{busy.value=false}
}
</script>
<template>
 <section class="supply-card" data-testid="refund-review-facts">
  <h2>退款复核 · {{tradeStatus(record)}}</h2>
  <strong class="trade-amount">本次申请 {{money(record.data.amount_minor)}}</strong>
  <p class="long-text">申请原因 · {{record.data.reason}}</p>
  <p v-if="record.current_status==='REQUESTED'">请独立核对原付款与申请依据。批准后仍需执行退款并核实渠道结果。</p>
  <p v-else>审核、执行、渠道结果及财务对账分别确认。请以下方核实记录为准。</p>
  <dl class="supply-facts">
   <div><dt>原订单</dt><dd class="identifier">{{record.order_id}}</dd></div>
   <div><dt>业务项目</dt><dd>{{payment?.data.title || '待核对原付款'}}</dd></div>
   <div><dt>订单买方</dt><dd class="identifier">{{record.buyer_party_id}}</dd></div>
   <div><dt>订单商户</dt><dd class="identifier">{{record.merchant_party_id}}</dd></div>
   <div><dt>收款商户号</dt><dd class="identifier">{{record.data.merchant_id}}</dd></div>
   <div><dt>原付款金额</dt><dd>{{payment?money(payment.data.amount_minor)+' · '+tradeStatus(payment):'待核对'}}</dd></div>
   <div><dt>同一付款已核实退款</dt><dd>{{refunded===undefined?'待核对':money(refunded)}}</dd></div>
   <div><dt>剩余可申请（含本次在内的占用已扣除）</dt><dd>{{remaining===undefined?'待核对':money(remaining)}}</dd></div>
  </dl>
  <p class="muted">订单主体不能证明渠道实际付款人。退款余额按读取时的记录展示，最终以服务端核验为准。</p>
  <button type="button" class="outline" :disabled="busy" @click="read">{{busy?'正在核对…':'核对原付款与可退余额'}}</button>
  <ApiErrorAlert :error="error"/>
 </section>
</template>
