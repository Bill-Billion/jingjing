<script setup lang="ts">
import { ref, watch } from 'vue'
import { readHandoverMaterial, stageIndependentReviewVideo } from '@/api/phase3ProductionRead'
import { privatePhase3 } from '@/api/modules/phase3'
import { usePhase3 } from '@/composables/usePhase3'
import ApiErrorAlert from './ApiErrorAlert.vue'

const props = defineProps<{ path: string; label: string; independent?: boolean; revision?: number; reviewVideo?: boolean; handover?: boolean; contentSha256?: string }>()
const url = ref(''), mime = ref('')
let discard: (() => Promise<void>) | undefined
function revoke() {
  if (url.value) URL.revokeObjectURL(url.value)
  url.value = mime.value = ''
  void discard?.()
  discard = undefined
}
const ui = usePhase3(revoke, () => [props.path, props.revision, props.independent, props.reviewVideo, props.handover, props.contentSha256].join(':'))
watch(() => ui.error.value, error => { if (error) revoke() })
async function read(save: boolean) {
  revoke()
  await ui.run(async (i, signal) => {
    if (props.handover) {
      if (!props.contentSha256) throw new Error('缺少素材校验值，请重新读取交接记录。')
      return { file: await readHandoverMaterial(i, props.path, signal, props.contentSha256) }
    }
    if (!props.reviewVideo) return { file: await privatePhase3(i, props.path, !!props.independent, signal) }
    const staged = await stageIndependentReviewVideo(i, props.path, signal)
    if (signal.aborted) { await staged.discard(); signal.throwIfAborted() }
    return staged
  }, result => {
    const file = result.file
    discard = 'discard' in result ? result.discard : undefined
    url.value = URL.createObjectURL(file)
    mime.value = file.type
    if (save) {
      const link = document.createElement('a')
      link.href = url.value
      link.download = props.label + '.' + (file.type.split('/')[1]?.replace('jpeg', 'jpg').replace('mpeg', 'mp3') || 'bin')
      link.click()
    }
  })
}
</script>

<template>
  <div class="phase3-private">
    <strong>{{ label }}</strong>
    <div class="supply-actions">
      <button type="button" class="outline" :disabled="ui.busy.value" @click="read(false)">读取预览</button>
      <button type="button" class="outline" :disabled="ui.busy.value" @click="read(true)">重新核权并保存</button>
      <button v-if="url" type="button" class="outline" @click="revoke">关闭预览</button>
    </div>
    <ApiErrorAlert v-if="ui.error.value" :error="ui.error.value"/>
    <img v-if="url && mime.startsWith('image/')" :src="url" :alt="label">
    <video v-else-if="url && mime.startsWith('video/')" :src="url" controls preload="metadata"/>
    <audio v-else-if="url && mime.startsWith('audio/')" :src="url" controls preload="metadata"/>
    <p v-else-if="url">已读取私有文件，可重新核权并保存后查看。</p>
  </div>
</template>
<style scoped>
.phase3-private img, .phase3-private video { display: block; max-width: 100%; max-height: 360px; object-fit: contain; }
.phase3-private audio { max-width: 100%; }
</style>
