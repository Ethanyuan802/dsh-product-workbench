/** In-memory RC5 service with controlled transports. No login or outbound provider calls. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { setImmediate as tick } from 'node:timers/promises'
import { transformSync } from 'esbuild'
import { TYPERT_REMOTE } from '../src/typert.host.js'
import remote from '../src/typert.remote-client.js'

const hook = registerHooks({ load(url, context, next) {
  if (!url.endsWith('.ts') || !url.includes('/channels/src/')) return next(url, context)
  const source = transformSync(readFileSync(new URL(url), 'utf8'), { loader: 'ts', target: 'es2022' }).code
  return { format: 'module', source, shortCircuit: true }
} })
const { ProductPmChannels } = await import('../src/index.ts')
const { ChannelAdapter } = await import('../src/adapter.ts')
const { WeixinLogin } = await import('../src/login.ts')
const { normalizeMessage } = await import('../src/normalize.ts')
const { admitChannelSession } = await import('../src/session.ts')
hook.deregister()

const limits = { timeoutMs: 1000, pollIntervalMs: 1, maxMessageBytes: 4096, dedupeEntries: 40, replyTtlMs: 3000 }
const policy = { allowFrom: ['person'], groupPolicy: 'disabled', groupAllowFrom: [] }
const account = { id: 'dingtalk:demo', kind: 'dingtalk', clientId: 'demo-client', credentialRef: 'TEST_REF', enabled: true, allowSending: false, ...policy }
const ding = { id: 'demo', clientId: 'demo-client', clientSecret: 'mock-old', ...policy }
const update = { id: account.id, enabled: true, allowSending: false, ...policy }
const wx = { ...account, id: 'weixin:demo', kind: 'weixin' }
const event = id => ({ message_type: 1, message_state: 2, message_id: id, from_user_id: 'person', context_token: 'private-fixture',
  item_list: [{ type: 1, text_item: { text: 'fixture ' + id } }] })
const message = normalizeMessage(wx, event('A'), 4096).message

function fixture(t) {
  const secrets = new Map(), listeners = new Map(), prompts = []
  const state = { rows: [], fail: '', updates: 0 }
  const ctx = {
    reflect: { provide() {} }, fiber: { entry: { options: { id: 'fixture' } } },
    invocation: { peer: { principal: { kind: 'owner' } } }, logger: { warn() {} },
    effect(fn, name) { const dispose = fn(); if (name) t.after(dispose) },
    on(name, fn) { listeners.set(name, fn); return () => listeners.delete(name) },
    settings: { configure() {}, async update(_, { accounts }) {
      state.updates++
      if (state.fail === 'before') throw new Error('synthetic write failed')
      state.rows = structuredClone(accounts)
      listeners.get('loader/volatile-update')?.()
      if (state.fail === 'after') { state.fail = ''; throw new Error('synthetic failure after mutation') }
    } },
    credentials: {
      async set(ref, secret) { secrets.set(ref, secret) },
      async unset(ref) { secrets.delete(ref) },
      async describe(ref) { return { configured: secrets.has(ref) } },
      async resolve(ref) { return { value: secrets.get(ref), source: 'synthetic' } },
    },
    permissionPresets: { resolve() {}, set() {} }, agentDefaultModel: { currentSelection: () => ({}) },
    agentPresets: { resolve: async id => ({ id }), acquireScope: async () => ({ [Symbol.asyncDispose]() {} }) },
    workspaceRegistry: { create: async path => ({ path, async attachSession() {}, async detachSession() {} }) },
    agents: { create: async () => ({ agent: { followup: msg => prompts.push(msg), session: {} }, async dispose() {} }) },
    sessionTitle: { rename() {} },
  }
  const config = { ...limits, accounts: { get: () => state.rows }, workspacePath: '/synthetic', agentPreset: 'standard',
    permissionPreset: 'read-only', loginTtlMs: 1000, loginRequestTimeoutMs: 1000, weixinAllowedOrigins: ['https://ilinkai.weixin.qq.com'] }
  const service = new ProductPmChannels(ctx, config)
  return { state, ctx, config, service, secrets, prompts }
}

function transport(t, { failFirst = false, failStop = false } = {}) {
  const stats = { starts: 0, active: 0, peak: 0, stops: 0, secrets: [] }
  const original = ChannelAdapter.prototype.connectDingTalk
  t.mock.method(ChannelAdapter.prototype, 'connectDingTalk', function (signal) {
    return original.call(this, signal, async options => {
      let ended = false
      stats.secrets.push(options.clientSecret)
      return {
        registerCallbackListener(_, cb) { stats.accept = cb },
        socketCallBackResponse(_, { status }) { stats.ack = status },
        async connect() {
          stats.starts++; stats.active++; stats.peak = Math.max(stats.peak, stats.active)
          if (failFirst && stats.starts === 1) throw new Error('synthetic offline')
        },
        async disconnect() {
          stats.stops++
          if (failStop && stats.stops === 1) throw new Error('synthetic shutdown failure')
          if (!ended) { stats.active--; ended = true }
        },
      }
    })
  })
  return stats
}

test('RC5 uses the official user message constructor without ctx.llm.createUserMessage', async t => {
  const { ctx, config, prompts } = fixture(t)
  await admitChannelSession(ctx, config, message, new AbortController().signal)
  assert.equal(prompts.length, 1)
  assert.equal(prompts[0].role, 'user')
  assert.ok(Object.isFrozen(prompts[0]) && prompts[0].id)
  assert.equal(prompts[0].source.deliveryId, 'A')
  assert.equal(JSON.stringify(prompts[0]).includes('private-fixture'), false)
})

test('Q08 retries one exited connection with identical configuration and only one live listener', async t => {
  const stats = transport(t, { failFirst: true })
  const { service, prompts, state } = fixture(t)
  await service.saveDingTalk(ding)
  await service.updateAccount(update)
  await tick()
  assert.equal((await service.snapshot()).accounts[0].state, 'error')
  const writes = state.updates
  await Promise.all([service.retryAccount(account.id), service.retryAccount(account.id)])
  await tick()
  assert.equal(state.updates, writes)
  assert.equal((await service.snapshot()).accounts[0].state, 'connected')
  assert.deepEqual([stats.starts, stats.active, stats.peak], [2, 1, 1])
  await stats.accept({ headers: { messageId: 'test' }, data: JSON.stringify({
    msgtype: 'text', msgId: 'm1', conversationType: '1', conversationId: 'chat', senderStaffId: 'person', text: { content: 'hello' },
  }) })
  assert.equal(stats.ack, 'SUCCESS')
  assert.equal(prompts.length, 1)
  assert.equal((await service.snapshot()).accounts[0].state, 'session-created')
})

test('Q08 DingTalk socket closure terminates the receive loop even after successful registration', async () => {
  const adapter = new ChannelAdapter(account, limits, { credential: async () => 'fixture', now: Date.now })
  let shutdowns = 0
  await assert.rejects(adapter.connectDingTalk(new AbortController().signal, async () => ({
    registerCallbackListener() {}, async connect() {}, closed: Promise.resolve(), disconnect() { shutdowns++ },
  })), /stream closed/)
  assert.equal(shutdowns, 1)
})

test('Q09 failed shutdown returns committed but not applied; retry and later updates succeed', async t => {
  const stats = transport(t, { failStop: true })
  const { service } = fixture(t)
  await service.saveDingTalk(ding)
  await service.updateAccount(update)
  await tick()
  await assert.rejects(service.updateAccount({ ...update, enabled: false }), error =>
    error.code === 'productPmChannels/not-applied' && error.details.reason === 'stop')
  let row = (await service.snapshot()).accounts[0]
  assert.equal(row.enabled, false)
  assert.equal(row.applied, false)
  await service.retryAccount(row.id)
  row = (await service.snapshot()).accounts[0]
  assert.equal(row.applied, true)
  assert.equal(row.state, 'disabled')
  assert.equal(stats.active, 0)
  await service.updateAccount({ ...update, allowSending: false, autoReply: true })
  await tick()
  assert.equal((await service.snapshot()).accounts[0].autoReply, false)
  assert.equal(stats.peak, 1)
})

test('Q10 staged secret rolls back on first save and replacement, including an already-mutated profile', async t => {
  const stats = transport(t)
  const { service, state, secrets } = fixture(t)
  state.fail = 'before'
  await assert.rejects(service.saveDingTalk(ding), { code: 'productPmChannels/not-saved' })
  assert.equal(secrets.size, 0)
  assert.equal(state.rows.length, 0)
  state.fail = ''
  await service.saveDingTalk(ding)
  await service.updateAccount(update)
  await tick()
  const before = structuredClone(state.rows)
  for (const fail of ['before', 'after']) {
    state.fail = fail
    await assert.rejects(service.saveDingTalk({ ...ding, clientId: 'changed', clientSecret: 'mock-new' }), { code: 'productPmChannels/not-saved' })
    assert.deepEqual(state.rows, before)
    assert.deepEqual([...secrets.values()], ['mock-old'])
    assert.equal(stats.active, 1)
    assert.equal(stats.starts, 1)
  }
  await service.saveDingTalk({ ...ding, clientSecret: '' })
  await service.updateAccount(update)
  await tick()
  assert.deepEqual(stats.secrets, ['mock-old', 'mock-old'])
  await service.saveDingTalk({ ...ding, clientSecret: 'mock-new' })
  assert.deepEqual([...secrets.values()], ['mock-new'])
  const safe = JSON.stringify(await service.snapshot())
  assert.doesNotMatch(safe, /mock-new|PRODUCT_PM_CHANNEL/)
})

test('Q10 Weixin save uses the same rollback and staged credential path without network', async t => {
  const { service, state, secrets } = fixture(t)
  const result = { token: 'mock-wx', botId: 'wx', userId: 'fixture', baseUrl: 'https://ilinkai.weixin.qq.com' }
  state.fail = 'before'
  await assert.rejects(service.login.io.save(result))
  assert.equal(secrets.size, 0)
  assert.equal(state.rows.length, 0)
  state.fail = ''
  await service.login.io.save(result)
  const original = structuredClone(state.rows)
  state.fail = 'after'
  await assert.rejects(service.login.io.save({ ...result, token: 'new-wx' }))
  assert.deepEqual(state.rows, original)
  assert.deepEqual([...secrets.values()], ['mock-wx'])
})

test('Q11 A/B/C, poison B and replay: A/C admitted once, B can be retried separately without a reply', async () => {
  const admitted = [], attempts = [], cursors = []
  let broken = true
  const adapter = new ChannelAdapter(wx, limits, {
    now: Date.now, credential: async () => 'fixture',
    fetch: async (url, options) => {
      assert.equal(url.pathname, '/ilink/bot/getupdates')
      cursors.push(JSON.parse(options.body).get_updates_buf)
      if (cursors.length === 3) throw new Error('simulation complete')
      return Response.json({ msgs: ['A', 'B', 'C'].map(event), get_updates_buf: 'batch-' + cursors.length })
    },
    async receive(message, autoReply) {
      attempts.push(message.id)
      if (message.id === 'B' && broken) throw new Error('synthetic poison')
      assert.equal(autoReply, false)
      admitted.push(message.id)
    },
  })
  await assert.rejects(adapter.pollWeixin(new AbortController().signal), /simulation complete/)
  assert.deepEqual(cursors, ['', 'batch-1', 'batch-2'])
  assert.deepEqual(attempts, ['A', 'B', 'C', 'B'])
  assert.deepEqual(admitted, ['A', 'C'])
  assert.deepEqual([...adapter.history.failed.keys()], ['B'])
  assert.doesNotMatch(JSON.stringify(adapter.history.failed.get('B')), /private-fixture/)
  await assert.rejects(adapter.retryDelivery('B'))
  broken = false
  await adapter.retryDelivery('B')
  assert.deepEqual(admitted, ['A', 'C', 'B'])
  assert.equal(adapter.history.failed.size, 0)
  await assert.rejects(adapter.retryDelivery('B'))
})

test('Q12 interrupted status query preserves original QR until resumed or expired', async () => {
  let now = 0, polls = 0
  const login = new WeixinLogin({ ttlMs: 2000, requestTimeoutMs: 1000, allowedOrigins: ['https://ilinkai.weixin.qq.com'] }, {
    now: () => now, image: async () => 'fixture-image', async save() { throw new Error('must not save') },
    async fetch(url) {
      if (url.pathname.endsWith('get_bot_qrcode')) return Response.json({ qrcode: 'fixture-private', qrcode_img_content: 'fixture' })
      assert.equal(url.searchParams.get('qrcode'), 'fixture-private')
      if (++polls === 1) throw new Error('synthetic network interruption')
      return Response.json({ status: 'scaned' })
    },
  })
  const signal = new AbortController().signal, start = await login.start(signal)
  await assert.rejects(login.poll(start.id, '', signal), /network interruption/)
  const resumed = await login.poll(start.id, '', signal)
  assert.equal(resumed.id, start.id)
  assert.equal(resumed.state, 'scanned')
  now = 2001
  const expired = await login.poll(start.id, '', signal)
  assert.equal(expired.state, 'expired')
  assert.equal(expired.image, null)
  assert.notEqual((await login.start(signal)).id, start.id)
  await login.dispose()
})

test('Q13 DingTalk groups require allowed sender, text, matching group scope and a bot mention', () => {
  const row = { msgtype: 'text', conversationType: '2', conversationId: 'team', senderStaffId: 'person', msgId: 'd1', text: { content: 'fixture' }, isInAtList: true }
  const admit = (change = {}, settings = {}) => !!normalizeMessage({ ...account, groupPolicy: 'open', ...settings }, { ...row, ...change }, 100)
  assert.ok(admit())
  assert.ok(!admit({ isInAtList: false }))
  assert.ok(!admit({ msgtype: 'image' }))
  assert.ok(!admit({ senderStaffId: 'other' }))
  assert.ok(!admit({}, { groupPolicy: 'disabled' }))
  assert.ok(!admit({}, { groupPolicy: 'allowlist', groupAllowFrom: ['elsewhere'] }))
  assert.ok(admit({}, { groupPolicy: 'allowlist', groupAllowFrom: ['team'] }))
  assert.ok(admit({ conversationType: '1', isInAtList: false }, { groupPolicy: 'disabled' }))
})

test('RC5 client/host descriptors preserve retry and account fields; owner-only operations', async t => {
  const { ctx, service } = fixture(t)
  assert.strictEqual(remote, TYPERT_REMOTE)
  await service.saveDingTalk(ding)
  const snapshot = await service.snapshot()
  const result = remote.methods['productPmChannels/snapshot'].result.create()
  assert.deepEqual(result.parse(snapshot), snapshot)
  for (const name of ['connected', 'admission-failed', 'error']) {
    const sample = { ...snapshot, accounts: [{ ...snapshot.accounts[0], state: name, failedDeliveries: ['B'] }] }
    assert.deepEqual(result.parse(sample), sample)
  }
  const retry = remote.methods['productPmChannels/retryDelivery'].input({ strict: true }).create()
  assert.deepEqual(retry.parse({ id: 'wx', deliveryId: 'B' }), { id: 'wx', deliveryId: 'B' })
  assert.equal(retry.safeParse({ id: 'wx', secret: 'fixture' }).success, false)
  ctx.invocation.peer.principal.kind = 'guest'
  await assert.rejects(service.retryAccount(account.id), { code: 'productPmChannels/forbidden' })
  await assert.rejects(service.retryDelivery(account.id, 'B'), { code: 'productPmChannels/forbidden' })
})

test('Q09/Q10 previous generated secret is retired after a failed disconnect is retried', async t => {
  transport(t, { failStop: true })
  const { service, secrets } = fixture(t)
  await service.saveDingTalk(ding)
  await service.updateAccount(update)
  await tick()
  await assert.rejects(service.saveDingTalk({ ...ding, clientSecret: 'mock-new' }), { code: 'productPmChannels/not-applied' })
  assert.equal(secrets.size, 2)
  await service.retryAccount(account.id)
  assert.deepEqual([...secrets.values()], ['mock-new'])
})

test('Q12 request timeout is recoverable without replaying a code or exposing private QR data', async () => {
  let queries = 0
  const login = new WeixinLogin({ ttlMs: 2000, requestTimeoutMs: 1000, allowedOrigins: ['https://ilinkai.weixin.qq.com'] }, {
    now: () => 0, image: async () => 'image', async save() { throw new Error('unexpected save') },
    async fetch(url) {
      if (url.pathname.endsWith('get_bot_qrcode')) return Response.json({ qrcode: 'private-qr', qrcode_img_content: 'fixture' })
      if (!queries++) throw new DOMException('simulated timeout', 'TimeoutError')
      assert.equal(url.searchParams.has('verify_code'), false)
      return Response.json({ status: 'scaned' })
    },
  })
  const signal = new AbortController().signal, start = await login.start(signal)
  await assert.rejects(login.poll(start.id, '123', signal), { name: 'TimeoutError' })
  const result = await login.poll(start.id, '', signal)
  assert.equal(result.state, 'scanned')
  assert.doesNotMatch(JSON.stringify(result), /private-qr/)
  await login.dispose()
})
