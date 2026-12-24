<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { ApiError } from '@/api/client'
import { explainError, type ErrorLike } from '@/api/errors'

const props = defineProps<{
  error: ApiError | ErrorLike | null
  /** 同一页可能有多处错误位，用不同的 testid 区分，便于自动化验收定位 */
  testid?: string
}>()

const plain = computed(() => (props.error ? explainError(props.error as ErrorLike) : null))
const code = computed(() => props.error?.code || (props.error ? `HTTP ${props.error.status}` : ''))
const copied=ref('')
watch(()=>props.error,()=>{copied.value=''})
async function copy(){
  const current=props.error
  if(!current)return
  try{
    await navigator.clipboard.writeText([`HTTP ${current.status}`,current.code,current.requestId].filter(Boolean).join(' · '))
    if(current===props.error)copied.value='已复制'
  }catch{if(current===props.error)copied.value='请选中上方文字手动复制。'}
}
</script>

<template>
  <div v-if="props.error" class="err" role="alert" :data-testid="props.testid || 'api-error'">
    <p class="msg">{{ plain || '请求失败，请稍后重试。' }}</p>
    <details :key="props.error.requestId || code">
      <summary>技术详情</summary>
      <p class="trace">
      <span v-if="props.error.status && props.error.code">HTTP {{ props.error.status }}</span>
      <span class="code">{{ code }}</span>
      <span v-if="props.error.requestId" class="rid" :title="props.error.requestId">
        {{ props.error.requestId }}
      </span>
      </p>
      <button type="button" class="outline" @click="copy">复制技术详情</button> {{copied}}
    </details>
    <RouterLink v-if="props.error.status===403" to="/workspace">返回工作台切换身份</RouterLink>
    <RouterLink v-if="props.error.code==='CONSUMER_MONTHLY_LIMIT_EXCEEDED'" to="/consumer/settings">查看个人月度限额与待确认金额</RouterLink>
  </div>
</template>

<style scoped>
.err {
  border-left: 2px solid var(--ops-danger);
  padding: 2px 0 2px 12px;
  margin-top: 4px;
}

.msg {
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
  color: var(--ops-danger);
}

summary {cursor:pointer;font-size:13px;margin:6px 0}
.trace {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 14px;
  margin: 5px 0 0;
  font-family: var(--ops-mono);
  font-size: 12px;
  line-height: 1.5;
}

.code {
  color: var(--ops-danger);
  overflow-wrap: anywhere;
}

.rid {
  color: var(--ops-text-3);
  word-break: break-all;
}
</style>
