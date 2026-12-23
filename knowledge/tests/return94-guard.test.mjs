import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {registerHooks} from 'node:module'
import {noticeDigest,rememberNotice,resolveDingNotice} from '../src/ding-read.ts'
import {KnowledgeError} from '../src/errors.ts'

// Both edges are replaced before importing the guard. No DWS, upload or transport process is available.
const js=source=>({shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(source)})
const hooks=registerHooks({resolve(id,ctx,next){
  if(id==='./ding-attachments.ts'&&ctx.parentURL?.endsWith('/ding-files.ts'))
    return js('export const boundAttachment=()=>Buffer.from("synthetic source")')
  if(id==='./ding-send.ts'&&ctx.parentURL?.endsWith('/ding-return.ts'))
    return js('export const createDingSender=()=>new Proxy({},{get(){throw Error("external transport forbidden")}})')
  return next(id,ctx)
}})
const {createReturnService}=await import('../src/ding-return.ts')
const {saveCopy,readOriginal,readReturnCopy,returnCopyMetadata}=await import('../src/ding-files.ts')
hooks.deregister()
const {createDingSender}=await import('../src/ding-send.ts')

const owner='synthetic-owner-session',name='本周总结.docx',link='https://alidocs.dingtalk.com/i/nodes/Node12345'
const signal=new AbortController().signal
async function fixture(t,{online=false,multiple=false,runner}={}){
  const dir=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'return-guard-')))
  t.after(()=>fs.rm(dir,{recursive:true,force:true}))
  const calls={resolve:0,identity:0,send:[],status:0},modes={status:'sent'}
  const identity={ownerDigest:noticeDigest('SyntheticOwner'),orgDigest:noticeDigest('SyntheticOrg'),account:'测试账号 · 示例组织'}
  const transport={
    async identity(){calls.identity++;return {...identity}},
    async resolve(source){
      calls.resolve++
      const second=source.conversationId==='cidTwo'
      if(second&&modes.unverified)throw Error('hidden details')
      return {source,identity:{...identity},name:second&&!modes.collision?'产品二组':'产品一组',
        type:modes.private?'private':'group',sender:second?'周二':'周一'}
    },
    async send(verified,payload,key,signal,checkCurrent){
      await modes.preflight?.()
      try{await checkCurrent()}catch{throw new KnowledgeError('ding-recheck','blocked')}
      if(modes.recheck)throw new KnowledgeError('ding-recheck','blocked')
      calls.send.push({verified,payload,key})
      if(modes.error)throw modes.error
      return {taskId:'hidden-task'}
    },
    async status(verified,taskId){
      assert.equal(taskId,'hidden-task')
      assert.equal(verified,calls.send[0].verified)
      calls.status++
      return modes.status
    }
  }
  const {issueReturn,handleReturn}=createReturnService(runner?createDingSender(runner):transport)
  const ms=Date.now()-60000
  const ref={messageId:'orig-msg',senderId:'peerA',ms,...(online?{link}:{resourceId:'asset-77',name})}
  const first={...ref,conversationId:'cidOne'}
  const second={...ref,conversationId:'cidTwo',messageId:'other',senderId:'peerB',ms:ms+1000}
  const notificationId=rememberNotice({workspace:dir,conversationId:'cidOne',messageId:'notice',ms:ms+4000,
    digest:noticeDigest('synthetic'),query:'synthetic',senderId:'peerA',ownerDigest:identity.ownerDigest,
    orgDigest:identity.orgDigest,returnSources:multiple?[first,second]:[first],
    ...(online?{onlineRef:{messageId:ref.messageId,senderId:ref.senderId,ms},onlineDigest:noticeDigest(link)}:{taskRefs:[ref]})})
  const anchor=resolveDingNotice(notificationId)
  const ctx={fs:{
    resolve:async n=>({path:path.resolve(dir,n)}),processPath:r=>r.path,contains:(root,f)=>path.dirname(f.path)===root.path,
    lstat:async n=>({type:'file',version:noticeDigest((await fs.readFile(path.join(dir,n))).toString())}),
    readBytes:async r=>fs.readFile(r.path)
  }}
  const input={notificationId,kind:'word',asOf:'',form:'钉钉·'+name,formVersion:'ding:'+randomUUID()}
  const save=async(extra={},text='this copy')=>{
    const r={...input,...extra}
    const file=await readOriginal(ctx,dir,r,signal)
    return {kind:'local',...await saveCopy(dir,r,file,Buffer.from(text),signal)}
  }
  const result=online?{kind:'online',name:'测试文档',link,version:noticeDigest('synthetic verified changes')}:await save()
  const issue=(value)=>issueReturn(dir,owner,notificationId,value)
  const call=(action,input,who=owner,workspace=dir)=>handleReturn(workspace,who,'omniReturn'+action,input,signal)
  const preview=receipt=>call('Preview',{receipt})
  const confirm=(p,i=0,more={})=>call('Confirm',{token:p.token,sourceId:p.sources[i].id,confirmed:true,...more})
  return {identity,dir,result,calls,modes,save,issue,preview,confirm,call,notificationId,anchor}
}

test('a receipt neither uploads nor sends; a single chosen chat gets exactly the new copy once',async t=>{
  const {calls,result,issue,preview,confirm,call}=await fixture(t,{multiple:true})
  const receipt=issue(result)
  assert.equal(calls.resolve,0)
  assert.equal(calls.identity,0)
  const p=await preview(receipt)
  assert.equal(calls.resolve,2)
  assert.equal(p.fileName,result.name)
  assert.match(p.version,/副本摘要/)
  assert.deepEqual(p.sources.map(s=>s.name),['产品一组','产品二组'])
  assert.match(p.sources[0].source,/周一 · \d{4}-/)
  assert.ok(p.expiresAt<=Date.now()+120000)
  assert.doesNotMatch(JSON.stringify(p),/asset-77|orig-msg|cidOne|peerA|selected|copyToken|notice|hidden-task/)
  assert.equal(calls.send.length,0)
  const args={token:p.token,sourceId:p.sources[1].id,confirmed:true}
  for(const input of [{token:p.token,confirmed:true},{...args,confirmed:'true'},{...args,confirmed:false},
    {...args,sourceId:randomUUID()},{...args,conversationId:'cidOne'},{...args,path:'/tmp/other'},{...args,link}]){
    assert.equal((await call('Confirm',input)).status,'blocked')
  }
  assert.equal((await call('Confirm',args,'other')).status,'blocked')
  assert.equal((await call('Confirm',args,owner,'/wrong')).status,'blocked')
  assert.equal(calls.send.length,0)
  const both=await Promise.all([confirm(p,1),confirm(p,1)])
  assert.deepEqual(both.map(r=>r.status).sort(),['checking','sent'])
  assert.equal((await confirm(p,1)).status,'sent')
  assert.equal((await confirm(p,0)).status,'blocked')
  assert.equal((await preview(receipt)).status,'sent')
  assert.equal(calls.send.length,1)
  assert.equal(calls.status,1)
  const [{verified,payload}]=calls.send
  assert.equal(verified.source.conversationId,'cidTwo')
  assert.equal(payload.bytes.toString(),'this copy')
  assert.equal(payload.name,result.name)
  assert.equal(payload.digest,noticeDigest('this copy'))
  assert.equal(payload.path,undefined)
})

test('online notice is only the verified origin link, with no attachment or new sharing rights',async t=>{
  const {calls,modes,result,issue,preview,confirm,anchor}=await fixture(t,{online:true})
  modes.private=true
  assert.equal(issue({...result,link:'https://docs.qq.com/doc/fake'}),undefined)
  assert.equal(issue({...result,link:link+'?token=hidden'}),undefined)
  assert.equal(issue({...result,version:''}),undefined)
  const sources=anchor.returnSources
  delete anchor.returnSources
  assert.equal(issue(result),undefined)
  anchor.returnSources=sources
  const p=await preview(issue(result))
  assert.equal(p.link,link)
  assert.equal(p.sources[0].type,'private')
  assert.equal(calls.send.length,0)
  assert.equal((await confirm(p)).status,'sent')
  assert.deepEqual(calls.send[0].payload,{kind:'online',link})
})

test('wrong organization, changed source, incomplete verification or indistinguishable destinations block all sends',async t=>{
  const {calls,modes,result,issue,preview,confirm,anchor,identity}=await fixture(t,{multiple:true})
  assert.equal(issue({...result,name:'错误稿.docx'}),undefined)
  assert.equal(issue({...result,copyToken:randomUUID()}),undefined)
  anchor.returnSources[1].resourceId='other-version'
  assert.equal(issue(result),undefined)
  anchor.returnSources[1].resourceId='asset-77'
  const receipt=issue(result)
  identity.orgDigest=noticeDigest('other-org')
  assert.equal((await preview(receipt)).status,'blocked')
  identity.orgDigest=anchor.orgDigest
  modes.collision=true
  assert.equal((await preview(receipt)).status,'blocked')
  modes.collision=false
  modes.unverified=true
  const denied=await preview(receipt)
  assert.equal(denied.status,'blocked')
  assert.doesNotMatch(denied.message,/hidden details/)
  modes.unverified=false
  const p=await preview(receipt)
  anchor.returnSources.pop()
  assert.equal((await confirm(p)).status,'blocked')
  assert.equal(calls.send.length,0)
})

test('replacement, same-size edit, link swap and a late change during transport preflight all stop the transfer',async t=>{
  for(const action of ['replace','rewrite','symlink','late']){
    const {dir,result,calls,modes,issue,preview,confirm}=await fixture(t)
    const p=await preview(issue(result))
    const file=path.join(dir,result.name)
    if(action==='rewrite')await fs.writeFile(file,'lost copy')
    if(action==='replace'){await fs.rename(file,file+'.old');await fs.writeFile(file,'this copy')}
    if(action==='symlink'){await fs.rename(file,file+'.old');await fs.symlink(file+'.old',file)}
    if(action==='late')modes.preflight=()=>fs.writeFile(file,'changed')
    assert.equal((await confirm(p)).status,'blocked')
    assert.equal(calls.send.length,0)
  }
})

test('a subsequent copy must descend from unmodified host output, while ordinary saves still work',async t=>{
  const {dir,result,calls,issue,preview,confirm,save,notificationId}=await fixture(t)
  const first=await preview(issue(result))
  const next=await save({copyToken:result.copyToken},'second copy')
  assert.equal(returnCopyMetadata(dir,notificationId,result.copyToken),undefined)
  await assert.rejects(readReturnCopy(dir,notificationId,result.copyToken,signal))
  const latest=await preview(issue(next))
  assert.equal(latest.fileName,next.name)
  assert.equal((await confirm(first)).status,'blocked')
  await fs.writeFile(path.join(dir,next.name),'manual edit')
  const edited=await save({copyToken:next.copyToken},'third copy')
  assert.equal(await fs.readFile(path.join(dir,edited.name),'utf8'),'third copy')
  assert.equal(issue(edited),undefined)
  assert.equal((await confirm(latest)).status,'blocked')
  assert.equal(calls.send.length,0)
})

test('a second preview, expired ticket or partially completed newer edit invalidates earlier approval',async t=>{
  const {calls,result,issue,preview,confirm}=await fixture(t)
  const receipt=issue(result),p=await preview(receipt),q=await preview(receipt)
  assert.equal((await confirm(p)).status,'blocked')
  const now=t.mock.method(Date,'now',()=>q.expiresAt)
  assert.equal((await confirm(q)).status,'blocked')
  now.mock.restore()
  const fresh=await preview(receipt)
  issue(undefined)
  assert.equal((await confirm(fresh)).status,'blocked')
  assert.equal(calls.send.length,0)
})

test('uncertain receipt permits status-only recovery; failed or unacknowledged transport never retries',async t=>{
  for(const mode of ['unknown','failed','timeout']){
    const {calls,modes,result,issue,preview,confirm,call}=await fixture(t)
    modes.status=mode
    if(mode==='timeout')modes.error=Error('indeterminate after invoking the transport')
    const receipt=issue(result),p=await preview(receipt)
    const state=mode==='failed'?'failed':'unknown'
    assert.equal((await confirm(p)).status,state)
    assert.equal((await confirm(p)).status,state)
    assert.equal((await preview(receipt)).status,state)
    modes.status='sent'
    assert.equal((await call('Status',{receipt})).status,mode==='unknown'?'sent':state)
    assert.equal(calls.status,mode==='timeout'?0:mode==='unknown'?2:1)
    assert.equal(calls.send.length,1)
  }
})

test('transport identity mismatch consumes the ticket before any upload and requires fresh review',async t=>{
  const {calls,modes,result,issue,preview,confirm}=await fixture(t)
  const receipt=issue(result),p=await preview(receipt)
  modes.recheck=true
  assert.equal((await confirm(p)).status,'blocked')
  modes.recheck=false
  assert.equal((await confirm(p)).status,'blocked')
  assert.equal(calls.send.length,0)
  assert.equal((await confirm(await preview(receipt))).status,'sent')
  assert.equal(calls.send.length,1)
})

test('integrated transport uses a private snapshot after review and only tracks its task (in-memory runner)',async t=>{
  let original,receipt,output,copyPath,confirmed=false,attempts=0,queries=0
  const runner=async(args,signal,cwd)=>{
    const [first,second,third]=args
    if(first==='auth'&&second==='status')
      return {authenticated:true,corp_id:'SyntheticOrg',user_id:'u1',user_name:'测试账号',corp_name:'示例组织'}
    assert.ok(args.includes('--profile=SyntheticOrg:u1'))
    if(first==='contact')return {corp:'SyntheticOrg',user:'u1',id:'SyntheticOwner'}
    if(second==='+messages-mget')return {messages:[{...original,sender:'周一',createTime:original.ms,
      resourceRefs:[{name:original.name,resourceId:original.resourceId,resourceIdType:'fileId'}]}]}
    if(second==='+conversation-info')return {conversationInfo:{singleChat:false,title:'示例小组',
      openConversationId:original.conversationId,corpId:'SyntheticOrg'}}
    if(second==='message'&&third==='send'){
      assert.ok(confirmed)
      attempts++
      assert.ok(!args.includes('--open-dingtalk-id'))
      assert.equal(args[args.indexOf('--conversation-id')+1],original.conversationId)
      assert.notEqual(args[args.indexOf('--idempotency-key')+1],receipt)
      copyPath=args[args.indexOf('--file')+1]
      assert.equal(path.dirname(copyPath),cwd)
      assert.notEqual(copyPath,output)
      assert.equal(path.basename(copyPath),path.basename(output))
      assert.equal(await fs.readFile(copyPath,'utf8'),'this copy')
      return {result:{openTaskId:'syntheticTask'}}
    }
    if(second==='message'&&third==='query-send-status'){
      queries++
      return {result:{openTaskId:'syntheticTask',openMessageId:'sent-message',
        openConversationId:queries===1?'cidWrong':original.conversationId}}
    }
    assert.fail('unrecognized command')
  }
  const f=await fixture(t,{runner})
  original=f.anchor.returnSources[0]
  output=path.join(f.dir,f.result.name)
  receipt=f.issue(f.result)
  const p=await f.preview(receipt)
  assert.ok(p.token)
  assert.equal(attempts,0)
  assert.equal(queries,0)
  confirmed=true
  assert.equal((await f.confirm(p)).status,'unknown')
  await assert.rejects(fs.access(copyPath))
  assert.equal((await f.confirm(p)).status,'unknown')
  assert.equal((await f.call('Status',{receipt})).status,'sent')
  assert.equal(queries,2)
  assert.equal(attempts,1)
})

test('repeated shares in one conversation yield one choice and still require verification of each message',async t=>{
  const {anchor,calls,result,issue,preview,confirm}=await fixture(t)
  anchor.returnSources.push({...anchor.returnSources[0],messageId:'repeat',ms:anchor.ms+1000})
  const p=await preview(issue(result))
  assert.equal(p.sources.length,1)
  assert.equal(calls.resolve,2)
  assert.equal((await confirm(p)).status,'sent')
  assert.equal(calls.send[0].verified.source.messageId,'repeat')
})

test('an untrusted local file or arbitrary copy token cannot be made eligible by supplying a message id',async t=>{
  const f=await fixture(t)
  const local='手选稿.docx'
  await fs.writeFile(path.join(f.dir,local),'local file')
  const copy=await f.save({form:local,formVersion:noticeDigest('local file')})
  assert.equal(await fs.readFile(path.join(f.dir,copy.name),'utf8'),'this copy')
  assert.equal(f.issue(copy),undefined)
  assert.equal(f.calls.send.length,0)
})
