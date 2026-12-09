<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { MultipartTransfer, uploadPolicies, type Purpose } from '@/api/phase3Transfer'
import { phase3Status, type Transfer } from '@/api/modules/phase3'
import { usePhase3 } from '@/composables/usePhase3'
import ApiErrorAlert from './ApiErrorAlert.vue'

const props = defineProps<{ target: string; purpose: Purpose; disabled?: boolean }>()
const emit = defineEmits<{ completed: [file: NonNullable<Transfer['file']>] }>()
const selected = shallowRef<File>()
const transfer = shallowRef<MultipartTransfer>()
const state = shallowRef<Transfer>()
const validation = ref('')
const stage = ref<'hash' | 'put'>('hash')
const sent = ref(0)
const detached = ref<AbortController>()
const ui = usePhase3(() => { detached.value?.abort(); selected.value = transfer.value = state.value = undefined; validation.value = ''; sent.value = 0 }, () => props.target + ':' + props.purpose)
onBeforeUnmount(() => detached.value?.abort())
watch(() => props.disabled, disabled => { if (disabled) detached.value?.abort() }, { flush: 'sync' })
const accept = computed(() => Object.keys(uploadPolicies[props.purpose][2]).map(key => '.' + key).join(','))
const terminal = computed(() => ['COMPLETE', 'FAILED', 'CANCELLED'].includes(state.value?.status ?? '') && state.value?.reason_code !== 'TRANSFER_ABORT_PENDING')
const cancellable = computed(() => !!state.value && !!transfer.value?.cancellable)

function observe(value: Transfer) {
  state.value = value
  if (value.status === 'COMPLETE' && value.file?.integrity === 'VERIFIED') emit('completed', value.file)
}
function choose(event: Event) {
  const input = event.target as HTMLInputElement
  selected.value = input.files?.[0]
  input.value = ''
  transfer.value = state.value = undefined
  validation.value = ''
  sent.value = 0
  if (!selected.value) return
  try { transfer.value = new MultipartTransfer(props.target, props.purpose, selected.value) }
  catch (e) { validation.value = (e as Error).message }
}
async function upload() {
  const task = transfer.value
  if (!task || props.disabled) return
  const abort = new AbortController()
  detached.value = abort
  await ui.run((i, signal) => task.run(i, AbortSignal.any([signal, abort.signal]), (bytes, value) => {
    if (signal.aborted || abort.signal.aborted) return
    sent.value = bytes
    stage.value = value
  }), observe)
  if (transfer.value === task && task.state) state.value = task.state
  if (detached.value === abort) detached.value = undefined
}
async function cancel() {
  if (ui.busy.value) { detached.value?.abort(); return }
  const task = transfer.value
  if (!task || props.disabled) return
  const abort = new AbortController()
  detached.value = abort
  await ui.run((i, signal) => task.cancel(i, AbortSignal.any([signal, abort.signal])), observe)
  if (detached.value === abort) detached.value = undefined
}
</script>

<template>
  <div class="phase3-transfer">
    <label>私有文件 <input type="file" :accept="accept" :disabled="disabled || ui.busy.value" @change="choose"></label>
    <p class="muted">{{ accept }} · 上限 {{ uploadPolicies[purpose][1].toLocaleString() }} 字节。离开后可重新选择同一原文件，核对服务端进度。</p>
    <p v-if="validation" role="alert">{{ validation }}</p>
    <ApiErrorAlert v-if="ui.error.value" :error="ui.error.value"/>
    <p v-if="selected">{{ selected.name }}</p>
    <template v-if="transfer">
      <label v-if="ui.busy.value || state">
        {{ stage === 'hash' ? '读取文件并计算摘要' : '已传输字节（等待服务端校验）' }}
        <progress :max="transfer.file.size" :value="sent"/>
        {{ sent.toLocaleString() }} / {{ transfer.file.size.toLocaleString() }}
      </label>
      <p v-if="state" role="status">{{ phase3Status(state.status) }} <span v-if="state.reason_code">· {{ state.reason_code }}</span></p>
      <p v-if="state?.file?.moderation === 'PENDING'">内容审核待处理。完整性校验通过后可在原业务中选择该文件。</p>
      <div class="trade-footer">
        <button type="button" class="primary" :disabled="disabled || ui.busy.value || terminal" @click="upload">{{ '核对并上传所选文件' }}</button>
        <button v-if="ui.busy.value" type="button" class="outline" @click="cancel">暂停本次传输</button>
        <button v-else-if="cancellable" type="button" class="outline" @click="cancel">取消服务端上传任务</button>
      </div>
    </template>
  </div>
</template>
