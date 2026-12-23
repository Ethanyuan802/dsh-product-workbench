/** Host-only capability for returning the result of one completed edit. No tool or model has this API. */
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { validId } from './ding-context.ts'
import { readReturnCopy, returnCopyMetadata } from './ding-files.ts'
import { onlineNode } from './ding-online.ts'
import { localTime, noticeDigest, resolveDingNotice, type ReturnSource } from './ding-read.ts'
import { createDingSender, type VerifiedSource } from './ding-send.ts'
import { KnowledgeError } from './errors.ts'

type Result={kind:'local',name:string,copyToken:string}|{kind:'online',name:string,link:string,version:string}
type Anchor=NonNullable<ReturnType<typeof resolveDingNotice>>
type Status='checking'|'sent'|'unknown'|'failed'|'blocked'
type Summary={status:Status,message:string}
type Choice={id:string,source:VerifiedSource}
type Ticket={token:string,expiresAt:number,choices:Choice[]}
type Receipt={
  id:string,sendKey:string,workspace:string,owner:string,notificationId:string,anchorDigest:string,ownerDigest:string,orgDigest:string,
  target:string,result:Result,version:string,sources:ReturnSource[],expires:number,retainUntil:number,
  previewId?:string,ticket?:Ticket,status?:Status,selected?:VerifiedSource,taskId?:string,
}
const receiptInput=z.object({receipt:z.string().uuid()}).strict()
const confirmInput=z.object({token:z.string().uuid(),sourceId:z.string().uuid(),confirmed:z.literal(true)}).strict()
const messages:Record<Status,string>={
  sent:'钉钉已确认发送到所选原会话。',
  checking:'正在核对发送状态，请勿重复发送。',
  unknown:'尚未核实发送结果。请查询状态或到钉钉原会话核实，勿重复发送。',
  failed:'钉钉回执显示发送失败。请到原会话核实，本次不会重发。',
  blocked:'核对单已失效或来源有变。请重新核对本次修改稿和原会话。',
}
const summary=(status:Status,message=messages[status]):Summary=>({status,message})
const invalid=():never=>{throw new KnowledgeError('ding-recheck','请重新核对本次修改稿和原会话。')}
const digest=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{64}$/u.test(v)
const display=(s:unknown):s is string=>typeof s==='string'&&!!s.trim()&&s.length<=512&&!/[\p{Cc}\p{Cf}]/u.test(s)
const titleKey=(s:string)=>s.normalize('NFKC').replace(/\s+/gu,'').toLowerCase()
const sourceKey=(s:ReturnSource)=>JSON.stringify([s.conversationId,s.messageId,s.ms,s.senderId,s.resourceId,s.name,s.link])
const binding=(a:Anchor)=>noticeDigest(JSON.stringify([a.workspace,a.ownerDigest,a.orgDigest,a.conversationId,
  a.messageId,a.ms,a.senderId,a.digest,a.taskRefs,a.onlineRef,a.onlineDigest,a.docLink,a.returnSources,a.expires]))
function resource(a:Anchor){
  return a.onlineDigest?'link:'+a.onlineDigest:a.taskRefs?.length===1?'file:'+a.taskRefs[0].resourceId:''
}

/** A partial source set could turn two conversations into an unsafe default. Reject it as a whole. */
function origin(a:Anchor,r:Result,original?:string) {
  const all=a.returnSources
  if(!all?.length||all.length>40||!resource(a)||!a.conversationId||a.docLink)return
  const refs=new Map<string,ReturnSource>()
  for(const s of all){
    if(!validId(s.conversationId)||!s.conversationId.startsWith('cid')||!validId(s.messageId)||!validId(s.senderId)||
      !Number.isSafeInteger(s.ms)||s.ms<=0||s.ms>Date.now())return
    const key=JSON.stringify([s.conversationId,s.messageId])
    if(refs.has(key)&&sourceKey(refs.get(key)!)!==sourceKey(s))return
    refs.set(key,{...s})
  }
  const sources=[...refs.values()]
  if(r.kind==='local'){
    const ref=a.taskRefs?.[0]
    if(!ref||a.onlineDigest||!validId(ref.resourceId)||ref.name!==original||
      a.returned?.resourceId===ref.resourceId||sources.some(s=>s.resourceId!==ref.resourceId||
        s.name!==ref.name||s.link!=null)||!sources.some(s=>s.conversationId===a.conversationId&&
        s.messageId===ref.messageId&&s.senderId===ref.senderId&&s.ms===ref.ms))return
  }else{
    const ref=a.onlineRef??a
    if(!digest(r.version)||!onlineNode(r.link)||noticeDigest(r.link)!==a.onlineDigest||
      sources.some(s=>s.link!==r.link||s.resourceId!=null)||
      !sources.some(s=>s.conversationId===a.conversationId&&s.messageId===ref.messageId&&
        s.senderId===ref.senderId&&s.ms===ref.ms))return
  }
  return sources
}

/** Separate stores allow isolated tests with a transport which cannot contact DingTalk. */
export function createReturnService(sender:ReturnType<typeof createDingSender>) {
  const receipts=new Map<string,Receipt>()
  function current(r:Receipt) {
    const anchor=resolveDingNotice(r.notificationId)
    if(receipts.get(r.id)!==r||!anchor||binding(anchor)!==r.anchorDigest||r.expires<=Date.now())return invalid()
  }
  // No RPC accepts result, workspace path, source or identity from the browser.
  function issueReturn(workspace:string,owner:string,notificationId:string,result?:Result) {
    const a=resolveDingNotice(notificationId)
    if(!workspace||!owner||!a||a.workspace!==workspace)return
    const target=resource(a)
    const now=Date.now()
    for(const [id,old] of receipts){
      if(old.retainUntil<=now){receipts.delete(id);continue}
      if(old.workspace!==workspace||old.owner!==owner||!(old.notificationId===notificationId||
        (target&&target===old.target&&a.ownerDigest===old.ownerDigest&&a.orgDigest===old.orgDigest)))continue
      if(result?.kind==='local'&&old.result.kind==='local'&&result.copyToken===old.result.copyToken)return
      old.expires=0
      if(!old.status)receipts.delete(id)
    }
    if(!result||!display(result.name)||!digest(a.ownerDigest)||!digest(a.orgDigest)||receipts.size>=256)return
    const copy=result.kind==='local'?returnCopyMetadata(workspace,notificationId,result.copyToken):undefined
    if(result.kind==='local'&&(!copy||copy.name!==result.name))return
    const sources=origin(a,result,copy?.original)
    if(!sources)return
    const version=result.kind==='online'?result.version:copy!.digest
    const expires=Math.min(a.expires,copy?.expires??a.expires,now+30*60_000)
    if(expires<=now)return
    const id=randomUUID()
    receipts.set(id,{id,sendKey:randomUUID(),workspace,owner,notificationId,target,result:{...result},sources,version,expires,
      retainUntil:expires+30*60_000,anchorDigest:binding(a),ownerDigest:a.ownerDigest,orgDigest:a.orgDigest})
    setTimeout(()=>receipts.delete(id),expires+30*60_000-now).unref()
    return id
  }
  async function payload(r:Receipt,signal:AbortSignal){
    current(r)
    signal.throwIfAborted()
    if(r.result.kind==='online')return {kind:'online' as const,link:r.result.link}
    const copy=await readReturnCopy(r.workspace,r.notificationId,r.result.copyToken,signal)
    if(copy.name!==r.result.name||copy.digest!==r.version)return invalid()
    current(r)
    return copy
  }
  async function preview(r:Receipt,signal:AbortSignal){
    if(r.status)return summary(r.status)
    const previewId=randomUUID()
    r.previewId=previewId
    r.ticket=undefined
    try{await payload(r,signal)}
    catch{return summary('blocked',r.result.kind==='local'?'本次副本有变或已失效。请打开副本核对，修改并另存后再发回。':messages.blocked)}
    try{
      const me=await sender.identity(signal)
      if(me.ownerDigest!==r.ownerDigest||me.orgDigest!==r.orgDigest||!display(me.account))
        return summary('blocked','钉钉账号或组织有变。请切回原账号与组织，重新核对。')
      const verified:VerifiedSource[]=[]
      for(let i=0;i<r.sources.length;i+=4){
        const batch=r.sources.slice(i,i+4)
        verified.push(...await Promise.all(batch.map(s=>sender.resolve({...s},signal))))
      }
      const choices=new Map<string,Choice>()
      const names=new Map<string,string>()
      for(const [index,source] of verified.entries()){
        const {identity,type,name,sender:author}=source
        const ref=r.sources[index]
        if(sourceKey(source.source)!==sourceKey(ref)||identity.ownerDigest!==me.ownerDigest||
          identity.orgDigest!==me.orgDigest||identity.account!==me.account||
          !['group','private'].includes(type)||!display(name)||!display(author))return invalid()
        const cid=ref.conversationId
        const key=type+' '+titleKey(name)
        if(names.has(key)&&names.get(key)!==cid)
          return summary('blocked','不同原会话显示同名，无法安全区分。请到钉钉核实。')
        names.set(key,cid)
        const old=choices.get(cid)
        if(old&&(old.source.type!==type||old.source.name!==name))return invalid()
        if(!old||old.source.source.ms<ref.ms)choices.set(cid,{id:randomUUID(),source})
      }
      current(r)
      signal.throwIfAborted()
      if(r.status||r.previewId!==previewId||!choices.size)return summary(r.status??'blocked')
      const expiresAt=Math.min(r.expires,Date.now()+120_000)
      const ticket=r.ticket={token:randomUUID(),expiresAt,choices:[...choices.values()]}
      return {token:ticket.token,fileName:r.result.name,kind:r.result.kind,expiresAt,account:me.account,
        version:(r.result.kind==='local'?'副本摘要 ':'已回读修改摘要 ')+r.version.slice(0,12),
        ...(r.result.kind==='online'?{link:r.result.link}:{}),
        sources:ticket.choices.map(({id,source:v})=>({id,type:v.type,name:v.name,
          source:v.sender+' · '+localTime(v.source.ms)}))}
    }catch{return summary('blocked','未能核实全部原消息、会话或账号。请检查钉钉授权和网络，再重新核对。')}
  }
  async function checkStatus(r:Receipt,signal:AbortSignal){
    if(r.status!=='unknown'||!r.selected||!r.taskId)return summary(r.status??'blocked')
    r.status='checking'
    try{
      const result=await sender.status(r.selected,r.taskId,signal)
      r.status=result==='sent'||result==='failed'?result:'unknown'
    }catch{r.status='unknown'}
    return summary(r.status)
  }
  async function confirm(r:Receipt,sourceId:string,signal:AbortSignal){
    const ticket=r.ticket
    const selected=ticket?.choices.find(c=>c.id===sourceId)?.source
    if(r.status)return selected&&selected===r.selected?summary(r.status):
      summary('blocked','本次已选定其他原会话。请核对发送状态，勿重复发送。')
    if(!ticket||!selected||ticket.expiresAt<=Date.now())return summary('blocked')
    // Reserve synchronously before any I/O. No competing request can start a second send.
    r.status='checking'
    r.selected=selected
    const check=()=>{
      current(r)
      signal.throwIfAborted()
      if(r.ticket!==ticket||ticket.expiresAt<=Date.now())return invalid()
    }
    let enteredTransport=false
    try{
      check()
      const data=await payload(r,signal)
      check()
      enteredTransport=true
      const result=await sender.send(selected,data,r.sendKey,signal,async()=>{
        check()
        await payload(r,signal)
        check()
      })
      r.status='unknown'
      if(!result?.taskId)return summary('unknown')
      r.taskId=result.taskId
      return checkStatus(r,signal)
    }catch(error){
      if(enteredTransport&&!(error instanceof KnowledgeError&&error.details.reason==='ding-recheck')){
        r.status='unknown'
        return summary('unknown')
      }
      // The transport certifies that preflight ended before any upload.
      r.status=undefined
      r.ticket=undefined
      r.selected=undefined
      return summary('blocked','本次未发送。请核对副本、钉钉账号、组织和原会话，再重新确认。')
    }
  }
  async function handleReturn(workspace:string,owner:string,action:string,input:unknown,signal:AbortSignal){
    const authorized=(r:Receipt|undefined):r is Receipt=>!!r&&r.workspace===workspace&&r.owner===owner&&r.retainUntil>Date.now()
    if(action==='omniReturnConfirm'){
      const parsed=confirmInput.safeParse(input)
      if(!parsed.success)return summary('blocked')
      const {token,sourceId}=parsed.data
      const r=[...receipts.values()].find(item=>item.ticket?.token===token)
      if(!authorized(r))return summary('blocked')
      return confirm(r,sourceId,signal)
    }
    const parsed=receiptInput.safeParse(input)
    if(!parsed.success)return summary('blocked')
    const r=receipts.get(parsed.data.receipt)
    if(!authorized(r))return summary(action==='omniReturnStatus'?'unknown':'blocked')
    if(action==='omniReturnPreview')return preview(r,signal)
    if(action==='omniReturnStatus')return checkStatus(r,signal)
    return summary('blocked')
  }
  return {issueReturn,handleReturn}
}
export const {issueReturn,handleReturn}=createReturnService(createDingSender())
