import test from 'node:test'
import assert from 'node:assert/strict'
import cp from 'node:child_process'
import fs from 'node:fs/promises'
import {handleDingTask} from '../src/ding-hub.ts'
import {resolveDingNotice, noticeDigest} from '../src/ding-read.ts'

const base=Date.now()-24*3600000
const mk=(c,m,resourceId,delta=0)=>({
  messageType:'file',messageId:m,sender:'孙宁',senderId:'issuerA',conversationId:c,createTime:base+delta,
  text:'[文件] 银河项目计划.docx',resourceRefs:[{name:'银河项目计划.docx',resourceIdType:'fileId',resourceId}]
})
function fixture(t,rows){
  const calls=[]
  const identity={id:'dummyOwner',corp:'orgA',count:1}
  t.mock.method(fs,'realpath',async p=>p)
  t.mock.method(fs,'stat',async()=>({isFile:()=>true,uid:0,mode:0o755}))
  t.mock.method(cp,'execFile',(_bin,args,opts,cb)=>{
    calls.push(args.slice(0,2).join(' '))
    assert.equal(opts.shell,false)
    const group=args.find(s=>s.startsWith('--group='))?.slice(8)
    const data=()=> {
      if(args[0]==='contact'&&args[2]==='get-self')return {...identity}
      if(args[0]==='doc'&&args[1]==='search')return {hasMore:false,documents:[]}
      if(args[1]==='+search-msg'||args[1]==='+chat-messages')
        return {complete:true,hasMore:false,messages:rows.filter(m=>!group||group===m.conversationId)}
      assert.fail('No file download or transmission permitted')
    }
    const result=data()
    queueMicrotask(()=>cb(null,JSON.stringify(result),''))
    return {stdin:{end(){}}}
  })
  const call=(op,input={},owner='profile-a')=>handleDingTask({},'demo','omni'+op,input,AbortSignal.timeout(9000),()=>assert.fail('model'),owner)
  const search=()=>call('Search',{query:'银河项目计划'})
  return {calls,call,identity,search}
}
test('one resource shared several times survives deduplication, never leaks raw source IDs',async t=>{
  const rows=[mk('cidOne','msgAlpha','fileMain'),mk('cidTwo','msgBeta','fileMain',500),
    mk('cidOne','msgLater','fileMain',1500),mk('cidOne','msgNew','fileVersion2',1800)]
  const {search,identity}=fixture(t,rows)
  const first=await search()
  assert.equal(first.items.length,2)
  const a=first.items.find(item=>item.sourceCount===2)
  assert.ok(a?.draftKey)
  const anchor=resolveDingNotice(a.id)
  assert.equal(anchor.orgDigest,noticeDigest('orgA'))
  assert.deepEqual(anchor.returnSources.map(s=>s.messageId).sort(),['msgAlpha','msgBeta','msgLater'])
  assert.ok(anchor.returnSources.every(s=>s.resourceId==='fileMain'))
  assert.doesNotMatch(JSON.stringify(first),/msgAlpha|fileMain|cidOne|issuerA|orgA|dummyOwner/)
  const second=(await search()).items.find(item=>item.sourceCount===2)
  assert.equal(a.draftKey,second.draftKey)
  assert.notEqual(a.id,second.id)
  assert.notEqual(a.draftKey,first.items.find(i=>i.sourceCount===1).draftKey)
  identity.corp='orgB'
  const other=(await search()).items.find(item=>item.sourceCount===2)
  assert.notEqual(a.draftKey,other.draftKey)
})
test('a bare search result, an edit token or an arbitrary recipient cannot authorize transmission',async t=>{
  const {call,calls,search}=fixture(t,[mk('cidOne','msgA','fileMain')])
  const {items:[item]}=await search()
  const before=calls.length
  for(const req of [{receipt:item.id},{notificationId:item.id,confirmed:true},{token:item.id,sourceId:item.id,confirmed:true,chat:'cidOther'}]){
    assert.equal((await call('ReturnConfirm',req)).status,'blocked')
  }
  assert.equal((await call('ReturnPreview',{receipt:item.id})).status,'blocked')
  await assert.rejects(call('ReturnPreview',{receipt:item.id},''))
  assert.equal(calls.length,before)
})
