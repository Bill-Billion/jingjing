import { API_BASE, ApiError, newRequestId } from './client'
import { phase3Id, phase3Options, type Phase3Identity } from './modules/phase3'
import { partSize, uploadPolicies } from './phase3Transfer'
import { sha256File } from './sha256Stream'

const handoverMedia = /^(?:image\/(?:jpeg|png|webp|heic|heif)|audio\/(?:wav|mpeg|mp4|x-m4a)|video\/mp4|application\/(?:pdf|octet-stream)|text\/plain)$/

async function privateRange(i: Phase3Identity, path: string, start: number, end: number,
  size: number | null, signal: AbortSignal, independent = false, expectedMedia = 'video/mp4',
  maxSize: number = uploadPolicies.ARTIST_SHOWREEL[1]) {
  const scope = phase3Options(i, independent, signal)
  signal.throwIfAborted()
  const response = await fetch(API_BASE + path, {
    cache: 'no-store', credentials: 'omit', redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
    headers: { Authorization: 'Bearer ' + scope.token,
      ...(scope.actingParty ? { 'X-Acting-Party': scope.actingParty } : {}),
      'X-Request-Id': newRequestId(), Range: 'bytes=' + start + '-' + end },
  })
  const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('Content-Range') ?? '')
  const media = response.headers.get('Content-Type')?.split(';')[0] ?? ''
  const total = Number(range?.[3]), actualEnd = Math.min(end, total - 1)
  const count = actualEnd - start + 1
  if (response.status !== 206 || !range || !Number.isSafeInteger(total) || total < 1
      || total > (size ?? maxSize) || (size !== null && total !== size)
      || Number(range[1]) !== start || Number(range[2]) !== actualEnd || count < 1 || count > partSize
      || (expectedMedia ? media !== expectedMedia : !handoverMedia.test(media))
      || response.headers.get('Content-Length') !== String(count) || !response.body) {
    await response.body?.cancel().catch(() => {})
    throw new ApiError({ status: response.status, code: 'PRIVATE_CONTENT_MISMATCH', message: '当前私有文件访问或分段校验失败，未保留文件。' })
  }
  const bytes = new Uint8Array(count)
  const reader = response.body.getReader()
  let offset = 0
  try {
    for (;;) {
      signal.throwIfAborted()
      const chunk = await reader.read()
      if (chunk.done) break
      if (chunk.value.byteLength > count - offset) throw new Error('文件分段长度不符，未保留文件。')
      bytes.set(chunk.value, offset)
      offset += chunk.value.byteLength
    }
    if (offset !== count) throw new Error('文件分段长度不符，未保留文件。')
    return { bytes, total, media }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

async function stageVideo(signal: AbortSignal, store: (sink: FileSystemWritableFileStream) => Promise<number>, digest?: string) {
  if (!navigator.storage?.getDirectory) throw new Error('当前浏览器无法分段暂存该文件，请使用支持私有本地存储的浏览器。')
  const root = await navigator.storage.getDirectory()
  signal.throwIfAborted()
  const name = 'jx-p3-' + crypto.randomUUID() + '.mp4'
  const handle = await root.getFileHandle(name, { create: true })
  const discard = () => root.removeEntry(name).catch(() => undefined)
  try {
    const sink = await handle.createWritable()
    let size: number
    try {
      size = await store(sink)
      signal.throwIfAborted()
      await sink.close()
    } catch (error) {
      await sink.abort().catch(() => undefined)
      throw error
    }
    const file = await handle.getFile()
    if (file.size !== size || digest && await sha256File(file, partSize, signal, () => {}) !== digest) {
      throw new Error('文件完整性无法核对，未保留文件。')
    }
    signal.throwIfAborted()
    return { file: new File([file], name, { type: 'video/mp4' }), discard }
  } catch (error) {
    await discard()
    throw error
  }
}

export function stageProductionFile(i: Phase3Identity, version: string, variant: 'preview' | 'final',
  metadata: {byte_size: number; media_type: string; content_sha256: string}, signal: AbortSignal, independent = false) {
  const size = metadata.byte_size
  if (!Number.isSafeInteger(size) || size < 1 || size > uploadPolicies.PROJECT_FINAL[1]
      || metadata.media_type !== 'video/mp4' || !/^[0-9a-f]{64}$/.test(metadata.content_sha256)) {
    throw new Error('制作文件规格无法核对。')
  }
  const path = '/production/versions/' + phase3Id(version) + '/content?variant=' + variant
  return stageVideo(signal, async sink => {
    for (let start = 0; start < size; start += partSize) {
      const end = Math.min(start + partSize, size) - 1
      await sink.write((await privateRange(i, path, start, end, size, signal, independent)).bytes)
    }
    return size
  }, metadata.content_sha256)
}

export function stageIndependentReviewVideo(i: Phase3Identity, path: string, signal: AbortSignal) {
  if (!/^\/artists\/phase3\/review-assets\/[a-f0-9-]{36}\/[a-f0-9-]{36}$/.test(path)) {
    throw new Error('审验材料范围无法核对。')
  }
  return stageVideo(signal, async sink => {
    const first = await privateRange(i, path, 0, partSize - 1, null, signal, true)
    await sink.write(first.bytes)
    for (let start = first.bytes.length; start < first.total; start += partSize) {
      const end = Math.min(start + partSize, first.total) - 1
      await sink.write((await privateRange(i, path, start, end, first.total, signal, true)).bytes)
    }
    return first.total
  })
}

export async function readHandoverMaterial(i: Phase3Identity, path: string, signal: AbortSignal, digest?: string) {
  if (!/^\/production\/projects\/[a-f0-9-]{36}\/handover\/materials\/[a-f0-9-]{36}\/content$/.test(path)) {
    throw new Error('项目材料范围无法核对。')
  }
  const first = await privateRange(i, path, 0, partSize - 1, null, signal, false, '', 25 * 1024 * 1024)
  const parts: BlobPart[] = [first.bytes]
  for (let start = first.bytes.length; start < first.total; start += partSize) {
    const end = Math.min(start + partSize, first.total) - 1
    parts.push((await privateRange(i, path, start, end, first.total, signal, false, first.media)).bytes)
  }
  signal.throwIfAborted()
  const file = new Blob(parts, { type: first.media })
  if (digest !== undefined && (!/^[0-9a-f]{64}$/.test(digest) ||
      await sha256File(file, partSize, signal, () => {}) !== digest)) {
    throw new ApiError({ status: 503, code: 'PRIVATE_CONTENT_MISMATCH', message: '素材完整性校验失败，请重新读取。' })
  }
  return file
}
