import { strict as assert } from 'node:assert'
import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const cli = process.env.PRODUCT_PM_DSH_CLI
if (!cli) throw new Error('Set PRODUCT_PM_DSH_CLI to the installed stock DSH lib/bin.js')
const root = fileURLToPath(new URL('..', import.meta.url))
const name = 'dsh-product-workbench'
const marker = 'SYNTHETIC-PM-FACT-8841'
const platform = ['@deepseek-ai/dsh-api-remotes', '@deepseek-ai/dsh-api-remote-access',
  '@deepseek-ai/dsh-client-locale', '@deepseek-ai/dsh-client-ui-layout', '@deepseek-ai/dsh-client-ui-sidebar',
  '@deepseek-ai/dsh-client-ui-renderer', '@deepseek-ai/dsh-client-ui-chat', '@deepseek-ai/dsh-client-ui-conversation',
  '@deepseek-ai/dsh-client-ui-session', '@deepseek-ai/dsh-api-session-controller', '@deepseek-ai/dsh-client-ui-primitives']

function execute(command, args, cwd, env) {
  const result = spawnSync(command, args, { cwd, env, encoding: 'utf8', timeout: 150_000 })
  if (result.error) throw result.error
  assert.equal(result.status, 0, (result.stdout + result.stderr).slice(-3500))
  return result.stdout
}

test('the knowledge module works through a stock DSH Web profile and survives restart', { timeout: 210_000 }, async t => {
  const work = await mkdtemp(join(tmpdir(), 'product-pm-knowledge-stock-'))
  const plugin = join(work, 'plugin')
  const home = join(work, 'dsh-home')
  const workspace = join(work, 'workspace')
  const env = Object.fromEntries(['PATH', 'HOME', 'USERPROFILE', 'TMPDIR', 'TEMP', 'SystemRoot', 'ComSpec'].filter(k => process.env[k]).map(k => [k, process.env[k]]))
  Object.assign(env, { DSH_HOME: home, DSH_AGENTS_HOME: join(work, 'agents'), DSH_TELEMETRY_DISABLED: '1', CI: '1' })
  let host
  let citationDocument
  let modelRead = false
  const model = createServer(async (request, response) => {
    if (request.method === 'GET') {
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify({ data: [{ id: 'deepseek-v4-flash' }, { id: 'deepseek-v4-pro' }] }))
      return
    }
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    const result = body.messages.flatMap(message => Array.isArray(message.content) ? message.content : [])
      .find(block => block.type === 'tool_result' && block.tool_use_id === 'knowledge-stock-citation')
    if (result) modelRead = JSON.stringify(result).includes(marker)
    const block = result
      ? { type: 'text', text: 'Synthetic knowledge response complete.' }
      : { type: 'tool_use', id: 'knowledge-stock-citation', name: 'knowledge_document_get', input: { documentId: citationDocument, startLine: 1 } }
    const events = [
      { type: 'message_start', message: { id: 'stock-knowledge-fixture', model: body.model, usage: { input_tokens: 3, output_tokens: 0 } } },
      { type: 'content_block_start', index: 0, content_block: block },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: result ? 'end_turn' : 'tool_use' }, usage: { output_tokens: 1 } },
      { type: 'message_stop' },
    ]
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    response.end(events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join(''))
  })
  t.after(async () => {
    if (host) await host.close()
    model.closeAllConnections()
    await new Promise(resolve => model.close(resolve))
    await rm(work, { recursive: true, force: true })
  })
  await new Promise((resolve, reject) => { model.once('error', reject); model.listen(0, '127.0.0.1', resolve) })
  Object.assign(env, { DEEPSEEK_API_KEY: 'knowledge-stock-synthetic-key', DEEPSEEK_BASE_URL: `http://127.0.0.1:${model.address().port}` })
  await mkdir(workspace)
  await mkdir(plugin)
  await cp(join(root, 'lib'), join(plugin, 'lib'), { recursive: true })
  await writeFile(join(plugin, 'package.json'), JSON.stringify({
    name, version: '0.1.0-knowledge-test', type: 'module',
    exports: { '.': './index.js', './package.json': './package.json', './knowledge': './lib/host.js',
      './typert': './lib/typert.host.js', './client': './client.js' },
    engines: { dsh: '0.2.2-rc.1' },
    dsh: { bundle: { patch: './cordis.patch.yml' }, client: { platform: 'web', inject: platform } },
    dependencies: { 'fast-xml-parser': '5.11.1', 'pdfjs-dist': '6.3.289', yauzl: '3.4.0', zod: '4.4.3' },
  }))
  await writeFile(join(plugin, 'index.js'), 'export function apply() {}\n')
  await writeFile(join(plugin, 'cordis.patch.yml'),
    `- insert:\n    - id: workbench-knowledge-test\n      name: '${name}'\n    - id: product-pm-knowledge\n      name: '${name}/knowledge'\n`)
  const factory = (await readFile(join(plugin, 'lib', 'client.js'), 'utf8')).replace('export function createKnowledgeClient', 'function createKnowledgeClient')
  await writeFile(join(plugin, 'client.js'),
    `window.__ModuleLoader__.load({ id: ${JSON.stringify(name)}, factory(require) {\n${factory}\nreturn createKnowledgeClient(require)\n} })\n`)
  const packArgs = ['pack', '--json', '--pack-destination', work]
  const packed = process.platform === 'win32'
    ? execute(process.execPath, [process.env.PRODUCT_PM_NPM_CLI ?? join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js'), ...packArgs], plugin, env)
    : execute('npm', packArgs, plugin, env)
  const pack = JSON.parse(packed)
  const archive = join(work, pack[0].filename)
  const native = args => execute(process.execPath, [resolve(cli), ...args], workspace, env)
  assert.match(native(['--version']), /0\.2\.2-rc\.1/)
  native(['--profile', 'web', '--dump-default-config'])
  native(['plugin', '--profile', 'web', 'add', `file:${archive}`])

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
    async function call(endpoint, args, authenticated = true) {
      const rpcId = randomUUID()
      const response = await fetch(new URL(`/api/${endpoint}`, url), {
        method: 'POST', headers: { 'content-type': 'application/json', ...(authenticated ? { cookie } : {}) },
        body: JSON.stringify({ type: 'client-request', rpcId, method: endpoint, payload: { args } }),
      })
      if (!authenticated) return response
      const body = await response.json()
      assert.equal(body.rpcId, rpcId)
      assert.ok(body.result.ok, `${endpoint}: ${JSON.stringify(body.result.error)}; ${output.replace(/token=[A-Za-z0-9_-]+/g, 'token=[REDACTED]').slice(-2500)}`)
      return body.result.value
    }
    const request = (method, args, authenticated) => call(`productPmKnowledge/${method}`, args, authenticated)
    return { request, call, close, url }
  }

  let instance = await start()
  const collection = await instance.request('createCollection', { name: 'Stock proof' })
  const documentIds = []
  for (const ext of ['txt', 'md', 'csv', 'pdf', 'docx', 'xlsx', 'pptx']) {
    const fileName = `knowledge.${ext}`
    const source = await readFile(join(root, 'tests', 'fixtures', fileName))
    const { uploadId, chunkBytes } = await instance.request('beginUpload', { fileName, size: source.length, collectionId: collection.collectionId })
    let offset = 0
    while (offset < source.length) {
      const chunk = source.subarray(offset, offset + chunkBytes)
      offset = await instance.request('appendUpload', { uploadId, offset, contentBase64: chunk.toString('base64') })
    }
    const { document } = await instance.request('finishUpload', { uploadId })
    assert.equal(document.status, 'indexed', fileName)
    documentIds.push(document.documentId)
  }
  const hits = await instance.request('search', { query: marker, collectionId: collection.collectionId })
  assert.deepEqual(new Set(hits.map(hit => hit.documentId)), new Set(documentIds))
  for (const hit of hits) {
    const excerpt = await instance.request('documentGet', { documentId: hit.documentId, startLine: hit.startLine })
    assert.ok(excerpt.lines.join('\n').includes(marker), hit.fileName)
  }
  citationDocument = documentIds[0]
  const anonymous = await instance.request('list', {}, false)
  assert.equal(anonymous.status, 401)
  if (process.env.PRODUCT_PM_PLAYWRIGHT) {
    const { chromium } = await import(process.env.PRODUCT_PM_PLAYWRIGHT)
    const browser = await chromium.launch()
    try {
      const page = await browser.newPage({ locale: 'en-US' })
      await instance.call('workspace/create', { request: { path: workspace } })
      await page.goto(instance.url.href)
      await page.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 15_000 })
      await page.getByText('Knowledge library', { exact: true }).first().click({ timeout: 15_000 })
      await page.getByRole('heading', { name: 'Knowledge library' }).waitFor({ timeout: 15_000 })
      await page.getByText('knowledge.txt', { exact: true }).waitFor({ timeout: 15_000 })
      await page.getByRole('textbox', { name: 'Search text' }).fill(marker)
      await page.getByRole('button', { name: 'Search', exact: true }).click()
      await page.getByRole('button', { name: 'View source' }).first().click({ timeout: 15_000 })
      await page.getByRole('dialog').getByText(marker, { exact: false }).first().waitFor({ timeout: 15_000 })
      await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
      await page.getByRole('button', { name: 'New session', exact: true }).first().click({ timeout: 15_000 })
      await page.locator('[data-composer-input][contenteditable=true]').fill('Read the synthetic knowledge fixture and cite it.')
      await page.getByRole('button', { name: 'Send message', exact: true }).click({ timeout: 15_000 })
      await page.getByText('Synthetic knowledge response complete.', { exact: true }).waitFor({ timeout: 20_000 })
      assert.ok(modelRead, 'the actual tool response contains the synthetic source marker')
      const citations = page.locator('[data-knowledge-sources]')
      await citations.getByRole('button', { name: /knowledge\.txt/ }).click({ timeout: 15_000 })
      await page.getByRole('dialog').getByText(marker, { exact: false }).first().waitFor({ timeout: 15_000 })
      t.diagnostic('Stock browser library, search, source dialog, and a committed answer citation passed')
    } finally { await browser.close() }
  }
  await instance.close()
  instance = await start()
  assert.equal((await instance.request('list', { collectionId: collection.collectionId })).documents.length, documentIds.length)
  await instance.request('deleteDocument', { documentId: documentIds[0] })
  assert.equal((await instance.request('list', { collectionId: collection.collectionId })).documents.length, documentIds.length - 1)
  await instance.close()
  native(['plugin', '--profile', 'web', 'remove', name])
})
