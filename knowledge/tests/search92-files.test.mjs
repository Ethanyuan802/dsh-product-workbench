import test from 'node:test'
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import fs from 'node:fs/promises'
import {searchDingFiles} from '../src/ding-search.ts'
import {resolveDingNotice} from '../src/ding-read.ts'
import {searchDingContext} from '../src/ding-context.ts'
import {incompatibleEditions,searchLabel,sharedSubject} from '../src/ding-results.ts'
const now=Date.now()-86400000
const msg=(id,text,delta=0,extra={})=>({conversationId:'cidTestSession',messageId:'privateMsg'+id,
  senderId:'privateIssuer',sender:'吴桐',createTime:now+delta,text,messageType:'text',...extra})
const ref=(id,name)=>({resourceId:'privateFile'+id,resourceIdType:'fileId',name})
const file=(id,name,delta=0,extra={})=>msg(id,'[文件] '+name,delta,
  {messageType:'file',resourceRefs:[ref(id,name)],...extra})
const node='privateNode'
const link='https://alidocs.dingtalk.com/i/nodes/'+node
const doc={contentType:'ALIDOC',nodeType:'file',name:'蓝湖计划表',extension:'axls',nodeId:node,
  createTime:now,docUrl:link+'?token=secret'}
function fixture(t,options={}) {
  const calls=[]
  t.mock.method(fs,'realpath',async p=>p)
  t.mock.method(fs,'stat',async()=>({isFile:()=>true,uid:0,mode:0o755}))
  t.mock.method(childProcess,'execFile',(_bin,args,opts,cb)=>{
    assert.equal(opts.shell,false)
    assert.ok(!args.includes('--download-resources'))
    calls.push(args)
    const reply=()=>{
      if(args[0]==='contact'&&args[2]==='get-self')return {id:options.me||'privateOwner'}
      if(args[0]==='contact'&&args[2]==='search')return {ok:true,matches:options.matches||[]}
      const q=args.find(x=>x.startsWith('--query='))?.slice(8)
      if(args[0]==='doc'&&args[1]==='search')return options.docsError||{hasMore:false,documents:options.docs||[]}
      if(args[1]==='+chat-messages')return {complete:true,hasMore:false,messages:options.rows||[]}
      if(args[1]==='+search-msg'){
        const files=args.includes('--message-type=file')
        const messages=(options.hits||[]).filter(m=>(!files||m.messageType==='file')&&(!q||m.text.includes(q)))
        return options.chatError||{complete:true,hasMore:false,messages}
      }
      throw Error('Unexpected command')
    }
    const response=reply()
    queueMicrotask(()=>response instanceof Error?cb(response,'',response.message):cb(null,JSON.stringify(response),''))
    return {stdin:{end(){}}}
  })
  const run=async query=>{
    const page=await searchDingFiles('ws',query,30,new AbortController().signal)
    assert.doesNotMatch(JSON.stringify(page),/private|secret|https?:|cidTestSession|\*\*/u)
    return page
  }
  return {calls,run}
}
test('64s proximity alone is insufficient; independent subject and identity evidence finds the original',async t=>{
  const request=msg('R','**请填报星桥四期**的创新专利与软著自查情况。',64000)
  const sheet=file('S','产品部-专利软著自查表.xlsx')
  const other=file('F','专利软著自查表.xlsx',1000,{senderId:'privateThird'})
  const irrelevant=file('I','通用填报表.xlsx',63000)
  const {run}=fixture(t,{hits:[request],rows:[request,sheet,other,irrelevant]})
  const result=await run('星桥47')
  assert.equal(result.items.length,1)
  const [item]=result.items
  assert.equal(item.sender,'吴桐')
  assert.equal(item.kind,'excel')
  assert.equal(item.title,'产品部-专利软著自查表.xlsx')
  assert.ok(item.candidate)
  const anchor=resolveDingNotice(item.id)
  assert.equal(anchor.messageId,request.messageId)
  assert.equal(anchor.taskRefs[0].resourceId,sheet.resourceRefs[0].resourceId)
  assert.equal(anchor.ms-anchor.taskRefs[0].ms,64000)
  const ctx=await searchDingContext({noticeId:item.id,keywords:[]})
  assert.deepEqual(ctx.items.filter(i=>i.taskAttachment).map(i=>i.fileName),[item.title])
})
test('coexisting same-timestamp Word/PPT, alias and same-name different resources have isolated handles',async t=>{
  const both=file('A','蓝湖方案.docx',0,{resourceRefs:[ref('A','蓝湖方案.docx'),ref('B','蓝湖方案.pptx')]})
  const other=file('C','蓝湖方案.docx')
  const notice=msg('D','请大家修改蓝湖方案并交付。',6000)
  const rows=[both,other,notice]
  const {run}=fixture(t,{hits:[...rows,both],rows})
  const {items}=await run('蓝湖方案')
  assert.deepEqual(items.map(i=>i.kind).sort(),['ppt','word','word'])
  assert.equal(new Set(items.map(i=>resolveDingNotice(i.id).taskRefs[0].resourceId)).size,3)
  const word=items.filter(i=>i.kind==='word')
  assert.ok(word.every(i=>i.candidate&&i.requirementMissing&&i.reason.includes('同名候选')))
  assert.notEqual(word[0].reason,word[1].reason)
  for(const item of items) {
    assert.equal(resolveDingNotice(item.id).taskRefs.length,1)
    const found=(await searchDingContext({noticeId:item.id,keywords:[]})).items.filter(i=>i.taskAttachment)
    assert.deepEqual(found.map(f=>f.fileName),[item.title])
  }
})
test('reply, self-submissions and pure notifications do not become files',async t=>{
  const rows=[msg('A','请提交月度工作进展材料'),file('B','月度工作进展已填.xlsx',0,{senderId:'privateOwner'}),
    file('C','月度工作进展模板.xls'),file('D','月度工作进展表.pdf')]
  const {run}=fixture(t,{hits:rows,rows})
  const page=await run('月度工作进展')
  assert.deepEqual(page.items,[])
  assert.match(page.hints.join(''),/格式/u)
  assert.match(page.hints.join(''),/改搜/u)
})
test('concurrent document and chat scopes merge canonical links only, preserving title, type and sender',async t=>{
  const rows=[file('A','蓝湖计划.docx'),msg('B','[蓝湖计划表]('+link+'?token=secret)')]
  const {run,calls}=fixture(t,{hits:rows,rows,docs:[doc,{...doc,nodeId:node+'2',docUrl:link+'2'}]})
  const {items}=await run('蓝湖计划')
  assert.equal(items.length,3)
  const docs=items.filter(i=>i.kind==='online')
  assert.equal(docs.length,2)
  assert.ok(docs.every(i=>i.onlineType==='axls'&&i.title===doc.name))
  assert.deepEqual(docs.map(i=>i.sender).sort(),['','吴桐'])
  assert.ok(calls.some(a=>a[0]==='doc'))
  assert.ok(calls.some(a=>a[1]==='+search-msg'))
})
test('verified contact candidates filter by ID, independent of the filename or display name',async t=>{
  const rows=[file('A','填报原件.xlsx'),file('B','会议通知.docx',0,{senderId:'privateThird',sender:'吴桐'})]
  const {run,calls}=fixture(t,{hits:rows,rows,matches:[{id:'privateIssuer',name:'吴桐'}]})
  const {items,hints}=await run('吴同')
  assert.equal(items.length,1)
  assert.ok(items[0].candidate)
  assert.equal(items[0].sender,'吴桐')
  assert.equal(items[0].title,'填报原件.xlsx')
  assert.match(hints.join(''),/吴桐/u)
  assert.ok(calls.some(a=>a.includes('--senders=privateIssuer')))
})
test('failed channels explain recovery without masking usable documents, cancellation stops before touching DWS',async t=>{
  const {run,calls}=fixture(t,{docs:[doc],chatError:new Error('403 forbidden secret')})
  const result=await run('蓝湖计划')
  assert.equal(result.items.length,1)
  assert.equal(result.partial,true)
  assert.match(result.hints.join(''),/权限/)
  const before=calls.length
  await assert.rejects(searchDingFiles('ws','蓝湖计划',30,AbortSignal.abort()),{name:'AbortError'})
  assert.equal(calls.length,before)
})
test('incompatible stages, periods and versions prevent inferred associations',async t=>{
  assert.ok(incompatibleEditions('本次第三期','项目2期'))
  assert.ok(incompatibleEditions('公告第十期','需求第11期'))
  assert.ok(!incompatibleEditions('十二期','第12期'))
  assert.ok(incompatibleEditions('报告v1.2','版本 1.3'))
  assert.ok(!incompatibleEditions('说明4期','第四期'))
  assert.ok(!sharedSubject('填写模板.xlsx','请填报相关资料'))
  assert.equal(searchLabel('**[蓝湖计划](https://example.com/secret)**'),'蓝湖计划')
  const rows=[msg('R','请填报甲产品验收表三期'),file('A','甲产品验收表一期.xlsx'),file('B','甲产品验收表二期.xlsx')]
  const {run}=fixture(t,{rows,hits:rows})
  const {items}=await run('甲产品验收')
  assert.equal(items.length,2)
  assert.ok(items.every(i=>i.requirementMissing&&resolveDingNotice(i.id).fileOnly))
})
