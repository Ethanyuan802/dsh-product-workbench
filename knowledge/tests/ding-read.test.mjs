import { test } from 'node:test'
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import fs from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import { searchDingNotices } from '../src/ding-read.ts'

const input = { query: '通知', days: 7 }
const executable = process.platform === 'win32' ? 'dws.exe' : 'dws'
const local = join(homedir(), '.local', 'bin', executable)
const cache = dshHomePath('cache', 'dingtalk')
const suffix = process.platform + '-' + process.arch
const release = 'dws-1.0.71-' + suffix
const page = messages => ({ complete: true, hasMore: false, messages })
const row = (extra = {}) => ({
  messageId: 'msgSynthetic', sender: '合成姓名', senderId: 'syntheticSender',
  conversationId: 'cidSynthetic', createTime: Date.now() - 3000, text: '请核对填报通知', ...extra,
})
const reason = expected => error => error.details?.reason === expected && !/synthetic|秘密|example\.org/i.test(error.message)

// All filesystem and executable access is mocked. No DWS account or network needed.
function fixture(t, responses = []) {
  const calls = []
  t.mock.method(childProcess, 'execFile', (file, args, options, callback) => {
    calls.push({ file, args, options })
    const { data = page([]), error = null, stderr = '' } = responses.shift() ?? {}
    queueMicrotask(() => callback(error, typeof data === 'string' ? data : JSON.stringify(data), stderr))
    return { stdin: { end() {} } }
  })
  const realpath = t.mock.method(fs, 'realpath', async file => file)
  const stat = t.mock.method(fs, 'stat', async () => ({ isFile: () => true, uid: 0, mode: 0o755 }))
  const readdir = t.mock.method(fs, 'readdir', async () => [])
  return { calls, realpath, stat, readdir }
}

test('empty, control, oversized keywords and out-of-range windows fail before any search', async t => {
  const { calls, realpath } = fixture(t)
  for (const query of [undefined, {}, '  ', '*', '通\n知', '通'.repeat(81)]) {
    await assert.rejects(searchDingNotices({ query, days: 1 }), reason('ding-query'))
  }
  for (const days of [-1, 0, 181, '7', NaN, 2.5]) {
    await assert.rejects(searchDingNotices({ query: '附件', days }), reason('ding-days'))
  }
  assert.equal(calls.length, 0)
  assert.equal(realpath.mock.callCount(), 0)
})

test('a keyword stays one argument in a fixed read-only, bounded and paged invocation', async t => {
  const { calls } = fixture(t)
  const query = '--profile=example; $(echo X) --download-resources'
  const output = await searchDingNotices({ query, days: 180, profile: 'UNUSED', file: './evil', command: 'send' })
  assert.deepEqual(output, { items: [], partial: false })
  assert.equal(calls.length, 1)
  const [{ file, args, options }] = calls
  assert.equal(file, local)
  const start = args[args.indexOf('--start') + 1], end = args[args.indexOf('--end') + 1]
  assert.equal(Date.parse(end) - Date.parse(start), 180 * 86400000)
  assert.deepEqual(args, ['chat', '+search-msg', '--query=' + query, '--no-enrich', '--order', 'desc',
    '--start', start, '--end', end, '--limit', '20', '--page-all', '--page-limit', '3', '--timeout', '8', '-f', 'json'])
  assert.equal(options.shell, false)
  assert.equal(options.cwd, homedir())
  assert.ok(options.maxBuffer <= 2 * 1024 * 1024 && options.timeout <= 20000)
})

test('only matched, in-range, unique excerpts survive and neither IDs nor links leave the host', async t => {
  const message = row({ text: '通知：核对附件三.xlsx 13800138000 x@example.org https://example.org/secret @合成成员 ' +
    'dingtalk://open?id=ABC 工号：77777 messageId:abc-xx cidAbcdefgh12345678== 10.2.3.4' })
  const messages = [message, message, row({ text: '其他事项' }), row({ createTime: Date.now() + 10000 }),
    row({ createTime: Date.now() - 8 * 86400000 }), row({ createTime: 'unknown' }), null]
  fixture(t, [{ data: page(messages) }, { data: page([message]) }])
  const output = await searchDingNotices(input)
  assert.equal(output.partial, true)
  assert.equal(output.items.length, 1)
  const [item] = output.items
  assert.deepEqual(Object.keys(item).sort(), ['id', 'source', 'text', 'time', 'title'])
  assert.equal(item.source, '钉钉')
  assert.match(item.time, /^\d{4}-\d\d-\d\d \d\d:\d\d$/)
  assert.match(item.text, /附件三\.xlsx/)
  assert.doesNotMatch(JSON.stringify(item), /synthetic|合成|13800|example|https?:|dingtalk:|77777|abc-xx|cidAbc|10\.2\.3\.4/i)
  const second = await searchDingNotices(input)
  assert.equal(second.partial, false)
  assert.notEqual(second.items[0].id, item.id)
})

test('limited page output and incomplete DWS pages never imply a complete search', async t => {
  const messages = Array.from({ length: 35 }, (_, i) => row({ messageId: 'item' + i, text: '通知' + '长'.repeat(1500) }))
  const signals = [{ hasMore: true }, { nextCursor: 'more' }, { paginationKnown: false }, { failures: [{}] },
    { partial: true }, { complete: false }, { truncated: true }]
  fixture(t, [{ data: page(messages) }, ...signals.map(signal => ({ data: { ...page([]), ...signal } })),
    { data: { ...page([row()]), complete: false }, error: { code: 1 } }])
  const output = await searchDingNotices(input)
  assert.equal(output.items.length, 30)
  assert.ok(output.items.every(item => item.text.length <= 800 && item.title.length <= 42))
  assert.equal(output.partial, true)
  for (const signal of signals) assert.equal((await searchDingNotices(input)).partial, true, JSON.stringify(signal))
  const partial = await searchDingNotices(input)
  assert.equal(partial.items.length, 1)
  assert.equal(partial.partial, true)
})

test('versioned DSH cache is a fallback, with no PATH search or redirected executable', async t => {
  const { calls, realpath, readdir } = fixture(t)
  realpath.mock.mockImplementation(async file => file === local ? '/redirected' : file)
  const names = ['untrusted', 'dws-1.0.8-' + suffix, 'dws-999.0.0-unknown-x64', release]
  readdir.mock.mockImplementation(async root => root === cache ? names.map(name => ({ name, isDirectory: () => true })) : [])
  await searchDingNotices(input)
  assert.equal(calls[0].file, join(cache, release, executable))
  realpath.mock.mockImplementation(async () => '/redirected')
  await assert.rejects(searchDingNotices(input), reason('ding-unavailable'))
  assert.equal(calls.length, 1)
})

test('timeout, authorization failure, unexpected format and command failure stay distinct and sanitized', async t => {
  fixture(t, [
    { error: { killed: true }, stderr: '秘密' },
    { error: { code: 1 }, stderr: 'unauthorized synthetic' },
    { data: 'raw secret example.org' },
    { data: { bad: '秘密' } },
    { error: { code: 3 }, stderr: '秘密' },
  ])
  for (const code of ['ding-timeout', 'ding-auth', 'ding-response', 'ding-response', 'ding-search']) {
    await assert.rejects(searchDingNotices(input), reason(code))
  }
})
