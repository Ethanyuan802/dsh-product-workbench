/** Document name fallback. No message is invented and no write is authorized.
 * The online path must recheck the account, node and revision on each use. */
import { executable, localTime, noticeDigest, redact, rememberNotice, searchRange } from './ding-read.ts'
import { readDingSelf } from './ding-context.ts'
import { object, runOnline, token } from './ding-online.ts'
import { KnowledgeError } from './errors.ts'
import type { FillTask } from './fill-tasks.ts'

type OnlineType = 'adoc'|'axls'|'able'
type Row = {title:string,docLink:string,ms:number,exact:boolean,onlineType:OnlineType}
type DocumentTask = FillTask & {documentOnly:true,onlineType:OnlineType}
const norm=(v:string)=>v.normalize('NFKC').toLowerCase().replace(/\s+/gu,'')
const unavailable=()=>new KnowledgeError('ding-response','未能核实钉钉文档搜索结果。')
const account=()=>new KnowledgeError('ding-auth','无法核实文档所属账号，请重新登录并查找。')
const reason='按文档名找到，未关联到通知'
const extensions=['adoc','axls','able']

function documentMetadata(value:unknown) {
  if(!object(value))return false
  const {nodeType,contentType,extension,name,nodeId,docUrl}=value
  if(contentType!=='ALIDOC'||nodeType!=='file'||typeof extension!=='string'||!extensions.includes(extension.toLowerCase())||
    value.isShortcut||value.linkSourceInfo||value.deleted||value.isDeleted||value.trashed||value.canRead===false||
    value.accessible===false)return
  if(!token(nodeId)||typeof docUrl!=='string'||typeof name!=='string'||!name.trim()||
      name.length>512)return false
  const docLink='https://alidocs.dingtalk.com/i/nodes/'+nodeId
  if(docUrl.split(/[?#]/u,1)[0].replace(/\/$/u,'')!==docLink)return false
  // Titles are data. Ignore DWS snippets, creators, unrelated fields, share
  // parameters and any service identifiers accidentally included in a title.
  if([nodeId,value.creatorUid].some(v=>typeof v==='string'&&v.length>=6&&name.includes(v)))return false
  const title=redact(name)
  if(!title||title==='[已省略]')return false
  return {title,docLink,onlineType:extension.toLowerCase() as OnlineType}
}

function candidate(value:unknown,term:string,start:number,end:number):Row|false|undefined {
  const meta=documentMetadata(value)
  if(!meta)return meta
  if(!object(value)||typeof value.name!=='string'||typeof value.createTime!=='number'||!Number.isSafeInteger(value.createTime))return false
  const label=norm(value.name)
  if(!label.includes(term)||value.createTime<start||value.createTime>end)return
  return {...meta,ms:value.createTime,exact:label===term}
}

// +recent returns a visit timestamp but no reliable extension. Its URL may
// point at a legacy share route. Only doc info can supply the canonical link.
export async function recentDocumentInfo(file:string,node:string,signal:AbortSignal) {
  if(!token(node))throw unavailable()
  const result=await runOnline(file,['doc','info','--node='+node],signal)
  const info=object(result.node)?result.node:object(result.dentry)?result.dentry:result
  if(info.nodeId!==node||[result,info].some(v=>v.isShortcut||v.linkSourceInfo||v.deleted||v.isDeleted||
    v.trashed||v.canRead===false||v.accessible===false||[v.nodeId,v.dentryUuid,v.baseId].some(id=>id!=null&&id!==node)))throw unavailable()
  const meta=documentMetadata(info)
  if(meta===false)throw unavailable()
  return meta
}

export async function searchOriginals(workspace:string,query:string,days:number,signal:AbortSignal):
  Promise<{items:DocumentTask[],partial:boolean,hints?:string[]}> {
  signal.throwIfAborted()
  const range=searchRange({query,days})
  const term=norm(range.query)
  if(!workspace||!term||/:\/\//u.test(term))throw new KnowledgeError('ding-query','请输入文档名。')
  const file=await executable()
  const me=await readDingSelf(file,signal)
  if(!me)throw account()
  const args=['doc','search','--query='+range.query,'--extensions',extensions.join(','),
    '--created-from',String(range.start),'--created-to',String(range.end),'--limit','30']
  const seen=new Set<string>(),hints=new Set<string>()
  const rows=new Map<string,Row>()
  const conflicts=new Set<string>()
  let cursor='',partial=false
  for(let index=0;index<3;index++){
    let page
    try{
      page=await runOnline(file,cursor?[...args,'--cursor='+cursor]:args,signal)
      if(!Array.isArray(page.documents))throw unavailable()
    }catch(error){
      signal.throwIfAborted()
      if(!index||error instanceof KnowledgeError&&error.details.reason==='ding-auth')throw error
      partial=true
      break
    }
    partial ||= page.documents.length>30||!!page.partial||!!page.truncated||page.complete===false
    for(const item of page.documents.slice(0,30)){
      if(object(item)&&typeof item.name==='string'&&norm(item.name).includes(term)) {
        if(item.canRead===false||item.accessible===false)hints.add('部分在线文档没有读取权限，请确认当前钉钉账号或申请阅读权限。')
        else if(item.deleted||item.isDeleted||item.trashed)hints.add('部分在线文档已删除，请在钉钉核对可用版本。')
        else if(item.nodeType==='file'&&(item.isShortcut||item.linkSourceInfo||item.contentType!=='ALIDOC'))
          hints.add('部分结果为快捷方式或非原生文档，请改搜原件名称。')
      }
      const row=candidate(item,term,range.start,range.end)
      if(row===false){partial=true;continue}
      if(!row||conflicts.has(row.docLink))continue
      const previous=rows.get(row.docLink)
      if(previous&&(previous.ms!==row.ms||previous.title!==row.title||previous.onlineType!==row.onlineType)){
        partial=true
        rows.delete(row.docLink)
        conflicts.add(row.docLink)
      }else rows.set(row.docLink,row)
    }
    if(page.hasMore===false)break
    const next=page.nextPageToken
    if(page.hasMore!==true||index===2||typeof next!=='string'||!next||next.length>4096||
        /[\p{Cc}\p{Cf}]/u.test(next)||seen.has(next)){
      partial=true
      break
    }
    seen.add(next)
    cursor=next
  }
  const current=await readDingSelf(file,signal)
  signal.throwIfAborted()
  if(!current||current!==me)throw account()
  const sorted=[...rows.values()].sort((a,b)=>Number(b.exact)-Number(a.exact)||b.ms-a.ms)
  const items=sorted.slice(0,30).map(({title,ms,docLink,onlineType}):DocumentTask=>{
    const text=title+'（'+reason+'）'
    const id=rememberNotice({workspace,query:redact(range.query),taskText:text,digest:noticeDigest(text),
      ownerDigest:noticeDigest(current),conversationId:'',messageId:'',ms,linkOnly:true,docLink,
      onlineDigest:noticeDigest(docLink),kind:'online',kinds:['online'],taskRefs:[],templateRefs:[]})
    return {id,title,taskTitle:title,time:localTime(ms),text,source:'钉钉文档',kind:'online',kinds:['online'],
      confidence:'low',reason,documentOnly:true,onlineType,linkOnly:true,requirementMissing:true,hasOnlineUrl:true,
      onlineProvider:'ding',attachmentNames:[],events:[]}
  })
  return {items,partial:partial||sorted.length>items.length,...(hints.size?{hints:[...hints]}:{})}
}
