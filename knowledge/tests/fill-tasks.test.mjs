import { test } from 'node:test'
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import fs from 'node:fs/promises'
import { join } from 'node:path'
import { searchFillTasks } from '../src/fill-tasks.ts'
import { noticeDigest, resolveDingNotice } from '../src/ding-read.ts'
import { getSubmittedWorkbook, sameDingAttachment, searchDingContext } from '../src/ding-context.ts'

const input = { query: '设备清单', days: 30 }
const minute = 60000, day = 1440 * minute
const when = Date.now() - 12 * day
const actor = 'SyntheticOther', me = 'SyntheticOwner'
const row = (messageId, text, delta = 0, extra = {}) => ({
  conversationId: 'cidSyntheticGroup==', messageId, senderId: actor,
  createTime: when + delta, messageType: 'text', text, ...extra,
})
const file = (id, name, delta = 5000, extra = {}) => row(id, '[文件] ' + name, delta, {
  messageType: 'file', resourceRefs: [{ resourceIdType: 'fileId', name, resourceId: 'SecretResource' + id }], ...extra,
})
const notice = row('notice', '请按附件三填报设备清单，填写 D、E 两列。')
const original = file('sheet', '附件三、设备清单.xlsx')
const page = messages => ({ messages, complete: true, hasMore: false })
const noLeak = obj => assert.doesNotMatch(JSON.stringify(obj), /Synthetic|SecretResource|secret|example\.com|13800138000|https?:|@成员|内部答案/iu)
const context = task => searchDingContext({ noticeId: task.id, keywords: [] })
const reason = code => err => err.details?.reason === code && !err.message.includes('secret')

// All CLI and executable probes are synthetic. No profile, account, workspace
// file, chat, or attachment access is needed.
function fixture(t, config) {
  const calls = []
  t.mock.method(fs, 'realpath', async v => v)
  t.mock.method(fs, 'stat', async () => ({ isFile: () => true, uid: 0, mode: 0o755 }))
  t.mock.method(childProcess, 'execFile', (_, args, opts, cb) => {
    calls.push({ args, opts })
    if (args[1] === '+messages-resource-download' && config.download) {
      config.download(args, opts).then(data => cb(null, JSON.stringify(data), ''), error => cb(error, '', error.message))
      return { stdin: { end() {} } }
    }
    const result = () => {
      if (args[0] === 'contact') return config.self ?? { id: me }
      if (args[1] === '+search-msg') {
        const files = args.includes('--message-type=file')
        return files ? config.files ?? page([]) : config.body ?? page([])
      }
      if (args[1] === '+chat-messages') {
        if (config.context) return config.context(args)
        const from = Date.parse(args[args.indexOf('--start') + 1]), to = Date.parse(args[args.indexOf('--end') + 1])
        return page((config.rows ?? []).filter(r => args.includes('--group=' + r.conversationId) &&
          r.createTime >= from && r.createTime < to))
      }
      throw Error('unexpected command')
    }
    const reply = result()
    queueMicrotask(() => reply instanceof Error ? cb(reply, '', reply.message) : cb(null, JSON.stringify(reply), ''))
    return { stdin: { end() {} } }
  })
  return calls
}

test('merge issuer notice, verified template, reminder and my later return without exposing chat ids or answers', async t => {
  const alert = row('alert', '提醒大家尽快报送设备清单。', 6 * day)
  const sent = file('sent', '设备清单_内部答案已填.xlsx', 6 * day + minute, { senderId: me })
  const mine = row('mine', '请查收我已填写的设备清单，内部答案。', 6 * day + minute, { senderId: me })
  const other = row('chat', '谈到了设备清单这个功能。')
  const calls = fixture(t, { body: page([notice, notice, original, sent, alert, other, mine]),
    files: page([original, sent]), rows: [notice, original, other] })
  const result = await searchFillTasks(input, 'workspace')
  assert.equal(result.partial, false)
  assert.equal(result.items.length, 1)
  const [task] = result.items
  assert.equal(task.taskTitle, '设备清单')
  assert.equal(task.templateName, original.resourceRefs[0].name)
  assert.equal(task.text, notice.text)
  assert.equal(task.source, '钉钉')
  assert.deepEqual(task.events.map(e => e.kind), ['notice', 'template', 'reminder', 'return'])
  noLeak(result)
  const anchor = resolveDingNotice(task.id)
  assert.equal(anchor.workspace, 'workspace')
  assert.equal(anchor.digest, noticeDigest(task.text))
  assert.equal(anchor.messageId, notice.messageId)
  assert.equal(anchor.templateRefs.length, 1)
  assert.equal(calls.filter(c => c.args[1] === '+chat-messages').length, 1)
  assert.ok(calls.every(c => c.opts.shell === false && c.opts.timeout <= 20000 &&
    ['+chat-messages', '+search-msg', 'user'].includes(c.args[1]) && !c.args.includes('--download-resources')))
})

test('filename-only hit finds neighboring instruction, not a different sender, different chat or nearby unrelated sheet', async t => {
  const instruction = row('guide', '请填写附件三的 D、E 两列。')
  const other = file('other', '附件二、设备清单.xlsx', 2000)
  const outside = row('foreign', '请填写附件三的设备清单', 100, { conversationId: 'cidForeign' })
  const noise = row('different', '请填写附件三的设备清单', 500, { senderId: 'SyntheticThird' })
  const config = { files: page([{ ...original, text: undefined }]),
    context: () => page([instruction, original, outside, other, noise]) }
  fixture(t, config)
  const { items, partial } = await searchFillTasks(input)
  assert.equal(partial, true)
  assert.equal(items.length, 1)
  assert.equal(items[0].text, instruction.text)
  const itemsAfter = (await context(items[0])).items.filter(i => i.fileName)
  assert.deepEqual(itemsAfter.map(i => i.fileName), [original.resourceRefs[0].name])
  const second = (await context(items[0])).items.find(i => i.fileName)
  assert.equal(sameDingAttachment(itemsAfter[0], second), true)
  assert.equal(sameDingAttachment({ ...itemsAfter[0] }, second), false)
  config.context = () => page([instruction, file('sheet', '附件三、设备清单.xlsx', 5000, {
    resourceRefs: [{ ...original.resourceRefs[0], resourceId: 'replacement' }],
  })])
  assert.equal((await context(items[0])).items.some(i => i.fileName), false)
})

test('orphan table can be previewed without inventing instructions, with resource identity rechecked', async t => {
  const table = { ...original, text: undefined }
  const config = { files: page([table]), rows: [table] }
  fixture(t, config)
  const { items } = await searchFillTasks(input)
  assert.equal(items.length, 1)
  assert.equal(items[0].requirementMissing, true)
  assert.deepEqual(items[0].events.map(e => e.kind), ['template'])
  assert.equal((await context(items[0])).items[0].fileName, original.resourceRefs[0].name)
  config.rows = [{ ...table, senderId: me }]
  await assert.rejects(context(items[0]), reason('ding-notice'))
})

test('different chats, multiple batches, two versions and an ambiguous reminder stay separate', async t => {
  const second = row('second', '第二批设备清单请填写 D 列', day)
  const other = { ...notice, conversationId: 'cidOther' }
  const updated = file('updated', '附件三、设备清单修订.xlsx', minute)
  const alert = row('alert', '提醒尽快提交设备清单', day + minute)
  const specific = row('alert2', '提醒尽快提交设备清单', day + minute, { replyToMessageId: 'second' })
  fixture(t, { body: page([notice, second, other, alert, specific]), rows: [notice, original, updated, second, other, alert, specific] })
  const { items } = await searchFillTasks(input)
  assert.equal(items.length, 3)
  assert.equal(items[0].text, second.text)
  assert.deepEqual(items[0].events.map(e => e.kind), ['notice', 'reminder'])
  assert.equal(items[0].templateName, undefined)
  const multi = items.find(i => i.events.some(e => e.kind === 'template'))
  assert.equal(multi.templateName, undefined)
  assert.equal((await context(multi)).items.filter(i => i.fileName).length, 2)
  assert.equal(items.filter(i => i.events.length === 1).length, 1)
})

test('my upload, a completed copy, a reminder alone and casual mentions are never a task', async t => {
  const messages = [file('mine', '设备清单.xlsx', minute, { senderId: me }), file('reply', '设备清单已填写.xlsx'),
    row('talk', '设备清单是什么？'), row('alert', '再次提醒，填报设备清单'), row('self', notice.text, 1, { senderId: me })]
  const calls = fixture(t, { body: page(messages) })
  const result = await searchFillTasks(input)
  assert.deepEqual(result, { items: [], partial: false })
  assert.equal(calls.filter(c => c.args[1] === '+chat-messages').length, 0)
})

test('incomplete searches and auxiliary failures keep a sanitized, verifiable notice without guessing a table', async t => {
  const hit = row('notice', '请填报设备清单，联系 @成员 13800138000 https://example.com/secret')
  fixture(t, { body: { ...page([hit]), decryptFailedCount: 1 }, files: Error('secret'),
    context: () => Error('secret') })
  const result = await searchFillTasks(input)
  assert.equal(result.partial, true)
  assert.equal(result.items.length, 1)
  assert.deepEqual(result.items[0].events.map(e => e.kind), ['notice'])
  noLeak(result)
})

test('bounded inputs, cancellation, missing identity and failed reads stay closed', async t => {
  const config = { self: {} }
  const calls = fixture(t, config)
  await assert.rejects(searchFillTasks({ ...input, days: 181 }), reason('ding-days'))
  await assert.rejects(searchFillTasks({ ...input, query: 'bad\ninput' }), reason('ding-query'))
  await assert.rejects(searchFillTasks(input, 'ws', AbortSignal.abort()), { name: 'AbortError' })
  assert.equal(calls.length, 0)
  await assert.rejects(searchFillTasks(input), reason('ding-auth'))
  config.body = config.files = Error('unauthorized secret')
  await assert.rejects(searchFillTasks(input), reason('ding-auth'))
})

test('a hit with a file name but no capability is resolved by the chat, and an account change voids the task', async t => {
  const card = { ...original, text: undefined, resourceRefs: [{ name: original.resourceRefs[0].name }] }
  const config = { files: page([card]), rows: [notice, original] }
  fixture(t, config)
  const { items } = await searchFillTasks(input)
  assert.equal(items.length, 1)
  assert.equal(items[0].text, notice.text)
  assert.equal((await context(items[0])).items.filter(i => i.fileName).length, 1)
  config.self = { id: 'anotherOwner' }
  await assert.rejects(context(items[0]), reason('ding-notice'))
})

test('separate batches in one minute pair by batch label and conflicting claims stay separate', async t => {
  const first = row('first', '本年度第一批设备清单请填写。')
  const second = row('second', '本年度第二批设备清单请填写。', 500)
  const a = file('one', '第一批设备清单.xlsx', 900), b = file('two', '第二批设备清单.xlsx', 400)
  const loose = file('loose', '设备清单.xlsx', 4000)
  const foreign = file('private', '设备清单预算.xlsx', 4000)
  fixture(t, { body: page([first, second, a, b, loose, foreign]), rows: [first, second, a, b, loose, foreign] })
  const { items } = await searchFillTasks(input)
  assert.equal(items.length, 3)
  assert.equal(items.find(i => i.text === first.text).templateName, '第一批设备清单.xlsx')
  assert.equal(items.find(i => i.text === second.text).templateName, '第二批设备清单.xlsx')
  assert.equal(items.find(i => i.requirementMissing).templateName, '设备清单.xlsx')
})

test('same-message instructions and workbook keep one verifiable task, with no implicit fallback on removed originals', async t => {
  const both = { ...original, text: '请填写设备清单的 D 列' }
  const config = { body: page([both]), rows: [both] }
  fixture(t, config)
  const { items } = await searchFillTasks(input)
  assert.equal(items.length, 1)
  assert.equal(items[0].requirementMissing, undefined)
  assert.equal(items[0].text, both.text)
  assert.equal((await context(items[0])).items.filter(i => i.fileName).length, 1)
  config.rows = [{ ...both, resourceRefs: [] }, file('other', original.resourceRefs[0].name)]
  assert.equal((await context(items[0])).items.filter(i => i.fileName).length, 0)
})

test('a broad keyword and proximity cannot attach a different topic, or a generic reminder', async t => {
  const unrelated = file('other', '采购清单.xlsx')
  const question = row('query', '设备清单如何填报？')
  const reminder = row('alert', '提醒大家提交采购清单。', day)
  const instruction = row('action', '请填写设备清单的规格与数量。')
  const rows = [instruction, unrelated, question, reminder]
  fixture(t, { body: page(rows), rows })
  const result = await searchFillTasks({ ...input, query: '清单' })
  assert.equal(result.items.length, 2)
  const task = result.items.find(i => i.text === instruction.text)
  assert.deepEqual(task.events.map(e => e.kind), ['notice'])
  assert.equal(task.templateName, undefined)
})

test('bounded backfill and time windows surface partial scope and never expand beyond the requested period', async t => {
  const rows = Array.from({ length: 35 }, (_, i) => row('notice' + i, '请填写设备清单第' + i + '期', i * 3600000))
  const calls = fixture(t, { body: page([...rows, row('foreign', '请填写设备清单', -60 * day)]), rows })
  const { items, partial } = await searchFillTasks(input)
  assert.equal(items.length, 30)
  assert.equal(partial, true)
  const windows = calls.filter(c => c.args[1] === '+chat-messages')
  assert.equal(windows.length, 6)
  assert.ok(windows.every(({args}) => Date.parse(args[args.indexOf('--end') + 1]) -
    Date.parse(args[args.indexOf('--start') + 1]) <= 20 * minute + 1))
})

test('a unique issuer reminder and matching completed upload in another chat add only summary times', async t => {
  const another = { conversationId: 'cidSyntheticOther' }
  const alert = row('ping', '设备清单记得抽空处理一下，内部答案。', day, another)
  const upload = file('submitted', '附件三_设备清单_内部答案已填写.xlsx', 2 * day, { ...another, senderId: me })
  const config = { body: page([notice, alert, upload]), files: page([original, upload]), rows: [notice, original] }
  fixture(t, config)
  for (const sent of [upload, { ...upload, resourceRefs: [] }]) {
    config.body = page([notice, alert, sent])
    config.files = page([original, sent])
    const result = await searchFillTasks(input)
    assert.equal(result.items.length, 1)
    const [task] = result.items
    assert.deepEqual(task.events.map(e => e.kind), ['notice', 'template', 'reminder', 'return'])
    noLeak(result)
    assert.equal(resolveDingNotice(task.id).templateRefs.length, 1)
    assert.equal(resolveDingNotice(task.id).templateRefs[0].messageId, original.messageId)
    assert.equal((await context(task)).items.filter(i => i.fileName).length, 1)
  }
  const [task] = (await searchFillTasks(input)).items
  config.self = Error('timeout secret')
  await assert.rejects(context(task), reason('ding-timeout'))
})

test('cross-chat correlation fails closed on any missing or ambiguous link', async t => {
  const another = { conversationId: 'cidSyntheticOther' }
  const alert = row('ping', '提醒填写第一批设备清单。', day, another)
  const upload = (name, extra = {}) => file('submitted', name, 2 * day, { ...another, senderId: me, ...extra })
  const done = upload('附件三_设备清单已填写.xlsx')
  const config = { rows: [notice, original] }
  fixture(t, config)
  for (const hits of [
    [alert], [done], [{ ...alert, senderId: 'unrelated' }, done],
    [alert, { ...done, senderId: actor }], [alert, { ...done, conversationId: 'cidThird' }],
    [alert, upload('附件二_设备清单已填写.xlsx')], [alert, upload('附件三_设备清单.xlsx')],
    [alert, upload('附件三_第二批设备清单已填写.xlsx')], [alert, { ...done, createTime: when + minute }],
    [alert, done, { ...done, messageId: 'more' }], [alert, done, { ...alert, messageId: 'other' }],
    [alert, done, { ...notice, conversationId: 'cidSameTopic' }],
  ]) {
    config.body = page([notice, original, ...hits])
    const task = (await searchFillTasks(input)).items.find(item => item.templateName)
    assert.deepEqual(task.events.map(e => e.kind), ['notice', 'template'])
  }
  const previous = [notice, original].map(m => ({ ...m, createTime: m.createTime - 13 * day }))
  config.body = page([...previous, alert, done])
  config.rows = previous
  const [old] = (await searchFillTasks(input)).items
  assert.deepEqual(old.events.map(e => e.kind), ['notice', 'template'])
})

test('comparison revalidates my one submitted workbook and keeps it out of discovery, even across chats', async t => {
  const config = {}
  const calls = fixture(t, config)
  const signal = new AbortController().signal
  const bytes = Buffer.from('PK synthetic comparison')
  const downloads = []
  for (const conversationId of [notice.conversationId, 'cidSyntheticAlternate']) {
    const alert = row('ping', '提醒填写设备清单。', day, { conversationId })
    const sent = file('submitted', '附件三、设备清单_已填写.xlsx', 2 * day, { conversationId, senderId: me })
    const resourceId = sent.resourceRefs[0].resourceId
    config.body = page([notice, original, alert, sent])
    config.files = page([sent])
    config.rows = [notice, original, alert, sent]
    const [task] = (await searchFillTasks(input)).items
    assert.equal(task.canCompare, true)
    noLeak(task)
    assert.doesNotMatch(JSON.stringify(task), /已填写/)
    assert.equal(resolveDingNotice(task.id).returned.resourceId, resourceId)
    const evidence = await searchDingContext({ noticeId: task.id, keywords: ['设备清单'] })
    assert.ok(!evidence.items.some(i => i.fileName === sent.resourceRefs[0].name))
    const before = calls.length
    await assert.rejects(getSubmittedWorkbook(resourceId, signal), reason('ding-notice'))
    await assert.rejects(getSubmittedWorkbook(task.id, AbortSignal.abort()), { name: 'AbortError' })
    assert.equal(calls.length, before)
    const paths = []
    config.download = async (args, opts) => {
      assert.ok(args.includes('--open-conversation-id=' + conversationId))
      assert.ok(args.includes('--message-id=' + sent.messageId))
      assert.ok(args.includes('--resource-id=' + resourceId))
      const path = join(opts.cwd, args[args.indexOf('--output') + 1])
      paths.push(path)
      downloads.push(resourceId)
      await fs.writeFile(path, bytes)
      return { messageVerified: true, messageId: sent.messageId, resourceId, resourceType: 'fileId', sizeBytes: bytes.length }
    }
    const count = downloads.length
    assert.deepEqual(await getSubmittedWorkbook(task.id, signal), bytes)
    await assert.rejects(fs.lstat(paths[0]), { code: 'ENOENT' })
    config.self = { id: 'unrelated' }
    await assert.rejects(getSubmittedWorkbook(task.id, signal), reason('ding-notice'))
    config.self = { id: me }
    for (const patch of [{ senderId: actor }, { createTime: sent.createTime + 1 },
      { resourceRefs: [{ ...sent.resourceRefs[0], resourceId: 'replaced' }] },
      { resourceRefs: [{ ...sent.resourceRefs[0], name: '设备清单已填写改名.xlsx' }] }]) {
      config.rows = [notice, original, alert, { ...sent, ...patch }]
      await assert.rejects(getSubmittedWorkbook(task.id, signal), reason('ding-attachment'))
    }
    assert.equal(downloads.length, count + 1)
  }
})

test('ambiguous, unnamed and conflicting copies cannot authorize comparison', async t => {
  const sent = file('sent', '附件三_设备清单_已填写.xlsx', 2 * day, { senderId: me })
  const config = { rows: [notice, original] }
  const calls = fixture(t, config)
  for (const copies of [
    [sent, { ...sent, messageId: 'version2', createTime: sent.createTime + minute }],
    [{ ...sent, resourceRefs: [] }],
    [file('wrong', '附件二_设备清单_已填写.xlsx', day, { senderId: me })],
    [file('unfinished', '设备清单.xlsx', day, { senderId: me })],
    [file('unrelated', '设备清单_机密已填写.xlsx', day, { senderId: me })],
  ]) {
    config.body = page([notice, ...copies])
    const [task] = (await searchFillTasks(input)).items
    assert.equal(task.canCompare, undefined)
    assert.equal(resolveDingNotice(task.id).returned, undefined)
    await assert.rejects(getSubmittedWorkbook(task.id, new AbortController().signal), reason('ding-notice'))
  }
  assert.equal(calls.filter(c => c.args[1] === '+messages-resource-download').length, 0)
})

test('Word, PPT, Excel, online and uncertain requests remain actionable even in an unlabelled private conversation', async t=>{
  const url='https://docs.qq.com/doc/CaseWord'
  const hits=[
    '请起草设备清单项目总结报告。','麻烦准备设备清单需求汇报胶片。','请填写设备清单统计表。',
    '请在腾讯文档更新设备清单 '+url+'?auth=secret','请提供设备清单相关材料。',
    '请分别提交设备清单 Word 和 PPT。','设备清单演示稿已发送。','是否需要做设备清单 PPT？',
  ].map((s,i)=>row('type'+i,s,i*3600_000,{conversationId:'cidDirectSynthetic',conversationType:1}))
  const calls=fixture(t,{body:page(hits),rows:hits})
  const result=await searchFillTasks(input,'ws')
  assert.deepEqual(result.items.map(i=>i.kinds),[['word','ppt'],['unknown'],['online'],['excel'],['ppt'],['word']])
  const shared=result.items[2]
  assert.equal(shared.onlineProvider,'tencent')
  assert.equal(resolveDingNotice(shared.id).onlineDigest,noticeDigest(url))
  assert.ok(result.items.every(i=>!i.requirementMissing&&i.reason&&i.confidence))
  noLeak(result)
  assert(!calls.some(c=>c.args.includes('+messages-resource-download')))
})

test('An issuer instruction with an attachment in a separate message uses host-only references for the proper format',async t=>{
  const msg=row('topic','请按附件一准备明天的汇报。')
  const template=file('slides','附件一、设备清单汇报模板.pptx')
  const config={files:page([template]),rows:[msg,template]}
  fixture(t,config)
  const result=await searchFillTasks(input,'ws')
  assert.equal(result.items.length,1)
  const [task]=result.items
  assert.equal(task.text,msg.text)
  assert.equal(task.kind,'ppt')
  assert.equal(task.templateName,undefined)
  assert.equal(resolveDingNotice(task.id).taskRefs[0].messageId,template.messageId)
  assert.equal(resolveDingNotice(task.id).templateRefs.length,0)
  assert.equal(resolveDingNotice(task.id).taskText,msg.text)
  noLeak(result)
  config.files=page([file('doc','设备清单报告模板.docx')])
  config.rows=config.files.messages
  const [loose]=(await searchFillTasks(input,'ws')).items
  assert.equal(loose.requirementMissing,true)
  assert.equal(loose.kind,'word')
  assert.deepEqual(loose.events.map(e=>e.kind),['template'])
  assert.equal((await context(loose)).items.filter(i=>i.fileName).length,1)
})

test('My own interactive card is an online lead without a notification or submission, with no leaked document locator',async t=>{
  const url='https://alidocs.dingtalk.com/i/nodes/'+'Zx789AbC'.repeat(4)
  const own=row('lead','设备清单 '+url+'?token=secret '+url,0,{messageType:'interactiveCard',senderId:me})
  const config={body:page([own]),rows:[own]}
  fixture(t,config)
  const result=await searchFillTasks(input,'project')
  noLeak(result)
  assert.equal(result.items.length,1)
  const [lead]=result.items
  assert.equal(lead.hasOnlineUrl,true)
  assert.equal(lead.linkOnly,true)
  assert.equal(lead.requirementMissing,true)
  assert.equal(lead.canCompare,undefined)
  assert.equal(lead.kind,'online')
  assert.equal(lead.onlineProvider,'ding')
  assert.deepEqual(lead.events,[])
  const anchor=resolveDingNotice(lead.id)
  assert.equal(anchor.onlineDigest,noticeDigest(url))
  assert.deepEqual(anchor.onlineRef,{ms:when,senderId:me,messageId:'lead'})
  assert.equal(anchor.returned,undefined)
  assert.equal(anchor.ownerDigest,noticeDigest(me))
  assert(!JSON.stringify(anchor).includes('Zx789AbC'))
  await context(lead)
  config.rows=[{...own,text:'设备清单 https://docs.qq.com/doc/DIFFERENT'}]
  await assert.rejects(context(lead),reason('ding-notice'))
})

test('A separate online card must match a unique nearby issuer instruction, not unrelated people or multiple links',async t=>{
  const msg=row('brief','请在下面的在线表格中填报。')
  const card=row('target','设备清单 https://docs.qq.com/sheet/CaseABC',minute/2)
  const config={body:page([card]),rows:[msg,card]}
  fixture(t,config)
  const [task]=(await searchFillTasks(input)).items
  assert.equal(task.text,msg.text)
  assert.equal(task.kind,'online')
  assert.equal(resolveDingNotice(task.id).onlineRef.messageId,card.messageId)
  assert.equal(task.linkOnly,undefined)
  config.rows=[{...msg,senderId:'AnotherSynthetic'},card]
  const [lead]=(await searchFillTasks(input)).items
  assert.equal(lead.linkOnly,true)
  const both=row('multi','请在在线文档填写设备清单 https://docs.qq.com/doc/one https://docs.qq.com/doc/two')
  config.rows=[both];config.body=page(config.rows)
  const [multi]=(await searchFillTasks(input)).items
  assert.equal(multi.hasOnlineUrl,undefined)
  assert.equal(resolveDingNotice(multi.id).onlineDigest,undefined)
  noLeak(multi)
})

test('A standalone office attachment is a labelled lead only when there is no instruction',async t=>{
  const standalone=file('plan','设备清单项目计划.docx')
  const mine=file('mine','设备清单附件.pptx',9000,{senderId:me})
  const sent=file('done','设备清单已交稿.docx')
  const config={files:page([standalone,mine,sent]),rows:[standalone,mine,sent]}
  fixture(t,config)
  const found=await searchFillTasks(input)
  assert.equal(found.items.length,1)
  const [task]=found.items
  assert.equal(task.kind,'word')
  assert.equal(task.requirementMissing,true)
  assert.deepEqual(task.events.map(e=>e.kind),['template'])
  noLeak(found)
  const instruction=row('real','设备清单的 PPT 帮忙更新一下。',day)
  config.body=page([instruction]);config.rows.push(instruction)
  const second=await searchFillTasks(input)
  assert.equal(second.items.length,1)
  assert.equal(second.items[0].kind,'ppt')
  assert.equal(second.items[0].requirementMissing,undefined)
})

test('Legacy online table links are signals only, never locators or Excel column instructions',async t=>{
  const msg=row('legacy','请更新设备清单周报的 I列、J列，截止本周五。https://alidocs.dingtalk.com/legacy/content/view?token=secret')
  fixture(t,{body:page([msg]),rows:[msg]})
  const [task]=(await searchFillTasks(input)).items
  assert.equal(task.kind,'online')
  assert.equal(task.hasOnlineUrl,undefined)
  assert.equal(resolveDingNotice(task.id).onlineDigest,undefined)
  noLeak(task)
})

test('Additional Word attachments neither replace nor block a unique cross-chat Excel comparison',async t=>{
  const another={conversationId:'cidSyntheticOther'}
  const ping=row('ping','提醒填写设备清单。',day,another)
  const note=file('note','附件三、设备清单说明.docx')
  const upload=file('submitted','附件三_设备清单已填写.xlsx',2*day,{...another,senderId:me})
  const config={body:page([notice,ping,upload]),rows:[notice,note,original]}
  fixture(t,config)
  const [task]=(await searchFillTasks(input)).items
  assert.equal(task.canCompare,true)
  assert.equal(resolveDingNotice(task.id).templateRefs.length,1)
  assert.equal(task.attachmentNames.length,2)
  config.rows=[notice,note]
  const [missing]=(await searchFillTasks(input)).items
  assert.equal(missing.canCompare,undefined)
  assert.deepEqual(missing.events.map(e=>e.kind),['notice','template'])
})
