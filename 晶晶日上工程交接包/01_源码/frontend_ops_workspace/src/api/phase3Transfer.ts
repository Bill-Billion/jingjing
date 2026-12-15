import { phase3, command, transfersPath, phase3Id, type Phase3Identity, type Transfer, type Part } from './modules/phase3'
import { sha256File } from './sha256Stream'
import { newIdempotencyKey } from './client'
import { withTransferCheckpoint, type TransferCheckpoint, type TransferOperation } from './phase3TransferRecovery'

export const partSize = 8 * 1024 * 1024
export const legacyUploadLimit = 50 * 1024 * 1024
export const uploadPolicies = {
  ARTIST_PHOTO: ['ARTIST', 20 * 1024 * 1024, { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif' }],
  ARTIST_VOICE: ['ARTIST', 25 * 1024 * 1024, { wav: 'audio/wav', mp3: 'audio/mpeg', m4a: 'audio/x-m4a' }],
  ARTIST_CARD: ['ARTIST', 20 * 1024 * 1024, { pdf: 'application/pdf' }],
  ARTIST_SHOWREEL: ['ARTIST', 200000000, { mp4: 'video/mp4' }],
  AUDITION_VIDEO: ['ARTIST', 200000000, { mp4: 'video/mp4' }],
  PROJECT_PREVIEW: ['PRODUCTION', 500000000, { mp4: 'video/mp4' }],
  PROJECT_FINAL: ['PRODUCTION', 2000000000, { mp4: 'video/mp4' }],
  PROJECT_DOCUMENT: ['PRODUCTION', 20 * 1024 * 1024, { txt: 'text/plain', pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }],
} as const
export type Purpose = keyof typeof uploadPolicies

export function partLength(total: number, number: number) {
  if (!Number.isInteger(number) || number < 1 || number > Math.ceil(total / partSize)) throw new Error('分片编号超出文件范围。')
  return Math.min(partSize, total - (number - 1) * partSize)
}

export function signedPartOptions(part: Part, number: number, byteSize: number, now = Date.now()) {
  const url = new URL(part.url)
  const expires = Date.parse(part.expires_at)
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || part.method !== 'PUT'
    || part.part_number !== number || !Number.isFinite(expires) || expires <= now) throw new Error('分片授权已失效，请恢复原上传。')
  const headers: Record<string, string> = {}
  for (const [name, value] of Object.entries(part.headers)) {
    const key = name.toLowerCase()
    if (key === 'content-length') {
      if (value !== String(byteSize)) throw new Error('分片签名长度与文件不一致。')
      continue
    }
    if (!/^(?:content-type|content-md5|x-oss-[a-z0-9-]+)$/.test(key)) throw new Error('分片授权包含未支持的请求头。')
    headers[name] = value
  }
  return { url: url.href, headers }
}

export function putPart(part: Part, number: number, blob: Blob, signal: AbortSignal, progress: (sent: number) => void) {
  const { url, headers } = signedPartOptions(part, number, blob.size)
  signal.throwIfAborted()
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    const abort = () => xhr.abort()
    const cleanup = () => signal.removeEventListener('abort', abort)
    const failed = () => { cleanup(); reject(new Error('分片传输未确认，恢复时将重新核对存储端记录。')) }
    xhr.open('PUT', url)
    xhr.withCredentials = false
    xhr.timeout = 120000
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value)
    xhr.upload.onprogress = event => { if (event.lengthComputable && event.total === blob.size) progress(event.loaded) }
    xhr.onerror = xhr.ontimeout = xhr.onabort = failed
    xhr.onload = () => { if (xhr.status < 200 || xhr.status >= 300) failed(); else { cleanup(); resolve() } }
    signal.addEventListener('abort', abort, { once: true })
    xhr.send(blob)
  })
}

const recovery = (version: number): TransferOperation => ({ key: newIdempotencyKey(), version })

function mayCancel(state: Transfer, finish?: TransferOperation) {
  if (state.reason_code === 'TRANSFER_COMPLETION_UNKNOWN') return false
  if (!['WAITING_SERVICE', 'UPLOADING', 'UNKNOWN', 'FAILED', 'CANCELLED'].includes(state.status)) return false
  return !finish || state.status === 'FAILED' || state.status === 'UPLOADING'
    && (state.object_version > finish.version || Date.parse(state.expires_at) <= Date.now())
}

export class MultipartTransfer {
  state: Transfer | null = null
  private digest: string | null = null
  private readonly policy: typeof uploadPolicies[Purpose]
  private readonly media: string
  private checkpoint?: TransferCheckpoint
  get cancelling() { return !!this.checkpoint?.cancel }
  get cancellable() {
    return this.cancelling || !!this.state && mayCancel(this.state, this.checkpoint?.finish)
  }

  constructor(readonly target: string, readonly purpose: Purpose, readonly file: File) {
    this.policy = uploadPolicies[purpose]
    const extension = file.name.split('.').pop()?.toLowerCase() ?? ''
    this.media = (this.policy[2] as Record<string, string>)[extension] ?? ''
    if (!this.media || file.size < 1 || file.size > this.policy[1]) throw new Error('文件格式或大小超出此用途限制。')
    phase3Id(target)
  }

  async run(i: Phase3Identity, signal: AbortSignal, progress: (sent: number, stage: 'hash' | 'put') => void, cancel = false) {
    this.digest ??= await sha256File(this.file, partSize, signal, bytes => progress(bytes, 'hash'))
    const digest = this.digest
    return withTransferCheckpoint(i, this.target, this.purpose, this.file.size, digest, this.media, signal, async (saved, save) => {
      if (cancel && !saved?.id) throw new Error('请先核对原上传任务。')
      let row = saved ?? { startKey: newIdempotencyKey() }
      const persist = (next: TransferCheckpoint) => { save(next); row = this.checkpoint = next }
      this.checkpoint = row

      const path = () => transfersPath + '/' + phase3Id(row.id ?? '')
      const post = (url: string, body: unknown, key: string, version?: number) =>
        phase3<Transfer>(i, url, { method: 'POST', body, idempotencyKey: key, ifMatch: version, signal })
      const observe = (state: Transfer) => {
        signal.throwIfAborted()
        if ((row.id && state.id !== row.id) || !Number.isSafeInteger(state.object_version) || state.object_version < 1) {
          throw new Error('上传回执无法核对。')
        }
        phase3Id(state.id)
        if (state.status === 'COMPLETE') {
          if (state.file?.target_kind !== this.policy[0] || state.file.integrity !== 'VERIFIED') {
            throw new Error('上传结果的用途或完整性无法核对。')
          }
          phase3Id(state.file.record_id)
        }
        return this.state = state
      }

      if (row.id) observe(await phase3<Transfer>(i, path(), { signal }))
      if (!row.id || this.state?.status === 'WAITING_SERVICE' && !cancel && !row.cancel) {
        persist(row) // Write ahead of the first POST, including when no transfer ID is known yet.
        const started = observe(await post(transfersPath, {
          target_kind: this.policy[0], target_id: this.target, purpose: this.purpose,
          media_type: this.media, byte_size: this.file.size, content_sha256: digest,
        }, row.startKey))
        if (!row.id) persist({ ...row, id: started.id })
        if (started.status === 'UPLOADING') observe(await phase3<Transfer>(i, path(), { signal }))
      }
      const state = this.state!
      if (state.status === 'COMPLETE') return state
      if (state.status === 'CANCELLED' && state.reason_code !== 'TRANSFER_ABORT_PENDING') {
        save(null)
        return state
      }
      if (row.cancel || cancel) {
        if (!mayCancel(state, row.finish)) return state
        const operation = row.cancel && (row.cancel.version === state.object_version || state.status === 'CANCELLED')
          ? row.cancel : cancel && state.status !== 'CANCELLED' ? recovery(state.object_version) : null
        if (!operation) throw new Error('取消时的记录版本已变化。请核对后再次确认取消。')
        persist({ startKey: row.startKey, id: row.id, cancel: operation })
        const cancelled = observe(await post(path() + '/cancel', {}, operation.key, operation.version))
        if (cancelled.status === 'CANCELLED' && cancelled.reason_code !== 'TRANSFER_ABORT_PENDING') save(null)
        return cancelled
      }
      if (state.status === 'VERIFYING' || state.reason_code === 'TRANSFER_COMPLETION_UNKNOWN') {
        if (!row.finish) throw new Error('缺少原完成凭据，请核对原上传。')
        return observe(await post(path() + '/complete', {}, row.finish.key, row.finish.version))
      }
      if (state.status !== 'UPLOADING') return state
      const expiry = Date.parse(state.expires_at)
      if (state.part_size !== partSize || !Number.isFinite(expiry) || expiry <= Date.now()) {
        throw new Error('上传任务已过期或分片规格无法核对。')
      }
      const received = new Set<number>()
      let sent = 0
      for (const item of state.received_parts) {
        if (received.has(item.part_number) || item.byte_size !== partLength(this.file.size, item.part_number)) throw new Error('已有分片无法核对。')
        received.add(item.part_number)
        sent += item.byte_size
      }
      progress(sent, 'put')
      const count = Math.ceil(this.file.size / partSize)
      for (let n = 1; n <= count; n++) {
        signal.throwIfAborted()
        if (received.has(n)) continue
        const operation = command(path() + '/parts', 'POST', { part_number: n }, state.object_version)
        const info = await phase3<Part>(i, operation.path, { ...operation.options, signal })
        const length = partLength(this.file.size, n), offset = (n - 1) * partSize
        await putPart(info, n, this.file.slice(offset, offset + length), signal, bytes => progress(sent + bytes, 'put'))
        sent += length
        progress(sent, 'put')
      }
      const operation = row.finish?.version === state.object_version ? row.finish : recovery(state.object_version)
      persist({ ...row, finish: operation })
      return observe(await post(path() + '/complete', {}, operation.key, operation.version))
    })
  }

  cancel(i: Phase3Identity, signal: AbortSignal) { return this.run(i, signal, () => {}, true) }
}
