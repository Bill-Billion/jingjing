import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { createServer } from 'vite'
import vue from '@vitejs/plugin-vue'
import { createPinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { createRenderer, h, nextTick, reactive, ssrContextKey } from 'vue'

const root = fileURLToPath(new URL('..', import.meta.url))
const server = await createServer({
  root, configFile: false, plugins: [vue()], resolve: { alias: { '@': root + '/src' } },
  server: { middlewareMode: true, ws: false }, appType: 'custom',
})
const api = await server.ssrLoadModule('/src/api/modules/phase3.ts')
const transfer = await server.ssrLoadModule('/src/api/phase3Transfer.ts')
const { sha256File } = await server.ssrLoadModule('/src/api/sha256Stream.ts')
const { portraitDimensions, portraitSource, portraitJpeg } = await server.ssrLoadModule('/src/api/portraitJpeg.ts')
const { readHandoverMaterial, stageIndependentReviewVideo, stageProductionFile } = await server.ssrLoadModule('/src/api/phase3ProductionRead.ts')
const journal = new Map()
const realLocks = Object.getOwnPropertyDescriptor(navigator, 'locks')
const realStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
const realSessionStorage = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
  getItem: () => null, setItem() {}, removeItem() {},
} })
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

async function mountPhase3(path, props) {
  const { default: component } = await server.ssrLoadModule(path)
  const { useSessionStore } = await server.ssrLoadModule('/src/stores/session.ts')
  const pinia = createPinia()
  const session = useSessionStore(pinia)
  session.token = identity.token
  session.account = { id: identity.accountId }
  session.selectedId = identity.partyId
  // A renderer with no DOM runs the actual SFC setup and handlers with mocked HTTP.
  const renderer = createRenderer({ createComment: () => ({}), insert() {}, remove() {} })
  const vnode = h({ ...component, render: () => null }, props)
  const app = renderer.createApp({ render: () => vnode }).use(pinia).provide(ssrContextKey, {})
  app.mount({})
  return { state: vnode.component.setupState, close: () => app.unmount() }
}
const settle = async () => { await new Promise(resolve => setImmediate(resolve)); await nextTick() }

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

  await test('merchant project form pages server candidates, clears mode scope, and saves the exact nullable reference', async () => {
    const project = id(22), calls = []
    const direct = {source_kind:'ARTIST_VARIANT', asset_id:id(33), variant_id:id(34), consent_id:id(35), title:'当前造型', media_type:'image/jpeg', byte_size:12}
    const script = {source_kind:'PROJECT_SCRIPT', asset_id:id(36), variant_id:id(37), consent_id:null, title:'已审剧本', media_type:'text/plain', byte_size:17}
    const attachment = {source_kind:'STORY_ATTACHMENT', asset_id:id(38), variant_id:id(39), consent_id:null, title:'同订单附件', media_type:'application/pdf', byte_size:25}
    const handover = {project_id:project, object_version:3, mode:'DIRECT', materials:[], events:[], allowed_actions:[]}
    const body = []
    globalThis.fetch = async (url, options) => {
      calls.push({url, options})
      if (options.method === 'PUT') {
        body.push(JSON.parse(options.body))
        return response({...handover, mode:'OPERATOR_ASSISTED', materials:[attachment], allowed_actions:['ASSISTED_DISPATCH']})
      }
      if (!url.includes('material-options')) return response(handover)
      const query = new URL(url, "https://phase3.invalid").searchParams
      if (query.get('mode') === 'DIRECT') return response({items:[direct], next_cursor:null})
      return response(query.get('cursor') ? {items:[attachment], next_cursor:null} : {items:[script], next_cursor:script.asset_id})
    }
    const view = await mountPhase3('/src/components/Phase3Handover.vue', {project, projectVersion:1, merchant:true, assignee:false, writable:true})
    try {
      await settle()
      view.state.edit()
      await settle()
      assert.deepEqual(view.state.options.map(row => row.asset_id), [direct.asset_id])
      view.state.linked = [direct.asset_id]
      view.state.mode = 'OPERATOR_ASSISTED'
      view.state.changeMode()
      await settle()
      assert.deepEqual(view.state.linked, [])
      assert.deepEqual(view.state.options.map(row => row.asset_id), [script.asset_id])
      await view.state.readCandidates(true)
      assert.deepEqual(view.state.options.map(row => row.asset_id), [script.asset_id, attachment.asset_id])
      view.state.linked = [attachment.asset_id]
      view.state.team = '项目外部团队'
      view.state.save()
      await settle()
      assert.deepEqual(body, [{mode:'OPERATOR_ASSISTED', external_team_label:'项目外部团队',
        materials:[{source_kind:'STORY_ATTACHMENT', asset_id:attachment.asset_id, variant_id:attachment.variant_id, consent_id:null, title:attachment.title}]}])
      const options = calls.filter(call => call.url.includes('material-options'))
      assert.deepEqual(options.map(call => {
        const q = new URL(call.url, "https://phase3.invalid").searchParams
        return [q.get('mode'), q.get('cursor'), q.get('limit')]
      }), [['DIRECT',null,'20'], ['OPERATOR_ASSISTED',null,'20'], ['OPERATOR_ASSISTED',script.asset_id,'20']])
      assert.ok(calls.every(call => call.options.headers['X-Acting-Party'] === identity.partyId))
      assert.equal(view.state.canReadMaterial, true)
      assert.equal(api.handoverMaterialReader({...handover, allowed_actions:['RECEIVED']}, false, true, true), true)
      assert.equal(api.handoverMaterialReader({...handover, allowed_actions:['RECEIVED']}, true, false, true), false)
    } finally { view.close(); globalThis.fetch = realFetch }
  })

  await test('owner portrait panel gets the original version for supplements and re-reads before an unknown resume retry', async () => {
    const person = id(40), avatar = id(41), writes = [], trail = []
    let revoked = false
    const group = {id:id(42), person_id:person, avatar_id:avatar, object_version:7, status:'WAITING_SERVICE',
      slots:[{position:'FRONT_HALF',state:'WAITING_SERVICE',attempts:[]}], allowed_actions:[], replaceable_positions:['FRONT_HALF']}
    globalThis.fetch = async (url, options) => {
      if (url.endsWith('/portraits')) {
        trail.push('GET')
        return revoked ? Response.json({error:{code:'FORBIDDEN',message:'scope revoked'}}, {status:403}) : response(group)
      }
      if (url.endsWith('/supplements') || url.endsWith('/resume')) {
        trail.push(url.split('/').at(-1)); writes.push(options)
        if ([2, 4].includes(writes.length)) throw new Error('reply lost')
        return response(group)
      }
      if (url.endsWith('/foundation')) return response(null)
      if (url.endsWith('/services')) return response({image_generation:'WAITING_APPROVAL'})
      return response({items:[], next_cursor:null})
    }
    const view = await mountPhase3('/src/components/Phase3ArtistPanel.vue', {
      avatar, self:true, canManage:true, person:{id:person, owner_party_id:identity.partyId,
        current_status:'ACTIVE', identity_status:'VERIFIED', age_band:'ADULT', identity_valid_until:'2099-01-01T00:00:00Z'},
    })
    try {
      await settle()
      assert.deepEqual(view.state.referencePositions, ['FRONT_HALF'])
      view.state.references = {FRONT_HALF:id(43)}
      view.state.updatePortrait('supplements')
      await settle()
      view.state.updatePortrait('resume')
      await settle()
      assert.equal(view.state.ui.pending.value, true)
      await view.state.write(null)
      assert.deepEqual(trail, ['GET','GET','supplements','GET','resume','GET','resume'])
      assert.deepEqual(JSON.parse(writes[0].body), {reference_assets:{FRONT_HALF:id(43)}})
      assert.deepEqual(JSON.parse(writes[1].body), {})
      assert.equal(writes[1].headers['Idempotency-Key'], writes[2].headers['Idempotency-Key'])
      assert.ok(writes.every(request => request.headers['If-Match'] === '"7"' && request.headers['X-Acting-Party'] === identity.partyId))
      assert.equal(view.state.portraits.status, 'WAITING_SERVICE')
      view.state.updatePortrait('resume')
      await settle()
      assert.equal(view.state.ui.pending.value, true)
      revoked = true
      await view.state.write(null)
      assert.equal(view.state.ui.pending.value, false)
      assert.equal(view.state.portraits, null)
      assert.equal(writes.length, 4)
    } finally { view.close(); globalThis.fetch = realFetch }
  })

  await test('listing form requires public consent and explicitly adds only reviewed sources from the current avatar', async () => {
    const person = id(44), avatar = id(45), consent = id(46), photo = id(47), portrait = id(48), ignored = id(49)
    const when = '2024-01-01T00:00:00.000Z', hash = 'a'.repeat(64), seen = []
    let hasPublicConsent = false
    const grant = () => ({
      id:consent, person_id:person, avatar_id:avatar, kind:'CONSENT', counterparty_id:null,
      created_by:identity.accountId, current_status:'APPROVED', object_version:2, content_sha256:hash,
      data:{features:['FACE'],purposes:hasPublicConsent ? ['PUBLIC_DISPLAY'] : ['PRIVATE_ARCHIVE'],
        grantee_party_id:identity.partyId, territories:['CN'], valid_from:when, valid_until:'2099-01-01T00:00:00.000Z',
        terms:'本次明确用途', evidence_asset_ids:[id(60)], declared_by:identity.accountId, declared_at:when, review:null},
    })
    globalThis.fetch = async (url, options) => {
      seen.push(url)
      assert.equal(options.headers['X-Acting-Party'], identity.partyId)
      if (url.endsWith('/records/' + consent)) {
        const payload = await response(grant()).json()
        return Response.json(payload, {headers:{ETag:'"2"'}})
      }
      if (url.includes('/card-imports?')) return response({items:[
        {status:'APPROVED',material:{photo_asset_ids:[photo],source_note:'已审来源'}},
        {status:'IN_REVIEW',material:{photo_asset_ids:[ignored]}},
      ], next_cursor:null})
      if (url.endsWith('/portraits')) return response({person_id:person, avatar_id:avatar,
        status:'DELIVERED', suggested_cover_asset_id:portrait, slots:[{position:'FRONT_HALF', state:'APPROVED', candidate_asset_id:portrait}]})
      const asset = url.split('/').at(-1)
      assert.ok([photo, portrait].includes(asset))
      return response({id:asset, owner_party_id:identity.partyId, media_type:'image/jpeg',
        byte_size:5, content_sha256:hash, current_status:'READY', purpose:'AVATAR_MATERIAL'})
    }
    const component = await mountPhase3('/src/components/artists/ArtistForm.vue', {
      action:'LISTING', disabled:false, avatarId:avatar, canManageMaterials:true,
      person:{person:{id:person, owner_party_id:identity.partyId},avatars:[{id:avatar,data:{display_name:'当前数字人'}}]},
      readListingMaterials:(chosen,grantId,signal) => api.listingMaterialOptions(identity, person, identity.partyId, chosen, grantId, signal),
    })
    try {
      const {state} = component
      Object.assign(state.form,{consent_id:consent, look_version_id:id(51), display_name:'公开名称',
        city:'上海', introduction:'明确本次展示', tags:'表演'})
      await state.readListingOptions()
      assert.deepEqual(state.listingOptions, [])
      assert.equal(seen.length, 1)
      hasPublicConsent = true
      await state.readListingOptions()
      assert.deepEqual(state.listingOptions.map(item => item.asset.id), [photo, portrait])
      assert.ok(state.listingOptions[1].label.includes('私有建议封面'))
      assert.deepEqual(state.previewIds, [])
      state.addListingMaterial(state.listingOptions[0])
      state.addListingMaterial(state.listingOptions[1])
      assert.deepEqual(state.payload.listing.preview_asset_ids, [photo, portrait])
      assert.deepEqual(state.payload.listing.tags, ['表演', 'AI 生成定妆照'])
      assert.equal(state.payload.listing.primary_portrait_asset_id, portrait)
      assert.deepEqual(state.portraitOptions.map(item => item.id), [photo, portrait])
      state.form.avatar_id = id(52)
      assert.deepEqual(state.previewIds, [])
      assert.equal(state.payload, null)
    } finally { component.close(); globalThis.fetch = realFetch }
  })

  await test('scoped handover bytes stop on a revoked second range and reject malformed size', async () => {
    const content = api.projectScope(id(22)) + '/handover/materials/' + id(23) + '/content'
    const requests = []
    const size = transfer.partSize
    try {
      globalThis.fetch = async (url, options) => {
        assert.ok(url.endsWith(content))
        assert.equal(options.headers['X-Acting-Party'], identity.partyId)
        requests.push(options.headers.Range)
        if (requests.length > 1) return new Response(null, { status: 403 })
        return new Response(new Uint8Array(size), {status:206, headers:{
          'Content-Type':'audio/wav','Content-Length':String(size),'Content-Range':`bytes 0-${size-1}/${size+1}`,
        }})
      }
      await assert.rejects(readHandoverMaterial(identity, content, signal()), {status:403})
      assert.deepEqual(requests, [`bytes=0-${size-1}`, `bytes=${size}-${size}`])
      globalThis.fetch = async () => new Response(Uint8Array.of(7, 8), {status:206, headers:{
        'Content-Type':'text/plain','Content-Length':'3','Content-Range':'bytes 0-2/3',
      }})
      await assert.rejects(readHandoverMaterial(identity, content, signal()), /分段长度/)
      globalThis.fetch = async () => new Response(Uint8Array.of(7, 8), {status:206, headers:{
        'Content-Type':'text/plain','Content-Length':'2','Content-Range':'bytes 0-1/2',
      }})
      const verified = await readHandoverMaterial(identity, content, signal(),
        'bd7c250566c6e99f47c174b589b7551f8b0e930ed056511d1e8f653bc71d3c4a')
      assert.deepEqual(new Uint8Array(await verified.arrayBuffer()), Uint8Array.of(7, 8))
      await assert.rejects(readHandoverMaterial(identity, content, signal(), '0'.repeat(64)),
        {status:503, code:'PRIVATE_CONTENT_MISMATCH'})

    } finally { globalThis.fetch = realFetch }
  })

  await test('single handover preview and save require the listed digest', async () => {
    const bytes = Uint8Array.of(7, 8)
    const path = api.projectScope(id(42)) + '/handover/materials/' + id(43) + '/content'
    const saved = [], urls = []
    const originalDocument = globalThis.document
    const originalURL = URL.createObjectURL
    const originalRevoke = URL.revokeObjectURL
    const digest = createHash('sha256').update(bytes).digest('hex')
    const mounts = []
    let calls = 0
    try {
      globalThis.fetch = async () => {
        calls++
        return new Response(bytes, {status:206, headers:{
          'Content-Type':'text/plain','Content-Length':'2','Content-Range':'bytes 0-1/2',
        }})
      }
      URL.createObjectURL = () => {
        urls.push('blob:synthetic-handover')
        return urls.at(-1)
      }
      URL.revokeObjectURL = () => {}
      globalThis.document = {createElement: () => ({click() { saved.push(this.href) }})}
      for (const contentSha256 of [undefined, '0'.repeat(64), digest]) {
        const mounted = await mountPhase3('/src/components/Phase3PrivateAsset.vue',
          {path, label:'synthetic', handover:true, contentSha256})
        mounts.push(mounted)
        await mounted.state.read(false)
        await mounted.state.read(true)
      }
      assert.equal(calls, 4)
      assert.deepEqual(urls, ['blob:synthetic-handover', 'blob:synthetic-handover'])
      assert.deepEqual(saved, ['blob:synthetic-handover'])
    } finally {
      mounts.forEach(m => m.close())
      URL.createObjectURL = originalURL
      URL.revokeObjectURL = originalRevoke
      globalThis.document = originalDocument
      globalThis.fetch = realFetch
    }
  })

  await test('RECHECK requires a current pending candidate and a server action', () => {
    const review = {allowed_actions:['RECHECK','RETURN'], max_attempts_per_position:2}
    const slot = {state:'AUDIT_PENDING', candidate_asset_id:id(11), attempts:[{candidate_asset_id:id(11)}]}
    assert.deepEqual(api.portraitActions(review, slot), ['RETURN','RECHECK'])
    assert.deepEqual(api.portraitActions(review, {...slot, attempts:[{candidate_asset_id:id(12)}]}), ['RETURN'])
    assert.deepEqual(api.portraitActions({...review, allowed_actions:['RETURN']}, slot), ['RETURN'])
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
      const file = { byte_size: 3, media_type: 'video/mp4', content_sha256: '0'.repeat(64) }
      const reviewer = { ...identity, partyId: null }
      await assert.rejects(stageProductionFile(reviewer, id(3), 'preview', file, signal(), true), /分段长度/)
      assert.equal(deleted, 2)
      await assert.rejects(stageProductionFile(reviewer, id(3), 'preview', file, signal()), /当前办理身份/)
      assert.equal(deleted, 3)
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
  if (realSessionStorage) Object.defineProperty(globalThis, 'sessionStorage', realSessionStorage); else delete globalThis.sessionStorage
  await server.close()
}
