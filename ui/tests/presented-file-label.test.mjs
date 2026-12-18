import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'

const source = buildSync({
  entryPoints: [fileURLToPath(new URL('../PresentedFileLabel.jsx', import.meta.url))],
  bundle: true, write: false, platform: 'browser', format: 'cjs', external: ['react'], loader: { '.css': 'text' },
}).outputFiles[0].text
const compiled = { exports: {} }
new Function('module', 'require', source)(compiled, createRequire(import.meta.url))
const { apply, fileLabel, labelCard, fitCaption, watchSummary } = compiled.exports
const url = (seq, index) => 'api/present.open?sessionId=alpha&seq=' + seq + '&index=' + index
const path = '甲/交付.docx'
const request = { path, name: '交付.docx', display: '1 · 交付.docx' }

test('U25 mounts only in the native file action slot and uses the native dictionary', () => {
  let slot
  apply({ slots: { inject: (_, run) => run(), register: (meta, Component) => { slot = { meta, Component } } } })
  assert.equal(slot.meta.name, 'deliverables.file.actions')
  assert.equal(slot.meta.locale, 'deliverables')
  assert.equal(typeof slot.Component, 'function')
})

test('U25 uses whole-turn ordering, ignores stale declarations and rejects mismatched coordinates', () => {
  const rows = [path, '乙/1 · 交付.docx', '丙/内容.docx', '甲/Café.docx', '乙/Cafe\u0301.docx', path]
    .map((path, i) => ({ path, seq: 7 + Math.floor(i / 3), index: i % 3 }))
  assert.equal(fileLabel(rows.slice(0, 4), url(7, 0), 'alpha').display, request.name)
  assert.equal(fileLabel(rows, url(8, 2), 'alpha').display, request.display)
  assert.equal(fileLabel(rows, url(7, 1), 'alpha').display, '2 · 1 · 交付.docx')
  assert.equal(fileLabel(rows, url(7, 0), 'alpha'), undefined)
  assert.equal(fileLabel(rows, url(8, 2), 'beta'), undefined)
  assert.equal(fileLabel(rows, url(8, 2) + '&seq=7', 'alpha'), undefined)
  const win = [{ path: 'a\\AA.pdf', seq: 1, index: 0 }, { path: 'b\\aa.pdf', seq: 1, index: 1 }]
  assert.equal(fileLabel(win, url(1, 1), 'alpha').display, '2 · aa.pdf')
})

test('U25 preserves locale, restores on cleanup, skips unfamiliar markup and keeps subsequent user-facing changes', t => {
  let update, detached = 0
  const original = globalThis.MutationObserver
  t.after(() => {
    if (original === undefined) delete globalThis.MutationObserver
    else globalThis.MutationObserver = original
  })
  globalThis.MutationObserver = class {
    constructor(fn) { update = fn }
    observe(node) { assert.equal(node, button) }
    disconnect() { detached++ }
  }
  let language = 'en'
  const translate = (_, { name }) => language === 'en' ? 'Preview ' + name + ' in sidebar' : name + 'をプレビュー'
  const attrs = new Map([['aria-label', translate('', { name: path })], ['title', '/project/' + path]])
  const button = { children: [], getAttribute: k => attrs.get(k) ?? null, setAttribute: (k, v) => attrs.set(k,v),
    removeAttribute: k => attrs.delete(k), hasAttribute: k => attrs.has(k) }
  const text = { nodeType: 3, data: request.name }
  const caption = { matches: tag => tag === 'span', childNodes: [text], firstChild: text }
  const card = { parentElement: { matches: () => true },
    querySelector: selector => selector.includes('button') ? button : { previousElementSibling: caption } }
  const marker = { closest: () => card }
  assert.equal(labelCard({ closest: () => null }, request, translate), undefined)
  assert.equal(labelCard(marker, { ...request, path: '乙/交付.docx' }, translate), undefined)
  assert.ok(attrs.has('title'))
  const cleanup = labelCard(marker, request, translate)
  assert.equal(attrs.get('aria-label'), 'Preview 1 · 交付.docx in sidebar')
  assert.equal(text.data, request.display)
  assert.ok(!attrs.has('title'))
  language = 'ja'
  attrs.set('aria-label', translate('', { name: path }))
  update()
  assert.equal(attrs.get('aria-label'), request.display + 'をプレビュー')
  cleanup()
  assert.equal(detached, 1)
  assert.equal(attrs.get('title'), '/project/' + path)
  assert.equal(text.data, request.name)
  assert.equal(attrs.get('aria-label'), path + 'をプレビュー')
  const release = labelCard(marker, request, translate)
  attrs.set('aria-label', 'other'); attrs.set('title', 'replacement'); text.data = 'changed'
  release()
  assert.equal(attrs.get('title'), 'replacement')
  assert.equal(attrs.get('aria-label'), 'other')
  assert.equal(text.data, 'changed')
})


test('U21 preserves duplicate ordinals and the complete version and extension in a short caption', () => {
  for (const tail of ['_v1.docx', '_v2.docx', '-V3.10.7.pptx', ' 第17版.xlsx']) {
    const name = '2 · 客户服务试点项目跨部门协作验收和年度产品路线图' + tail
    const caption = fitCaption(name, 20, 1, (a,b) => b - a)
    assert.ok(caption.startsWith('2 · ') && caption.endsWith('…' + tail), caption)
    assert.ok(caption.length <= 20)
    assert.equal(fitCaption(name, name.length, 1, (a,b) => b - a), name)
  }
})

test('U21 measures glyph spans and does not split a grapheme or truncate a short original', () => {
  const name = '需求👩‍💻核查与验收说明和补充信息_v1.docx'
  const measure = (a,b) => b - a
  const short = fitCaption(name, 14, 1, measure)
  assert.equal(short, '需求…_v1.docx')
  assert.equal(fitCaption('说明.pdf', 8, 1, measure), '说明.pdf')
  assert.equal(fitCaption(name, 0, 1, measure), name)
  assert.equal(fitCaption(name, 8, 1, measure), '_v1.docx')
  assert.ok(fitCaption('这份文件没有版本且名称很长.pdf', 12, 1, measure).endsWith('.pdf'))
})

function summaryFixture() {
  let resize, update, disconnected = 0
  const view = {
    HTMLDialogElement: class { showModal() {} },
    ResizeObserver: class {
      constructor(fn) { resize = fn }
      observe(node) { assert.equal(node, caption) }
      disconnect() { disconnected++ }
    },
    MutationObserver: class {
      constructor(fn) { update = fn }
      observe(node) { assert.equal(node, info) }
      disconnect() { disconnected++ }
    },
  }
  const attrs = new Set()
  const caption = { width: 160, getBoundingClientRect() { return this } }
  const label = {
    textContent: '已完成登录与导出测试、多人协作及历史数据回填。', width: 240,
    matches: tag => tag === 'span', nextElementSibling: { matches: tag => tag === 'span' },
    getBoundingClientRect() {
      assert.ok(attrs.has('data-pm-summary-source'))
      return this
    },
  }
  const info = {
    ownerDocument: { defaultView: view }, previousElementSibling: caption,
    firstElementChild: label, children: [label, label.nextElementSibling],
    hasAttribute: key => attrs.has(key), setAttribute: key => attrs.add(key), removeAttribute: key => attrs.delete(key),
  }
  const changes = []
  const cleanup = watchSummary(info, value => changes.push(value))
  return { attrs, caption, label, info, changes, resize, update, cleanup, disconnected: () => disconnected }
}

test('U21 only offers an action for actual overflow, against the width without the action', () => {
  const f = summaryFixture()
  assert.deepEqual(f.changes, [f.label.textContent])
  assert.deepEqual([...f.attrs], ['data-pm-summary-source'])
  for (const [width, show] of [[240, false], [400, false], [0, false], [239, true]]) {
    f.caption.width = width
    f.resize()
    assert.equal(f.attrs.has('data-pm-summary-source'), show)
    assert.equal(f.changes.at(-1), show ? f.label.textContent : '')
  }
  f.cleanup()
  assert.equal(f.disconnected(), 2)
  assert.equal(f.attrs.size, 0)
  assert.equal(f.changes.at(-1), '')
})

test('U21 skips status lines, absolute locations, encoded locations and unexpected host markup', () => {
  const f = summaryFixture()
  f.attrs.add('role')
  f.update()
  assert.equal(f.changes.at(-1), '')
  f.attrs.delete('role')
  for (const text of [' ', '存放在 /Users/fixture/report.docx', '位于 C:\\private\\test.docx',
    '位置为 C%253A%255Ctest%255Cfile', '查看 ／ｈｏｍｅ／fixture/report.docx']) {
    f.label.textContent = text
    f.update()
    assert.equal(f.changes.at(-1), '')
    assert.equal(f.attrs.size, 0)
  }
  f.label.textContent = '已于 12/16 确认协作任务，等待交付。'
  f.update()
  assert.equal(f.changes.at(-1), f.label.textContent)
  f.info.children.pop()
  f.update()
  assert.equal(f.changes.at(-1), '')
  f.cleanup()
})

test('U21 leaves the host card untouched when modal dialogs are unavailable', () => {
  const f = summaryFixture()
  f.cleanup()
  delete f.info.ownerDocument.defaultView.HTMLDialogElement
  assert.equal(watchSummary(f.info, () => assert.fail('should not offer a broken action')), undefined)
  assert.equal(f.attrs.size, 0)
})
