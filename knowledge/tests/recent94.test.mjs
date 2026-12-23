import test from 'node:test'
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import fs from 'node:fs/promises'
import {recentDingFiles} from '../src/ding-recent.ts'
import {localTime,noticeDigest,resolveDingNotice} from '../src/ding-read.ts'
import {searchDingContext} from '../src/ding-context.ts'
import {resolveOnlineLink} from '../src/ding-online-edit.ts'

const now=Date.now()-120000,day=86400000
const ref=(id,name)=>({resourceId:'syntheticFile'+id,resourceIdType:'fileId',name})
const message=(id,ms,props={})=>({messageId:'syntheticMessage'+id,conversationId:'cidSyntheticA',
  senderId:'syntheticSender',sender:'张航',createTime:new Date(ms).toISOString(),
  text:'不得展示的私密对话',messageType:'file',...props})
const file=(id,ms,name,props={})=>message(id,ms,{resourceRefs:[ref(id,name)],...props})
const node=id=>'syntheticNode'+id
const link=id=>'https://alidocs.dingtalk.com/i/nodes/'+node(id)
const visit=(id,ms,props={})=>({nodeId:node(id),accessTime:new Date(ms).toISOString(),nodeType:'file',
  contentType:'ALIDOC',docUrl:'https://example.org/not-the-document',...props})
const info=(id,extension='axls',props={})=>({nodeId:node(id),nodeType:'file',contentType:'ALIDOC',
  extension,name:'在线模板'+id,createTime:now-80*day,docUrl:link(id)+'?token=private',...props})
const page=messages=>({complete:true,hasMore:false,messages})
const visits=items=>({ok:true,data:{hasMore:false,items}})
function fixture(t,options={}) {
  const calls=[]
  let identities=0,files=0
  t.mock.method(fs,'realpath',async path=>path)
  t.mock.method(fs,'stat',async()=>({isFile:()=>true,uid:0,mode:0o755}))
  t.mock.method(childProcess,'execFile',(_,args,opts,cb)=>{
    calls.push(args)
    assert.equal(opts.shell,false)
    if(args[1]!=='+chat-messages')assert.ok(!args.includes('--page-all'))
    let result
    if(args[0]==='contact'&&args[2]==='get-self'){
      result={id:'syntheticMe',corp:'syntheticOrg',count:1,...(identities++%2?options.after:options.before)}
    }else if(args[1]==='+search-msg'){
      const start=Date.parse(args[args.indexOf('--start')+1]),end=Date.parse(args[args.indexOf('--end')+1])
      assert.equal(end-start,7*day)
      if(args.includes('--message-type=file'))result=options.first&&!files++?options.first:options.files??page([])
      else {assert.ok(args.includes('--query=alidocs.dingtalk.com'));result=options.links??page([])}
    }else if(args[1]==='+recent'){
      assert.equal(args[args.indexOf('--operate-type')+1],'0')
      result=options.drive??visits([])
    }else if(args[0]==='doc'&&args[1]==='info'){
      result=options.docs[args.find(v=>v.startsWith('--node=')).slice(7)]
    }else if(args[1]==='+chat-messages')result=page(options.neighbors)
    else throw Error('Unexpected command')
    queueMicrotask(()=>result instanceof Error?cb(result,'',result.message):cb(null,JSON.stringify(result),''))
    return {stdin:{end(){}}}
  })
  const run=async(signal=new AbortController().signal)=>{
    const p=await recentDingFiles('workspace',signal)
    assert.equal(p.recent,true)
    assert.ok(p.term&&Array.isArray(p.hints)&&typeof p.partial==='boolean')
    assert.doesNotMatch(JSON.stringify(p),/synthetic|private|不得展示|https?:|token=|nodeId/iu)
    assert.ok(p.items.every((x,i)=>x.title===x.taskTitle&&typeof x.sender==='string'&&
      x.kind===x.kinds[0]&&x.kinds.length===1&&x.source&&x.time&&Array.isArray(x.events)&&(!i||p.items[i-1].time>=x.time)))
    return p
  }
  return {run,calls}
}

test('recent files use real sharing times and pin each file separately across versions and chats',async t=>{
  const first=file('A',now-5000,'月报.docx',{resourceRefs:[ref('A','月报.docx'),ref('B','月报.pptx')]})
  const latest=file('C',now,'月报.docx',{conversationId:'cidSyntheticB',resourceRefs:[ref('A','月报.docx')]})
  const second=file('D',now-1000,'月报.docx')
  const sameChat=file('E',now-7000,'月报.docx',{resourceRefs:[ref('A','月报.docx')]})
  const {run,calls}=fixture(t,{files:page([first,latest,latest,second,sameChat]),neighbors:[latest]})
  const p=await run()
  assert.deepEqual(p.items.map(x=>x.kind),['word','word','ppt'])
  assert.ok(p.items.every(i=>i.activity==='shared'&&i.sender==='张航'&&i.attachmentNames.length===1))
  const [a,b,c]=p.items.map(i=>resolveDingNotice(i.id))
  assert.deepEqual(a.returnSources.map(s=>s.messageId),[latest.messageId,first.messageId,sameChat.messageId])
  assert.equal(a.orgDigest,noticeDigest('syntheticOrg'))
  assert.deepEqual([a,b,c].map(a=>a.taskRefs[0].resourceId),['syntheticFileA','syntheticFileD','syntheticFileB'])
  assert.equal(a.ms,now)
  assert.ok(calls.every(a=>['user','+search-msg','+recent'].includes(a[1])))
  const context=await searchDingContext({noticeId:p.items[0].id,keywords:[]})
  assert.deepEqual(context.items.filter(i=>i.taskAttachment).map(i=>i.fileName),['月报.docx'])
})

test('self-submissions, restricted, inaccessible, stale, future, ambiguous and unsupported records never become tasks',async t=>{
  const {run}=fixture(t,{files:page([
    file(1,now,'周报.xlsx',{senderId:'syntheticMe'}),file(2,now,'周报已填.xlsx'),file(3,now,'人员名单.xlsx'),
    file(4,now,'周报.docx',{senderId:null}),file(5,now,'周报.docx',{isRecalled:true}),
    file(6,now,'周报.pdf'),file(7,now,'周报.xlsx',{resourceRefs:[{name:'周报.xlsx'}]}),
    file(8,now-8*day,'上周.docx'),file(9,now+day,'明天.xlsx'),message(10,now,{messageType:'text'}),
    file(11,now,'报告.docx'),file(12,now,'另一个报告.docx',{resourceRefs:[ref(11,'另一个报告.docx')]}),
    file(13,now,'CON.xlsx'),file(14,now,'文件.xlsm'),file(15,now,'计划.xlsx')])})
  const p=await run()
  assert.deepEqual(p.items.map(i=>i.title),['计划.xlsx'])
  assert.equal(resolveDingNotice(p.items[0].id).templateRefs[0].resourceId,'syntheticFile15')
  assert.equal(p.partial,true)
})

test('visits ignore creation dates, verify ALIDOC extensions and never invent a sender or conversation',async t=>{
  const docs={[node(1)]:info(1,'adoc'),[node(2)]:info(2,'axls'),[node(3)]:info(3,'able')}
  const {run,calls}=fixture(t,{drive:visits([visit(1,now-day),visit(2,now-2*day),visit(3,now-3*day),
    visit(2,now),visit(4,now-8*day,{createTime:now}),visit(5,now,{accessTime:null,createTime:now}),
    visit(6,now,{contentType:'OTHER'}),visit(7,now,{isShortcut:true}),visit(8,now+day)]),docs})
  const p=await run()
  assert.equal(calls.filter(a=>a[1]==='info').length,3)
  assert.deepEqual(p.items.map(i=>i.onlineType),['axls','adoc','able'])
  assert.equal(p.items[0].time,localTime(now))
  for(const item of p.items){
    const a=resolveDingNotice(item.id)
    assert.ok(item.documentOnly&&item.hasOnlineUrl&&item.activity==='visited'&&!item.sender)
    assert.ok(!a.messageId&&!a.conversationId&&!a.senderId&&!a.returnSources)
    assert.ok(!a.docLink.includes('?'))
  }
  assert.equal(await resolveOnlineLink('workspace',p.items[0].id,new AbortController().signal),link(2))
})

test('a newer visit keeps prior independently verified chat sources and still opens the exact link',async t=>{
  const a=message(1,now-day,{messageType:'text',text:link(1)+'?token=private'})
  const b=message(2,now-2*day,{messageType:'text',text:link(1),conversationId:'cidSyntheticB'})
  const c=message(3,now-10000,{messageType:'text',text:link(2)})
  const {run}=fixture(t,{drive:visits([visit(1,now),visit(2,now-day)]),links:page([b,a,c]),
    docs:{[node(1)]:info(1),[node(2)]:info(2)},neighbors:[a]})
  const p=await run()
  assert.deepEqual(p.items.map(i=>i.activity),['visited','shared'])
  const selected=resolveDingNotice(p.items[0].id)
  assert.equal(selected.ms,Date.parse(a.createTime))
  assert.equal(p.items[0].time,localTime(now))
  assert.deepEqual(selected.returnSources.map(r=>r.link),[link(1),link(1)])
  assert.equal(await resolveOnlineLink('workspace',p.items[0].id,new AbortController().signal),link(1))
})

test('failed, mismatched, redirected or unsupported metadata does not suppress good nodes',async t=>{
  const {run}=fixture(t,{drive:visits([1,2,3,4,5,6,7].map(i=>visit(i,now))),
    docs:{[node(1)]:info(1),[node(2)]:info(3),[node(3)]:info(3,'adoc',{docUrl:link(1)}),
      [node(4)]:info(4,'pptx'),[node(5)]:new Error('403 private'),[node(6)]:info(6,'axls',{canRead:false}),
      [node(7)]:info(7,'adoc',{dentryUuid:node(1)})}})
  const p=await run()
  assert.deepEqual(p.items.map(i=>i.title),['在线模板1'])
  assert.ok(p.partial)
  assert.match(p.hints.join(''),/权限/u)
})

test('bounded retry recovers a sparse file page, timeout and permission errors remain source-specific',async t=>{
  const {run,calls}=fixture(t,{first:page([]),files:page([file('A',now,'计划.xlsx')]),
    drive:new Error('403 private'),links:new Error('timed out private')})
  const p=await run()
  assert.equal(p.items.length,1)
  assert.equal(calls.filter(a=>a.includes('--message-type=file')).length,2)
  assert.equal(calls.filter(a=>a[1]==='+recent').length,1)
  assert.match(p.hints.join(''),/最近访问.*权限/u)
  assert.match(p.hints.join(''),/会话链接.*超时/u)
})

test('chat denial preserves verified drive visits and empty pages have recovery guidance',async t=>{
  const o={files:new Error('403 private'),drive:visits([visit(1,now)]),docs:{[node(1)]:info(1)}}
  const {run}=fixture(t,o)
  assert.deepEqual((await run()).items.map(i=>i.activity),['visited'])
  o.files=page([]);o.drive=visits([])
  const p=await run()
  assert.deepEqual(p.items,[])
  assert.match(p.hints.join(''),/搜索/u)
})

test('aborts and identity or organization switches reject the whole page before issuing handles',async t=>{
  const o={files:page([file(1,now,'计划.xlsx')]),after:{corp:'anotherOrg'}}
  const {run,calls}=fixture(t,o)
  await assert.rejects(run(AbortSignal.abort()),{name:'AbortError'})
  assert.equal(calls.length,0)
  await assert.rejects(run(),e=>e.details.reason==='ding-auth')
  o.after={id:'anotherMe'}
  await assert.rejects(run(),e=>e.details.reason==='ding-auth')
})

test('conflicting copies are rejected and distinct same-minute editions stay visibly separate',async t=>{
  const contested=file('M',now,'来源有冲突.docx')
  const {run}=fixture(t,{files:page([contested,{...contested,senderId:'syntheticOther'},
    file(1,now,'周报.docx'),file(2,now,'周报.docx')])})
  const p=await run()
  assert.equal(p.items.length,2)
  assert.ok(p.partial&&p.items.every(i=>i.candidate&&i.title==='周报.docx'))
  assert.notEqual(p.items[0].reason,p.items[1].reason)
})

test('first-page and metadata caps limit work before allocating opaque result handles',async t=>{
  const ids=Array.from({length:24},(_,i)=>i)
  const {run,calls}=fixture(t,{files:page(Array.from({length:53},(_,i)=>file(i,now-day-i,'计划'+i+'.xlsx'))),
    drive:visits(ids.map(i=>visit(i,now-i))),docs:Object.fromEntries(ids.map(i=>[node(i),info(i)]))})
  const p=await run()
  assert.ok(p.partial)
  assert.equal(p.items.length,40)
  assert.equal(calls.filter(a=>a[1]==='info').length,12)
  assert.equal(p.items.filter(i=>i.activity==='visited').length,12)
  assert.equal(new Set(p.items.map(i=>i.id)).size,40)
})
