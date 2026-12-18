import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const require = createRequire(import.meta.url)
const source = buildSync({
  entryPoints: [fileURLToPath(new URL('../conversation-support.jsx', import.meta.url))],
  bundle: true, write: false, platform: 'browser', format: 'cjs', external: ['react'], loader: { '.css': 'text' },
}).outputFiles[0].text
const compiled = { exports: {} }
new Function('module', 'require', source)(compiled, require)
const { apply, shareReply, completedReply, ComposerStatus, ReplyActions, SessionTitle } = compiled.exports
const registered = new Map()
let words
const events = []
apply({
  effect: callback => callback(),
  locale: { register(_, dictionaries) { words = dictionaries } },
  slots: { inject: (_, register) => register(), register: (options, component) => registered.set(options.name, { options, component }) },
  sessions: { fork: async request => { events.push(request); return 'child' } },
  uiWorkspace: { openSession: id => events.push(['open', id]) },
})
const prompt = {
  t: key => words.zh[key], useAccess: () => true,
  useProjection: key => key === 'agentPreset' ? 'task-requirements' : { currentValue: 'workspace-write' },
  input: { draft: '', phase: 'plain', attachmentIds: [] },
}
const render = (component, props) => renderToStaticMarkup(React.createElement(component, props)).replace(/<style>[\s\S]*?<\/style>/gu, '')
const root = '/Users/测试员/产品 工作台'
const path = root + '/成果/规划_v2.pptx'
const turn = { status: 'closed', turn: 3, end: { seq: 42 } }
const tail = {
  turn: 3, seq: 42, branchUnavailable: false,
  closing: { finalNode: { seq: 39, messageId: 'durable' }, blocks: [
    { kind: 'reasoning', text: 'secret' }, { kind: 'text', text: '已生成 [' + path + '](' + path + ')' },
  ] },
}
const snapshot = (data = tail, extra) => ({
  locations: { getTurn: id => id === 3 ? ['tail', 'extra'] : [] },
  nodes: new Map([['tail', { kind: 'turn-tail', data }], ['extra', extra]]),
})
const reply = {
  ...prompt, turn, seq: 39, sessionId: 's1', useChat: selector => selector(snapshot()),
  useSessions: selector => selector({ byId: { s1: { cwd: root } } }),
}

test('RC.5 uses additive slots and binds a fork only to the selected session', async () => {
  assert.deepEqual([...registered.keys()], ['conversation.input.dock', 'sidebar.workspaces.session.menu.item', 'conversation.chat.turnTail'])
  assert.deepEqual(Object.keys(words.en), Object.keys(words.zh))
  assert.deepEqual(events, [])
  const { fork, open } = registered.get('conversation.chat.turnTail').options.inject('s1')
  open(await fork(42))
  assert.deepEqual(events, [{ sessionId: 's1', atSeq: 42, increaseTitle: true }, ['open', 'child']])
})

test('Permission follows the host projection, custom choices and no prompt access never imply write', () => {
  for (const [mode, label] of [['workspace-write', '工作区可修改'], ['read-only','只读'],
    ['danger-full-access','完全访问'], ['auto','自动审批'], ['custom', '权限待核对'], [undefined, '权限待核对']]) {
    const html = render(ComposerStatus, { ...prompt, useProjection: key => key === 'agentPreset' ? 'material-general-report' : { currentValue: mode } })
    assert.ok(html.includes(label))
    assert.match(html, /调用指令.*引用文件/u)
  }
  assert.doesNotMatch(render(ComposerStatus, { ...prompt, input: { ...prompt.input, draft: '输入中' } }), /调用指令/u)
  assert.doesNotMatch(render(ComposerStatus, { ...prompt, input: { ...prompt.input, attachmentIds: ['a'] } }), /调用指令/u)
  assert.match(render(ComposerStatus, { ...prompt, useAccess: () => false }), /不可发送/u)
  assert.equal(render(ComposerStatus, { ...prompt, useProjection: () => 'standard' }), '')
})

test('More menu includes full title only for accessible workbench sessions', () => {
  const props = {
    ...prompt, displayTitle: '产品进展与规划评审会议材料收集及核对第 2 版', sessionId: 's1',
    useSessions: select => select({ byId: { s1: { projectionValues: { agentPreset: 'task-roadmap' } } } }),
    useSessionAccess: () => true, useMenuOpenState: () => [true, () => {}],
  }
  const html = render(SessionTitle, props)
  assert.ok(html.includes(props.displayTitle))
  assert.match(html, /role="menuitem"/u)
  assert.equal(render(SessionTitle, { ...props, useSessionAccess: () => false }), '')
  assert.equal(render(SessionTitle, { ...props, useSessions: () => 'standard' }), '')
})

test('Copy strips full local paths and preserves version, unrelated text, and normal web links', () => {
  const source = '这份材料已完成。\n文件 [' + path + '](' + path + ')\n同版 ' + path + '。\n[网站](https://example.org/guide)'
  const { clean, files } = shareReply(source, root)
  assert.equal(clean, '这份材料已完成。\n文件 规划_v2.pptx\n同版 规划_v2.pptx。\n[网站](https://example.org/guide)')
  assert.deepEqual(files, [{ name: '规划_v2.pptx', path }])
  assert.equal(shareReply('[版本](file://' + encodeURI(path) + ')', root).clean, '规划_v2.pptx')
  const other = 'C:\\Users\\other\\work\\report_v1.xlsx'
  assert.equal(shareReply(other, 'C:\\Users\\other\\work').clean, 'report_v1.xlsx')
  for (const line of ['/home/guest/work', '/Users/abc', 'file:///tmp/foo', '%2FUsers%2Fabc%2Fnotes', other, '\\\\server\\directory\\a.txt']) {
    const output = shareReply('已完成。\n' + line, root)
    assert.doesNotMatch(output.clean, /Users|home|abc|server|tmp|guest|other/iu)
    assert.deepEqual(output.files, [])
  }
})

test('Links never upgrade a sibling directory, traversal, or another workspace into a preview', () => {
  for (const file of [root + '2/a.docx', root + '/../a.docx', root + '/%2e%2e/a.docx', '/Users/else/成果/规划_v2.pptx', root + '/unsafe.exe']) {
    assert.deepEqual(shareReply('[文件](' + file + ')', root).files, [])
  }
  assert.deepEqual(shareReply(path, undefined).files, [])
  assert.deepEqual(shareReply('已完成', root), { clean: '已完成', files: [] })
})

test('Branch uses the closed turn boundary with no later transcript and fails closed on partials', () => {
  assert.equal(completedReply(snapshot(), turn, 39).canBranch, true)
  assert.equal(completedReply(snapshot(tail, { kind: 'tool-result', anchorSeq: 40 }), turn, 39).canBranch, false)
  assert.equal(completedReply(snapshot(tail, { kind: 'turn-max-tokens', anchorSeq: 40 }), turn, 39).canBranch, true)
  assert.equal(completedReply(snapshot({ ...tail, branchUnavailable: true }), turn, 39).canBranch, false)
  assert.equal(completedReply(snapshot(), { ...turn, status: 'open' }, 39), null)
  assert.equal(completedReply(snapshot(), { ...turn, end: { seq: 99 } }, 39), null)
  assert.equal(completedReply(snapshot(), turn, 42), null)
  assert.equal(completedReply(snapshot({ ...tail, closing: null }), turn, 39), null)
  assert.equal(completedReply(snapshot({ ...tail, closing: { finalNode: { seq: 39 } } }), turn, 39), null)
})

test('Reply exposes a named branch, safe copy, and file preview but never leaks raw paths or duplicates weekly copy', () => {
  const html = render(ReplyActions, reply)
  assert.match(html, /分支对话/u)
  assert.match(html, /aria-describedby/u)
  assert.match(html, /隐藏本机路径/u)
  assert.match(html, /规划_v2.pptx/u)
  assert.doesNotMatch(html, /Users|测试员|secret/u)
  assert.doesNotMatch(render(ReplyActions, { ...reply, useAccess: () => false }), /分支对话/u)
  assert.doesNotMatch(render(ReplyActions, { ...reply, useProjection: () => 'task-weekly' }), /复制/u)
  assert.equal(render(ReplyActions, { ...reply, useProjection: () => 'standard' }), '')
})

test('U26 preserves a web URL beside local files and strips parenthesized and encoded locations', () => {
  const doc = root + '/规划(修订)_v3.pptx'
  const web = '[说明](https://example.org/downloads/notes.pdf)'
  const source = web + '  另见 ' + path
  const result = shareReply(source, root)
  assert.equal(result.clean, web + '  另见 规划_v2.pptx')
  assert.deepEqual(result.files, [{ name: '规划_v2.pptx', path }])
  for (const target of ['<' + doc + '>', doc]) {
    const link = shareReply('附：[本地稿](' + target + ')', root)
    assert.deepEqual(link, { clean: '附：规划(修订)_v3.pptx', files: [{name:'规划(修订)_v3.pptx', path:doc}] })
  }
  assert.doesNotMatch(shareReply('已提交\n%252FUsers%252Fprivate-user%252Fold%252Fplan.xlsx', root).clean, /private-user/)
})

test('U25 reply previews disambiguate duplicate basenames without displaying folders', () => {
  const files = ['甲/规划.pptx', '乙/规划.PPTX', '甲/1 · 规划.pptx', '乙/é.docx', '甲/e\u0301.docx']
  const links = files.map(f => '[稿件](<' + root + '/' + f + '>)')
  const value = [...links, links[0]].join('\n')
  const data = { ...tail, closing: { ...tail.closing, blocks: [{ kind: 'text', text: value }] } }
  const html = render(ReplyActions, {...reply, useChat: selector => selector(snapshot(data))})
  assert.doesNotMatch(html, /甲\/|乙\/|Users|测试员/u)
  assert.deepEqual([...html.matchAll(/<bdi>(.*?)<\/bdi>/gu)].map(m => m[1]),
    files.map((f,i) => (i + 1) + ' · ' + f.split('/').at(-1)))
  assert.deepEqual(shareReply(value, root).files.map(f => f.path), files.map(f => root + '/' + f))
})

test('U26 public URLs with home and users segments stay intact beside a local file', () => {
  for (const url of ['https://example.org/home/releases/v1.pdf', 'https://docs.example.org/Users/guide',
    'https://example.org/opt/reference?version=1', 'https://example.org/home/演示(1).docx']) {
    const output = shareReply('文档 [站点](' + url + ') ' + url + '，附件 ' + path, root)
    assert.equal(output.clean,'文档 [站点](' + url + ') ' + url + '，附件 规划_v2.pptx')
    assert.deepEqual(output.files,[{name:'规划_v2.pptx',path}])
  }
})

test('U26 an adjacent local path cannot become part of a Markdown or punctuated web URL', () => {
  const dir = '/Users/demo/工作站'
  const prefix = dir + '/text.docx '
  const plain = 'https://example.org/home/guide'
  for (const target of ['/Users/bad/manual.pdf', '%2FUsers%2Fbad%2Fmanual.pdf']) {
    const result = shareReply(plain + '(' + target + ')', dir)
    assert.doesNotMatch(result.clean, /bad|%2F/iu)
    assert.ok(result.clean.includes(plain))
  }
  for (const web of ['[网页](https://example.org/guide)', '[网页](https://example.org/home/演示(1).docx)',
    '（https://example.org/Users/guide）', 'https://example.org/home/example,', 'https://example.org/guide；',
    '[https://example.org/home/guide]', 'https://example.org/home/guide;', 'https://example.org/home/info。']) {
    for (const target of ['/Users/bad/manual.pdf', '%2FUsers%2Fbad%2Fmanual.pdf', '%252FUsers%252Fbad%252Fmanual.pdf']) {
      const result = shareReply(prefix + web + '请参考' + target, dir)
      assert.doesNotMatch(result.clean, /bad|%2F|%25/iu, web)
      assert.ok(result.clean.includes(web), result.clean)
      assert.deepEqual(result.files, [{name:'text.docx',path:dir + '/text.docx'}])
    }
  }
})

test('U26 a public link does not exempt embedded local query or fragment data', () => {
  for (const suffix of ['?source=%2FUsers%2Ftest%2Fa.docx', '#file:///Users/test/a.pptx', '?url=C:%5CUsers%5Ctest%5Cplan.xlsx']) {
    const result = shareReply('交付 ' + path + ' 参考 https://example.org/guide' + suffix,root)
    assert.doesNotMatch(result.clean,/test|Users|%2F|%5C/iu)
    assert.deepEqual(result.files,[{name:'规划_v2.pptx',path}])
  }
})

test('U20 keyboard preview uses the RC5 row action slot only for accessible named workbench sessions', () => {
  const compiledTitle = { exports: {} }
  const bundle = buildSync({
    entryPoints: [fileURLToPath(new URL('../session-title.jsx', import.meta.url))],
    bundle: true, write: false, platform: 'browser', format: 'cjs', external: ['react'],
  }).outputFiles[0].text
  new Function('module', 'require', bundle)(compiledTitle, require)
  const { KeyboardTitle, apply } = compiledTitle.exports
  let slot
  apply({ slots: { inject: (_, cb) => cb(), register: (props, component) => { slot = { props, component } } } })
  assert.equal(slot.props.name, 'sidebar.workspaces.session.row.action')
  assert.equal(slot.component, KeyboardTitle)
  const props = { displayTitle: '验收测试项目 02', sessionId: 'p',
    useSessions: select => select({ byId: { p: { projectionValues: {agentPreset: 'task-roadmap'} } } }),
    useSessionAccess: (id, key) => id === 'p' && key === 'session/follow' }
  const output = render(KeyboardTitle, props)
  assert.match(output, /hidden=""/u)
  assert.match(output, /popover="manual"/u)
  assert.match(output, /验收测试项目 02/u)
  for (const changed of [{displayTitle:'  '},{useSessionAccess:()=>false},{useSessions:()=> 'standard'},
    {useSessions: select => select({projectionsBySession:{p:{values:{agentPreset:'standard'}}},byId:{p:{projectionValues:{agentPreset:'task-roadmap'}}}})}]) {
    assert.equal(render(KeyboardTitle,{...props,...changed}), '')
  }
})

test('U26 protects paths following bare URLs and unspaced Chinese prose', () => {
  const web = 'https://example.org/home/guide'
  const workspace = '/Users/synthetic/工作站'
  for (const extra of ['/Users/guest/草稿.docx', '%252FUsers%252Fguest%252Fdemo.txt', 'file:///Users/guest/demo.txt', 'D:\\guest\\demo.txt']) {
    const result = shareReply(workspace + '/记录.docx\n' + web + '请参考' + extra, workspace)
    assert.ok(result.clean.includes(web))
    assert.doesNotMatch(result.clean, /guest|%25|Users/iu)
    assert.deepEqual(result.files, [{ name: '记录.docx', path: workspace + '/记录.docx' }])
  }
  const site = 'https://example.org/中文/Users/guide'
  assert.equal(shareReply(site,workspace).clean, site)
})
