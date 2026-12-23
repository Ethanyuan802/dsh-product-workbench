import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import childProcess from 'node:child_process'
import {searchFillTasks} from '../src/fill-tasks.ts'
import {resolveDingNotice} from '../src/ding-read.ts'

const when=Date.now()-24*60*60*1000
const row=(messageId,text,delta=0,extra={})=>({conversationId:'cidSynthetic',messageId,text,createTime:when+delta,
  messageType:'text',senderId:'SyntheticIssuer',sender:'孙宁',...extra})
const file=(id,name,delta=0)=>row(id,'[文件] '+name,delta,{messageType:'file',
  resourceRefs:[{resourceIdType:'fileId',resourceId:'resource'+id,name}]})
const notice=row('N','请填报星桥三期的创新专利和成果自查情况。',64000)
const original=file('X','创新专利成果自查表.xlsx')
const report=file('P','星桥三期进展.pptx',1800000)
const noise=row('A','星桥三期的审批状态已变更。',-15000)
const page=messages=>({messages,complete:true,hasMore:false})
function fixture(t,{bodies,windows,term='三期'}) {
  const calls={body:0,files:0,windows:0}
  t.mock.method(fs,'realpath',async p=>p)
  t.mock.method(fs,'stat',async()=>({isFile:()=>true,uid:0,mode:0o755}))
  t.mock.method(childProcess,'execFile',(_,args,opts,cb)=>{
    assert.equal(opts.shell,false)
    assert.ok(!args.includes('--download-resources'))
    assert.equal(args[0],'chat')
    let result
    if(args[1]==='+search-msg'){
      assert.ok(args.includes('--query='+term))
      if(args.includes('--message-type=file')){calls.files++;result=page([report])}
      else result=bodies[calls.body++]
    }else{
      assert.equal(args[1],'+chat-messages')
      assert.ok(args.includes('--group=cidSynthetic'))
      const from=Date.parse(args[args.indexOf('--start')+1]),to=Date.parse(args[args.indexOf('--end')+1])
      assert.ok(to-from<=1200001)
      result=from<=notice.createTime&&notice.createTime<to?windows[calls.windows++]:page([report])
    }
    assert.ok(result,'excess retries')
    queueMicrotask(()=>result instanceof Error?cb(result,'','timeout'):cb(null,JSON.stringify(result),''))
    return {stdin:{end(){}}}
  })
  return {calls,run:()=>searchFillTasks({query:term,days:180},'test',new AbortController().signal,
    {terms:[term],senders:[],senderText:'',strictSender:false,hints:[],identity:'SyntheticOwner'})}
}
test('a nonempty cold text page gains the omitted notice without losing the direct file',async t=>{
  const {calls,run}=fixture(t,{bodies:[page([report,noise]),page([notice])],windows:[page([original,notice])]})
  const {items}=await run()
  assert.deepEqual(items.map(i=>i.kind),['excel','ppt'])
  assert.equal(resolveDingNotice(items[0].id).messageId,notice.messageId)
  assert.equal(resolveDingNotice(items[0].id).taskRefs[0].resourceId,'resourceX')
  assert.deepEqual(calls,{body:2,files:1,windows:1})
})
test('a nonempty context lacking the form gets one exact-window, identity-bound retry',async t=>{
  const {calls,run}=fixture(t,{term:'星桥三期',bodies:[page([report,notice])],
    windows:[page([notice,noise]),page([notice,original])]})
  const {items}=await run()
  assert.deepEqual(items.map(i=>i.kind),['excel','ppt'])
  assert.deepEqual(calls,{body:1,files:1,windows:2})
})
test('a correct primary and context hit have no retry penalty',async t=>{
  const {calls,run}=fixture(t,{bodies:[page([report,notice])],windows:[page([notice,original])]})
  assert.equal((await run()).items.length,2)
  assert.deepEqual(calls,{body:1,files:1,windows:1})
})
test('a changed sender on a repeat read cannot legitimize a neighboring workbook',async t=>{
  const {calls,run}=fixture(t,{bodies:[page([report,notice])],
    windows:[page([notice]),page([{...notice,senderId:'SyntheticOther'},original])]})
  const result=await run()
  assert.ok(result.partial)
  assert.deepEqual(result.items.map(i=>i.kind),['ppt'])
  assert.equal(calls.windows,2)
})
test('a timed-out supplemental read leaves an existing original usable and explains partial scope',async t=>{
  const {calls,run}=fixture(t,{bodies:[page([noise,report]),Error('timeout')],windows:[]})
  const result=await run()
  assert.ok(result.partial)
  assert.deepEqual(result.items.map(i=>i.kind),['ppt'])
  assert.ok(result.hints.length)
  assert.equal(calls.body,2)
})
