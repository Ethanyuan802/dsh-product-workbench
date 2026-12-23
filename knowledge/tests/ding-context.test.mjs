import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import fs from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { searchDingNotices } from '../src/ding-read.ts'
import { searchDingContext, readDingAttachment } from '../src/ding-context.ts'

const page = messages => ({ complete: true, hasMore: false, messages })
const anchor = {
  conversationId: 'cidSyntheticChat==', messageId: 'msgSyntheticNotice==', senderId: 'SyntheticOther',
  createTime: Date.now() - 86400000, messageType: 'text', text: '请核对测试清单 @合成成员 13012345678',
}
const resource = { resourceIdType: 'fileId', resourceId: 'resourceSynthetic', name: '测试清单.xlsx' }
const row = (props = {}) => ({
  ...anchor, messageId: 'msgFile', createTime: anchor.createTime + 1000,
  messageType: 'file', text: '[文件] 测试清单.xlsx fileId: resourceSynthetic', resourceRefs: [resource], ...props,
})
const local = join(homedir(), '.local', 'bin', process.platform === 'win32' ? 'dws.exe' : 'dws')
const reason = code => error => error.details?.reason === code && !/Synthetic|秘密|resourceSynthetic/.test(error.message)
const output = args => args[args.indexOf('--output') + 1]
const bytes = Buffer.from('PK-synthetic')
const reply = { messageVerified: true, messageId: 'msgFile', resourceType: 'fileId',
  resourceId: resource.resourceId, sizeBytes: bytes.length, localPath: '/not/trusted' }

// The CLI is always mocked. Only the private temporary download directory uses real I/O.
async function fixture(t, options = {}) {
  const calls = []
  const realpath = fs.realpath.bind(fs), stat = fs.stat.bind(fs)
  t.mock.method(fs, 'realpath', async path => path === local ? path : realpath(path))
  t.mock.method(fs, 'stat', async path => path === local ? { isFile: () => true, mode: 0o755, uid: 0 } : stat(path))
  t.mock.method(childProcess, 'execFile', (file, args, opts, cb) => {
    calls.push({ file, args, opts })
    const respond = async () => {
      if (args[0] === 'contact') return { id: 'SyntheticSelf' }
      if (args[1] === '+chat-messages') return options.context?.() ?? page([anchor, row()])
      if (args[1] === '+search-msg') {
        if (args.includes('--query=测试清单')) return page([anchor])
        return options.search?.(args) ?? page([])
      }
      if (args[1] === '+messages-resource-download') {
        const path = join(opts.cwd, output(args))
        if (options.download) return options.download(path)
        await fs.writeFile(path, bytes)
        return reply
      }
      throw Error('Unexpected command')
    }
    respond().then(data => cb(null, JSON.stringify(data), ''), err => cb(err, '', err.message))
    return {stdin: {end(){}}}
  })
  const notice = (await searchDingNotices({query:'测试清单', days:7})).items[0]
  const context = (keywords = [], days = 365) => searchDingContext({ noticeId: notice.id, keywords, days })
  return { calls, context, notice }
}

test('empty keywords restrict context to the verified conversation and ten minutes around the selected notice', async t => {
  const { context, calls } = await fixture(t, { context: () => page([anchor, row(), row(),
    row({ conversationId: 'cidOther' }), row({ createTime: anchor.createTime - 600001 }),
    row({ resourceRefs:[{...resource, resourceId:'forged', name:'../elsewhere.xlsx'}] }),
    row({ resourceRefs:[{...resource, resourceId:'huge', sizeBytes: 21 * 1024 * 1024}] }),
    row({ resourceRefs:[{...resource, resourceId:'media', resourceIdType:'mediaId'}] }),
  ]) })
  const {items, partial} = await context()
  assert.equal(partial, true)
  assert.equal(items.length, 2)
  assert.ok(items.every(e => e.sameChat && e.nearNotice && !e.mine))
  assert.equal(items[1].fileName, '测试清单.xlsx')
  assert.notEqual(items[1].fileId, resource.resourceId)
  assert.doesNotMatch(JSON.stringify(items), /Synthetic|合成成员|13012345678|forged|huge|elsewhere/)
  assert.equal(calls.length, 3)
  assert.ok(calls[1].args.includes('--group=' + anchor.conversationId))
  assert.deepEqual(calls[2].args.slice(0, 5), ['contact', 'user', 'get-self', '--jq', '{id:.result[0].orgEmployeeModel.openDingTalkId}'])
  assert.ok(calls.every(c => c.file === local && c.opts.shell === false && c.opts.timeout <= 20000 && !c.args.includes('--download-resources')))
})

test('unknown anchors, altered notices, malformed queries and non-authoritative response IDs fail closed', async t => {
  const { calls, context } = await fixture(t, { context: () => page([{...anchor, text: '被修改的测试清单'}, row()]) })
  await assert.rejects(searchDingContext({noticeId:anchor.messageId, keywords:[]}), reason('ding-notice'))
  for (const keywords of [['x'], ['测试\n内容'], ['test@foo.com'], ['http://test'], ['项'.repeat(81)], Array(9).fill('项目')]) {
    await assert.rejects(context(keywords), reason('ding-query'))
  }
  for (const days of [0,366,5.5]) await assert.rejects(context([], days), reason('ding-query'))
  assert.equal(calls.length, 1)
  await assert.rejects(context(['项目']), reason('ding-notice'))
  assert.equal(calls.length, 3)
})

test('keyword queries filter cross-conversation files and progress by literal topic and time, without identity leakage', async t => {
  const different = { conversationId: 'cidOther', senderId: 'SyntheticSelf' }
  const file = row({...different, resourceRefs:[{...resource,name:'研发月报.docx'}]})
  const progress = {...anchor,...different,messageId:'msgProgress', text:'研发月报已更新 https://example.org/秘密'}
  const {context,calls} = await fixture(t, { search: args => args.includes('--message-type=file')
    ? {...page([file,file,row({...different, text:'研发月报',resourceRefs:[{...resource,name:'其他事项.xlsx'}]})]),hasMore:true}
    : page([progress, {...progress,messageId:'old',createTime:Date.now()-366*86400000}, {...progress,messageId:'irrelevant',text:'另一个话题'}]) })
  const { items, partial } = await context(['研发月报'])
  assert.equal(partial,true)
  const hits=items.filter(e=>!e.sameChat)
  assert.equal(hits.length,2)
  assert.ok(hits.every(e=>e.mine && !e.nearNotice && e.text.includes('研发月报')))
  assert.equal(hits[0].fileName,'研发月报.docx')
  assert.doesNotMatch(JSON.stringify(hits),/Synthetic|秘密|example|cidOther|其他事项/)
  assert.equal(calls.filter(c=>c.args.includes('--query=研发月报')).length,2)
})

test('retry an empty complete page once and retain the original table on optional query failure', async t => {
  let count = 0
  const {context} = await fixture(t,{context:()=>++count===1?page([]):page([anchor,row()]),
    search:()=>{throw Error('秘密')}})
  const result=await context(['项目'])
  assert.equal(count,2)
  assert.equal(result.partial,true)
  assert.equal(result.items.length,2)
})

test('a one-use host reference downloads the exact verified file inside a disposable directory', async t => {
  const {context,calls}=await fixture(t)
  const item=(await context()).items.find(i=>i.fileId)
  for (const forged of [item.fileId, {...item}, {fileId:resource.resourceId}]) {
    await assert.rejects(readDingAttachment(forged),reason('ding-attachment'))
  }
  assert.equal(calls.length,3)
  assert.deepEqual(await readDingAttachment(item),bytes)
  const {args,opts}=calls.at(-1)
  assert.equal(dirname(opts.cwd),tmpdir())
  assert.ok(args.includes('--message-id=msgFile') && args.includes('--resource-id='+resource.resourceId))
  assert.ok(args.includes('--open-conversation-id='+anchor.conversationId))
  assert.equal(output(args),'attachment.xlsx')
  await assert.rejects(fs.stat(opts.cwd),{code:'ENOENT'})
  await assert.rejects(readDingAttachment(item),reason('ding-attachment'))
})

test('download failures, wrong metadata, excessive sizes and symlinks leave no temporary files', async t => {
  const scenarios = ['error','wrong','unverified','size','too-big',...(process.platform === 'win32'?[]:['link'])]
  let mode=''
  const {context,calls}=await fixture(t,{download:async path=>{
    await fs.writeFile(path,bytes)
    if(mode==='error') throw Error('秘密')
    if(mode==='wrong') return {...reply,resourceId:'other'}
    if(mode==='unverified') return {...reply,messageVerified:false}
    if(mode==='size') return {...reply,sizeBytes:1}
    if(mode==='too-big') {
      await fs.truncate(path,21*1024*1024)
      return {...reply,sizeBytes:21*1024*1024}
    }
    if(mode==='link') {
      await fs.rename(path,path+'.other')
      await fs.symlink(path+'.other',path)
    }
    return reply
  }})
  for(mode of scenarios) {
    const item=(await context()).items.find(i=>i.fileId)
    await assert.rejects(readDingAttachment(item),reason(mode==='error'?'ding-response':'ding-attachment'))
    await assert.rejects(fs.stat(calls.at(-1).opts.cwd),{code:'ENOENT'})
  }
})

test('expired references, cancellation and authorization errors cannot trigger new reads or leak diagnostics', async t => {
  let blocked=false
  const {context,calls,notice}=await fixture(t,{context:()=>{
    if(blocked) throw Error('unauthorized 秘密')
    return page([anchor,row()])
  }})
  const [first,second]=await Promise.all([context(),context()])
  const prior=calls.length
  const cancelled=AbortSignal.abort()
  await assert.rejects(readDingAttachment(first.items.find(i=>i.fileId),cancelled),{name:'AbortError'})
  await assert.rejects(searchDingContext({noticeId:notice.id,keywords:[]},cancelled),{name:'AbortError'})
  assert.equal(calls.length,prior)
  blocked=true
  await assert.rejects(context(),reason('ding-auth'))
  const now=Date.now()
  const clock=t.mock.method(Date,'now',()=>now+11*60000)
  const attempts=calls.length
  await assert.rejects(readDingAttachment(second.items.find(i=>i.fileId)),reason('ding-attachment'))
  clock.mock.mockImplementation(()=>now+31*60000)
  await assert.rejects(context(),reason('ding-notice'))
  assert.equal(calls.length,attempts)
})

test('only visible keyword hits survive, and a busy chat preserves the closest messages',async t=>{
  const other=Array.from({length:65},(_,i)=>({...anchor,messageId:'busy'+i,createTime:anchor.createTime+5000+i}))
  const {context}=await fixture(t,{context:()=>page([...other,anchor,row()]),search:()=>page([
    {...anchor,conversationId:'cidDifferent',text:'不相关'.repeat(400)+'项目'},
  ])})
  const result=await context(['项目'])
  assert.equal(result.partial,true)
  assert.equal(result.items.length,60)
  assert.ok(result.items.every(i=>i.sameChat))
  assert.equal(result.items[1].fileName,'测试清单.xlsx')
})
