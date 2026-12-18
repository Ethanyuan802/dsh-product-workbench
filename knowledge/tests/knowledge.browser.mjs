/** Standalone local browser test. RC5 React controls and SQLite store with synthetic RPC transport. */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as pause } from 'node:timers/promises'
import { build } from 'esbuild'
import { KnowledgeStore } from '../src/store.ts'
import { extract } from '../src/extract.ts'
import { createHash } from 'node:crypto'
import { sourceWindowPayload } from '../src/citation.ts'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PRODUCT_PM_PLAYWRIGHT || 'playwright')
const root = fileURLToPath(new URL('../../', import.meta.url))
const dir = mkdtempSync(join(process.env.KNOWLEDGE_TEST_TMP || tmpdir(), 'knowledge-ui-'))
const db = new KnowledgeStore(dir, 100, 10)
const put = (name, lines, collection) => db.put(name, Buffer.from(lines.join('\n')), collection, { lines, issue: null }).document
const a = db.createCollection('文件夹甲').collectionId
const b = db.createCollection('文件夹乙').collectionId
for (let i = 1; i <= 21; i++) put('方案' + i + '.txt', [i <= 13 ? '甲项目' + i : '普通' + i], a)
const original = put('旧版本.txt', ['同一首行','第一版'], b)
const cited = db.excerpt(original.documentId, 1, 1)
const citation = { ...cited, sourceDigest: createHash('sha256').update(sourceWindowPayload(cited)).digest('hex') }
put('定位.txt', Array.from({ length: 125 }, (_, i) => i === 80 ? '回到这里' : '段落' + (i + 1)), b)
put('超长.txt', ['字'.repeat(12300) + '红色尾标'], b)

const { outputFiles } = await build({
  stdin: { contents: `
    import {createRoot} from 'react-dom/client'
    import {KnowledgePage} from './knowledge/src/client/KnowledgePage.tsx'
    import {CitationCards} from './knowledge/src/client/CitationCards.tsx'
    import {zh} from './knowledge/src/client/locales.ts'
    const api = Object.fromEntries(['search','list','moveDocument','documentGet','beginUpload','beginSourceReplacement','cancelUpload','appendUpload','finishUpload'].map(method => [method, (...args) => window.rpc(method, args)]))
    const t = (key,values) => zh[key].replace(/\\{(\\w+)\\}/g,(_,name)=>values[name])
    createRoot(document.getElementById('app')).render(<><KnowledgePage t={t} api={api}/><CitationCards t={t} api={api} turn={{turn:1}} useSources={()=>[window.citation]}/></>)
  `, loader: 'tsx', resolveDir: root },
  outfile: join(dir, 'test.js'), write: false, bundle: true, platform: 'browser', jsx: 'automatic', format: 'iife',
  define: { 'process.env.NODE_ENV': '"production"' },
  nodePaths: process.env.KNOWLEDGE_UI_NODE_PATH ? [process.env.KNOWLEDGE_UI_NODE_PATH] : [],
  plugins: [{ name: 'rc5-primitives', setup(plugin) {
    plugin.onResolve({ filter: /^@deepseek-ai\/dsh-client-ui-primitives$/ }, () => ({ path: 'atoms', namespace: 'rc5' }))
    plugin.onLoad({ filter: /.*/, namespace: 'rc5' }, () => ({
      resolveDir: root, contents: ['Button.tsx','Input.tsx','Modal.tsx','icons/index.tsx']
        .map(path => "export * from '@deepseek-ai/dsh-client-ui-primitives/src/" + path + "'").join('\n'),
    }))
  } }],
})
const browser = await chromium.launch({ executablePath: process.env.KNOWLEDGE_CHROMIUM, headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 820 } })
  page.setDefaultTimeout(4000)
  const shot = async name => {
    if(process.env.KNOWLEDGE_PREVIEW) await page.screenshot({path:join(process.env.KNOWLEDGE_PREVIEW, name+'.png')})
  }
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/*', route => route.fulfill({ body: '<!doctype html><meta charset=utf-8><div id="app"></div>', contentType: 'text/html' }))
  await page.goto('https://knowledge.test/')
  await page.evaluate(value => { window.citation = value }, citation)
  const calls = [], uploads = new Map()
  let failList = false, rejectOne = true, slow = false
  await page.exposeFunction('rpc', async (method, args) => {
    calls.push([method, ...args])
    const ok = value => ({ ok: true, value })
    const failure = { ok: false, error: { details: { reason: 'failure' } } }
    if (method === 'list' && failList) { await pause(45); return failure }
    if (method === 'documentGet') return ok(db.excerpt(...args))
    if (['list','search','moveDocument'].includes(method)) return ok(db[method](...args))
    if (method === 'beginUpload' || method === 'beginSourceReplacement') {
      const id = method === 'beginSourceReplacement' ? args.shift() : null
      let version
      if (id) {
        try { version = db.version(id, args[2]) }
        catch (error) { return { ok: false, error: { details: error.details } } }
      }
      if (rejectOne && args[0] === '文件4.txt') return failure
      uploads.set(args[0], { name: args[0], id, version, collection: id ? null : args[2], bytes: Buffer.alloc(0) })
      return ok({ uploadId: args[0], chunkBytes: 8 })
    }
    if (method === 'cancelUpload') return ok(uploads.delete(args[0]))
    const job = uploads.get(args[0])
    if (!job) return failure
    if (method === 'appendUpload') {
      if (slow) await pause(180)
      job.bytes = Buffer.concat([job.bytes, Buffer.from(args[2], 'base64')])
      return ok(job.bytes.length)
    }
    if (method === 'finishUpload') {
      await pause(80)
      if (!uploads.delete(args[0])) return failure
      const result = await extract('.txt', job.bytes, new AbortController().signal)
      return ok(job.id ? db.replace(job.id, job.version, job.name, job.bytes, result) : db.put(job.name, job.bytes, job.collection ?? null, result))
    }
    return failure
  })
  await page.addStyleTag({ content:'body {font:14px/1.5 -apple-system,BlinkMacSystemFont,sans-serif; color:#182232; margin:0} input,button,select{font:inherit}' })
  await page.addStyleTag({ content: outputFiles.find(file => file.path.endsWith('.css')).text })
  await page.addScriptTag({ content: outputFiles.find(file => file.path.endsWith('.js')).text })
  const btn = name => page.getByRole('button', { name, exact: true })
  const see = async text => page.getByText(text, { exact: false }).first().waitFor()
  const filter = page.locator('main select').first()
  const query = page.getByRole('textbox', { name: '搜索内容' })
  const find = async word => { await query.fill(word); await btn('搜索').click(); await see('搜索结果“' + word + '”') }
  const file = (name, value) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(value) })
  const upload = files => page.locator('input[multiple]').setInputFiles(files)
  await see('超长.txt')
  await filter.selectOption(a)
  await see('方案21.txt')
  failList = true
  await filter.selectOption(b)
  await see('知识库未能完成')
  assert.equal(await btn('删除').count(), 0)
  assert.equal(await page.getByText('方案21.txt').count(), 0)
  failList = false
  await filter.selectOption(a)
  await see('方案21.txt')
  await btn('下一页').click()
  await see('方案1.txt')
  await page.getByLabel('移动到文件夹').selectOption(b)
  await see('方案21.txt')
  assert.equal(await btn('删除').count(), 20)
  console.log('Z23 Q14 timeout clears stale rows, last-page move returns to 20 rows')
  await filter.selectOption('')
  await see('超长.txt')
  await find('甲项目')
  await see('还有更多结果')
  await shot('检索与引用')
  await query.fill('乙项目')
  await see('关键词已更改')
  await see('搜索结果“甲项目”')
  await btn('下一页').click()
  await see('第 13–13 条')
  await find('回到这里')
  await btn('查看原文').click()
  await see('第 81–120 行')
  await btn('上一段').click()
  await see('段落80')
  await btn('回到命中行').click()
  await see('第 81–120 行')
  await page.getByLabel('行号').fill('15')
  await btn('跳转').click()
  await see('第 15–54 行')
  await page.getByRole('dialog').getByRole('button', {name:'关闭'}).click()
  await find('红色尾标')
  await btn('查看原文').click()
  await page.getByRole('dialog').getByText(/红色尾标/).waitFor()
  await page.getByRole('dialog').getByRole('button', {name:'关闭'}).click()
  await btn('清除搜索').click()
  console.log('Z08 Z27–29 13th result, submitted query, previous paragraph, return, jump and 12,300-character tail')
  await filter.selectOption(b)
  await see('旧版本.txt')
  const replace = async () => {
    const chooser = page.waitForEvent('filechooser')
    await page.locator('main li').filter({ hasText: '旧版本.txt' }).getByText('选择修正文件').click()
    await (await chooser).setFiles(file('新版本.txt', '同一首行\n第二版'))
    await page.getByRole('dialog').getByText('新版本.txt').waitFor()
    await page.getByRole('dialog').getByText('旧版本.txt').waitFor()
  }
  await replace()
  await shot('替换前确认')
  await page.getByRole('dialog').getByText('取消', { exact: true }).click()
  assert.equal(calls.filter(([m]) => m === 'beginSourceReplacement').length, 0)
  assert.deepEqual(db.excerpt(original.documentId, 1, 1), cited)
  assert.equal(db.search('第一版', b, 5)[0].fileName, '旧版本.txt')
  await replace()
  // Another owner window commits an update with the same name, size and first line.
  const concurrent = ['同一首行', '第三版']
  db.replace(original.documentId, db.version(original.documentId), '旧版本.txt', Buffer.from(concurrent.join('\n')), { lines: concurrent, issue: null })
  await btn('确认替换').click()
  await see('处理期间原文件已变化')
  assert.equal(await btn('只重试失败项').count(), 0)
  assert.deepEqual(db.excerpt(original.documentId, 1, 2).lines, concurrent)
  assert.equal(uploads.size, 0)
  await page.locator('main li').filter({ hasText: '旧版本.txt' }).getByText('选择修正文件').waitFor()
  await replace()
  await btn('确认替换').click()
  await see('已处理 1 / 1 份')
  await page.locator('main li').filter({ hasText: '新版本.txt' }).getByText('选择修正文件').waitFor()
  assert.deepEqual(db.excerpt(original.documentId, 1, 2).lines, ['同一首行', '第二版'])
  assert.equal(db.search('第三版', b, 5, 0, true, 'rank', false).length, 0)
  await page.locator('[data-knowledge-sources] button').click()
  await see('原件版本已变化，原引用为“旧版本.txt”，当前为“新版本.txt”')
  await page.getByRole('dialog').getByRole('button', {name:'关闭'}).click()
  console.log('Q06 Q07 cancel, stale confirmation refused, fresh replacement invalidates old first-line citation')
  await upload([file('另一个文件名.txt','甲项目2')])
  await see('已跳过重复文件')
  await see('文件夹甲 / 方案2.txt')
  assert.equal(db.search('甲项目2', a, 1)[0].fileName, '方案2.txt')
  await upload(Array.from({ length: 10 }, (_, i) => file('文件' + i + '.txt','独立测试' + i)))
  await see('正在解析并建立索引')
  await see('已处理 10 / 10 份')
  assert.equal(await page.locator('section li').filter({ hasText: '已索引' }).count(), 9)
  rejectOne = false
  const before = calls.filter(([m]) => m === 'beginUpload').length
  await shot('批量导入')
  await btn('只重试失败项').click()
  await see('已处理 1 / 1 份')
  assert.equal(calls.filter(([m]) => m === 'beginUpload').length, before + 1)
  slow = true
  await upload([file('慢速.txt','1234567890'.repeat(8)),file('不应上传.txt','skip')])
  await see('正在上传 10%')
  await btn('取消').click()
  await see('已处理 2 / 2 份')
  assert.equal(await page.getByText('已跳过', { exact: true }).count(), 2)
  assert.equal(uploads.size, 0)
  assert.equal(calls.some(([m, name]) => m === 'beginUpload' && name === '不应上传.txt'), false)
  console.log('Z24–26 duplicate location, 9/10 successful, retry only failure, progress, cancel and skip queued jobs')
  for (const width of [1280,640,360]) {
    await page.setViewportSize({ width, height: 800 })
    assert.equal(await page.evaluate(() => document.querySelector('main').scrollWidth <= document.querySelector('main').clientWidth + 1), true, 'overflow ' + width)
  }
  assert.deepEqual(errors, [])
  console.log('RC5 controls at 1280, 640 and 360 px without horizontal overflow, no page errors')
} finally {
  await browser.close()
  db.close()
  rmSync(dir, { recursive: true, force: true })
}
