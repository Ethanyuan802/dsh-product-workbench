/** Offline only. Never start DWS, even in preview, dry-run or mock mode. */
import test from 'node:test'
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { randomUUID, createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import { createDingSender } from '../src/ding-send.ts'
import { noticeDigest } from '../src/ding-read.ts'

const signal=new AbortController().signal
const link='https://alidocs.dingtalk.com/i/nodes/Synthetic012'
const checked=async()=>{}
const preflight=e=>e.details?.reason==='ding-recheck'
const unknown=e=>e.details?.reason==='ding-unknown'
const payload=()=>{
  const bytes=Buffer.from('synthetic copy only')
  return {kind:'local',name:'星图提纲_副本_0123456789.docx',bytes,digest:createHash('sha256').update(bytes).digest('hex')}
}
function fixture(t,{privateChat=false,online=false}={}){
  t.mock.method(childProcess,'execFile',()=>assert.fail('No external process in transport tests'))
  const source={conversationId:'cidSynthetic',messageId:'msgSynthetic',senderId:'senderSynthetic',ms:Date.now()-10_000,
    ...(online?{link}:{name:'星图提纲.docx',resourceId:'resource1'})}
  const message={conversationId:source.conversationId,messageId:source.messageId,senderId:source.senderId,
    sender:'周叶',createTime:new Date(source.ms).toISOString(),
    ...(online?{text:'任务 '+link+'?tracking=discarded'}:{resourceRefs:[
      {resourceIdType:'fileId',name:'另一份.docx',resourceId:'resource2'},
      {resourceIdType:'fileId',name:source.name,resourceId:source.resourceId},
    ]})}
  const group={openConversationId:source.conversationId,title:'星图评审组',corpId:'orgA',singleChat:false}
  const direct={openConversationId:privateChat?source.conversationId:'cidDifferent',title:'周叶',singleChat:true,memberCount:2}
  const auth={success:true,authenticated:true,corp_id:'orgA',user_id:'userA',corp_name:'星图公司',user_name:'冯秋'}
  const self={id:'selfA',corp:'orgA',user:'userA'}
  const calls=[]
  const f={source,auth,self,message,group,direct,calls,privateChat,
    writes:()=>calls.filter(({args})=>args[2]==='send'),
    accepted:{success:true,result:{openTaskId:'taskSynthetic'}},receipt:{success:true,result:{status:'pending'}}}
  f.sender=createDingSender(async(args,sig,cwd)=>{
    sig.throwIfAborted()
    calls.push({args,cwd})
    if(args[0]==='auth')return {...auth}
    if(args[0]==='contact')return {...self}
    if(args[1]==='+messages-mget')return {complete:true,messagesComplete:true,messages:[message]}
    if(args[1]==='+conversation-info'){
      if(f.changeProfileOnLookup)auth.user_id='switched'
      if(args[2].startsWith('--group=')&&f.privateChat)throw Error('No matching group')
      const info=args[2].startsWith('--group=')?group:direct
      return {success:true,result:{conversationInfo:info}}
    }
    if(args[2]==='send'){
      if(f.failure)throw Error('raw command detail not for RPC')
      if(args.includes('--file')){
        const file=args[args.indexOf('--file')+1]
        f.snapshot={file,bytes:await fs.readFile(file),fileMode:(await fs.stat(file)).mode,dirMode:(await fs.stat(cwd)).mode}
      }
      return f.accepted
    }
    if(args[2]==='query-send-status')return f.receipt
    throw Error('Unexpected API')
  })
  t.after(()=>assert.equal(childProcess.execFile.mock.callCount(),0))
  return f
}

test('resolve uses the exact original message, file ID and account without uploading',async t=>{
  const f=fixture(t)
  const v=await f.sender.resolve(f.source,signal)
  assert.deepEqual(v.identity,{ownerDigest:noticeDigest('selfA'),orgDigest:noticeDigest('orgA'),account:'冯秋 · 星图公司'})
  assert.equal(v.type,'group')
  assert.equal(v.name,'星图评审组')
  assert.equal(v.sender,'周叶')
  assert.deepEqual(v.source,f.source)
  assert.ok(Object.isFrozen(v)&&Object.isFrozen(v.source)&&Object.isFrozen(v.identity))
  assert.equal(f.writes().length,0)
  assert.ok(f.calls.every(({args})=>args.includes('--readonly')||args.includes('--profile=orgA:userA')))
  assert.ok(f.calls.every(({args})=>!args.includes('--download-resources')&&!args.includes('--file')))
  await assert.rejects(f.sender.send({...v},payload(),randomUUID(),signal,checked),preflight)
  await assert.rejects(f.sender.send(v,payload(),randomUUID(),signal),preflight)
  assert.equal(f.writes().length,0)
})
test('group receives the exact staged copy with private permissions, no DM, original or extra text',async t=>{
  const f=fixture(t)
  const v=await f.sender.resolve(f.source,signal)
  const copy=payload(),key=randomUUID()
  const {taskId}=await f.sender.send(v,copy,key,signal,async()=>{
    assert.equal(f.writes().length,0)
    copy.bytes.fill(0)
  })
  assert.equal(taskId,'taskSynthetic')
  assert.equal(f.writes().length,1)
  const [{args,cwd}]=f.writes()
  const {file,bytes,fileMode,dirMode}=f.snapshot
  assert.deepEqual(args,['chat','message','send','--profile=orgA:userA','--idempotency-key',key,
    '--conversation-id',f.source.conversationId,'--msg-type','file','--file',file])
  assert.equal(basename(file),copy.name)
  assert.equal(dirname(file),cwd)
  assert.deepEqual(bytes,payload().bytes)
  if(process.platform!=='win32'){assert.equal(fileMode&0o077,0);assert.equal(dirMode&0o077,0)}
  await assert.rejects(fs.stat(cwd),{code:'ENOENT'})
  assert.equal(await f.sender.status(v,taskId,signal),'unknown')
})
test('DM uses verified openDingTalkId only and online notification contains only the original link',async t=>{
  const f=fixture(t,{privateChat:true,online:true})
  const v=await f.sender.resolve(f.source,signal)
  assert.equal(v.type,'private')
  assert.equal(v.name,'周叶')
  const key=randomUUID()
  await f.sender.send(v,{kind:'online',link},key,signal,checked)
  assert.deepEqual(f.writes()[0].args,['chat','message','send','--profile=orgA:userA','--idempotency-key',key,
    '--open-dingtalk-id',f.source.senderId,'--content',link])
  assert.equal(f.writes()[0].cwd,undefined)
  assert.equal(f.writes().length,1)
})
test('a group lookup failure never targets its sender unless a DM independently has the exact same ID',async t=>{
  const f=fixture(t)
  f.privateChat=true
  await assert.rejects(f.sender.resolve(f.source,signal),preflight)
  f.direct.openConversationId=f.source.conversationId
  f.direct.singleChat=false
  await assert.rejects(f.sender.resolve(f.source,signal),preflight)
  f.direct.singleChat=true
  f.self.id=f.source.senderId
  await assert.rejects(f.sender.resolve(f.source,signal),preflight)
  assert.equal(f.writes().length,0)
})
for(const [what,change] of Object.entries({
  'owner':f=>{f.self.id='newAccount'},
  'organization':f=>{f.auth.corp_id=f.self.corp='orgB'},
  'profile after lookup':f=>{f.changeProfileOnLookup=true},
  'credential mismatch':f=>{f.self.user='userB'},
  'message':f=>{f.message.messageId='another'},
  'time':f=>{f.message.createTime=f.source.ms+1},
  'original sender':f=>{f.message.senderId='renamed'},
  'sender label':f=>{f.message.sender='何山'},
  'group label':f=>{f.group.title='另一会话'},
  'conversation':f=>{f.group.openConversationId='cidOther'},
  'group membership':f=>{f.group.isMember=false},
  'same name and wrong resource':f=>{f.message.resourceRefs[1].resourceId='newFile'},
  'duplicate resource ID':f=>{f.message.resourceRefs[0].resourceId=f.source.resourceId},
  'revocation':f=>{f.message.recalled=true},
  'other group organization':f=>{f.group.corpId='orgB';f.group.corpName='其他公司'},
}))test('no send after change to '+what,async t=>{
  const f=fixture(t)
  const v=await f.sender.resolve(f.source,signal)
  change(f)
  await assert.rejects(f.sender.send(v,payload(),randomUUID(),signal,checked),preflight)
  assert.equal(f.writes().length,0)
})
test('rejects invalid copy paths, previous draft, original, bad digest, cancellation and expired guard',async t=>{
  const f=fixture(t),v=await f.sender.resolve(f.source,signal),key=randomUUID()
  for(const replacement of [{name:'../'+payload().name},{name:'D:\\'+payload().name},{name:f.source.name},
    {name:'旧稿_副本_123456789a.docx'},{name:'星图提纲_副本_0123456789.xlsx'},{digest:'a'.repeat(64)},
    {bytes:Buffer.from('changed')},{kind:'online',link}]){
    await assert.rejects(f.sender.send(v,{...payload(),...replacement},key,signal,checked),preflight)
  }
  await assert.rejects(f.sender.send(v,payload(),key,signal,async()=>{throw Error('expired')}),preflight)
  const ctl=new AbortController()
  await assert.rejects(f.sender.send(v,payload(),key,ctl.signal,async()=>ctl.abort()),preflight)
  assert.equal(f.writes().length,0)
})
test('original URL binding rejects redirects, changed nodes, removed shares and third-party links',async t=>{
  const f=fixture(t,{online:true})
  const v=await f.sender.resolve(f.source,signal)
  for(const value of [link+'?key=value',link+'/../other',link+'2','https://docs.qq.com/doc/abc123',link+'\ncomment']){
    await assert.rejects(f.sender.resolve({...f.source,link:value},signal),preflight)
    await assert.rejects(f.sender.send(v,{kind:'online',link:value},randomUUID(),signal,checked),preflight)
  }
  f.message.text='原链接已移除'
  await assert.rejects(f.sender.send(v,{kind:'online',link},randomUUID(),signal,checked),preflight)
  assert.equal(f.writes().length,0)
})
test('double-clicks reserve an idempotency key synchronously, receipt checks never resend',async t=>{
  const f=fixture(t),key=randomUUID()
  const [v,w]=await Promise.all([f.sender.resolve(f.source,signal),f.sender.resolve(f.source,signal)])
  const results=await Promise.allSettled([v,v,w].map(s=>f.sender.send(s,payload(),key,signal,checked)))
  assert.deepEqual(results.map(r=>r.status),['fulfilled','rejected','rejected'])
  const {taskId}=results[0].value
  const ids={openTaskId:taskId,openMessageId:'deliveredMessage',openConversationId:f.source.conversationId}
  for(const [result,status] of [
    [{openTaskId:taskId},'unknown'],[{status:'success'},'unknown'],[{...ids,status:'PENDING'},'unknown'],
    [{...ids,openConversationId:'cidOther'},'unknown'],[{...ids,openMessageId:taskId},'unknown'],
    [{...ids,openTaskId:'other'},'unknown'],[{status:'failed'},'failed'],[{...ids,status:'failed'},'unknown'],
    [{...ids,status:'SUCCESS'},'sent'],[ids,'sent'],
  ]){
    f.receipt={success:true,result}
    assert.equal(await f.sender.status(v,taskId,signal),status)
  }
  f.receipt={success:true,status:'failed',result:ids}
  assert.equal(await f.sender.status(v,taskId,signal),'unknown')
  f.receipt={success:true,openConversationId:'cidConflict',result:ids}
  assert.equal(await f.sender.status(v,taskId,signal),'unknown')
  assert.equal(await f.sender.status(w,taskId,signal),'unknown')
  assert.equal(await f.sender.status(v,'other',signal),'unknown')
  f.self.id='someoneElse'
  assert.equal(await f.sender.status(v,taskId,signal),'unknown')
  assert.equal(f.writes().length,1)
})
for(const failure of ['lost response','missing task','wrong target'])test(failure+' blocks retry and hides raw output',async t=>{
  const f=fixture(t),v=await f.sender.resolve(f.source,signal),key=randomUUID()
  if(failure==='lost response')f.failure=true
  if(failure==='missing task')f.accepted={success:true}
  if(failure==='wrong target')f.accepted.result.openConversationId='cidDifferent'
  await assert.rejects(f.sender.send(v,payload(),key,signal,checked),e=>unknown(e)&&!e.message.includes('raw command'))
  await assert.rejects(f.sender.send(v,payload(),key,signal,checked),unknown)
  await assert.rejects(f.sender.send(v,payload(),randomUUID(),signal,checked),unknown)
  assert.equal(f.writes().length,1)
  await assert.rejects(fs.stat(f.writes()[0].cwd),{code:'ENOENT'})
})
