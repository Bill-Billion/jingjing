import { ApiError, newIdempotencyKey, outcomeUnknown, request, requestBytes, type RequestOptions } from '../client'

export interface Phase3Identity { token: string; accountId: string; partyId: string | null }
export interface Page<T> { items: T[]; next_cursor: string | null }
export interface Versioned { object_version: number }
export interface Foundation extends Versioned { status: 'READY' | 'RESTRICTED'; look_version_id: string; voice_version_id: string }
export interface CardInput {
  photo_asset_ids: string[]; document_asset_id: string | null; display_video_asset_id: string | null
  consent_id: string; source_note: string; replacement?: { record_id: string; object_version: number }
}
export interface Card extends Versioned { id: string; status: string; material: CardInput; review_note: string | null }
export const positions = { FRONT_HALF: '正面半身', FRONT_FULL: '正面全身', SIDE_HEAD: '侧面头肩' } as const
export type Position = keyof typeof positions
export type PortraitDecision = 'APPROVE' | 'RETURN' | 'REGENERATE'
export interface Slot { position: Position; state: string; candidate_asset_id: string | null; attempts: { number: number; status: string; candidate_asset_id: string | null; error_code: string | null }[] }
export interface Portrait extends Versioned {
  id: string; status: string; template_revision: string; source_version: number
  max_attempts_per_position: number; slots: Slot[]; allowed_actions: PortraitDecision[]
  reference_assets?: Record<Position, string>
}
export type ReviewKind = 'CARD_IMPORT' | 'PORTRAIT_GROUP'
export interface ReviewRow extends Versioned { id: string; subject_name: string; kind: ReviewKind; status: string }
export interface ActorChoice { account_id: string; display_name: string; role_code: string }
export interface Material { asset_id: string; variant_id: string; consent_id: string; title: string }
export type HandoverAction = 'RECEIVED' | 'ASSISTED_DISPATCH' | 'ASSISTED_RECEIPT' | 'REQUEST_SUPPLEMENT'
export interface HandoverInput { mode: 'DIRECT' | 'OPERATOR_ASSISTED'; external_team_label: string | null; materials: Material[] }
export interface Handover extends Versioned, HandoverInput {
  project_id: string; order_id: string; allowed_actions: HandoverAction[]
  events: { id: string; action: HandoverAction; note: string; recorded_at: string; actor_account_id: string; asset_ids: string[] }[]
}
export interface Transfer extends Versioned {
  id: string; status: string; part_size: number; expires_at: string; reason_code: string | null
  received_parts: { part_number: number; byte_size: number }[]
  file: { record_id: string; target_kind: 'ARTIST' | 'PRODUCTION'; integrity: 'VERIFIED'; moderation: 'PENDING' | 'APPROVED' | 'REJECTED' } | null
}
export interface Part { part_number: number; url: string; method: 'PUT'; headers: Record<string, string>; expires_at: string }
export interface ServiceStates { storage: string; image_generation: string; content_review: string }

const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
export function phase3Id(value: string) {
  if (!idPattern.test(value)) throw new Error('记录编号无效，请从原档案或项目进入。')
  return value
}
export const artistScope = (person: string, avatar: string) => '/artists/people/' + phase3Id(person) + '/avatars/' + phase3Id(avatar)
export const projectScope = (project: string) => '/production/projects/' + phase3Id(project)
export const reviewPath = (kind: ReviewKind, id: string) => '/artists/phase3/' + (kind === 'CARD_IMPORT' ? 'card-imports/' : 'portrait-groups/') + phase3Id(id)
export const transfersPath = '/media/transfers'
export function withCursor(path: string, cursor: string | null, kind?: ReviewKind) {
  const params = new URLSearchParams({ limit: '20' })
  if (cursor) params.set('cursor', phase3Id(cursor))
  if (kind) params.set('kind', kind)
  return path + '?' + params
}

export function phase3Options(identity: Phase3Identity, account: boolean, signal?: AbortSignal): RequestOptions {
  if (!identity.token || !idPattern.test(identity.accountId) || (!account && !idPattern.test(identity.partyId ?? ''))) {
    throw new Error('请核对登录及当前办理身份。')
  }
  return { token: identity.token, actingParty: account ? null : identity.partyId, signal, cache: 'no-store' }
}

export async function phase3<T>(
  i: Phase3Identity, path: string, options: RequestOptions = {}, account = false,
): Promise<T> {
  const scope = phase3Options(i, account, options.signal)
  const { data, meta } = await request<T>(path, { ...options, ...scope })
  if (meta?.actor?.account_id !== i.accountId || meta.acting_party !== scope.actingParty || !meta.request_id) {
    throw new ApiError({ status: 200, code: 'UNEXPECTED_RESPONSE_SHAPE', message: '无法核对回执身份，请重新读取。' })
  }
  return data
}

export function privatePhase3(i: Phase3Identity, path: string, account: boolean, signal?: AbortSignal) {
  return requestBytes(path, phase3Options(i, account, signal), 'phase3-private')
}

export interface Command { path: string; options: RequestOptions; account: boolean }
export function command(path: string, method: 'POST' | 'PUT', body: unknown, version?: number, account = false): Command {
  return { path, options: { method, body: JSON.parse(JSON.stringify(body)), ifMatch: version, idempotencyKey: newIdempotencyKey() }, account }
}

export class Phase3Commands {
  pending: Command | null = null

  async send<T>(i: Phase3Identity, next: Command | null, signal: AbortSignal) {
    const operation = this.pending ?? next
    if (!operation) throw new Error('没有待恢复的原请求。')
    if (this.pending && next) throw new Error('请先核对尚未确认的原请求。')
    this.pending = operation
    try {
      const value = await phase3<T>(i, operation.path, { ...operation.options, signal }, operation.account)
      this.pending = null
      return value
    } catch (error) {
      if (!outcomeUnknown(error)) this.pending = null
      throw error
    }
  }
}

export const phase3States: Record<string, string> = {
  READY: '基础资产已归档', RESTRICTED: '资料受限', IN_REVIEW: '待独立审核', NEEDS_MATERIAL: '待补件',
  APPROVED: '已通过', REJECTED: '未通过', WAITING_SERVICE: '等待服务条件', IN_PROGRESS: '生成处理中',
  REVIEW: '审核中', DELIVERED: '整组已交付', FAILED: '处理失败', QUEUED: '已排队', SUBMITTING: '正在提交',
  UNKNOWN: '结果待核对', AUDIT_PENDING: '待审核', INITIALIZING: '正在建立上传任务', UPLOADING: '传输中',
  VERIFYING: '服务端正在校验', COMPLETE: '文件完整性已核实', CANCELLED: '已取消',
  NOT_CONFIGURED: '服务未配置', WAITING_APPROVAL: '待启用批准', APPROVED_NOT_VERIFIED: '待服务验证', VERIFIED: '服务已验证',
}
export const phase3Status = (code: string) => phase3States[code] ?? ('状态待核对（' + code + '）')
export const handoverActions: Record<HandoverAction, string> = {
  RECEIVED: '确认实际收讫', ASSISTED_DISPATCH: '记录已交接', ASSISTED_RECEIPT: '记录外部团队收讫依据', REQUEST_SUPPLEMENT: '提交补件请求',
}
export function portraitActions(record: Portrait, slot: Slot): PortraitDecision[] {
  const actions: PortraitDecision[] = []
  if (slot.state === 'AUDIT_PENDING' && slot.candidate_asset_id) actions.push('APPROVE', 'RETURN')
  if (['FAILED', 'REJECTED'].includes(slot.state) && slot.attempts.length < record.max_attempts_per_position) actions.push('REGENERATE')
  return actions.filter(action => record.allowed_actions.includes(action))
}
