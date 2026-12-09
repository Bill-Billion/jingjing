/**
 * 统一请求层。
 *
 * 它只做四件事，别的什么都不做：
 *   1. 拼地址、带公共头（Content-Type / X-Request-Id / Idempotency-Key / Authorization / X-Acting-Party）
 *   2. 把 {meta, data} 或 {meta, error} 拆开
 *   3. 把非 2xx 统一抛成 ApiError（含状态码、错误码、请求编号）
 *   4. 网络层异常也抛 ApiError，不让它变成"静默失败"
 *
 * 刻意不做的事：
 *   - 不自动重试写操作（写操作的重试必须复用同一个 Idempotency-Key，交给调用方决定）
 *   - 不把错误吞掉换成假数据（项目硬约束：页面不能假装成功）
 */

import type { ErrBody, ErrorBody, Meta, OkBody } from './types'

/**
 * 接口来源。
 * 默认空字符串 = 同源。开发时由 Vite 把 /api 代理到后端，这样就不需要后端
 * 配置 CORS 白名单（STAGE_2_ACCOUNT_API.md 也把"同源代理"列为推荐做法之一）。
 * 打包部署时通过 VITE_API_ORIGIN 指定真实域名。
 */
const API_ORIGIN: string = import.meta.env.VITE_API_ORIGIN ?? ''

/** 业务接口前缀 */
export const API_BASE = `${API_ORIGIN}/api/v1`
/** 探针地址前缀（/health、/ready 不在 /api/v1 下） */
export const HEALTH_BASE = API_ORIGIN

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly retryable: boolean
  readonly requestId: string | null
  readonly details: unknown[]
  readonly retryAfterAt: number | null
  readonly requestMethod?: RequestOptions['method']
  readonly responseMeta?: Meta

  constructor(init: {
    status: number
    code: string
    message: string
    retryable?: boolean
    requestId?: string | null
    details?: unknown[]
    retryAfterAt?: number | null
    requestMethod?: RequestOptions['method']
    responseMeta?: Meta
  }) {
    super(init.message)
    this.name = 'ApiError'
    this.status = init.status
    this.code = init.code
    this.retryable = init.retryable ?? false
    this.requestId = init.requestId ?? null
    this.details = init.details ?? []
    this.retryAfterAt = init.retryAfterAt ?? null
    this.requestMethod = init.requestMethod
    this.responseMeta = init.responseMeta
  }
}

export type UnauthorizedRecovery = 'PHONE_CHANGE_CONFIRMATION'
let unauthorized: ((token: string, recovery?: UnauthorizedRecovery) => void) | null = null
export function onUnauthorized(handler: (token: string, recovery?: UnauthorizedRecovery) => void) { unauthorized = handler }

export function outcomeUnknown(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 0 || error.status >= 500 || error.code === 'UNEXPECTED_RESPONSE_SHAPE' || error.code === 'COMMIT_OUTCOME_UNKNOWN' || error.code === 'IDEMPOTENCY_IN_PROGRESS' || error.code === 'ASSET_UPLOAD_RECONCILIATION_REQUIRED' || error.code === 'IDENTITY_RECONCILIATION_REQUIRED' || error.code === 'IDENTITY_OUTCOME_UNKNOWN')
}

export function asApiError(e: unknown): ApiError {
  return e instanceof ApiError ? e : new ApiError({ status: 0, code: 'CLIENT_REQUEST_FAILED', message: '请求结果未确认，请重试原操作。', retryable: true })
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  body?: unknown
  rawBody?: Blob
  /** Bearer 令牌 */
  token?: string | null
  /** 主体级接口必须带，且必须与地址里的 party_id 一致 */
  actingParty?: string | null
  /** 写操作必须带。调用方负责"重试复用同一个键" */
  idempotencyKey?: string
  /** 修改已有对象时必带，值形如 "1" */
  ifMatch?: string | number
  signal?: AbortSignal
  cache?: RequestCache
  /** A static login-return hint; 401 still clears the invalid session normally. */
  unauthorizedRecovery?: UnauthorizedRecovery
}

/** 生成一个请求编号（X-Request-Id），服务端会回显同一个值 */
export function newRequestId(): string {
  return crypto.randomUUID()
}

/** 生成一个幂等键（Idempotency-Key） */
export function newIdempotencyKey(): string {
  return crypto.randomUUID()
}

export interface ApiResult<T> {
  data: T
  meta: Meta
  /** 服务端回显的请求编号，出问题时给后端看这个 */
  requestId: string
  /** 回显的 ETag（去掉引号），用于后续 If-Match */
  version: string | null
}

/** Installed by the account UI; only explicit consumption commands use it. */
export type RequestGate = (path:string, options:RequestOptions) => Promise<ApiResult<unknown>>
let consumptionGate:RequestGate|null=null
export function installConsumptionGate(gate:RequestGate|null){consumptionGate=gate}
export async function request<T>(path:string,options:RequestOptions={}):Promise<ApiResult<T>> {
  if(consumptionGate&&options.method==='POST'&&(/^\/trade\/payments(?:\/[a-f0-9-]{36}\/reconciliation)?$/.test(path)||path==='/wallet/recharges'||path==='/redemption/draws'))return consumptionGate(path,options) as Promise<ApiResult<T>>
  return directRequest<T>(path,options)
}

/**
 * 发一次请求。
 * 失败一定抛 ApiError，绝不返回"看起来成功"的空结果。
 */
export async function directRequest<T>(path: string, options: RequestOptions = {}): Promise<ApiResult<T>> {
  const { method = 'GET', body, rawBody, token, actingParty, idempotencyKey, ifMatch, signal, cache } = options
  const timeout = method === 'POST' && /^\/media\/transfers\/[a-f0-9-]{36}\/complete$/.test(path) ? 570000 : 20000

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Request-Id': newRequestId(),
  }
  if (rawBody) headers['Content-Type'] = 'application/octet-stream'
  else if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (token) headers['Authorization'] = `Bearer ${token}`
  if (actingParty) headers['X-Acting-Party'] = actingParty
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey
  if (ifMatch !== undefined && ifMatch !== null) headers['If-Match'] = `"${ifMatch}"`

  let response: Response
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: rawBody ?? (body !== undefined ? JSON.stringify(body) : undefined),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout),
      // 会话令牌走 Bearer 头而不是 Cookie，这里不涉及凭据模式
      credentials: 'omit',
      cache,
    })
  } catch (e) {
    // 连不上后端、被浏览器拦截、请求被取消——全部如实抛出，不假装成功
    throw new ApiError({
      status: 0,
      code: 'NETWORK_UNREACHABLE',
      message: '连接中断，请求结果未确认。请保留原内容重试。',
      retryable: true,
      requestMethod: method,
    })
  }

  const echoRequestId = response.headers.get('X-Request-Id')
  const etag = response.headers.get('ETag')

  // 响应体不一定是 JSON（例如网关返回的 HTML 错误页），要能兜住
  let raw: string
  try { raw = await response.text() } catch {
    throw new ApiError({ status: 0, code: 'NETWORK_UNREACHABLE', message: '连接中断，请求结果未确认。请保留原内容重试。', retryable: true, requestMethod: method })
  }
  let parsed: unknown = null
  if (raw) {
    try {
      parsed = JSON.parse(raw)
    } catch {
      parsed = null
    }
  }

  if (!response.ok) {
    if (response.status === 401 && token) unauthorized?.(token, options.unauthorizedRecovery)
    const failure = parsed as ErrBody | null
    throw toApiError(response.status, failure?.error, echoRequestId, raw,
      retryAfterAt(response.headers.get('Retry-After')), method, failure?.meta)
  }

  const ok = parsed as OkBody<T> | null
  if (!ok || typeof ok !== 'object' || !('data' in ok)) {
    throw new ApiError({
      status: response.status,
      code: 'UNEXPECTED_RESPONSE_SHAPE',
      message: '服务器返回了 2xx，但响应体不是约定的 {meta, data} 结构。',
      requestId: echoRequestId,
      requestMethod: method,
    })
  }

  return {
    data: ok.data,
    meta: ok.meta,
    requestId: echoRequestId ?? ok.meta?.request_id ?? '',
    version: etag ? etag.replace(/"/g, '') : null,
  }
}

function toApiError(
  status: number,
  errBody: ErrorBody | undefined,
  echoRequestId: string | null,
  rawText: string,
  retryAfterAt: number | null,
  requestMethod: RequestOptions['method'],
  responseMeta?: Meta,
): ApiError {
  if (errBody && typeof errBody.code === 'string') {
    return new ApiError({
      status,
      code: errBody.code,
      message: errBody.message,
      retryable: errBody.retryable,
      requestId: echoRequestId,
      details: errBody.details,
      retryAfterAt,
      requestMethod,
      responseMeta,
    })
  }
  // 拿不到 {meta, error} 结构：可能是网关/代理返回的，如实说明
  return new ApiError({
    status,
    code: `HTTP_${status}`,
    message: `服务器返回 ${status}，但响应体不是约定的错误结构。原始内容前 200 字：${rawText.slice(0, 200)}`,
    requestId: echoRequestId,
    retryAfterAt,
    requestMethod,
  })
}

function retryAfterAt(value: string | null): number | null {
  if (!value) return null
  const trimmed = value.trim()
  const deadline = /^\d+$/.test(trimmed) ? Date.now() + Number(trimmed) * 1000 : Date.parse(trimmed)
  return Number.isFinite(deadline) && deadline >= Date.now() ? deadline : null
}

/** 探针：GET /health 或 /ready。返回 true/false，不抛异常（探针失败是正常情况） */
export async function probe(path: '/health' | '/ready'): Promise<{ ok: boolean; detail: string }> {
  try {
    const res = await fetch(`${HEALTH_BASE}${path}`, { headers: { Accept: 'application/json' } })
    const text = await res.text()
    let status = ''
    try {
      const parsed = JSON.parse(text) as OkBody<{ current_status?: string }>
      status = parsed?.data?.current_status ?? ''
    } catch {
      /* 忽略：下面按状态码给出说明 */
    }
    if (res.ok) return { ok: true, detail: status || 'UP' }
    return { ok: false, detail: status || `HTTP ${res.status}` }
  } catch (e) {
    return { ok: false, detail: e instanceof Error ? e.message : String(e) }
  }
}

/** Private attachment transport: bytes stay in memory; no URL from the server is trusted. */
export async function requestBytes(path: string, options: RequestOptions, contentType = 'application/octet-stream'): Promise<Blob> {
  const headers: Record<string, string> = { Accept: contentType === 'private-evidence' ? 'application/pdf,application/octet-stream,text/plain,image/png,image/jpeg' : contentType === 'phase3-private' ? '*/*' : contentType, 'X-Request-Id': newRequestId() }
  if (options.token) headers.Authorization = `Bearer ${options.token}`
  if (options.actingParty) headers['X-Acting-Party'] = options.actingParty
  let response: Response
  try {
    response = await fetch(`${API_BASE}${path}`, { method: 'GET', headers, credentials: 'omit', cache: 'no-store', ...(contentType === 'phase3-private' ? { redirect: 'error' as const } : {}), signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000) })
  } catch { throw new ApiError({ status: 0, code: 'NETWORK_UNREACHABLE', message: '材料下载未完成，请重新读取。', retryable: true, requestMethod: 'GET' }) }
  if (!response.ok) {
    if (response.status === 401 && options.token) unauthorized?.(options.token)
    let raw: string
    try { raw = await response.text() }
    catch { throw new ApiError({ status: 0, code: 'NETWORK_UNREACHABLE', message: '材料读取未完成，请重新读取。', retryable: true, requestMethod: 'GET' }) }
    let error: ErrorBody | undefined
    try { error = JSON.parse(raw)?.error } catch { /* Non-JSON gateway error. */ }
    throw toApiError(response.status, error, response.headers.get('X-Request-Id'), raw, retryAfterAt(response.headers.get('Retry-After')), 'GET')
  }
  const receivedType = response.headers.get('Content-Type')?.split(';')[0] ?? ''
  const phase3Media = /^(?:image\/(?:jpeg|png|webp|heic|heif)|audio\/(?:wav|mpeg|mp4|x-m4a)|video\/mp4|application\/(?:pdf|octet-stream))$/
  if (!(contentType === 'private-evidence' ? ['application/pdf','application/octet-stream','text/plain','image/png','image/jpeg'].includes(receivedType) : contentType === 'phase3-private' ? phase3Media.test(receivedType) : receivedType === contentType)) throw new ApiError({ status: 200, code: 'UNEXPECTED_RESPONSE_SHAPE', message: '材料返回格式不正确，未下载。', requestMethod: 'GET' })
  if (contentType === 'phase3-private') {
    const limit = 25 * 1024 * 1024
    const declared = Number(response.headers.get('Content-Length'))
    const tooLarge = () => new ApiError({ status: 413, code: 'PRIVATE_MATERIAL_TOO_LARGE_FOR_PREVIEW', message: '此材料超出小文件读取上限。', requestMethod: 'GET' })
    if (declared > limit) {
      await response.body?.cancel().catch(() => {})
      throw tooLarge()
    }
    if (!response.body) throw new ApiError({ status: 200, code: 'UNEXPECTED_RESPONSE_SHAPE', message: '未收到私有材料。', requestMethod: 'GET' })
    const reader = response.body.getReader()
    const chunks: BlobPart[] = []
    let size = 0
    try {
      for (;;) {
        options.signal?.throwIfAborted()
        const { value, done } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > limit) throw tooLarge()
        chunks.push(new Uint8Array(value))
      }
    } finally {
      await reader.cancel().catch(() => {})
      reader.releaseLock()
    }
    if (!size || declared && declared !== size) throw new ApiError({ status: 200, code: 'PRIVATE_CONTENT_MISMATCH', message: '材料长度无法核对。', requestMethod: 'GET' })
    return new Blob(chunks, { type: receivedType })
  }
  try { return await response.blob() }
  catch { throw new ApiError({ status: 0, code: 'NETWORK_UNREACHABLE', message: '材料下载未完成，请重新读取。', retryable: true, requestMethod: 'GET' }) }
}

/** Raw uploads use browser transfer events; 100% transferred is not a confirmed write. */
export function requestUpload<T>(path: string, body: Blob, options: RequestOptions, progress: (loaded: number, total: number) => void): Promise<ApiResult<T>> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    const cleanup = () => options.signal?.removeEventListener('abort', abort)
    const failed = () => { cleanup(); reject(new ApiError({status:0,code:'NETWORK_UNREACHABLE',message:'上传结果尚未确认，请保留原文件并恢复原请求。',retryable:true,requestMethod:'POST'})) }
    const abort = () => xhr.abort()
    xhr.open('POST',`${API_BASE}${path}`); xhr.timeout = 20000
    xhr.setRequestHeader('Accept','application/json'); xhr.setRequestHeader('Content-Type','application/octet-stream'); xhr.setRequestHeader('X-Request-Id',newRequestId())
    if (options.token) xhr.setRequestHeader('Authorization',`Bearer ${options.token}`)
    if (options.actingParty) xhr.setRequestHeader('X-Acting-Party',options.actingParty)
    if (options.idempotencyKey) xhr.setRequestHeader('Idempotency-Key',options.idempotencyKey)
    xhr.upload.onprogress = event => { if (event.lengthComputable && event.total === body.size) progress(event.loaded,event.total) }
    xhr.onerror = xhr.ontimeout = xhr.onabort = failed
    xhr.onload = () => {
      cleanup()
      const requestId = xhr.getResponseHeader('X-Request-Id'), raw = xhr.responseText
      let parsed: OkBody<T> | ErrBody | null = null
      try { parsed = JSON.parse(raw) } catch { /* The response is validated below. */ }
      if (xhr.status < 200 || xhr.status >= 300) {
        if (xhr.status === 401 && options.token) unauthorized?.(options.token)
        reject(toApiError(xhr.status,(parsed as ErrBody | null)?.error,requestId,raw,retryAfterAt(xhr.getResponseHeader('Retry-After')),'POST')); return
      }
      if (!parsed || typeof parsed !== 'object' || !('data' in parsed)) {
        reject(new ApiError({status:xhr.status,code:'UNEXPECTED_RESPONSE_SHAPE',message:'上传回复未能核实，请保留原文件并恢复原请求。',requestId,requestMethod:'POST'})); return
      }
      resolve({data:parsed.data,meta:parsed.meta,requestId:requestId ?? parsed.meta?.request_id ?? '',version:xhr.getResponseHeader('ETag')?.replace(/"/g,'') ?? null})
    }
    if (options.signal?.aborted) { failed(); return }
    options.signal?.addEventListener('abort',abort,{once:true})
    xhr.send(body)
  })
}
