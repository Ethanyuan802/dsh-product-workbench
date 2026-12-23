/** Read only the first page of each source. File bytes and online content are
 * fetched by the normal, separately verified open/edit path after selection. */
import { collectOrigins, executable, localTime, noticeDigest, rememberNotice, timestamp, type ReturnSource } from './ding-read.ts'
import { readDingIdentity, validId, fileMetadata, isIncomplete } from './ding-context.ts'
import { unsafeTaskSource } from './ding-evidence.ts'
import { object, runOnline, token, type Obj } from './ding-online.ts'
import { messageOnlineUrls } from './ding-intent.ts'
import { recentDocumentInfo } from './ding-doc-search.ts'
import { searchLabel, senderLabel } from './ding-results.ts'
import { KnowledgeError } from './errors.ts'
import type { FileResult } from './fill-tasks.ts'

type Share={ref:ReturnSource,sender:string,source:string}
type Entry={ms:number,make:()=>FileResult & {activity:'shared'|'visited'}}
const auth=()=>new KnowledgeError('ding-auth','无法核实账号或组织，请重新登录钉钉后再查找。')
const badPage=()=>new KnowledgeError('ding-response','未能读取近期文件。')
const blocked=(m:Obj)=>m.isShortcut||m.linkSourceInfo||m.deleted||m.isDeleted||m.trashed||m.canRead===false||m.accessible===false

function sourceLabel(m:Obj,fallback:string) {
  const chat=[m.conversationTitle,m.conversationName,m.groupName].find((s):s is string=>
    typeof s==='string'&&s.length<=80&&s!==m.conversationId&&s!==m.senderId&&s!==m.messageId)
  const label=chat&&searchLabel(chat)
  return label?'钉钉 · '+label:fallback
}
function addShare(map:Map<string,Share[]>,key:string,ref:ReturnSource,m:Obj) {
  const shares=map.get(key)??[]
  if(shares.some(s=>s.ref.conversationId===ref.conversationId&&s.ref.messageId===ref.messageId&&
    s.ref.senderId===ref.senderId&&s.ref.ms===ref.ms&&s.ref.name===ref.name))return
  shares.push({ref,sender:senderLabel(m,ref.senderId),source:sourceLabel(m,ref.link?'钉钉会话链接':'钉钉会话附件')})
  map.set(key,shares)
}

export async function recentDingFiles(workspace:string,signal:AbortSignal) {
  signal.throwIfAborted()
  if(!workspace)throw badPage()
  const file=await executable()
  const identity=await readDingIdentity(file,signal)
  if(!identity)throw auth()
  const me=identity.id
  const owner={workspace,ownerDigest:noticeDigest(me),orgDigest:identity.orgDigest}
  const end=Date.now(),start=end-7*86400000
  const range=['--start',new Date(start).toISOString(),'--end',new Date(end).toISOString(),'--order','desc','--no-enrich']
  const attachments=new Map<string,Share[]>(),links=new Map<string,Share[]>(),visits=new Map<string,number>()
  const hints=new Set<string>(),entries:Entry[]=[]
  let partial=false
  function warn(message:string){partial=true;hints.add(message)}
  function failed(label:string,error:unknown){
    signal.throwIfAborted()
    const code=error instanceof KnowledgeError?error.details.reason:''
    warn(label+(code==='ding-auth'?'没有读取权限，请核对钉钉授权。':
      code==='ding-timeout'||error instanceof Error&&error.name==='TimeoutError'?'读取超时，可重试或直接搜索。':'加载失败，请检查网络和钉钉授权后重试。'))
  }
  // On a cold DWS read the first response can be a transient transport
  // failure or a sparse, empty file page. Retry only the same read once
  // within its initial budget. Never retry a denial, timeout or cancellation.
  async function firstPage(args:string[],channel:'files'|'links'|'drive'){
    const bound=AbortSignal.any([signal,AbortSignal.timeout(channel==='links'?4000:6200)])
    const read=()=>runOnline(file,args,bound)
    if(channel==='links')return read()
    let page:Obj
    try{page=await read()}catch(error){
      if(bound.aborted||!(error instanceof KnowledgeError)||error.details.reason!=='ding-response')throw error
      return read()
    }
    if(channel==='files'&&Array.isArray(page.messages)&&!page.messages.length)return read()
    return page
  }
  async function chat(files:boolean) {
    const label=files?'近期附件':'近期会话链接'
    const limit=files?50:20
    try{
      const page=await firstPage(['chat','+search-msg',files?'--message-type=file':'--query=alidocs.dingtalk.com',
        ...range,'--limit',String(limit)],files?'files':'links')
      if(!Array.isArray(page.messages))throw badPage()
      if(isIncomplete(page)||page.messages.length>limit)warn(label+'仅显示首批可核实的结果，可直接搜索更多。')
      for(const m of page.messages.slice(0,limit)){
        if(!object(m)||blocked(m)||m.recalled||m.isRecalled)continue
        const {conversationId,messageId,senderId}=m
        if(!validId(conversationId)||!conversationId.startsWith('cid')||!validId(messageId)||!validId(senderId)){
          warn('部分消息缺少来源，已跳过。请在钉钉核对原件。');continue
        }
        const ms=timestamp(m.createTime??m.time)
        if(!Number.isSafeInteger(ms)||ms<start||ms>=end||senderId===me)continue
        const ref={conversationId,messageId,senderId,ms}
        if(files&&Array.isArray(m.resourceRefs)){
          if(m.resourceRefs.length>20)warn('单条消息附件较多，仅核对前 20 份。')
          for(const raw of m.resourceRefs.slice(0,20)){
            if(!object(raw)||blocked(raw))continue
            const meta=fileMetadata(raw)
            if(!meta||!/[.](docx|pptx|xlsx)$/iu.test(meta.fileName)){
              hints.add('仅展示可核实的 Office 附件和钉钉在线文档。');continue
            }
            const {fileName:name,resourceId}=meta
            if(name.length>=245||unsafeTaskSource(name)||/^(?:\.|(?:con|prn|nul|aux|com\d|lpt\d)\.)|[*?"<>|]/iu.test(name))continue
            addShare(attachments,resourceId,{...ref,name,resourceId},m)
          }
        }
        for(const link of messageOnlineUrls(m).slice(0,20)){
          const node=/^https:\/\/alidocs\.dingtalk\.com\/i\/nodes\/([\w-]+)$/u.exec(link)?.[1]
          if(token(node))addShare(links,node,{...ref,link},m)
        }
      }
    }catch(error){failed(label,error)}
  }
  async function drive() {
    try {
      const page=await firstPage(['drive','+recent','--operate-type','0','--limit','20'],'drive')
      if(!Array.isArray(page.items))throw badPage()
      if(page.partial||page.complete===false||page.truncated||page.items.length>20||
        page.hasMore&&page.items.every(m=>!object(m)||!(timestamp(m.accessTime)<start)))
        warn('最近访问仅核对了首批文档，可直接搜索更多。')
      for(const row of page.items.slice(0,20)){
        if(!object(row)||blocked(row)||row.nodeType!=='file'||row.contentType!=='ALIDOC')continue
        const ms=timestamp(row.accessTime)
        if(!token(row.nodeId)||!Number.isSafeInteger(ms)){
          warn('部分文档缺少节点或访问时间，已跳过。可直接搜索文档名。');continue
        }
        if(ms>=start&&ms<end)visits.set(row.nodeId,Math.max(visits.get(row.nodeId)??0,ms))
      }
    }catch(error){failed('最近访问',error)}
  }
  await Promise.all([chat(true),drive(),chat(false)])
  signal.throwIfAborted()
  for(const map of [attachments,links])for(const [key,shares] of map){
    // The same message cannot have two different senders or timestamps.
    if(collectOrigins(shares.map(s=>s.ref)).length!==shares.length){
      map.delete(key)
      warn('同一条消息的来源信息不一致，已略过。请在钉钉核对原件。')
    }else shares.sort((a,b)=>b.ref.ms-a.ref.ms)
  }
  for(const [resourceId,shares] of attachments){
    const {ref,sender,source}=shares[0]
    const {conversationId,messageId,ms,senderId}=ref
    const name=ref.name!,title=searchLabel(name)
    if(!title||shares.some(s=>s.ref.name!==name)){warn('同一附件的文件信息不一致，已跳过。请在钉钉核对原件。');continue}
    const kind=/\.xlsx$/iu.test(name)?'excel':/\.pptx$/iu.test(name)?'ppt':'word'
    const time=localTime(ms)
    entries.push({ms,make:()=>{
      const taskRefs=[{resourceId,name,messageId,ms,senderId}]
      const id=rememberNotice({...owner,conversationId,messageId,ms,senderId,taskRefs,templateRefs:kind==='excel'?taskRefs:[],
        taskText:name,digest:noticeDigest(name),fileOnly:true,query:title.slice(0,-5).slice(0,70),kind,kinds:[kind],
        returnSources:shares.map(s=>s.ref)})
      return {id,title,taskTitle:title,sender,source,time,text:title,kind,kinds:[kind],confidence:'low',reason:'近期会话附件',
        activity:'shared',requirementMissing:true,attachmentNames:[name],...(kind==='excel'?{templateName:name}:{}),
        events:[{kind:'template',title,time}]}
    }})
  }
  const latest=(node:string)=>Math.max(visits.get(node)??0,links.get(node)?.[0].ref.ms??0)
  const nodes=[...new Set([...visits.keys(),...links.keys()])].sort((a,b)=>latest(b)-latest(a))
  if(nodes.length>12)warn('仅核对最近 12 份在线文档，可直接搜索更多。')
  const queue=nodes.slice(0,12)
  const budget=AbortSignal.any([signal,AbortSignal.timeout(5500)])
  // Bound both the number of metadata reads and the overall wall time. Keep
  // every already verified node even if another node is denied or times out.
  async function verifyDocuments(){
    while(queue.length){
      const node=queue.shift()!
      try{
        const meta=await recentDocumentInfo(file,node,budget)
        if(!meta){hints.add('仅展示可核实的 Office 附件和钉钉在线文档。');continue}
        const {title:rawTitle,docLink,onlineType}=meta
        const title=searchLabel(rawTitle)
        if(!title||unsafeTaskSource(title))continue
        const shares=links.get(node)??[],share=shares[0]
        const ms=latest(node),shared=share?.ref.ms===ms
        const time=localTime(ms),reason=shared?'近期分享':'本人最近访问'
        entries.push({ms,make:()=>{
          const target=share?{conversationId:share.ref.conversationId,messageId:share.ref.messageId,senderId:share.ref.senderId,
            ms:share.ref.ms,splitLink:true,onlineRef:{messageId:share.ref.messageId,ms:share.ref.ms,senderId:share.ref.senderId},
            returnSources:shares.map(s=>s.ref)}:{conversationId:'',messageId:'',ms,docLink}
          const id=rememberNotice({...owner,...target,query:title.slice(0,70),taskText:title,digest:noticeDigest(title),
            linkOnly:true,onlineDigest:noticeDigest(docLink),kind:'online',kinds:['online'],templateRefs:[],taskRefs:[]})
          return {id,title,taskTitle:title,text:title,time,source:share?.source??'钉钉文档',sender:share?.sender??'',
            kind:'online',kinds:['online'],confidence:'low',reason,activity:shared?'shared':'visited',
            ...(!share?{documentOnly:true as const}:{}),onlineType,linkOnly:true,requirementMissing:true,
            hasOnlineUrl:true,onlineProvider:'ding',attachmentNames:[],events:[]}
        }})
      }catch(error){failed('部分在线文档',error);if(budget.aborted)return}
    }
  }
  await Promise.all(Array.from({length:Math.min(3,queue.length)},verifyDocuments))
  signal.throwIfAborted()
  const current=await readDingIdentity(file,signal)
  signal.throwIfAborted()
  if(!current||current.id!==identity.id||current.orgDigest!==identity.orgDigest)throw auth()
  if(entries.length>40)warn('仅展示最近 40 份文件，可直接搜索更多。')
  if(!entries.length&&!partial)hints.add('近 7 天未找到可定位的文件，请搜索文件名、项目词或发送人。')
  const items=entries.sort((a,b)=>b.ms-a.ms).slice(0,40).map(e=>e.make())
  const groups=new Map<string,FileResult[]>()
  for(const item of items) {
    const key=JSON.stringify([item.kind,item.title,item.sender,item.time,item.source])
    const list=groups.get(key)??[]
    list.push(item)
    groups.set(key,list)
  }
  for(const list of groups.values())if(list.length>1)list.forEach((item,i)=>{
    item.candidate=true
    item.reason='同名候选 '+(i+1)+' / '+list.length
  })
  return {items,term:'近期文件',hints:[...hints],partial,recent:true as const}
}
