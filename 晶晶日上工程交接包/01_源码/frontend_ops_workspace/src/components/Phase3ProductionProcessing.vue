<script setup lang="ts">
import { computed, ref } from 'vue'
import { command, phase3, phase3Id, phase3Status } from '@/api/modules/phase3'
import { usePhase3 } from '@/composables/usePhase3'
import type { ProductionRecord } from '@/api/modules/production'
import ApiErrorAlert from './ApiErrorAlert.vue'

interface Task {
  id: string; source_id: string; task_kind: 'MODERATE_FILE' | 'MARK_VIDEO'
  current_status: string; job_status: string | null
  result: { file_id?: string; decision?: string } | null
}
const props = defineProps<{ files: ProductionRecord[]; project: string; disabled: boolean }>()
const emit = defineEmits<{ changed: [] }>()
const source = ref(''), rule = ref(''), taskId = ref('')
const variant = ref<'preview' | 'final'>('preview')
const task = ref<Task | null>(null)
const kind = ref<Task['task_kind']>('MARK_VIDEO')
const uuid = /^[0-9a-f-]{36}$/
const eligible = computed(() => props.files.filter(f => f.kind === 'FILE' && f.current_status === 'READY' && f.data.phase3_transfer_id && (kind.value !== 'MARK_VIDEO' || f.data.media_type === 'video/mp4')))
const ready = computed(() => eligible.value.some(f => f.id === source.value) && uuid.test(rule.value.trim()))
const ui = usePhase3(() => { task.value = null; taskId.value = source.value = rule.value = '' }, () => props.project)
function observe(data: Task) {
  task.value = data
  taskId.value = data.id
  if (data.result?.file_id) emit('changed')
}
async function start(retry = false) {
  if (!retry && !ready.value) return
  await ui.write<Task>(retry ? null : command('/media/tasks', 'POST', {
    task_kind: kind.value, source_kind: 'PRODUCTION_FILE', source_id: source.value,
    variant: variant.value, policy_rule_id: rule.value.trim(),
  }), observe)
}
async function load() {
  await ui.run(async (i, signal) => {
    const data = await phase3<Task>(i, '/media/tasks/' + phase3Id(taskId.value.trim()), { signal }, true)
    if (!props.files.some(file => file.id === data.source_id)) throw new Error('此任务不属于当前可读的项目文件。')
    return data
  }, observe)
}
</script>
<template>
  <details class="supply-card">
    <summary>办理分片文件的内容审核与标识</summary>
    <p>选择本项目实际文件和现行已审处理规则。视频先生成对应预览或正式标识，再对实际输出文件提交内容审核。确认回执后才从原版本表单选择文件。</p>
    <ApiErrorAlert v-if="ui.error.value" :error="ui.error.value"/>
    <fieldset :disabled="disabled || ui.busy.value || ui.pending.value">
      <legend>实际媒体处理</legend>
      <label>处理事项<select v-model="kind" @change="source = ''"><option value="MARK_VIDEO">生成实际视频标识</option><option value="MODERATE_FILE">内容审核</option></select></label>
      <label>本项目文件<select v-model="source"><option value="">请选择</option><option v-for="file in eligible" :key="file.id" :value="file.id">文件 {{file.id.slice(-8)}}</option></select></label>
      <label>输出用途<select v-model="variant"><option value="preview">预览</option><option value="final">正式</option></select></label>
      <label>现行已审素材规则编号<input v-model="rule" maxlength="36" placeholder="使用原治理规则记录"></label>
      <button type="button" :disabled="!ready" @click="start()">提交实际处理</button>
    </fieldset>
    <button v-if="ui.pending.value" type="button" :disabled="ui.busy.value" @click="start(true)">核对原处理请求</button>
    <label>原任务编号<input v-model="taskId" maxlength="36" :disabled="ui.busy.value || ui.pending.value"></label>
    <button type="button" :disabled="!uuid.test(taskId.trim()) || ui.busy.value || ui.pending.value" @click="load">读取原处理回执</button>
    <p v-if="task">{{phase3Status(task.current_status)}} <span v-if="task.job_status">· {{phase3Status(task.job_status)}}</span><span v-if="task.result?.decision"> · 审核结论 {{task.result.decision}}</span>
      <span v-if="task.result?.file_id"> · 实际输出 {{task.result.file_id.slice(-8)}}</span></p>
    <RouterLink v-if="task?.result?.decision==='REVIEW'" :to="'/media/reviews/' + task.id">转交独立岗位核对原任务</RouterLink>
  </details>
</template>
