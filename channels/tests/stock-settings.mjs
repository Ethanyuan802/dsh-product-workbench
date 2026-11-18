import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'

const cli = process.env.PRODUCT_PM_DSH_CLI
const archive = process.env.PRODUCT_PM_EXACT_ARCHIVE
if (!cli || !archive) throw new Error('Set PRODUCT_PM_DSH_CLI and PRODUCT_PM_EXACT_ARCHIVE')

test('channel settings persist through the official Web gateway', { timeout: 180_000 }, async t => {
  const work = await mkdtemp(join(tmpdir(), 'product-pm-channel-settings-'))
  const workspace = join(work, 'workspace')
  const env = Object.fromEntries(['PATH', 'HOME', 'USERPROFILE', 'TMPDIR', 'TEMP', 'SystemRoot', 'ComSpec']
    .filter(key => process.env[key]).map(key => [key, process.env[key]]))
  Object.assign(env, {
    DSH_HOME: join(work, 'dsh-home'), DSH_AGENTS_HOME: join(work, 'agents'),
    DSH_TELEMETRY_DISABLED: '1', CI: '1',
  })
  let host
  t.after(async () => {
    if (host) await host.close()
    await rm(work, { recursive: true, force: true })
  })
  await mkdir(workspace)
  function native(args) {
    const result = spawnSync(process.execPath, [resolve(cli), ...args], { cwd: workspace, env, encoding: 'utf8', timeout: 120_000 })
    if (result.error) throw result.error
    assert.equal(result.status, 0, (result.stdout + result.stderr).slice(-3500))
    return result.stdout
  }
  assert.match(native(['--version']), /0\.2\.2-rc\.1/)
  native(['--profile', 'web', '--dump-default-config'])
  native(['plugin', '--profile', 'web', 'add', `file:${resolve(archive)}`])

  async function start() {
    const child = spawn(process.execPath, [resolve(cli), '--profile', 'web', '--host', '127.0.0.1', '--port', '0', '--no-open'],
      { cwd: workspace, env, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    child.stdout.on('data', part => { output += part })
    child.stderr.on('data', part => { output += part })
    let stop = false
    const exited = new Promise((resolve, reject) => {
      child.once('error', reject)
      child.once('exit', () => { stop = true; resolve() })
    })
    async function close() {
      if (stop) return
      child.kill()
      const watchdog = setTimeout(() => child.kill('SIGKILL'), 5000)
      try { await exited } finally { clearTimeout(watchdog) }
    }
    host = { close }
    let ready
    for (let count = 0; count < 120 && !stop; count++) {
      ready = /dsh web: (http:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9_-]+)/.exec(output)
      if (ready) break
      await sleep(200)
    }
    assert.ok(ready, output.replace(/token=[A-Za-z0-9_-]+/g, 'token=[REDACTED]').slice(-4000))
    const url = new URL(ready[1])
    const initial = await fetch(url, { redirect: 'manual' })
    const cookie = initial.headers.get('set-cookie')?.split(';')[0]
    assert.ok(cookie)
    async function call(endpoint, args) {
      const rpcId = randomUUID()
      const response = await fetch(new URL(`/api/${endpoint}`, url), {
        method: 'POST', headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ type: 'client-request', rpcId, method: endpoint, payload: { args } }),
      })
      const body = await response.json()
      assert.equal(body.rpcId, rpcId)
      assert.ok(body.result.ok, `${endpoint}: ${JSON.stringify(body.result.error)}; ${output.replace(/token=[A-Za-z0-9_-]+/g, 'token=[REDACTED]').slice(-2500)}`)
      return body.result.value
    }
    return { call: (method, args) => call(`productPmChannels/${method}`, args), close }
  }


  let instance = await start()
  assert.deepEqual((await instance.call('snapshot', {})).accounts, [])
  const options = {
    id: 'isolated-settings-test', clientId: 'synthetic-unused', clientSecret: '',
    allowFrom: [], groupPolicy: 'disabled', groupAllowFrom: [],
  }
  await assert.rejects(instance.call('saveDingTalk', { input: options }), /productPmChannels\/failed/)
  const secret = 'synthetic-secret-never-sent-to-provider'
  await instance.call('saveDingTalk', { input: { ...options, clientSecret: secret } })

  async function savedAccount() {
    const { accounts } = await instance.call('snapshot', {})
    assert.equal(accounts.length, 1)
    const [account] = accounts
    assert.equal(account.id, 'dingtalk:isolated-settings-test')
    assert.equal(account.kind, 'dingtalk')
    assert.equal(account.enabled, false)
    assert.equal(account.allowSending, false)
    assert.equal(account.autoReply, false)
    assert.equal(account.configured, true)
    assert.equal(account.state, 'disabled')
    assert.ok(!JSON.stringify(account).includes(secret))
    return account
  }

  const account = await savedAccount()
  // Activation is rejected before transport because the sender list is empty.
  await assert.rejects(instance.call('updateAccount', { input: {
    id: account.id, enabled: true, allowSending: true, autoReply: true,
    allowFrom: [], groupPolicy: 'disabled', groupAllowFrom: [],
  } }), /productPmChannels\/failed/)
  await instance.call('saveDingTalk', { input: { ...options, clientId: 'changed-with-stored-credential' } })
  await instance.close()
  instance = await start()
  assert.equal((await savedAccount()).clientId, 'changed-with-stored-credential')
  await instance.close()
  native(['plugin', '--profile', 'web', 'remove', 'dsh-product-workbench'])
})
