/** Host-only transport for ding-return. Reading a source never uploads anything.
 * The only write is a single, non-retrying DWS invocation after final confirmation. */
import childProcess from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { fileMetadata, validId } from './ding-context.ts'
import { extractOnlineUrl, messageOnlineUrls } from './ding-intent.ts'
import { executable, noticeDigest, redact, timestamp, type ReturnSource } from './ding-read.ts'
import { senderLabel } from './ding-results.ts'
import { KnowledgeError } from './errors.ts'
import { FILE_BYTES } from './limits.ts'

export type { ReturnSource } from './ding-read.ts'
type Identity=Readonly<{ownerDigest:string,orgDigest:string,account:string}>
export type VerifiedSource=Readonly<{
  source:ReturnSource,identity:Identity,type:'group'|'private',name:string,sender:string
}>
type Payload={kind:'local',name:string,bytes:Buffer,digest:string}|{kind:'online',link:string}
type Obj=Record<string,unknown>
type Run=(args:string[],signal:AbortSignal,cwd?:string)=>Promise<unknown>
type State='sent'|'unknown'|'failed'
const obj=(v:unknown):v is Obj=>!!v&&typeof v==='object'&&!Array.isArray(v)
const recheck=()=>new KnowledgeError('ding-recheck','请重新核对本次修改稿、原会话和钉钉账号。')
const uncertain=()=>new KnowledgeError('ding-unknown','未能核实发送结果。请到钉钉原会话核实，勿重复发送。')
const sha=(b:Buffer)=>createHash('sha256').update(b).digest('hex')
const profileFlag=(profile:string)=>'--profile='+profile

// Never return raw responses, shell arguments, identifiers or CLI diagnostics to the browser.
function invoke(file:string,args:string[],signal:AbortSignal,cwd=homedir()):Promise<unknown> {
  const write=args[0]==='chat'&&args[1]==='message'&&args[2]==='send'
  signal.throwIfAborted()
  return new Promise((resolve,reject)=>{
    const child=childProcess.execFile(file,[...args,'--timeout',write?'30':'8','-f','json'],{
      cwd,encoding:'utf8',shell:false,windowsHide:true,signal,killSignal:'SIGKILL',
      timeout:write?45_000:14_000,maxBuffer:1024*1024,
    },(error,stdout)=>{
      if(!error&&!signal.aborted){
        try{return resolve(JSON.parse(stdout))}catch{ /* Closed on malformed or truncated output. */ }
      }
      reject(write?uncertain():recheck())
    })
    child.stdin?.on?.('error',()=>{})
    child.stdin?.end()
  })
}
function response(v:unknown):Obj {
  if(!obj(v)||v.error||v.ok===false||v.success===false||v.errorCode||v.errorMsg||
      v.failedCount||v.partial||v.truncated||v.complete===false)throw recheck()
  return v
}
function result(v:unknown):Obj {
  const outer=response(v)
  if(outer.result!=null&&outer.data!=null)throw recheck()
  return response(outer.result??outer.data??outer)
}
function label(v:unknown):string {
  if(typeof v!=='string'||!v.trim()||v.length>160||/[\p{Cc}\p{Cf}<>]/u.test(v)||redact(v)!==v.trim())throw recheck()
  return v.trim()
}
async function activeProfile(run:Run,signal:AbortSignal) {
  const auth=response(await run(['auth','status','--readonly'],signal))
  if(auth.authenticated!==true||!validId(auth.corp_id)||!validId(auth.user_id))throw recheck()
  return {profile:auth.corp_id+':'+auth.user_id,auth}
}
async function account(run:Run,signal:AbortSignal) {
  const {profile,auth}=await activeProfile(run,signal)
  const self=response(await run(['contact','user','get-self',profileFlag(profile),'--jq',
    '.result[0].orgEmployeeModel | {id:.openDingTalkId,corp:.corpId,user:.userId}'],signal))
  if(!validId(self.id)||!validId(self.corp)||self.corp!==auth.corp_id||self.user!==auth.user_id)throw recheck()
  const identity=Object.freeze({ownerDigest:noticeDigest(self.id),orgDigest:noticeDigest(self.corp),
    account:label(auth.user_name)+' · '+label(auth.corp_name)})
  return {profile,identity}
}
function validateSource(s:ReturnSource) {
  if(!validId(s.conversationId)||!s.conversationId.startsWith('cid')||!validId(s.messageId)||
    !validId(s.senderId)||!Number.isSafeInteger(s.ms)||s.ms<=0||s.ms>Date.now())throw recheck()
  if(s.link!=null){
    if(s.resourceId!=null||!/^https:\/\/(?:alidocs|docs)\.dingtalk\.com\//u.test(s.link)||
      extractOnlineUrl(s.link)!==s.link)throw recheck()
  }else if(!validId(s.resourceId)||!s.name||!/[.](?:xlsx|docx|pptx)$/iu.test(s.name))throw recheck()
}
async function original(run:Run,s:ReturnSource,profile:string,signal:AbortSignal) {
  const page=response(await run(['chat','+messages-mget','--msg-ids='+s.messageId,
    '--no-threads','--no-reactions',profileFlag(profile)],signal))
  if(page.messagesComplete===false||page.notFoundCount||page.hasMore||
    !Array.isArray(page.messages)||page.messages.length!==1)throw recheck()
  const row=page.messages[0]
  if(!obj(row)||row.conversationId!==s.conversationId||row.messageId!==s.messageId||
    row.senderId!==s.senderId||timestamp(row.createTime??row.time)!==s.ms||row.deleted||row.recalled||
    row.isDeleted||row.isRecalled||row.revoked)throw recheck()
  if(s.link){
    if(!messageOnlineUrls(row).includes(s.link))throw recheck()
  }else{
    if(!Array.isArray(row.resourceRefs))throw recheck()
    const refs=row.resourceRefs.filter(ref=>obj(ref)&&ref.resourceId===s.resourceId)
    if(refs.length!==1||fileMetadata(refs[0])?.fileName!==s.name)throw recheck()
  }
  return label(senderLabel(row,s.senderId))
}
async function conversation(run:Run,s:ReturnSource,me:Identity,profile:string,signal:AbortSignal) {
  async function info(flag:string,optional=false){
    const data=await run(['chat','+conversation-info',flag,profileFlag(profile)],signal)
      .catch(error=>{signal.throwIfAborted();if(!optional)throw error})
    if(optional&&data===undefined)return
    const row=result(data).conversationInfo
    if(!obj(row)||row.openConversationId!==s.conversationId||typeof row.singleChat!=='boolean'||
      row.disbanded||row.deleted||row.isMember===false)throw recheck()
    return row
  }
  // A failed group lookup is not evidence of a private chat. Only a matching
  // single-chat conversation ID from the recipient-specific lookup can authorize it.
  const group=await info('--group='+s.conversationId,true)
  if(group?.singleChat===false){
    const org=group.corpId
    if(org!=null&&!validId(org))throw recheck()
    const groupOrg=org?noticeDigest(org):''
    const name=label(group.title)+(groupOrg&&groupOrg!==me.orgDigest?'（'+label(group.corpName)+'）':'')
    return {type:'group' as const,name,groupOrg}
  }
  if(noticeDigest(s.senderId)===me.ownerDigest)throw recheck()
  const direct=await info('--open-dingtalk-id='+s.senderId)
  if(!direct||direct.singleChat!==true||group&&group.title!==direct.title||
    direct.memberCount!=null&&direct.memberCount!==2)throw recheck()
  return {type:'private' as const,name:label(direct.title),groupOrg:''}
}
function localCopy(s:ReturnSource,payload:Extract<Payload,{kind:'local'}>){
  const {name,bytes,digest}=payload
  if(!s.resourceId||!s.name||name===s.name||typeof name!=='string'||Buffer.byteLength(name)>255||
    !/^(?!~\$)(?!\.)(?!.*[\\/:*?"<>|\p{C}]).+_副本_[a-f\d]{10}\.(xlsx|docx|pptx)$/iu.test(name)||
    /^(?:con|prn|nul|aux|com\d|lpt\d)\./iu.test(name)||extname(s.name).toLowerCase()!==extname(name).toLowerCase()||
    !Buffer.isBuffer(bytes)||!bytes.length||bytes.length>FILE_BYTES||sha(bytes)!==digest)throw recheck()
  const extension=extname(s.name)
  const stem=s.name.slice(0,-extension.length).replace(/_副本_[a-f\d]{10}$/u,'')
  if(!name.startsWith(Array.from(stem).slice(0,46).join('')+'_副本_'))throw recheck()
  return {name,bytes:Buffer.from(bytes),digest}
}
function receipt(v:unknown,taskId:string,cid:string):State {
  const r=result(v),outer=response(v)
  if([r,outer].some(row=>row.openTaskId!=null&&row.openTaskId!==taskId||
    row.openConversationId!=null&&row.openConversationId!==cid||
    row.openMessageId!=null&&row.openMessageId!==r.openMessageId))return 'unknown'
  const states=[r,outer].flatMap(row=>[row.sendStatus,row.status,row.taskStatus,row.messageStatus])
    .filter(value=>value!=null).map(value=>String(value).toLowerCase())
  if(states.some(x=>/^(?:failed|failure|send_failed|rejected|cancelled|canceled)$/u.test(x)))
    return r.openMessageId?'unknown':'failed'
  if(states.some(x=>!/^(?:success|succeeded|send_success|sent|completed|done)$/u.test(x)))return 'unknown'
  // DWS documents these two IDs only for successful delivery. A task ID or
  // a successful HTTP/API envelope alone does not establish that a send succeeded.
  return validId(r.openMessageId)&&r.openMessageId!==taskId&&r.openConversationId===cid?'sent':'unknown'
}

export function createDingSender(mock?:Run) {
  const trusted=new WeakMap<VerifiedSource,{profile:string,groupOrg:string,used?:boolean,taskId?:string}>()
  const attempts=new Map<string,number>()
  async function runner():Promise<Run>{
    if(mock)return mock
    const file=await executable()
    return (args,signal,cwd)=>invoke(file,args,signal,cwd)
  }
  async function identity(signal:AbortSignal):Promise<Identity>{
    try{return (await account(await runner(),signal)).identity}catch{throw recheck()}
  }
  async function verify(run:Run,source:ReturnSource,signal:AbortSignal){
    const s=Object.freeze({...source})
    validateSource(s)
    const {profile,identity}=await account(run,signal)
    const [sender,{name,type,groupOrg}]=await Promise.all([
      original(run,s,profile,signal),conversation(run,s,identity,profile,signal),
    ])
    signal.throwIfAborted()
    const verified=Object.freeze({source:s,identity,type,name,sender})
    return {verified,profile,groupOrg}
  }
  async function resolve(source:ReturnSource,signal:AbortSignal):Promise<VerifiedSource>{
    try{
      const {verified,profile,groupOrg}=await verify(await runner(),source,signal)
      trusted.set(verified,{profile,groupOrg})
      return verified
    }catch{throw recheck()}
  }
  async function send(verified:VerifiedSource,payload:Payload,key:string,signal:AbortSignal,
    checkCurrent?:()=>Promise<void>):Promise<{taskId:string}> {
    const binding=trusted.get(verified)
    if(!binding||typeof key!=='string'||!/^[-\w]{16,96}$/u.test(key)||!checkCurrent)throw recheck()
    for(const [k,until] of attempts)if(until<=Date.now())attempts.delete(k)
    if(binding.used||attempts.has(key))throw uncertain()
    binding.used=true
    attempts.set(key,Date.now()+86_400_000)
    let invoked=false,dir:string|undefined
    try{
      signal.throwIfAborted()
      const s=verified.source
      const copy=payload.kind==='local'?localCopy(s,payload):undefined
      if(!copy&&(payload.kind!=='online'||!s.link||payload.link!==s.link))throw recheck()
      const run=await runner()
      const current=await verify(run,s,signal)
      if(current.profile!==binding.profile||current.groupOrg!==binding.groupOrg||
        JSON.stringify(current.verified)!==JSON.stringify(verified))throw recheck()
      const args=['chat','message','send',profileFlag(current.profile),'--idempotency-key',key,
        ...(verified.type==='group'?['--conversation-id',s.conversationId]:['--open-dingtalk-id',s.senderId])]
      if(copy){
        dir=await fs.mkdtemp(join(await fs.realpath(tmpdir()),'dsh-ding-copy-'))
        const file=join(dir,copy.name)
        await fs.writeFile(file,copy.bytes,{mode:0o600,flag:'wx',signal})
        if(process.platform!=='win32')await fs.chmod(file,0o400)
        args.push('--msg-type','file','--file',file)
      }else args.push('--content',s.link!)
      if((await activeProfile(run,signal)).profile!==current.profile)throw recheck()
      await checkCurrent()
      if(copy&&dir){
        const file=join(dir,copy.name)
        const info=await fs.lstat(file)
        if(!info.isFile()||info.nlink!==1||info.size!==copy.bytes.length||await fs.realpath(file)!==file||
          sha(await fs.readFile(file,{signal}))!==copy.digest)throw recheck()
      }
      signal.throwIfAborted()
      invoked=true
      const data=result(await run(args,signal,dir))
      if(!validId(data.openTaskId)||data.openConversationId!=null&&data.openConversationId!==s.conversationId)throw uncertain()
      binding.taskId=data.openTaskId
      return {taskId:data.openTaskId}
    }catch{
      if(invoked)throw uncertain()
      binding.used=false
      attempts.delete(key)
      throw recheck()
    }finally{
      if(dir)await fs.rm(dir,{recursive:true,force:true,maxRetries:3}).catch(()=>{})
    }
  }
  async function status(verified:VerifiedSource,taskId:string,signal:AbortSignal):Promise<State> {
    const binding=trusted.get(verified)
    if(!binding||!validId(taskId)||binding.taskId!==taskId)return 'unknown'
    try{
      const run=await runner()
      const current=await account(run,signal)
      if(current.profile!==binding.profile||current.identity.ownerDigest!==verified.identity.ownerDigest||
        current.identity.orgDigest!==verified.identity.orgDigest)return 'unknown'
      return receipt(await run(['chat','message','query-send-status','--open-task-id',taskId,
        profileFlag(current.profile)],signal),taskId,verified.source.conversationId)
    }catch{return 'unknown'}
  }
  return {identity,resolve,send,status}
}
