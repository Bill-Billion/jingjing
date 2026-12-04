<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { artistScope, command, phase3, phase3Id, phase3Status, positions, withCursor, type Card, type CardInput, type Foundation, type Page, type Phase3Identity, type Portrait, type Position, type ServiceStates } from '@/api/modules/phase3'
import { artistMediaTypes, listArtistRecords, postArtist, type ArtistKind, type ArtistPerson, type ArtistRecord, type ConsentData, type VariantData } from '@/api/modules/artists'
import { uploadPolicies, type Purpose } from '@/api/phase3Transfer'
import { portraitJpeg, portraitSourceAccept } from '@/api/portraitJpeg'
import { usePhase3 } from '@/composables/usePhase3'
import Phase3PrivateAsset from './Phase3PrivateAsset.vue'
import Phase3Transfer from './Phase3Transfer.vue'
import ApiErrorAlert from './ApiErrorAlert.vue'

const props = defineProps<{ person: ArtistPerson; avatar: string; canManage: boolean; self: boolean }>()
const endpoint = computed(() => artistScope(props.person.id, props.avatar))
const foundation = ref<Foundation | null>(null), portraits = ref<Portrait | null>(null), cards = ref<Card[]>([])
const cardCursor = ref<string | null>(null), services = ref<ServiceStates | null>(null)
const variants = ref<ArtistRecord[]>([]), grants = ref<ArtistRecord[]>([])
type CardGrant = { id: string; valid_until: string }
type CardPage = Page<Card> & { archive_grants?: CardGrant[] }
const archiveGrants = ref<CardGrant[]>([])
const look = ref(''), voice = ref(''), cardConsent = ref(''), portraitConsent = ref(''), source = ref('')
const photo = ref<string[]>([]), document = ref<string | null>(null), video = ref<string | null>(null)
const references = ref<Partial<Record<Position, string>>>({})
const replacement = ref<Card>(), purpose = ref<Purpose>('ARTIST_PHOTO'), attach = ref<Position | ''>('')
const notice = ref(''), portraitNotice = ref('')
const smallPending = ref<{ purpose: Purpose; position: Position | ''; file: File; media: keyof typeof artistMediaTypes; key: string }>()
const portraitOperation = ref<ReturnType<typeof command> | null>(null)
const ui = usePhase3(() => {
  foundation.value = portraits.value = services.value = null
  cards.value = variants.value = grants.value = []
  archiveGrants.value = []
  look.value = voice.value = cardConsent.value = portraitConsent.value = source.value = notice.value = portraitNotice.value = ''
  photo.value = []; document.value = video.value = null; references.value = {}
  replacement.value = undefined; cardCursor.value = null; smallPending.value = undefined; portraitOperation.value = null
}, () => [endpoint.value, props.canManage, props.self, props.person.identity_status, props.person.current_status, props.person.identity_valid_until].join(':'))
const adult = computed(() => props.person.current_status === 'ACTIVE' && props.person.identity_status === 'VERIFIED' && props.person.age_band === 'ADULT' && Date.parse(props.person.identity_valid_until ?? '') > Date.now())
const editable = computed(() => props.canManage && adult.value && !ui.busy.value && !ui.pending.value && !smallPending.value)
const looks = computed(() => variants.value.filter(v => v.kind === 'LOOK'))
const voices = computed(() => variants.value.filter(v => v.kind === 'VOICE'))
const generationGrants = computed(() => grants.value.filter(v => v.kind === 'CONSENT' && v.data.features.includes('FACE') && v.data.purposes.includes('NEW_GENERATION')))
const referencePositions = computed(() => !props.self ? [] : portraits.value
  ? (portraits.value.replaceable_positions ?? []).filter(position => Object.hasOwn(positions, position))
  : Object.keys(positions) as Position[])
const hasSupplements = computed(() => Object.keys(references.value).length > 0 &&
  Object.keys(references.value).every(position => referencePositions.value.includes(position as Position)))
const referenced = computed(() => Object.keys(positions).every(p => !!references.value[p as Position]) && new Set(Object.values(references.value)).size === 3)
const variantLabel = (record: ArtistRecord) => (record.data as VariantData).display_name + ' · 第 ' + (record.data as VariantData).revision + ' 版'
const grantLabel = (record: ArtistRecord) => (record.data as ConsentData).terms.slice(0, 65) + ' · 至 ' + new Date((record.data as ConsentData).valid_until).toLocaleDateString('zh-CN')
const mediaPath = (id: string) => '/artists/assets/' + phase3Id(id) + '/content'
async function load() {
  await ui.run(async (i, signal) => {
    const base = await phase3<Foundation | null>(i, endpoint.value + '/foundation', { signal })
    signal.throwIfAborted()
    foundation.value = base
    look.value = foundation.value?.look_version_id ?? ''
    voice.value = foundation.value?.voice_version_id ?? ''
    if (!props.canManage) return
    async function records(kind: ArtistKind) {
      const all: ArtistRecord[] = [], seen = new Set<string>()
      let next: string | null = null
      do {
        const page: Page<ArtistRecord> = await listArtistRecords(i, props.person.id, kind, next, signal)
        all.push(...page.items.filter(r => r.avatar_id === props.avatar || kind === 'CONSENT' && !r.avatar_id))
        next = page.next_cursor
        if (next && seen.has(next)) throw new Error('资料分页无法核对。')
        if (next) seen.add(next)
      } while (next)
      return all
    }
    const [saved, group, serviceStates, lookRows, voiceRows, rights] = await Promise.all([
      phase3<CardPage>(i, withCursor(endpoint.value + '/card-imports', null), { signal }),
      phase3<Portrait | null>(i, endpoint.value + '/portraits', { signal }),
      phase3<ServiceStates>(i, '/artists/phase3/services', { signal }),
      records('LOOK'), records('VOICE'), props.self ? records('CONSENT') : Promise.resolve([]),
    ])
    signal.throwIfAborted()
    cards.value = saved.items; cardCursor.value = saved.next_cursor; services.value = serviceStates
    archiveGrants.value = (saved.archive_grants ?? []).filter(grant =>
      /^[a-f0-9-]{36}$/.test(grant.id) && Date.parse(grant.valid_until) > Date.now())
    observePortrait(group)
    variants.value = [...lookRows, ...voiceRows].filter(v => v.current_status === 'RECORDED')
    grants.value = rights.filter(v => v.kind === 'CONSENT' && v.current_status === 'APPROVED' && Date.parse(v.data.valid_from) <= Date.now() && Date.parse(v.data.valid_until) > Date.now())
  }, () => {})
}
watch(() => [endpoint.value, props.canManage], () => void load(), { immediate: true })
async function moreCards() {
  await ui.run((i, signal) => phase3<Page<Card>>(i, withCursor(endpoint.value + '/card-imports', cardCursor.value), { signal }), page => {
    cards.value = [...cards.value, ...page.items.filter(item => !cards.value.some(row => row.id === item.id))]
    cardCursor.value = page.next_cursor
  })
}

function observePortrait(group: Portrait | null) {
  if (portraits.value?.id !== group?.id || portraits.value?.object_version !== group?.object_version ||
      portraits.value?.status !== group?.status) {
    references.value = {}
    attach.value = ''
    smallPending.value = undefined
  }
  portraits.value = group
}
function canAttach(position: Position) {
  return referencePositions.value.includes(position)
}
function supplement(card: Card) {
  replacement.value = card
  photo.value = [...card.material.photo_asset_ids]
  document.value = card.material.document_asset_id
  video.value = card.material.display_video_asset_id
  cardConsent.value = card.material.consent_id
  source.value = card.material.source_note
}
function clearCard() {
  replacement.value = undefined
  photo.value = []; document.value = video.value = null; cardConsent.value = source.value = ''
}
function setAsset(file: { record_id: string }, kind = purpose.value, position = attach.value) {
  if (kind === 'ARTIST_PHOTO') {
    if (position) references.value = { ...references.value, [position]: file.record_id }
    else photo.value = [...new Set([...photo.value, file.record_id])].slice(0, 12)
  } else if (kind === 'ARTIST_CARD') document.value = file.record_id
  else if (kind === 'ARTIST_SHOWREEL') video.value = file.record_id
  notice.value = '私有材料已关联到当前表单。'
}
async function smallUpload(event?: Event) {
  const input = event?.target as HTMLInputElement | undefined
  const file = input?.files?.[0]
  if (input) input.value = ''
  const intent = { purpose: purpose.value, position: attach.value }
  if (file && !editable.value || !file && !smallPending.value) return
  await ui.run(async (i, signal) => {
    if (!props.canManage || !adult.value) throw new Error('请重新核对本档案的材料权限。')
    if (file) {
      let selected = file
      let media = (uploadPolicies[intent.purpose][2] as Record<string, string>)[file.name.split('.').pop()?.toLowerCase() ?? '']
      if (intent.position) {
        if (!canAttach(intent.position)) throw new Error('当前档案无法新增定妆照参考。')
        selected = await portraitJpeg(file, signal)
        media = 'image/jpeg'
      }
      if (!media || !Object.hasOwn(artistMediaTypes, media) || !selected.size || selected.size > 8 * 1024 * 1024) {
        throw new Error('请选择指定格式及 8 MiB 以内的小文件，原件也可以使用私有分片上传。')
      }
      signal.throwIfAborted()
      if (!props.canManage || !adult.value || purpose.value !== intent.purpose || attach.value !== intent.position) {
        throw new Error('当前办理范围已变化，请重新选择材料。')
      }
      smallPending.value = { file: selected, media: media as keyof typeof artistMediaTypes, ...intent, key: crypto.randomUUID() }
    }
    const pending = smallPending.value
    if (!pending || pending.position && !canAttach(pending.position)) throw new Error('当前档案无法上传这份材料。')
    const query = new URLSearchParams({ purpose: 'AVATAR_MATERIAL', media_type: pending.media })
    try {
      const asset = await postArtist(i, {
        path: '/artists/people/' + props.person.id + '/assets?' + query, label: '上传私有艺人素材', resultKind: 'ASSET',
        blob: pending.file, purpose: 'AVATAR_MATERIAL', mediaType: pending.media, ownerPartyId: props.person.owner_party_id,
      }, pending.key, signal)
      return { asset, pending }
    } catch (e) {
      const status = (e as { status?: number }).status
      if (!signal.aborted && status && status >= 400 && status < 500 && status !== 409) smallPending.value = undefined
      throw e
    }
  }, ({ asset, pending }) => { smallPending.value = undefined; setAsset({ record_id: asset.id }, pending.purpose, pending.position) })
}
async function write(operation: ReturnType<typeof command> | null) {
  const original = operation ?? portraitOperation.value
  const versionedPortrait = original && /\/portraits\/(supplements|resume)$/.test(original.path)
  const reviewed = portraits.value
  const before = versionedPortrait ? async (i: Phase3Identity, signal: AbortSignal) => {
    const fresh = await phase3<Portrait | null>(i, endpoint.value + '/portraits', { signal })
    signal.throwIfAborted()
    if (!fresh || fresh.id !== reviewed?.id || fresh.person_id !== props.person.id || fresh.avatar_id !== props.avatar ||
        !props.self || !props.canManage || !adult.value) {
      observePortrait(fresh)
      throw new Error('原定妆照任务或本人办理范围已变化，请重新核对。')
    }
    observePortrait(fresh)
    if (operation && (fresh.object_version !== operation.options.ifMatch ||
        (operation.path.endsWith('/resume') && fresh.status !== 'WAITING_SERVICE') ||
        (operation.path.endsWith('/supplements') &&
          !Object.keys((operation.options.body as { reference_assets: object }).reference_assets).every(key =>
            fresh.replaceable_positions?.includes(key as Position))))) {
      throw new Error('原任务状态或可补件位置已变化，请核对后再办理。')
    }
  } : undefined
  if (versionedPortrait) {
    portraitOperation.value = original
    portraitNotice.value = ''
  }
  await ui.write<Foundation | Card | Portrait>(operation, result => {
    if ('slots' in result) {
      observePortrait(result)
      references.value = {}
      attach.value = ''
      if (original?.path.endsWith('/supplements')) portraitNotice.value = '已补交参考图。本次操作只更新参考资料。'
      if (original?.path.endsWith('/resume') && result.status === 'WAITING_SERVICE') portraitNotice.value = '原任务仍在等待服务条件。'
    } else if ('material' in result) {
      cards.value = [result, ...cards.value.filter(card => card.id !== result.id)]
      clearCard()
    } else foundation.value = result
  }, before)
  if (!ui.pending.value) portraitOperation.value = null
}
function saveFoundation() {
  if (editable.value && look.value && voice.value) void write(command(endpoint.value + '/foundation', 'PUT', { look_version_id: look.value, voice_version_id: voice.value }, foundation.value?.object_version ?? 0))
}
function submitCard() {
  if (!editable.value || !photo.value.length || !cardConsent.value || !source.value.trim()) return
  const body: CardInput = { photo_asset_ids: photo.value, document_asset_id: document.value, display_video_asset_id: video.value, consent_id: cardConsent.value, source_note: source.value.trim() }
  if (replacement.value) body.replacement = { record_id: replacement.value.id, object_version: replacement.value.object_version }
  void write(command(endpoint.value + '/card-imports', 'POST', body))
}
function requestPortrait() {
  if (!editable.value || !props.self || portraits.value || !referenced.value || !portraitConsent.value) return
  void write(command(endpoint.value + '/portraits', 'POST', { reference_assets: references.value, consent_id: portraitConsent.value }))
}
function updatePortrait(action: 'resume' | 'supplements') {
  const group = portraits.value
  if (!editable.value || !props.self || !group) return
  if (action === 'resume' ? group.status !== 'WAITING_SERVICE' : !hasSupplements.value) return
  const body = action === 'resume' ? {} : { reference_assets: references.value }
  void write(command(endpoint.value + '/portraits/' + action, 'POST', body, group.object_version))
}
</script>

<template>
  <section class="supply-card">
    <div class="section-heading"><h2>数字人基础资产与模卡</h2><button type="button" class="outline" :disabled="ui.busy.value || ui.pending.value" @click="load">刷新档案</button></div>
    <ApiErrorAlert v-if="ui.error.value" :error="ui.error.value"/>
    <button v-if="ui.pending.value" type="button" class="outline" :disabled="ui.busy.value" @click="write(null)">恢复原提交与版本</button>
    <p>基础资产 · {{ foundation ? phase3Status(foundation.status) + ' · 第 ' + foundation.object_version + ' 版' : '当前没有已读取的归档' }}</p>
    <template v-if="canManage">
      <div class="trade-fields two">
        <label>真人造型版本<select v-model="look" :disabled="!editable"><option value="">选择已保存的照片版本</option><option v-for="record in looks" :key="record.id" :value="record.id">{{ variantLabel(record) }}</option></select></label>
        <label>本人声音版本<select v-model="voice" :disabled="!editable"><option value="">选择已保存的声音版本</option><option v-for="record in voices" :key="record.id" :value="record.id">{{ variantLabel(record) }}</option></select></label>
      </div>
      <p v-if="!looks.length || !voices.length">请从艺人档案保存造型和本人声音版本，使用对应的本人私档授权。</p>
      <button type="button" class="primary" :disabled="!editable || !look || !voice" @click="saveFoundation">归档这组真实脸声版本</button>
      <details class="supply-card">
        <summary>直接导入合规模卡或补件</summary>
        <template v-for="card in cards" :key="card.id">
          <p>{{ phase3Status(card.status) }} · 第 {{ card.object_version }} 版 · {{ card.material.source_note }} <span v-if="card.review_note">· {{ card.review_note }}</span></p>
          <button v-if="card.status === 'NEEDS_MATERIAL'" type="button" :disabled="!editable" @click="supplement(card)">补充此模卡原记录</button>
        </template>
        <button v-if="cardCursor" type="button" :disabled="ui.busy.value" @click="moreCards">读取更多模卡记录</button>
        <p>已选 {{ photo.length }} 张照片<span v-if="document"> · PDF</span><span v-if="video"> · 展示视频</span><span v-if="replacement"> · 补件第 {{ replacement.object_version }} 版</span></p>
        <div class="supply-actions">
          <button v-if="photo.length" type="button" class="outline" :disabled="!editable" @click="photo = []">更换照片组</button>
          <button v-if="document" type="button" class="outline" :disabled="!editable" @click="document = null">移除 PDF 引用</button>
          <button v-if="video" type="button" class="outline" :disabled="!editable" @click="video = null">移除短片引用</button>
          <button type="button" class="outline" :disabled="!editable" @click="clearCard">清空模卡表单</button>
        </div>
        <label>本人私档授权<select v-model="cardConsent" :disabled="!editable"><option value="">选择当前有效授权</option><option v-for="grant in archiveGrants" :key="grant.id" :value="grant.id">本人私档授权 · 至 {{ new Date(grant.valid_until).toLocaleDateString('zh-CN') }}</option></select></label>
        <label>真实来源与许可说明<textarea v-model="source" maxlength="2000" :disabled="!editable"/></label>
        <button type="button" class="primary" :disabled="!editable || !photo.length || !cardConsent || !source.trim()" @click="submitCard">{{ replacement ? '提交原模卡补件' : '送审现成模卡' }}</button>
      </details>
      <details class="supply-card">
        <summary>免费标准棚拍 · {{ portraits ? phase3Status(portraits.status) : '查看申请' }}</summary>
        <p v-if="services">图片服务 · {{ phase3Status(services.image_generation) }}；内容审核 · {{ phase3Status(services.content_review) }}</p>
        <p v-if="portraitNotice" role="status">{{ portraitNotice }}</p>
        <template v-if="portraits">
          <div v-for="slot in portraits.slots" :key="slot.position">
            <p>{{ positions[slot.position] }} · {{ phase3Status(slot.state) }} · 已记录 {{ slot.attempts.length }}/{{ portraits.max_attempts_per_position }} 次</p>
            <p v-if="self && portraits.status === 'DELIVERED' && slot.candidate_asset_id && slot.candidate_asset_id === portraits.suggested_cover_asset_id">私有建议封面</p>
            <p v-if="referencePositions.includes(slot.position)">{{ references[slot.position] ? '已选择替换参考' : '可从下方上传替换参考' }}</p>
            <Phase3PrivateAsset v-if="self && portraits.status === 'DELIVERED' && slot.candidate_asset_id" :path="mediaPath(slot.candidate_asset_id)" :label="positions[slot.position]" :revision="portraits.object_version"/>
          </div>
          <button v-if="self && referencePositions.length" type="button" :disabled="!editable || !hasSupplements" @click="updatePortrait('supplements')">提交已选参考图补件</button>
          <button v-if="self && portraits.status === 'WAITING_SERVICE'" type="button" :disabled="!editable" @click="updatePortrait('resume')">核对原任务并继续</button>
        </template>
        <template v-else-if="self">
          <p>请从下方选择三个不同位置的参考。可解码的照片会在本机转为 JPEG 副本，长边不超过 3072 像素、每张不超过 8 MiB。原文件保留在设备上。</p>
          <p v-for="(label, position) in positions" :key="position">{{ label }} · {{ references[position] ? '已选择素材' : '待补参考' }}</p>
          <label>本人另行生成授权<select v-model="portraitConsent" :disabled="!editable"><option value="">选择当前有效授权</option><option v-for="grant in generationGrants" :key="grant.id" :value="grant.id">{{ grantLabel(grant) }}</option></select></label>
          <button type="button" class="primary" :disabled="!editable || foundation?.status !== 'READY' || !referenced || !portraitConsent" @click="requestPortrait">申请一组免费定妆照</button>
        </template>
        <p v-else>此版本的申请由艺人本人用自己的身份确认。</p>
      </details>
      <details class="supply-card">
        <summary>上传并关联模卡、短片或定妆照参考</summary>
        <label>材料类型<select v-model="purpose" :disabled="!editable" @change="attach = ''"><option value="ARTIST_PHOTO">真人照片</option><option value="ARTIST_CARD">已有模卡 PDF</option><option value="ARTIST_SHOWREEL">已有形象短片</option></select></label>
        <label v-if="purpose === 'ARTIST_PHOTO'">照片用途<select v-model="attach" :disabled="!editable"><option value="">模卡照片</option><option v-for="position in referencePositions" :key="position" :value="position">{{ positions[position] }}参考</option></select></label>
        <label>{{ attach ? '选图并生成私有 JPEG 参考' : '小文件直接上传（≤8 MiB）' }}<input type="file" :accept="attach ? portraitSourceAccept : Object.keys(uploadPolicies[purpose][2]).map(ext => '.' + ext).join(',')" :disabled="!editable" @change="smallUpload"></label>
        <button v-if="smallPending" type="button" :disabled="ui.busy.value" @click="smallUpload()">恢复原小文件</button>
        <Phase3Transfer v-if="!attach" :key="purpose" :target="person.id" :purpose="purpose" :disabled="!editable" @completed="setAsset"/>
        <p v-if="notice" role="status">{{ notice }}</p>
      </details>
    </template>
  </section>
</template>
