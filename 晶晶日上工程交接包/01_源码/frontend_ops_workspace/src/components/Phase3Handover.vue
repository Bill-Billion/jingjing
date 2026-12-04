<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { getArtistAsset, getArtistRecord } from '@/api/modules/artists'
import { command, handoverActions, phase3, phase3Id, privatePhase3, projectScope, type Handover, type HandoverAction, type Material } from '@/api/modules/phase3'
import type { CastMember } from '@/api/modules/customizationDelivery'
import { usePhase3 } from '@/composables/usePhase3'
import Phase3PrivateAsset from './Phase3PrivateAsset.vue'
import ApiErrorAlert from './ApiErrorAlert.vue'

const props = defineProps<{ project: string; merchant: boolean; assignee: boolean; writable: boolean; cast: CastMember[] }>()
const emit = defineEmits<{ loaded: [assisted: boolean] }>()
const path = computed(() => projectScope(props.project) + '/handover')
const record = ref<Handover | null>(null), candidate = ref<Material[]>([])
const mode = ref<'DIRECT' | 'OPERATOR_ASSISTED'>('DIRECT'), team = ref('')
const selected = ref<string[]>([]), linked = ref<string[]>([])
const note = ref(''), action = ref<HandoverAction | ''>('')
const warning = ref(''), draft = ref(false)
const ui = usePhase3(() => {
  record.value = null; candidate.value = []; selected.value = []; linked.value = []; action.value = ''; note.value = ''; team.value = ''; mode.value = 'DIRECT'; draft.value = false
  warning.value = ''
  emit('loaded', false)
}, () => props.project + ':' + props.merchant + ':' + props.assignee + ':' + props.writable)
const options = computed(() => {
  const existing = record.value?.materials ?? []
  return [...existing, ...candidate.value.filter(row => !existing.some(item => item.asset_id === row.asset_id))]
})
const partyState = computed(() => (record.value?.allowed_actions ?? []).filter(value => Object.hasOwn(handoverActions, value)))
const materialPath = (asset: string) => path.value + '/materials/' + phase3Id(asset) + '/content'
const isDirectReader = computed(() => props.assignee && props.writable && record.value?.mode === 'DIRECT' && record.value.allowed_actions.includes('RECEIVED'))
function observe(data: Handover | null) {
  record.value = data
  mode.value = data?.mode ?? 'DIRECT'
  team.value = data?.external_team_label ?? ''
  linked.value = data?.materials.map(item => item.asset_id) ?? []
  action.value = ''; note.value = ''; selected.value = []; draft.value = false
  emit('loaded', props.merchant && data?.mode === 'OPERATOR_ASSISTED')
}
async function load() {
  record.value = null
  emit('loaded', false)
  await ui.run((i, signal) => phase3<Handover | null>(i, path.value, { signal }), observe)
}
watch(() => [path.value, props.merchant, props.assignee, props.writable], () => void load(), { immediate: true })

async function edit() {
  draft.value = true
  warning.value = ''
  if (!props.cast.length) {
    warning.value = '此项目的当前响应没有可选脸声版本。可继续管理现有交接记录；新材料须先在原项目确认版本和获准用途。'
    return
  }
  await ui.run(async (i, signal) => {
    const rows: Material[] = []
    let skipped = 0
    for (const cast of props.cast) {
      for (const versionId of [cast.look_version_id, cast.voice_version_id]) {
        if (!versionId) continue
        try {
          const version = await getArtistRecord(i, cast.person_id, versionId, signal)
          if (version.kind !== 'LOOK' && version.kind !== 'VOICE') continue
          for (const consentId of cast.artist_consent_ids) {
            const consent = await getArtistRecord(i, cast.person_id, consentId, signal)
            if (consent.kind !== 'CONSENT' || consent.current_status !== 'APPROVED' || !consent.data.purposes.includes('PROJECT_PRODUCTION') || !consent.data.features.includes(version.kind === 'LOOK' ? 'FACE' : 'VOICE')) continue
            const now = Date.now()
            if (!(Date.parse(consent.data.valid_from) <= now && Date.parse(consent.data.valid_until) > now)) continue
            for (const [index, assetId] of version.data.material_asset_ids.entries()) {
              await getArtistAsset(i, assetId, signal)
              if (!rows.some(item => item.asset_id === assetId)) rows.push({ asset_id: assetId, variant_id: version.id, consent_id: consentId, title: (version.data.display_name + ' · ' + (index + 1)).slice(0, 120) })
            }
          }
        } catch (e) {
          if (![403, 404].includes((e as {status?:number}).status ?? 0)) throw e
          skipped++
        }
      }
    }
    return { rows, skipped }
  }, ({ rows, skipped }) => {
    candidate.value = rows
    if (skipped) warning.value = '部分项目脸声版本未向当前身份提供可读材料。仅显示实际获准读取的候选。'
    else if (!rows.length) warning.value = '当前项目没有可读取且绑定制作授权的脸声候选。'
  })
}
async function commit(operation: ReturnType<typeof command> | null) { await ui.write<Handover>(operation, observe) }
function save() {
  if (!props.merchant || !props.writable || !linked.value.length || linked.value.length > 30 || mode.value === 'OPERATOR_ASSISTED' && !team.value.trim()) return
  void commit(command(path.value, 'PUT', {
    mode: mode.value, external_team_label: mode.value === 'OPERATOR_ASSISTED' ? team.value.trim() : null,
    materials: options.value.filter(item => linked.value.includes(item.asset_id)),
  }, record.value?.object_version ?? 0))
}
function event() {
  if (!props.writable || !record.value || !action.value || !partyState.value.includes(action.value) || !note.value.trim()) return
  if (action.value !== 'REQUEST_SUPPLEMENT' && !selected.value.length) return
  void commit(command(path.value + '/events', 'POST', { action: action.value, asset_ids: selected.value, note: note.value.trim() }, record.value.object_version))
}
async function saveSelected() {
  if (!isDirectReader.value) return
  const selectedRows = record.value?.materials.filter(item => selected.value.includes(item.asset_id)) ?? []
  await ui.run(async (i, signal) => {
    for (const row of selectedRows) {
      const blob = await privatePhase3(i, materialPath(row.asset_id), false, signal)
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
        <Phase3PrivateAsset v-if="isDirectReader" :path="materialPath(item.asset_id)" label="项目私有材料" :revision="record.object_version"/>
      </li></ul>
      <button v-if="isDirectReader" type="button" class="outline" :disabled="!selected.length || ui.busy.value" @click="saveSelected">重新核权并下载所选材料</button>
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
      <label>交接方式<select v-model="mode"><option value="DIRECT">制作方直接办理</option><option value="OPERATOR_ASSISTED">运营辅助办理</option></select></label>
      <label v-if="mode === 'OPERATOR_ASSISTED'">实际外部团队<input v-model="team" maxlength="120"></label>
      <p v-if="options.length">从原项目已绑定、实际获准的造型和声音中选择。</p>
      <label v-for="item in options" :key="item.asset_id"><input v-model="linked" type="checkbox" :value="item.asset_id">{{ item.title }}</label>
      <button type="button" class="primary" :disabled="!linked.length || linked.length > 30 || mode === 'OPERATOR_ASSISTED' && !team.trim()" @click="save">保存原项目交接清单</button>
    </fieldset>
  </section>
</template>
