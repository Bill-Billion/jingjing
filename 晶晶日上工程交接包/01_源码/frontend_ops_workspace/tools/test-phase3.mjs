import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { createServer } from 'vite'
import { createMemoryHistory, createRouter } from 'vue-router'
import { reactive } from 'vue'

const root = fileURLToPath(new URL('..', import.meta.url))
const server = await createServer({
  root, configFile: false, resolve: { alias: { '@': root + '/src' } },
  server: { middlewareMode: true, ws: false }, appType: 'custom',
})
const api = await server.ssrLoadModule('/src/api/modules/phase3.ts')
const transfer = await server.ssrLoadModule('/src/api/phase3Transfer.ts')
const { sha256File } = await server.ssrLoadModule('/src/api/sha256Stream.ts')
const { portraitDimensions, portraitSource, portraitJpeg } = await server.ssrLoadModule('/src/api/portraitJpeg.ts')
const { stageIndependentReviewVideo } = await server.ssrLoadModule('/src/api/phase3ProductionRead.ts')
const journal = new Map()
const realLocks = Object.getOwnPropertyDescriptor(navigator, 'locks')
const realStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
Object.defineProperty(navigator, 'locks', { configurable: true, value: {
  request: async (_, options, work) => { assert.equal(options.ifAvailable, true); return work({}) },
} })
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: key => journal.get(key) ?? null, setItem: (key, value) => journal.set(key, value),
  removeItem: key => journal.delete(key),
} })
const realFetch = globalThis.fetch
const realXhr = globalThis.XMLHttpRequest
const id = n => String(n).padStart(8, '0') + '-0000-4000-8000-000000000001'
const identity = { token: 'local-test-bearer', accountId: id(1), partyId: id(2) }
const signal = () => new AbortController().signal
const response = (data, party = identity.partyId) => Response.json({
  meta: { request_id: 'isolated-phase3', actor: { account_id: identity.accountId }, acting_party: party },
  data,
})

try {
  await test('independent JSON and binary use only bearer, and mismatched response scope is rejected', async () => {
    const calls = []
    try {
      globalThis.fetch = async (url, options) => {
        calls.push({ url, options })
        if (url.includes('review-assets')) return new Response(new Uint8Array([1]), { headers: { 'Content-Type': 'image/jpeg' } })
        return response(null, null)
      }
      assert.equal(await api.phase3(identity, api.reviewPath('CARD_IMPORT', id(3)), {}, true), null)
      const blob = await api.privatePhase3(identity, '/artists/phase3/review-assets/' + id(3) + '/' + id(4), true, signal())
      assert.equal(blob.size, 1)
      for (const { options } of calls) {
        assert.equal(options.headers.Authorization, 'Bearer ' + identity.token)
        assert.equal(options.headers['X-Acting-Party'], undefined)
        assert.equal(options.cache, 'no-store')
      }
      assert.equal(calls[1].options.redirect, 'error')
      await assert.rejects(api.phase3(identity, api.artistScope(id(3), id(4)) + '/foundation'), { code: 'UNEXPECTED_RESPONSE_SHAPE' })
    } finally { globalThis.fetch = realFetch }
  })

  await test('unknown write preserves original key, payload and If-Match; a confirmed conflict requires new read', async () => {
    const commands = new api.Phase3Commands(), calls = []
    const operation = api.command(api.projectScope(id(4)) + '/handover', 'PUT', reactive({ mode: 'DIRECT', materials: [] }), 0)
    try {
      globalThis.fetch = async (_url, options) => {
        calls.push(options)
        if (calls.length === 1) throw new Error('lost response')
        return response({ object_version: 1 })
      }
      await assert.rejects(commands.send(identity, operation, signal()), { code: 'NETWORK_UNREACHABLE' })
      await assert.rejects(commands.send(identity, operation, signal()), /原请求/)
      assert.equal((await commands.send(identity, null, signal())).object_version, 1)
      assert.equal(calls[0].headers['Idempotency-Key'], calls[1].headers['Idempotency-Key'])
      assert.equal(calls[1].headers['If-Match'], '"0"')
      assert.equal(calls[0].body, calls[1].body)
      globalThis.fetch = async () => Response.json({error:{code:'VERSION_CONFLICT',message:'请读取原记录'}}, {status:412})
      await assert.rejects(commands.send(identity, operation, signal()), { status: 412 })
      assert.equal(commands.pending, null)
    } finally { globalThis.fetch = realFetch }
  })

  await test('portrait decisions require server action, candidate and remaining known allowance', () => {
    const record = { allowed_actions: ['RETURN', 'REGENERATE'], max_attempts_per_position: 2 }
    assert.deepEqual(api.portraitActions(record, { state:'UNKNOWN', attempts:[{}] }), [])
    assert.deepEqual(api.portraitActions(record, { state:'FAILED', attempts:[{}, {}] }), [])
    assert.deepEqual(api.portraitActions(record, { state:'FAILED', attempts:[{}] }), ['REGENERATE'])
    assert.deepEqual(api.portraitActions(record, { state:'AUDIT_PENDING', attempts:[{}], candidate_asset_id:id(4) }), ['RETURN'])
  })

  await test('incremental SHA-256 covers block/padding boundaries and multi-part payloads', async () => {
    for (const size of [0, 3, 55, 56, 64, 129, transfer.partSize + 11]) {
      const bytes = Buffer.alloc(size, 0xf3), seen = []
      assert.equal(await sha256File(new Blob([bytes]), transfer.partSize, signal(), n => seen.push(n)), createHash('sha256').update(bytes).digest('hex'))
      assert.ok(seen.length <= Math.ceil(size / transfer.partSize))
    }
    const aborted = new AbortController()
    aborted.abort()
    await assert.rejects(sha256File(new Blob(['x']), 64, aborted.signal, () => {}), {name:'AbortError'})
  })

  await test('storage signed PUT sends only approved storage headers and removes browser Content-Length', () => {
    const part = { part_number:2, url:'https://storage.invalid/private?sign=fake', method:'PUT',
      expires_at:'2030-01-01T00:00:00Z', headers:{ 'Content-Length':'9', 'x-oss-security-token':'isolated-storage-only' } }
    const now = Date.parse('2026-12-03T00:00:00Z')
    assert.deepEqual(transfer.signedPartOptions(part, 2, 9, now).headers, { 'x-oss-security-token':'isolated-storage-only' })
    for (const header of ['Authorization', 'X-Acting-Party', 'Idempotency-Key', 'X-Request-Id', 'Cookie']) {
      assert.throws(() => transfer.signedPartOptions({...part, headers:{[header]:'blocked'}}, 2, 9, now))
    }
    assert.throws(() => transfer.signedPartOptions(part, 2, 8, now))
    assert.throws(() => transfer.signedPartOptions({...part, url:'http://storage.invalid/private'}, 2, 9, now))
    assert.throws(() => transfer.signedPartOptions(part, 2, 9, Date.parse('2031-01-01T00:00:00Z')))
  })

  await test('multipart retry skips acknowledged slice; restores ambiguous completion with original key and supports cancellation', async () => {
    const bytes = Buffer.alloc(transfer.partSize + 7, 0x34)
    const file = new File([bytes], 'original.mp4')
    journal.clear()
    const task = () => new transfer.MultipartTransfer(id(10), 'PROJECT_FINAL', file)
    const calls = [], accepted = new Map()
    let finished = false, loseStart = true, loseSecond = true, loseCompletion = true
    const state = (status = 'UPLOADING', version = 2) => ({
      id:id(11), object_version:version, status, part_size:transfer.partSize,
      received_parts:[...accepted].map(([part_number, byte_size]) => ({part_number, byte_size})),
      expires_at:'2035-01-01T00:00:00Z', file:status==='COMPLETE'?{record_id:id(99),target_kind:'PRODUCTION',integrity:'VERIFIED',moderation:'PENDING'}:null,reason_code:null,
    })
    try {
      globalThis.fetch = async (url, options) => {
        const body = options.body ? JSON.parse(options.body) : null
        calls.push({url,options,body})
        if (url.endsWith('/transfers')) {
          assert.equal(body.content_sha256, createHash('sha256').update(bytes).digest('hex'))
          assert.equal(body.byte_size, file.size)
          if (loseStart) { loseStart = false; throw new Error('lost start') }
          return response(state())
        }
        if (url.endsWith('/parts')) {
          const size = transfer.partLength(file.size, body.part_number)
          return response({part_number:body.part_number,url:'https://storage.invalid/part/' + body.part_number,method:'PUT',headers:{'Content-Length':String(size)},expires_at:'2035-01-01T00:00:00Z'})
        }
        if (url.endsWith('/complete')) {
          finished = true
          if (loseCompletion) { loseCompletion = false; throw new Error('lost completion response') }
          return response(state('COMPLETE', 4))
        }
        if (url.endsWith('/cancel')) return response(state('CANCELLED', 3))
        return response(finished ? state('VERIFYING', 3) : state())
      }
      globalThis.XMLHttpRequest = class {
        upload = {}
        open(method, url) { assert.equal(method, 'PUT'); this.number = Number(url.split('/').at(-1)) }
        setRequestHeader() { assert.fail('no unsupplied storage headers or Content-Length') }
        send(blob) {
          assert.equal(blob.size, transfer.partLength(file.size, this.number))
          this.upload.onprogress({lengthComputable:true, total:blob.size, loaded:blob.size})
          if (this.number === 2 && loseSecond) { loseSecond = false; this.onerror(); return }
          accepted.set(this.number, blob.size)
          this.status = 200
          this.onload()
        }
      }
      const progress = []
      const run = () => task().run(identity, signal(), (loaded, stage) => progress.push([loaded, stage]))
      await assert.rejects(run(), {code:'NETWORK_UNREACHABLE'})
      await assert.rejects(run(), /分片传输未确认/)
      await assert.rejects(run(), {code:'NETWORK_UNREACHABLE'})
      const completed = await run()
      assert.equal(completed.file.moderation, 'PENDING')
      assert.deepEqual(calls.filter(call=>call.url.endsWith('/parts')).map(call=>call.body.part_number), [1,2,2])
      const start = calls.filter(call => call.url.endsWith('/transfers'))
      assert.equal(start.length, 2)
      assert.equal(start[0].options.headers['Idempotency-Key'], start[1].options.headers['Idempotency-Key'])
      assert.deepEqual(start[0].body, start[1].body)
      const finish = calls.filter(call=>call.url.endsWith('/complete'))
      assert.equal(finish[0].options.headers['Idempotency-Key'], finish[1].options.headers['Idempotency-Key'])
      assert.equal(finish[1].options.headers['If-Match'], '"2"')
      assert.ok(progress.some(([amount, stage]) => amount === file.size && stage === 'put'))
      const saved = [...journal.values()].map(JSON.parse)
      assert.equal(saved.length, 1)
      assert.deepEqual(Object.keys(saved[0]).sort(), ['finish', 'id', 'mediaKey', 'startKey'])
      assert.doesNotMatch(JSON.stringify([...journal]), /original.mp4|https:|local-test-bearer|content_sha256|byte_size|target_id/)
      assert.equal(calls.at(-2).options.method, 'GET')
      finished = false
      const cancel = new transfer.MultipartTransfer(id(12), 'PROJECT_FINAL', file)
      accepted.delete(2)
      loseSecond = true
      await assert.rejects(cancel.run(identity, signal(), () => {}), /分片传输未确认/)
      assert.equal((await taskForCancellation().cancel(identity, signal())).status, 'CANCELLED')
      function taskForCancellation() { return new transfer.MultipartTransfer(id(12), 'PROJECT_FINAL', file) }
    } finally { globalThis.fetch = realFetch; if (realXhr) globalThis.XMLHttpRequest = realXhr; else delete globalThis.XMLHttpRequest }
  })

  await test('reselection scope separates content, target, purpose, account and party; abort stops signed PUT', async () => {
    journal.clear()
    const base = new File([Uint8Array.of(1, 2)], 'original.mp4')
    const calls = []
    const state = { id: id(13), object_version: 2, status: 'WAITING_SERVICE', part_size: transfer.partSize,
      received_parts: [], expires_at: '2035-01-01T00:00:00Z', file: null, reason_code: null }
    let abort
    try {
      globalThis.fetch = async (url, options) => {
        calls.push({ url, options })
        if (url.endsWith('/parts')) {
          abort.abort()
          return response({part_number:1,url:'https://storage.invalid/signed',method:'PUT',headers:{},expires_at:state.expires_at})
        }
        const party = options.headers['X-Acting-Party']
        const account = options.headers.Authorization === 'Bearer other' ? id(20) : identity.accountId
        return Response.json({ meta: { request_id: 'isolated', actor: { account_id: account }, acting_party: party }, data: state })
      }
      const run = (file = base, i = identity, target = id(10), purpose = 'PROJECT_FINAL') =>
        new transfer.MultipartTransfer(target, purpose, file).run(i, signal(), () => {})
      await run()
      await run(new File([base], 'renamed.mp4'))
      assert.equal(calls[1].options.method, 'GET')
      assert.equal(calls[0].options.headers['Idempotency-Key'], calls[2].options.headers['Idempotency-Key'])
      for (const args of [
        [new File([Uint8Array.of(2, 1)], 'original.mp4')],
        [new File([Uint8Array.of(1, 2, 3)], 'original.mp4')],
        [base, { ...identity, partyId: id(14) }],
        [base, { ...identity, token:'other', accountId:id(20) }],
        [base, identity, id(14)],
        [base, identity, id(10), 'PROJECT_PREVIEW'],
      ]) {
        await run(...args)
        assert.equal(calls.at(-1).url.endsWith('/transfers'), true)
        assert.notEqual(calls.at(-1).options.headers['Idempotency-Key'], calls[0].options.headers['Idempotency-Key'])
      }
      state.status = 'UPLOADING'
      abort = new AbortController()
      globalThis.XMLHttpRequest = class { constructor() { assert.fail('stale scope cannot start storage PUT') } }
      await assert.rejects(new transfer.MultipartTransfer(id(10), 'PROJECT_FINAL', base)
        .run(identity, abort.signal, () => {}), { name: 'AbortError' })
    } finally { globalThis.fetch = realFetch; if (realXhr) globalThis.XMLHttpRequest = realXhr; else delete globalThis.XMLHttpRequest }
  })

  await test('a missing durable write or corrupt checkpoint stops the transfer before the first API call', async () => {
    journal.clear()
    const put = localStorage.setItem
    const get = localStorage.getItem
    const task = () => new transfer.MultipartTransfer(id(10), 'PROJECT_FINAL', new File(['local'], 'a.mp4'))
    try {
      globalThis.fetch = async () => assert.fail('unsafe API call')
      localStorage.setItem = () => { throw new Error('storage quota') }
      await assert.rejects(task().run(identity, signal(), () => {}), /无法保存本地上传恢复记录/)
      localStorage.setItem = put
      localStorage.getItem = () => '{"startKey":"invalid"}'
      await assert.rejects(task().run(identity, signal(), () => {}), /无法读取原上传恢复记录/)
    } finally {
      globalThis.fetch = realFetch
      localStorage.setItem = put
      localStorage.getItem = get
    }
  })

  await test('local reference limits and actual format detection do not rewrite original bytes', async () => {
    assert.deepEqual(portraitDimensions(6144, 4096), { width: 3072, height: 2048 })
    assert.deepEqual(portraitDimensions(400, 800), { width: 400, height: 800 })
    assert.throws(() => portraitDimensions(8500, 8500), /分辨率/)
    const heic = new File([Uint8Array.of(0, 0, 0, 20), 'ftypheic'], 'photo.jpg')
    assert.equal(await portraitSource(heic), 'image/heic')
    assert.equal(heic.name, 'photo.jpg')
    assert.equal(heic.size, 12)
    assert.equal(await portraitSource(new Blob([Uint8Array.of(0xff, 0xd8, 0xff)])), 'image/jpeg')
    assert.equal(await portraitSource(new Blob([Uint8Array.of(0x89, 80, 78, 71, 13, 10, 26, 10)])), 'image/png')
    assert.equal(await portraitSource(new Blob(['RIFFxxxxWEBP'])), 'image/webp')
    await assert.rejects(portraitSource(new Blob(['fake jpg'])), /格式/)
    await assert.rejects(portraitSource(new Blob([new Uint8Array(20 * 1024 * 1024 + 1)])), /20 MiB/)
    await assert.rejects(portraitJpeg(heic, signal()), /当前浏览器无法处理/)
  })

  await test('scoped video range sends no acting party for independent review and drops temporary file on invalid body', async () => {
    let deleted = 0
    const realStorageManager = Object.getOwnPropertyDescriptor(navigator, 'storage')
    Object.defineProperty(navigator, 'storage', { configurable: true, value: { getDirectory: async () => ({
      getFileHandle: async () => ({ createWritable: async () => ({ write() { assert.fail('malformed range'); }, abort: async () => {} }) }),
      removeEntry: async () => { deleted++ },
    }) } })
    try {
      globalThis.fetch = async (_, options) => {
        assert.ok(options.headers.Authorization)
        assert.equal(options.headers['X-Acting-Party'], undefined)
        assert.equal(options.redirect, 'error')
        return new Response(Uint8Array.of(1, 2, 3, 4), { status: 206, headers: {
          'Content-Range': 'bytes 0-2/3', 'Content-Length': '3', 'Content-Type': 'video/mp4',
        } })
      }
      await assert.rejects(stageIndependentReviewVideo(identity, '/artists/phase3/review-assets/' + id(3) + '/' + id(4), signal()), /分段长度/)
      assert.equal(deleted, 1)
    } finally {
      globalThis.fetch = realFetch
      if (realStorageManager) Object.defineProperty(navigator, 'storage', realStorageManager)
      else delete navigator.storage
    }
  })

  await test('review deep link preserves approved scope and excludes arbitrary query parameters', async () => {
    const { loginRedirect } = await server.ssrLoadModule('/src/router/loginRedirect.ts')
    const route = '/artists/reviews/phase3/' + id(10) + '?kind=CARD_IMPORT'
    assert.equal(loginRedirect(route), route)
    assert.equal(loginRedirect(route + '&token=x'), '/workspace')
    const { artistsRoutes } = await server.ssrLoadModule('/src/router/artistsRoutes.ts')
    const router = createRouter({ history: createMemoryHistory(), routes: artistsRoutes })
    assert.equal(router.resolve(route).name, 'artists-phase3-review')
  })
} finally {
  if (realLocks) Object.defineProperty(navigator, 'locks', realLocks); else delete navigator.locks
  if (realStorage) Object.defineProperty(globalThis, 'localStorage', realStorage); else delete globalThis.localStorage
  await server.close()
}
