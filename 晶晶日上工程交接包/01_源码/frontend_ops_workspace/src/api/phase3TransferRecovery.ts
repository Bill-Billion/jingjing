import { API_BASE } from './client'
import { phase3Id, phase3Options, type Phase3Identity } from './modules/phase3'
import { sha256File } from './sha256Stream'

export interface TransferOperation { key: string; version: number }
export interface TransferCheckpoint {
  startKey: string
  id?: string
  finish?: TransferOperation
  cancel?: TransferOperation
}

const keyPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/

function operation(value: unknown): TransferOperation {
  const entry = value as TransferOperation
  if (!entry || typeof entry.key !== 'string' || !keyPattern.test(entry.key) || !Number.isSafeInteger(entry.version) || entry.version < 1) {
    throw new Error('本地上传恢复记录无法核对。')
  }
  return { key: entry.key, version: entry.version }
}

export async function withTransferCheckpoint<T>(
  identity: Phase3Identity, target: string, purpose: string, size: number, digest: string,
  media: string, signal: AbortSignal,
  run: (saved: TransferCheckpoint | null, save: (row: TransferCheckpoint | null) => void) => Promise<T>,
): Promise<T> {
  phase3Options(identity, false, signal)
  const scope = JSON.stringify([API_BASE, identity.accountId, identity.partyId, target, purpose, size, digest])
  const key = 'pm04.multipart.vue.v1.' + await sha256File(new Blob([scope]), 1024, signal, () => {})
  if (!globalThis.navigator?.locks) throw new Error('当前浏览器无法安全锁定本地上传恢复记录。')
  return navigator.locks.request(key, { ifAvailable: true }, async lock => {
    if (!lock) throw new Error('同一文件正在另一页面办理，请稍后恢复原上传。')
    signal.throwIfAborted()
    let saved: TransferCheckpoint | null = null
    // Remember only the content type fingerprint needed to reconstruct the original start.
    const mediaKey = await sha256File(new Blob([media]), 1024, signal, () => {})
    try {
      const raw = localStorage.getItem(key)
      if (raw !== null) {
        const row = JSON.parse(raw)
        if (row.mediaKey !== mediaKey || typeof row.startKey !== 'string' || !keyPattern.test(row.startKey)
          || (!row.id && (row.finish || row.cancel)) || (row.finish && row.cancel)) throw new Error()
        saved = { startKey: row.startKey, ...(row.id ? { id: phase3Id(row.id) } : {}),
          ...(row.finish ? { finish: operation(row.finish) } : {}), ...(row.cancel ? { cancel: operation(row.cancel) } : {}) }
      }
    } catch {
      throw new Error('无法读取原上传恢复记录，请核对本地存储与所选文件格式。')
    }
    return run(saved, row => {
      signal.throwIfAborted()
      try {
        if (row) localStorage.setItem(key, JSON.stringify({ ...row, mediaKey }))
        else localStorage.removeItem(key)
      } catch { throw new Error('无法保存本地上传恢复记录，已暂停本次操作。') }
    })
  })
}
