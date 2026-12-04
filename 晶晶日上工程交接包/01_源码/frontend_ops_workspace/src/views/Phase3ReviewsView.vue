<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useSessionStore } from '@/stores/session'
import { command, phase3, phase3Id, phase3Status, portraitActions, positions, reviewPath, withCursor, type Card, type Page, type Portrait, type Phase3Identity, type PortraitDecision, type ReviewKind, type ReviewRow, type Slot } from '@/api/modules/phase3'
import { usePhase3 } from '@/composables/usePhase3'
import WorkspaceNav from '@/components/WorkspaceNav.vue'
import ApiErrorAlert from '@/components/ApiErrorAlert.vue'
import Phase3PrivateAsset from '@/components/Phase3PrivateAsset.vue'
import '@/styles/supply.css'

const route = useRoute()
const session = useSessionStore()
const kind = computed<ReviewKind>(() => route.query.kind === 'CARD_IMPORT' ? 'CARD_IMPORT' : 'PORTRAIT_GROUP')
const recordId = computed(() => String(route.params.recordId ?? ''))
const entries = ref<ReviewRow[]>([]), cursor = ref<string | null>(null)
const portrait = ref<Portrait | null>(null), card = ref<Card | null>(null)
const reason = ref('')
const readRevision = ref(0)
const ui = usePhase3(() => {
  entries.value = []; cursor.value = null; portrait.value = card.value = null; reason.value = ''; readRevision.value++
}, () => route.fullPath)
const labels = { APPROVE: '通过', RETURN: '退回补件', REJECT: '驳回', REGENERATE: '追加本位置一次', RECHECK: '重新审核同一候选图' } as const
const mediaPath = (asset: string) => '/artists/phase3/review-assets/' + phase3Id(recordId.value) + '/' + phase3Id(asset)
const cardAssets = computed(() => card.value ? [
  ...card.value.material.photo_asset_ids.map((id, index) => ({ id, label: '模卡图片 ' + (index + 1), video: false })),
  ...(card.value.material.document_asset_id ? [{ id: card.value.material.document_asset_id, label: '模卡 PDF', video: false }] : []),
  ...(card.value.material.display_video_asset_id ? [{ id: card.value.material.display_video_asset_id, label: '已有展示短片', video: true }] : []),
] : [])
async function load(more = false) {
  const id = recordId.value, selected = kind.value
  readRevision.value++
  if (!id) {
    await ui.run((i, signal) => phase3<Page<ReviewRow>>(i, withCursor('/artists/phase3/reviews', more ? cursor.value : null, selected), { signal }, true), result => {
      entries.value = more ? [...entries.value, ...result.items] : result.items
      cursor.value = result.next_cursor
    })
  } else if (selected === 'CARD_IMPORT') {
    await ui.run((i, signal) => phase3<Card>(i, reviewPath(selected, id), { signal }, true), data => card.value = data)
  } else {
    await ui.run((i, signal) => phase3<Portrait>(i, reviewPath(selected, id), { signal }, true), data => portrait.value = data)
  }
}
watch(() => [route.fullPath, session.token, session.account?.id, session.selectedId, session.revision], () => {
  if (session.token && session.account?.id) void load()
}, { immediate: true })
if (session.token && !session.account?.id) void session.loadAccount().catch(() => null)
async function decide(decision: keyof typeof labels, slot?: Slot) {
  const record = slot ? portrait.value : card.value
  if (!record || !reason.value.trim() || ui.pending.value) return
  if (slot && !portraitActions(portrait.value!, slot).includes(decision as PortraitDecision)) return
  const authority = slot && decision === 'RECHECK' ? async (i: Phase3Identity, signal: AbortSignal) => {
    const fresh = await phase3<Portrait>(i, reviewPath(kind.value, recordId.value), { signal }, true)
    signal.throwIfAborted()
    const current = fresh.slots.find(s => s.position === slot.position)
    if (fresh.id !== record.id || fresh.object_version !== record.object_version ||
        !current || current.candidate_asset_id !== slot.candidate_asset_id || !portraitActions(fresh, current).includes('RECHECK')) {
      portrait.value = fresh
      readRevision.value++
      throw new Error('候选图或审核条件已变化，请重新核对。')
    }
  } : undefined
  await write(command(reviewPath(kind.value, recordId.value) + '/decisions', 'POST', {
    decision, reason: reason.value.trim(), ...(slot ? { position: slot.position } : {}),
  }, record.object_version, true), authority)
}
async function write(operation: ReturnType<typeof command> | null, before?: (i: Phase3Identity, signal: AbortSignal) => Promise<void>) {
  await ui.write<Card | Portrait>(operation, data => {
    if ('slots' in data) portrait.value = data
    else card.value = data
    reason.value = ''
    readRevision.value++
  }, before)
}
</script>

<template>
  <div class="supply-workspace editorial-workspace">
  <header class="supply-header"><RouterLink to="/workspace" class="supply-brand">晶晶日上</RouterLink><span>运营与合作方工作台</span></header>
  <div class="supply-layout"><aside class="supply-sidebar"><WorkspaceNav/></aside><main class="supply-main">
    <header><h1>定妆照与模卡独立审核</h1><p>按审核账号读取。选择岗位待办，核对来源及实际可办动作。</p></header>
    <div class="supply-actions">
      <RouterLink class="button-link outline" to="/artists/reviews/CONSENT">返回艺人独立核验</RouterLink>
      <RouterLink class="button-link outline" to="/artists/reviews/phase3">定妆照任务</RouterLink>
      <RouterLink class="button-link outline" to="/artists/reviews/phase3?kind=CARD_IMPORT">模卡审验</RouterLink>
      <button type="button" class="outline" :disabled="ui.busy.value" @click="load()">读取当前状态</button>
    </div>
    <ApiErrorAlert v-if="ui.error.value" :error="ui.error.value"/>
    <p v-if="ui.busy.value" role="status">读取或提交中…</p>
    <section v-if="!recordId" class="supply-card">
      <h2>{{ kind === 'CARD_IMPORT' ? '可办理的模卡' : '可办理的定妆照' }}</h2>
      <p v-if="!entries.length && !ui.busy.value && !ui.error.value">当前页没有获准的审核任务。</p>
      <ul><li v-for="item in entries" :key="item.id">
        <RouterLink :to="{path:'/artists/reviews/phase3/' + item.id,query:{kind}}">{{ item.subject_name }} · {{ phase3Status(item.status) }} · 第 {{ item.object_version }} 版</RouterLink>
      </li></ul>
      <button v-if="cursor" type="button" :disabled="ui.busy.value" @click="load(true)">下一页</button>
    </section>
    <section v-if="card || portrait" class="supply-card">
      <h2>{{ card ? '模卡来源与材料' : '三个位置的原照与候选' }} · {{ phase3Status((card || portrait)!.status) }}</h2>
      <label v-if="card?.status === 'IN_REVIEW' || portrait?.allowed_actions.length">决定依据
        <textarea v-model="reason" maxlength="2000" :disabled="ui.busy.value || ui.pending.value"/>
      </label>
      <button v-if="ui.pending.value" type="button" class="outline" :disabled="ui.busy.value" @click="write(null)">恢复原决定（相同依据及版本）</button>
      <template v-if="card">
        <p>{{ card.material.source_note }}</p><p v-if="card.review_note">{{ card.review_note }}</p>
        <div class="phase3-compare">
          <Phase3PrivateAsset v-for="asset in cardAssets" :key="asset.id" :path="mediaPath(asset.id)" :label="asset.label" :revision="readRevision" :review-video="asset.video" independent/>
        </div>
        <div v-if="card.status === 'IN_REVIEW'" class="supply-actions">
          <button v-for="action in (['APPROVE','RETURN','REJECT'] as const)" :key="action" type="button" :disabled="!reason.trim() || ui.busy.value || ui.pending.value" @click="decide(action)">{{ labels[action] }}</button>
        </div>
      </template>
      <template v-if="portrait">
        <p>素材版本 {{ portrait.source_version }} · 标准棚拍模板 {{ portrait.template_revision }}。三项均获准后由服务端整组交付。</p>
        <article v-for="slot in portrait.slots" :key="slot.position" class="supply-card">
          <h3>{{ positions[slot.position] }} · {{ phase3Status(slot.state) }}</h3>
          <p>已记录 {{ slot.attempts.length }} / {{ portrait.max_attempts_per_position }} 次尝试</p>
          <ul v-if="slot.attempts.length"><li v-for="attempt in slot.attempts" :key="attempt.number">第 {{ attempt.number }} 次 · {{ phase3Status(attempt.status) }} <span v-if="attempt.error_code">{{ attempt.error_code }}</span></li></ul>
          <div class="phase3-compare">
            <Phase3PrivateAsset v-if="portrait.reference_assets?.[slot.position]" :path="mediaPath(portrait.reference_assets[slot.position])" label="真人参考原照" :revision="readRevision" independent/>
            <Phase3PrivateAsset v-if="slot.candidate_asset_id" :path="mediaPath(slot.candidate_asset_id)" label="生成候选" :revision="readRevision" independent/>
          </div>
          <div class="supply-actions">
            <button v-for="action in portraitActions(portrait, slot)" :key="action" type="button" :disabled="!reason.trim() || ui.busy.value || ui.pending.value" @click="decide(action, slot)">{{ labels[action] }}</button>
          </div>
          <p v-if="slot.state === 'UNKNOWN'">供应商结果待核对。可重新读取原任务。</p>
        </article>
      </template>
    </section>
  </main></div></div>
</template>
<style scoped>
.phase3-compare { display:grid; gap:1rem; grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr)); }
</style>
