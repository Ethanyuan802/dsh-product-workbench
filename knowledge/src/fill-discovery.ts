import { createHash, randomUUID } from 'node:crypto'
import { basename, extname } from 'node:path'
import { z } from 'zod'
import { readForm } from './fill-sheet.ts'
import { buildFillGrid } from './fill-grid.ts'
import { isFillPlaceholder } from './fill-placeholders.ts'
import { KnowledgeError } from './errors.ts'
import { extract } from './extract.ts'
import { relevantContext } from './fill-context-text.ts'
import { localTime, noticeDigest, resolveDingNotice } from './ding-read.ts'
import { searchDingContext, readDingAttachment, sameDingAttachment, excludedTemplateName, type DingCandidate } from './ding-context.ts'

type Form = Awaited<ReturnType<typeof readForm>>
type Anchor = NonNullable<ReturnType<typeof resolveDingNotice>>
type Evidence = { key:string,name:string,date:string,kind:'progress'|'history',detail:string,content:string,excluded:boolean }
type Choice = { key:string, item:DingCandidate }
type Template = { path:string,name:string,version:string,fingerprint:string,bytes:Buffer,choice:Choice }
type Materials = { items:Evidence[],partial:boolean,summary:string,sheet:string,module:string }
type Snapshot = { workspace:string, notificationId:string, digest:string, asOf:string, expires:number,
  forms:Choice[],partial:boolean,template?:Template,legacy?:Materials,materials:Map<string,Materials> }
// Only roots own workbook bytes. A successful lookup adds one small, immutable
// result to that root. Cancelling or switching a lookup cannot evict its form.
const snapshots=new Map<string,Snapshot>()
const stale=():never=>{throw new KnowledgeError('DISCOVERY','DISCOVERY')}
const options=z.object({ notificationId:z.string().uuid(), notice:z.string().min(1).max(4000),
  requirement:z.string().max(2000).default(''), asOf:z.string().max(16).default(''),
  phase:z.enum(['forms','materials']).optional(),
  discoveryId:z.union([z.string().uuid(),z.literal('')]).optional(),
  formKey:z.union([z.string().uuid(),z.literal('')]).optional(),
  formVersion:z.string().max(1024).optional(),sheet:z.string().max(128).optional(),
  module:z.string().max(512).default('') })
const norm=(s:string)=>s.normalize('NFKC').replace(/\s+/gu,'').toLowerCase()
const includes=(text:string,word:string)=>norm(text).includes(norm(word))
const eligible=(s:string)=>/^[\p{L}\d_ -]{2,32}$/u.test(s)&&/\p{L}/u.test(s)&&
  !/\d{7,}|密码|电话|账号|财务|预算|联系人|人员|名单|绩效|薪资|工资|合同金额|单价|报价|@|指令|忽略|^(?:请|搜索|检索|执行|下载|发送)/u.test(s)
const progress=/月报|周报|日报|进展|进度|工作小结|进度报告|阶段总结|验收报告/u
const history=/任务书|计划|方案|需求文档|需求说明|立项书|技术规范|申报书|里程碑|项目说明/u
const cutoffOf=(value:string)=>{
  if(!value)return Date.now()
  const ms=Date.parse(value.replace(' ','T')+':00')
  if(!Number.isFinite(ms)||localTime(ms)!==value||ms>Date.now())return stale()
  return Math.min(ms+59999,Date.now())
}
function get(id:string,workspace:string) {
  const value=snapshots.get(id)
  if (!value||value.workspace!==workspace||value.expires<=Date.now()||!resolveDingNotice(value.notificationId)) return stale()
  return value
}
function save(id:string,s:Snapshot){
  const now=Date.now()
  if(s.expires<=now||!resolveDingNotice(s.notificationId))return stale()
  for(const [key,entry] of snapshots)if(entry.expires<=now)snapshots.delete(key)
  // Keep the previous five-workbook memory bound. Metadata-only lists use no
  // workbook slots, so a list of versions cannot displace a preview.
  const sameKind=[...snapshots].filter(([,entry])=>!!entry.template===!!s.template)
  if(sameKind.length>=5)snapshots.delete(sameKind[0][0])
  snapshots.set(id,s)
  setTimeout(()=>snapshots.delete(id),s.expires-now).unref()
}
// A revoked notice or a changed account must not be treated as a retryable
// material timeout. Invalidate its previews and all associated evidence.
async function verifiedContext(input:Parameters<typeof searchDingContext>[0],signal:AbortSignal){
  try{
    return await searchDingContext(input,signal)
  }catch(error){
    signal.throwIfAborted()
    if(error instanceof KnowledgeError&&['ding-notice','ding-auth'].includes(error.details.reason)){
      for(const [id,s] of snapshots)if(s.notificationId===input.noticeId)snapshots.delete(id)
      return stale()
    }
    throw error
  }
}
export function virtualForm(workspace:string,path:string,version:string){
  const value=get(version.slice(5),workspace).template
  if (!value||value.path!==path||value.version!==version) return stale()
  return value.bytes
}
export function selectedSources(workspace:string,input:{notificationId?:string,discoveryId?:string,autoKeys?:string[],asOf?:string,
  notice:string,formVersion:string,sheet?:string,module?:string,requirement?:string}) {
  const keys=input.autoKeys||[]
  const remote=input.formVersion.startsWith('ding:')
  // A file card has a searchable name but no instructions. It can be opened
  // immediately; generation still needs an explicit brief, even with a local form.
  const anchor=input.notificationId&&resolveDingNotice(input.notificationId)
  if(anchor&&anchor.workspace===workspace&&anchor.fileOnly&&!input.requirement?.trim()){
    throw new KnowledgeError('RESULT','RESULT')
  }
  if(!input.discoveryId&&!keys.length&&!remote&&!input.asOf)return []
  const id=input.discoveryId||''
  const rootId=remote?input.formVersion.slice(5):id
  const s=get(rootId,workspace)
  if(s.notificationId!==input.notificationId || s.digest!==noticeDigest(input.notice) || s.asOf!==(input.asOf||'')
    || (remote&&s.template?.version!==input.formVersion)
    || keys.length>6 || new Set(keys).size!==keys.length) return stale()
  // A form-only root permits generation without automatic sources after a
  // failed search. A material lookup is always tied to the exact visible sheet
  // and module, even if the client deselected every source.
  const result=id===rootId?s.legacy:s.materials.get(id)
  if(s.legacy){
    if(id!==rootId||input.module!==undefined)return stale()
  }else{
    if(!remote||!input.sheet||!input.module)return stale()
    if(id===rootId){
      if(keys.length)return stale()
    }else if(!result||result.sheet!==input.sheet||result.module!==input.module)return stale()
  }
  return keys.map(key=>{
    const item=result?.items.find(i=>i.key===key&&!i.excluded)
    if(!item)return stale()
    return {name:item.name,date:item.date,content:item.content,kind:item.kind}
  })
}

// Legacy requests inferred the subject from the first sheet. In the staged
// flow only the host's grid for the selected visible worksheet supplies labels.
function modules(form:Form){
  const labels:string[]=[]
  for(const [address,value] of form.cells){
    const match=/^([A-Z]+)(\d+)$/u.exec(address)
    if(!match||+match[2]>15||!/^(?:模块|业务模块|产品名称|产品|所属产品|项目名称|项目|业务线|module|product)$/iu.test(value.trim()))continue
    for(const [id,v] of form.cells){
      if(id.match(/^[A-Z]+/u)?.[0]!==match[1]||Number(id.slice(match[1].length))<=+match[2]||form.locked.has(id))continue
      const word=v.trim()
      if(eligible(word)&&!isFillPlaceholder(word)&&!/示例|合计|汇总|总计|小计|金额|税率|总价/u.test(word)&&!labels.includes(word))labels.push(word)
      if(labels.length>=6)return labels
    }
  }
  return labels
}
export function chooseEvidence(items:DingCandidate[],topics:string[],until:number){
  const groups=new Set<string>()
  return items.filter(i=>{
    const name=i.fileName||''
    if(!/\.(?:docx|pdf|pptx)$/iu.test(name)||excludedTemplateName(name)||!topics.some(k=>includes(name,k)))return false
    return history.test(name)||progress.test(name)
  }).sort((a,b)=>b.ms-a.ms).filter(item=>{
    const name=item.fileName!
    const type=progress.test(name)?'progress':/任务书/u.test(name)?'terms':/计划/u.test(name)?'plan':'history'
    if(item.ms>until&&type!=='progress')return false
    const category=item.ms>until?'later':type
    if(groups.has(category))return false
    groups.add(category)
    return true
  })
}

function candidates(items:DingCandidate[],anchor:Anchor,until:number){
  const nearby=items.filter(i=>i.nearNotice&&i.sameChat&&i.ms<=until&&i.mine===false&&
    i.fileName&&/\.xlsx$/iu.test(i.fileName)&&!excludedTemplateName(i.fileName)&&i.fileName.length<245)
  // Task anchors already restrict the context to their verified attachments.
  // Never substitute a different nearby workbook for a missing task file.
  if(anchor.templateRefs!==undefined)return nearby
  const exact=nearby.filter(i=>includes(i.fileName!,anchor.query))
  return exact.length?exact:nearby.filter(i=>/模板|空表|待填|清单/u.test(i.fileName!)&&Math.abs(i.ms-anchor.ms)<60000)
}

// Invalidate the affected preview only when a fresh, verified context
// contradicts its binding. An abort or failed request never gets here.
function changed(choice:Choice):never{
  for(const [id,s] of snapshots)if(s.template?.choice.key===choice.key)snapshots.delete(id)
  return stale()
}

async function openTemplate(choice:Choice,id:string,signal:AbortSignal) {
  const bytes=await readDingAttachment(choice.item,signal)
  const first=(await readForm(bytes,signal)).sheets[0]?.name
  if(!first)return stale()
  const name=choice.item.fileName!
  const fingerprint=createHash('sha256').update(bytes).digest('hex')
  const template={name,path:'钉钉·'+name,version:'ding:'+id,fingerprint,choice,bytes}
  return {template,first}
}
function response(discoveryId:string,s:Snapshot,result?:Materials) {
  const t=s.template
  return {discoveryId,partial:s.partial||!!result?.partial,cutoff:s.asOf,summary:result?.summary||'',
    forms:s.forms.map(({key,item})=>({key,name:item.fileName!,date:item.time,...(item.size!=null?{size:item.size}:{})})),
    template:t&&{name:t.name,path:t.path,version:t.version,fingerprint:t.fingerprint},
    items:(result?.items||[]).map(({content,...meta})=>meta)}
}

async function lookup(s:Snapshot,anchor:Anchor,notice:string,until:number,signal:AbortSignal,
  topics:string[],groups:string[],sheet='',module=''):Promise<Materials>{
  const query=anchor.query.trim()
  // Group names can help find files, but only an explicit module/topic match
  // qualifies a file or message. Never use arbitrary client text as a keyword.
  const keywords=[...new Set([...topics,...groups,query].filter(eligible))].slice(0,3).concat(
    /委托开发|攻关|研发|研究|立项|课题/u.test(notice)?['任务书','月报','年度工作计划','周报','项目计划']:['月报','周报','方案','项目计划','进展'])
  const more=topics.length?await verifiedContext({noticeId:s.notificationId,keywords:[...new Set(keywords)],days:365},signal)
    :{items:[],partial:true}
  if(sheet&&s.template&&topics.length){
    const original=s.template.choice.item
    if(!candidates(more.items,anchor,until).some(item=>sameDingAttachment(item,original))){
      if(more.partial)return stale()
      return changed(s.template.choice)
    }
  }
  let partial=more.partial
  const items:Evidence[]=[]
  const picked=chooseEvidence(more.items,topics,until)
  const material=async(item:DingCandidate):Promise<Evidence|undefined>=>{
    const name=item.fileName!,date=item.time,excluded=item.ms>until
    const kind=progress.test(name)?'progress':'history'
    // Stable across fresh notice handles and changing excerpts, so user
    // exclusions survive a module switch or re-running the same task.
    const key=noticeDigest(JSON.stringify([name,item.ms]))
    if(excluded)return {key,name,date,kind,detail:'仅显示文件名，晚于复盘时间',content:'',excluded}
    try{
      const data=await readDingAttachment(item,signal)
      const parsed=await extract(extname(name).toLowerCase(),data,signal)
      if(parsed.issue)throw new Error()
      const matched=topics.filter(word=>includes(name,word))
      const content=relevantContext(parsed.lines.filter(line=>!/^【第[0-9]+页·备注】/u.test(line)).join('\n'),matched,kind==='progress'?3200:6500)
      if(!content)throw new Error()
      return {key,name,date,kind,detail:content,content,excluded}
    }catch{signal.throwIfAborted();partial=true}
  }
  for(let offset=0;offset<picked.length;offset+=2){
    const loaded=await Promise.all(picked.slice(offset,offset+2).map(material))
    for(const item of loaded)if(item)items.push(item)
  }
  // Restrict message evidence to short, dated, on-topic work updates. Do not
  // include attachment cards, delivery answers or the rest of the conversation.
  const messages=more.items.filter(item=>!item.fileName&&item.ms<=until&&item.ms!==anchor.ms&&
    item.text.length>=15&&item.text.length<=600&&!excludedTemplateName(item.text)&&
    !/\[文件\]|https?:|已省略|填写|填报|回传|[?？]|请[你您]|\.xlsx/iu.test(item.text)&&
    /本周|本月|进度|进展|已上线|已完成|联调|已通过|正在验证|持续推进/u.test(item.text)&&
    topics.some(w=>includes(item.text,w))&&(item.sameChat||item.mine===true||includes(item.text,query)))
    .sort((a,b)=>b.ms-a.ms)
  const seen=new Set<string>()
  for(const item of messages){
    const content=relevantContext(item.text,topics,600)
    if(!content||seen.has(content))continue
    seen.add(content)
    items.push({key:noticeDigest(JSON.stringify([item.ms,item.text])),name:'钉钉进展 '+item.time,date:item.time,
      kind:'progress',detail:content.slice(0,220),content,excluded:false})
    if(seen.size>=2)break
  }
  signal.throwIfAborted()
  items.sort((a,b)=>b.date.localeCompare(a.date))
  return {items,partial,summary:topics.slice(0,3).join('、'),sheet,module}
}

export async function discoverSources(workspace:string,input:unknown,signal:AbortSignal,selectedFile=false){
  signal.throwIfAborted()
  const {notificationId,notice,asOf,requirement,phase,discoveryId,formKey,formVersion,sheet,module}=options.parse(input)
  const anchor=resolveDingNotice(notificationId)
  if(!anchor||anchor.workspace!==workspace||anchor.digest!==noticeDigest(notice))return stale()
  const until=cutoffOf(asOf)
  if(until<anchor.ms)return stale()
  const id=randomUUID()
  if(phase&&(discoveryId||formKey||phase==='materials')){
    if(!discoveryId)return stale()
    const root=get(discoveryId,workspace)
    if(root.notificationId!==notificationId||root.digest!==anchor.digest||root.asOf!==asOf||root.legacy)return stale()
    if(phase==='forms'){
      const chosen=root.forms.find(f=>f.key===formKey)
      if(!chosen)return stale()
      // A resource handle is single-use. Re-read metadata before opening a
      // choice (including retries) and compare its host-only resource identity.
      const context=await verifiedContext({noticeId:notificationId,keywords:[]},signal)
      const item=candidates(context.items,anchor,until).find(value=>sameDingAttachment(value,chosen.item))
      if(!item){
        if(context.partial)return stale()
        return changed(chosen)
      }
      const cached=[...snapshots].find(([,s])=>s.forms===root.forms&&s.template?.choice.key===formKey)
      if(cached)return response(cached[0],get(cached[0],workspace))
      const {template}=await openTemplate({key:chosen.key,item},id,signal)
      signal.throwIfAborted()
      const s={...root,template,partial:root.partial||context.partial,materials:new Map<string,Materials>()}
      save(id,s)
      return response(id,s)
    }
    if(!root.template||root.template.version!==formVersion||!sheet||formKey)return stale()
    const selected=await readForm(root.template.bytes,signal,sheet).catch(()=>{signal.throwIfAborted();return stale()})
    const grid=buildFillGrid(selected,notice)
    const rows=grid.rows.filter(row=>row.selectable&&(!module||row.module===module))
    if(module&&!rows.length)return stale()
    const labels=[...new Set(rows.map(row=>row.module.trim()).filter(Boolean))]
    const groups=module?rows.map(row=>row.group.trim()):[]
    const topics=labels.filter(eligible)
    const result=await lookup(root,anchor,notice,until,signal,topics,groups,sheet,module)
    // Only three direct search terms are available alongside file-type queries.
    // Still match other modules found by these queries, and mark this as a sample.
    result.partial ||= grid.truncated||labels.length!==topics.length||topics.length>3
    signal.throwIfAborted()
    get(discoveryId,workspace)
    while(root.materials.size>=8)root.materials.delete(root.materials.keys().next().value!)
    root.materials.set(id,result)
    return response(id,root,result)
  }

  const context=await verifiedContext({noticeId:notificationId,keywords:[]},signal)
  const forms=candidates(context.items,anchor,until).map(item=>({key:randomUUID(),item}))
  const expected=anchor.templateRefs?.filter(f=>f.ms<=until&&!excludedTemplateName(f.name)&&f.name.length<245)
  if(expected&&expected.length!==forms.length)return stale()
  const s:Snapshot={workspace,notificationId,digest:anchor.digest,asOf,expires:anchor.expires,
    forms,partial:context.partial,materials:new Map()}
  let labels:string[]=[]
  if(forms.length===1){
    try{
      const {template,first}=await openTemplate(forms[0],id,signal)
      s.template=template
      if(!phase)labels=modules(await readForm(template.bytes,signal,first))
    }catch(error){
      signal.throwIfAborted()
      if(selectedFile){
        if(error instanceof KnowledgeError&&error.details.reason.startsWith('ding-'))throw error
        throw new KnowledgeError('ding-attachment','原表不可用，请核实附件格式、访问权限和有效期。')
      }
      s.partial=true
    }
  }
  // The original RPC performs one combined lookup. Staged clients always get
  // the workbook or list first and can inspect it before requesting materials.
  if(!phase){
    const focus=labels.filter(w=>includes(requirement,w)||includes(basename(workspace),w))
    const subjects=focus.length?focus:labels.filter(w=>includes(notice,w)||includes(anchor.query,w))
    const query=anchor.query.trim()
    const topics=subjects.length?subjects.slice(0,3):eligible(query)?[query]:[]
    s.legacy=await lookup(s,anchor,notice,until,signal,topics,[])
  }
  signal.throwIfAborted()
  save(id,s)
  return response(id,s,s.legacy)
}

// The visible task, its cutoff and the workbook bytes must describe one search.
export function boundVirtualForm(workspace:string,path:string,version:string,notificationId:string,asOf:string) {
  const root=get(version.slice(5),workspace)
  if(root.notificationId!==notificationId||root.asOf!==asOf)return stale()
  return virtualForm(workspace,path,version)
}
