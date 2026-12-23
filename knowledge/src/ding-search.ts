/** File-first workbench search. All DWS reads stay in the owner process. */
import { executable, noticeDigest, resolveDingNotice, collectOrigins, searchRange } from './ding-read.ts'
import { readDingIdentity } from './ding-context.ts'
import { planDingQuery } from './ding-query.ts'
import { searchOriginals } from './ding-doc-search.ts'
import { searchFillTasks, type FileResult } from './fill-tasks.ts'
import { searchLabel } from './ding-results.ts'
import { KnowledgeError } from './errors.ts'

type Result={items:FileResult[],term:string,hints:string[],partial:boolean}
const auth=()=>new KnowledgeError('ding-auth','无法核实钉钉账号，请检查登录和授权后重试。')
function failure(channel:string,error:unknown) {
  const code=error instanceof KnowledgeError?error.details.reason:''
  return channel+(code==='ding-auth'?'无读取权限，请检查钉钉登录和授权。':
    code==='ding-timeout'?'搜索超时，请缩短搜索范围重试。':'加载失败，请检查网络、授权和 DWS 版本后重试。')
}

export async function searchDingFiles(workspace:string,raw:string,days:number,signal:AbortSignal):Promise<Result> {
  signal.throwIfAborted()
  const {query}=searchRange({query:raw,days})
  const file=await executable()
  const [plan,account]=await Promise.all([planDingQuery(file,query,signal),readDingIdentity(file,signal)])
  if(!account)throw auth()
  const {id:identity,orgDigest}=account
  const term=plan.terms[0]||query
  const hints=new Set(plan.hints)
  if(plan.strictSender&&!plan.senders.length)return {items:[],term,partial:true,hints:[...hints]}
  const chats=[searchFillTasks({query,days},workspace,signal,{...plan,identity})]
  if(plan.literal)chats.push(searchFillTasks({query:plan.literal,days},workspace,signal,
    {identity,terms:[plan.literal],strictSender:false,senderText:'',senders:[],hints:[]}))
  // A document creator isn't necessarily the sender. A strict sender filter
  // can only expose documents with a matching, verified sharing message.
  const docTerms=[...plan.terms,...(plan.literal?[plan.literal]:[])]
  const docs=docTerms.map(t=>searchOriginals(workspace,t,days,signal))
  const [messages,documents]=await Promise.all([Promise.allSettled(chats),Promise.allSettled(docs)])
  signal.throwIfAborted()
  const after=await readDingIdentity(file,signal)
  if(!after||identity!==after.id||orgDigest!==after.orgDigest)throw auth()
  signal.throwIfAborted()
  const owner=noticeDigest(identity)
  const results:FileResult[]=[]
  const links=new Map<string,FileResult>()
  let partial=false
  const resources=new Map<string,FileResult>()
  for(const [index,page] of messages.entries()){
    if(page.status==='rejected'){
      partial=true
      hints.add(failure(index?'原词检索':'钉钉会话',page.reason))
      continue
    }
    partial ||= page.value.partial
    if(!index||page.value.items.length)page.value.hints?.forEach(h=>hints.add(h))
    for(const item of page.value.items as FileResult[]){
      const anchor=resolveDingNotice(item.id)
      if(!anchor||anchor.ownerDigest!==owner)throw auth()
      const resource=anchor.taskRefs?.[0]?.resourceId
      if(index){
        // An unlabelled name can itself be a project. Never present these
        // literal matches as if sent by the resolved contact.
        if(!plan.literal||!item.title.includes(plan.literal))continue
        item.candidate=true
        item.reason='文件名含原词，请核对发送人。'
      }
      anchor.orgDigest=orgDigest
      const twin=resource?resources.get(resource):anchor.onlineDigest?links.get(anchor.onlineDigest):undefined
      if(twin){
        const original=resolveDingNotice(twin.id)
        if(!original||original.ownerDigest!==owner)throw auth()
        const more=(anchor.returnSources??[]).filter(s=>resource?s.name===original.taskRefs?.[0]?.name:!!s.link&&noticeDigest(s.link)===original.onlineDigest)
        original.returnSources=collectOrigins([...(original.returnSources??[]),...more])
        continue
      }
      if(resource)resources.set(resource,item)
      if(anchor.onlineDigest)links.set(anchor.onlineDigest,item)
      results.push(item)
    }
  }
  for(const [index,doc] of documents.entries()){
    if(doc.status==='rejected'){
      partial=true
      hints.add(failure('钉钉文档',doc.reason))
      continue
    }
    partial ||= doc.value.partial
    doc.value.hints?.forEach(hint=>hints.add(hint))
    for(const item of doc.value.items){
      const anchor=resolveDingNotice(item.id)
      if(!anchor||anchor.ownerDigest!==owner||!anchor.onlineDigest)throw auth()
      anchor.orgDigest=orgDigest
      const prior=links.get(anchor.onlineDigest)
      const title=searchLabel(item.title)||'钉钉文档'
      if(prior){
        prior.title=prior.taskTitle=title
        prior.onlineType=item.onlineType
        continue
      }
      if(plan.strictSender&&docTerms[index]!==plan.literal)continue
      const result:FileResult={...item,title,taskTitle:title,sender:'',text:searchLabel(item.text),
        ...(plan.strictSender?{candidate:true,reason:'文档名含原词，未核实发送人。'}:
          index?{candidate:true,reason:'按“'+searchLabel(docTerms[index])+'”补搜文档名'}:{})}
      links.set(anchor.onlineDigest,result)
      results.push(result)
    }
  }
  // Retain a mix of sources even in a busy conversation. A link and a
  // document search result merge only when the canonical node agrees.
  const rank=(i:FileResult)=>Number(i.title===term)*8+Number(!i.requirementMissing)*4+
    Number(!!(i.documentOnly||i.onlineType))*2+Number(!i.candidate)
  results.sort((a,b)=>rank(b)-rank(a)||b.time.localeCompare(a.time))
  const duplicates=new Map<string,FileResult[]>()
  for(const item of results) {
    const key=JSON.stringify([item.title,item.sender,item.time,item.source])
    const group=duplicates.get(key)??[]
    group.push(item);duplicates.set(key,group)
  }
  for(const group of duplicates.values())if(group.length>1)group.forEach((item,index)=>{
    item.candidate=true
    item.reason='同名候选 '+(index+1)+' / '+group.length+' · '+item.reason
  })
  if(results.length>40){partial=true;hints.add('仅展示前 40 份，请补充文件名或缩短范围。')}
  if(!results.length&&!hints.size)hints.add('近 '+days+' 天未找到可定位的原件，请改搜文件名、项目词或发送人。')
  if(partial&&!hints.size)hints.add('部分消息或文档未能查全，可缩短时间范围或补充文件名重试。')
  return {items:results.slice(0,40),term,partial,hints:[...hints]}
}
