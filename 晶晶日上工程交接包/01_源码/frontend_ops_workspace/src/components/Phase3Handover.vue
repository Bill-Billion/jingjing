<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { command, handoverActions, phase3, phase3Id, projectScope, handoverMaterialReader, materialOptionsPath, materialReference, missingPhase3Route, type Handover, type HandoverAction, type Material, type MaterialOption, type Page } from '@/api/modules/phase3'
import { readHandoverMaterial } from '@/api/phase3ProductionRead'
import { usePhase3 } from '@/composables/usePhase3'
import Phase3PrivateAsset from './Phase3PrivateAsset.vue'
import ApiErrorAlert from './ApiErrorAlert.vue'

const props = defineProps<{ project: string; projectVersion: number; merchant: boolean; assignee: boolean; writable: boolean }>()
const emit = defineEmits<{ loaded: [assisted: boolean] }>()
const path = computed(() => projectScope(props.project) + '/handover')
const record = ref<Handover | null>(null), candidate = ref<MaterialOption[]>([])
const cursor = ref<string | null>(null), legacy = ref(false)
const mode = ref<'DIRECT' | 'OPERATOR_ASSISTED'>('DIRECT'), team = ref('')
const selected = ref<string[]>([]), linked = ref<string[]>([])
const note = ref(''), action = ref<HandoverAction | ''>('')
const warning = ref(''), draft = ref(false)
const ui = usePhase3(() => {
  record.value = null; candidate.value = []; selected.value = []; linked.value = []; action.value = ''; note.value = ''; team.value = ''; mode.value = 'DIRECT'; draft.value = false
  warning.value = ''; cursor.value = null; legacy.value = false
  emit('loaded', false)
}, () => props.project + ':' + props.projectVersion + ':' + props.merchant + ':' + props.assignee + ':' + props.writable)
const options = computed(() => legacy.value ? (record.value?.mode === mode.value ? record.value.materials : []) : candidate.value)
const unreadLinked = computed(() => !!cursor.value && mode.value === record.value?.mode &&
  record.value.materials.some(item => !candidate.value.some(row => row.asset_id === item.asset_id)))
function materialSize(item: Material) {
  const option = candidate.value.find(row => row.asset_id === item.asset_id)
  return option ? option.media_type + ' · ' + option.byte_size.toLocaleString('zh-CN') + ' 字节' : ''
}
const partyState = computed(() => (record.value?.allowed_actions ?? []).filter(value => Object.hasOwn(handoverActions, value)))
const materialPath = (asset: string) => path.value + '/materials/' + phase3Id(asset) + '/content'
const canReadMaterial = computed(() => handoverMaterialReader(record.value, props.merchant, props.assignee, props.writable))
function observe(data: Handover | null) {
  record.value = data
  mode.value = data?.mode ?? 'DIRECT'
  team.value = data?.external_team_label ?? ''
  candidate.value = []; linked.value = []; cursor.value = null; legacy.value = false
  action.value = ''; note.value = ''; selected.value = []; draft.value = false
  emit('loaded', props.merchant && data?.mode === 'OPERATOR_ASSISTED')
}
async function load() {
  record.value = null
  emit('loaded', false)
  await ui.run((i, signal) => phase3<Handover | null>(i, path.value, { signal }), observe)
}
watch(() => [path.value, props.projectVersion, props.merchant, props.assignee, props.writable], () => void load(), { immediate: true })

async function readCandidates(more = false) {
  const requestedMode = mode.value, next = more ? cursor.value : null
  await ui.run(async (i, signal) => {
    try {
      return await phase3<Page<MaterialOption>>(i, materialOptionsPath(props.project, requestedMode, next), { signal })
    } catch (error) {
      if (!more && missingPhase3Route(error, i.accountId)) return null
      throw error
    }
  }, page => {
    if (requestedMode !== mode.value) return
    if (!page) {
      legacy.value = true
      linked.value = record.value?.mode === requestedMode ? record.value.materials.map(item => item.asset_id) : []
      warning.value = '当前服务版本未开放材料候选，可核对同一模式下的现有清单。'
      return
    }
    if (page.next_cursor && next && page.next_cursor <= next) throw new Error('材料分页无法核对。')
    const incoming = page.items.filter(row => !candidate.value.some(item => item.asset_id === row.asset_id))
    candidate.value = [...candidate.value, ...incoming]
    cursor.value = page.next_cursor
    if (requestedMode === record.value?.mode) {
      const existing = record.value.materials.map(item => item.asset_id)
      linked.value = [...linked.value, ...incoming.filter(item => existing.includes(item.asset_id)).map(item => item.asset_id)]
    }
    warning.value = candidate.value.length ? '' : '当前模式没有获准的项目材料。'
  })
}
function edit() {
  draft.value = true
  warning.value = ''
  void readCandidates()
}
function changeMode() {
  candidate.value = []; linked.value = []; cursor.value = null; legacy.value = false; warning.value = ''
  void readCandidates()
}
async function commit(operation: ReturnType<typeof command> | null) { await ui.write<Handover>(operation, observe) }
function save() {
  if (unreadLinked.value || !props.merchant || !props.writable || legacy.value && mode.value !== record.value?.mode || !linked.value.length || linked.value.length > 30 || mode.value === 'OPERATOR_ASSISTED' && !team.value.trim()) return
  void commit(command(path.value, 'PUT', {
    mode: mode.value, external_team_label: mode.value === 'OPERATOR_ASSISTED' ? team.value.trim() : null,
    materials: options.value.filter(item => linked.value.includes(item.asset_id)).map(materialReference),
  }, record.value?.object_version ?? 0))
}
function event() {
  if (!props.writable || !record.value || !action.value || !partyState.value.includes(action.value) || !note.value.trim()) return
  if (action.value !== 'REQUEST_SUPPLEMENT' && !selected.value.length) return
  void commit(command(path.value + '/events', 'POST', { action: action.value, asset_ids: selected.value, note: note.value.trim() }, record.value.object_version))
}
async function saveSelected() {
  if (!canReadMaterial.value || ui.pending.value) return
  const selectedRows = record.value?.materials.filter(item => selected.value.includes(item.asset_id)) ?? []
  await ui.run(async (i, signal) => {
    for (const row of selectedRows) {
      if (!row.content_sha256) throw new Error('缺少素材校验值，请重新读取交接记录。')
      const blob = await readHandoverMaterial(i, materialPath(row.asset_id), signal, row.content_sha256)
      signal.throwIfAborted()
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url; link.download = row.title + '.' + (blob.type.split('/')[1] || 'bin'); link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    }
    return selectedRows.length
  }, count => warning.value = '已将 ' + count + ' 份材料交给浏览器保存。请核对实际收到的文件后办理收讫。')
}
</script>

<template>
  <section class="supply-card">
    <div class="section-heading"><h2>项目素材与交接</h2><button type="button" class="outline" :disabled="ui.busy.value || ui.pending.value" @click="load">重新核对当前项目</button></div>
    <ApiErrorAlert v-if="ui.error.value" :error="ui.error.value"/>
    <p v-if="ui.busy.value" role="status">读取或办理中…</p>
    <p v-if="warning" role="status">{{ warning }}</p>
    <button v-if="ui.pending.value" type="button" :disabled="ui.busy.value" @click="commit(null)">恢复原记录与版本</button>
    <template v-if="record">
      <p>{{ record.mode === 'DIRECT' ? '制作方直接办理' : '运营辅助办理' }} <span v-if="record.external_team_label">· {{ record.external_team_label }}</span> · 第 {{ record.object_version }} 版</p>
      <p v-if="!record.materials.length">当前身份没有可读取的项目材料。</p>
      <ul v-else><li v-for="item in record.materials" :key="item.asset_id">
        <label><input v-model="selected" type="checkbox" :value="item.asset_id" :disabled="ui.busy.value || ui.pending.value">{{ item.title }}</label>
        <Phase3PrivateAsset v-if="canReadMaterial" :path="materialPath(item.asset_id)" label="项目私有材料" :revision="record.object_version" :content-sha256="item.content_sha256" handover/>
      </li></ul>
      <button v-if="canReadMaterial" type="button" class="outline" :disabled="!selected.length || ui.busy.value || ui.pending.value" @click="saveSelected">重新核权并下载所选材料</button>
      <div v-if="partyState.length" class="trade-fields two">
        <label>交接动作<select v-model="action" :disabled="ui.busy.value || ui.pending.value"><option value="">请选择实际动作</option><option v-for="value in partyState" :key="value" :value="value">{{ handoverActions[value] }}</option></select></label>
        <label>实际来源、反馈或凭据说明<textarea v-model="note" maxlength="2000" :disabled="ui.busy.value || ui.pending.value"/></label>
        <button type="button" class="primary" :disabled="!note.trim() || !action || action !== 'REQUEST_SUPPLEMENT' && !selected.length || ui.busy.value || ui.pending.value" @click="event">保存本次记录</button>
      </div>
      <h3>交接与补件记录</h3>
      <p v-if="!record.events.length">当前身份没有可读取的交接事件。</p>
      <ol v-else><li v-for="entry in record.events" :key="entry.id">
        <strong>{{ handoverActions[entry.action] ?? entry.action }}</strong> · {{ new Date(entry.recorded_at).toLocaleString('zh-CN', {timeZone:'Asia/Shanghai',hour12:false}) }}（北京时间）
        <p>{{ entry.note }}</p><details><summary>经办与材料依据</summary><p class="identifier">{{ entry.actor_account_id }} · {{ entry.asset_ids.length }} 份材料</p></details>
      </li></ol>
    </template>
    <p v-else-if="!ui.busy.value && !ui.error.value">项目尚无已读取的交接记录。</p>
    <button v-if="merchant && writable && !draft" type="button" class="outline" :disabled="ui.busy.value || ui.pending.value" @click="edit">配置交接方式及原项目材料</button>
    <fieldset v-if="merchant && writable && draft" :disabled="ui.busy.value || ui.pending.value">
      <legend>项目交接安排</legend>
      <label>交接方式<select v-model="mode" @change="changeMode"><option value="DIRECT">制作方直接办理</option><option value="OPERATOR_ASSISTED">运营辅助办理</option></select></label>
      <label v-if="mode === 'OPERATOR_ASSISTED'">实际外部团队<input v-model="team" maxlength="120"></label>
      <p v-if="options.length">选择当前办理方式下获准的原项目材料。</p>
      <label v-for="item in options" :key="item.asset_id"><input v-model="linked" type="checkbox" :value="item.asset_id">{{ item.title }}<span v-if="materialSize(item)"> · {{ materialSize(item) }}</span></label>
      <button v-if="cursor" type="button" class="outline" @click="readCandidates(true)">读取更多项目材料</button>
      <p v-if="unreadLinked">原清单还有材料，读取更多后再确认保存。</p>
      <button type="button" class="primary" :disabled="unreadLinked || legacy && mode !== record?.mode || !linked.length || linked.length > 30 || mode === 'OPERATOR_ASSISTED' && !team.trim()" @click="save">保存原项目交接清单</button>
    </fieldset>
  </section>
</template>
