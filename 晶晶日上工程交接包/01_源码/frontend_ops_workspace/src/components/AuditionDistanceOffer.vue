<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { command, phase3 } from '@/api/modules/phase3'
import { usePhase3 } from '@/composables/usePhase3'
import ApiErrorAlert from './ApiErrorAlert.vue'

const props = defineProps<{ id: string; eligible: boolean; hasSlot: boolean; disabled: boolean }>()
interface Location { offer_id: string; object_version: number; enabled: boolean; notice_version: string }
const value = ref<Location | null>(null)
const confirmed = ref(false)
const ui = usePhase3(() => { value.value = null; confirmed.value = false }, () => props.id)
const path = computed(() => '/auditions/offers/' + props.id + '/distance-location')
function checked(data: Location) {
  if (data.offer_id !== props.id || !Number.isInteger(data.object_version) || data.object_version < 0 ||
      typeof data.enabled !== 'boolean' || data.notice_version !== 'audition-distance-v1') {
    throw new Error('地点声明回执无法核对。')
  }
  // The GET may contain the self-only grid. Keep only the public-use status in UI.
  return { offer_id: data.offer_id, object_version: data.object_version, enabled: data.enabled, notice_version: data.notice_version }
}
async function load() {
  value.value = null
  await ui.run(async (i, signal) => checked(await phase3<Location>(i, path.value, { signal })), data => value.value = data)
}
watch(path, () => void load(), { immediate: true })

async function change() {
  const before = value.value
  if (!before || !confirmed.value || !props.eligible || !props.hasSlot || props.disabled) return
  let operation: ReturnType<typeof command> | null = null
  await ui.run(async (_i, signal) => {
    if (!navigator.geolocation) throw new Error('该设备无法取得位置，可继续使用原服务城市。')
    const sample = await new Promise<GeolocationPosition>((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve,
      () => reject(new Error('未取得可用位置，可继续使用原服务城市。')), { enableHighAccuracy: false, maximumAge: 0, timeout: 12000 }))
    signal.throwIfAborted()
    const latitude = Math.round(sample.coords.latitude * 100)
    const longitude = Math.round(sample.coords.longitude * 100)
    if (!Number.isInteger(latitude) || Math.abs(latitude) > 9000 || !Number.isInteger(longitude) || Math.abs(longitude) > 18000) {
      throw new Error('本次位置无法核对。')
    }
    return command(path.value, 'POST', {
      enabled: true,
      grid: { latitude_grid: latitude, longitude_grid: Math.abs(latitude) === 9000 ? 0 : longitude === 18000 ? -18000 : longitude },
      consent: { purpose: 'PUBLIC_AUDITION_DISTANCE', notice_version: 'audition-distance-v1', accepted: true },
    }, before.object_version)
  }, data => { operation = data })
  if (operation) await write(operation)
}
async function write(operation: ReturnType<typeof command> | null) {
  await ui.write<Location>(operation, data => { value.value = checked(data); confirmed.value = false })
}
</script>
<template>
  <section class="supply-card">
    <h2>自愿加入附近试镜</h2>
    <p>仅在已公开的正规试镜服务点办理。浏览器在本地将坐标粗化成约 0.01 度格点，用于公开附近排序。城市、价格和预约沿原方案。</p>
    <p v-if="value">{{ value.enabled ? eligible && hasSlot ? '已声明近似服务点 · 每次查询重新核权' : '已有声明 · 暂无当前公开线下时段' : value.object_version ? '已撤回近似服务点' : '未声明近似服务点' }}</p>
    <ApiErrorAlert v-if="ui.error.value" :error="ui.error.value"/>
    <label v-if="value && eligible && hasSlot"><input v-model="confirmed" type="checkbox" :disabled="disabled || ui.busy.value || ui.pending.value">我当前在已公开的正规试镜服务点，同意本次位置用途</label>
    <div class="supply-actions">
      <button v-if="value && eligible && hasSlot && !ui.pending.value" type="button" class="primary" :disabled="!confirmed || disabled || ui.busy.value" @click="change">{{ value.enabled ? '更新近似声明' : '自愿声明近似服务点' }}</button>
      <button v-if="value?.enabled && !ui.pending.value" type="button" class="outline" :disabled="disabled || ui.busy.value" @click="write(command(path, 'POST', {enabled:false}, value.object_version))">撤回并清除地点</button>
      <button v-if="ui.pending.value" type="button" class="outline" :disabled="disabled || ui.busy.value" @click="write(null)">恢复原请求</button>
      <button type="button" class="outline" :disabled="disabled || ui.busy.value" @click="load">重新读取地点声明</button>
    </div>
  </section>
</template>
