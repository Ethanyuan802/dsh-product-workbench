/** Owner-only, read-only projection of the single online document attached to
 * a verified DingTalk task. Nothing supplied by a web client is a URL or ID. */
import childProcess from 'node:child_process'
import { homedir } from 'node:os'
import { executable, noticeDigest, noticeText, redact, resolveDingNotice, runSearch, timestamp } from './ding-read.ts'
import { readDingNeighbors, readDingIdentity, validId } from './ding-context.ts'
import { extractMessageOnlineUrl, messageOnlineUrls } from './ding-intent.ts'
import { isRestrictedColumn } from './fill-export.ts'
import { KnowledgeError } from './errors.ts'

type Obj = Record<string, unknown>
type PreviewTable = {
  columns: {key:string,label:string}[]
  rows:{id:number,cells:Record<string,string>}[]
  headerRow:number
  truncated:boolean
}
type Preview = {
  platform:string, status:'ready'|'manual', text:string, reason?:string,
  table?:PreviewTable, tabs?:string[], tab?:number
}
type Input = {notificationId:string, tab?:number}
type Anchor = NonNullable<ReturnType<typeof resolveDingNotice>>
const manual = (platform:string, reason:string):Preview =>
  ({platform,status:'manual',text:'',reason:reason+' 可粘贴原文或表头，生成可复制的草稿。'})
const stale = ():never => {throw new KnowledgeError('ding-notice','请重新查找并打开当前任务。')}
const object = (v:unknown):v is Obj => !!v && typeof v==='object' && !Array.isArray(v)
const token = (v:unknown):v is string => typeof v==='string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,159}$/u.test(v)
const list = (v:unknown) => Array.isArray(v)?v.filter(object):[]
const hidden = (v:Obj) => /^(true|1)$/i.test(String(v.hidden??v.isHidden))
  || /^(false|0)$/i.test(String(v.visible??v.isVisible))
  || /hidden/i.test(String(v.visibility||v.state||''))
const sensitive = (v:string) => isRestrictedColumn(v) || /保密|秘密|涉密|费用|预算|经费|年薪|奖金|工资|薪资|薪酬|绩效|电话|手机|邮箱|证件|身份证|工号|姓名|负责人|人员|联系人|签名|密码|口令|密钥|令牌|账号|帐号|账户|银行|ip地址|手机号|password|contact|salary|email|mobile|account|token|secret|accesskey|apikey|owner|phone/iu.test(v.normalize('NFKC').replace(/[\s\p{Cf}_-]/gu,''))
const safe = (v:unknown, n=140) => {
  if (typeof v!=='string' && typeof v!=='number' && typeof v!=='boolean') return ''
  const s=String(v).trim()
  if(/^[=+@]|^[\u002d][^\d]|[¥￥$€£]|\d{8,}|[0-9]\s*(?:万|亿)?元/u.test(s))return ''
  return redact(s).slice(0,n)
}
const maxColumns=12,maxRows=15
// DWS AI-table shortcuts use {success:true,status:'success',error:{},data:...}.
// An empty error container is valid only with an explicit positive status.
const failed=(r:Obj)=>r.success===false||r.ok===false||/^(failed|failure|error)$/i.test(String(r.status))||!!r.error&&!(
  r.success===true&&r.status==='success'&&object(r.error)&&!Object.keys(r.error).length)
const readFailure=()=>new KnowledgeError('ding-response','在线内容未能读取。')

// The subcommand and every flag are built locally. IDs must first match the
// allowlisted path or come from the validated document's own table catalog.
function read(file:string, args:string[], signal:AbortSignal):Promise<Obj> {
  return runOnline(file,args,signal)
}

/** Host-only transport for fixed DWS commands. Never surface stdout, argv or stderr. */
export function runOnline(file:string, args:string[], signal:AbortSignal, write?:{stdin?:string}):Promise<Obj> {
  signal.throwIfAborted()
  return new Promise((resolve,reject)=>{
    const child=childProcess.execFile(file,[...args,'--timeout',write?'15':'5','-f','json'],{
      cwd:homedir(),encoding:'utf8',shell:false,windowsHide:true,signal,
      killSignal:'SIGKILL',timeout:write?20000:8500,maxBuffer:1024*1024
    },(error,stdout,stderr)=>{
      if(signal.aborted)return reject(signal.reason)
      let parsed:unknown
      try{parsed=JSON.parse(stdout)}catch{ /* no DWS diagnostics, credentials or raw text in errors */ }
      const data=object(parsed)?object(parsed.data)?parsed.data:object(parsed.result)?parsed.result:parsed:undefined
      if(error||!object(parsed)||!data||failed(parsed)||failed(data)){
        const detail=stderr+stdout
        if(write&&/revision[_ .-]?conflict|version[_ .-]?conflict|版本冲突/iu.test(detail))
          return reject(new KnowledgeError('ding-conflict','文档版本已变更。'))
        if(error?.killed||/timeout|timed out|超时/iu.test(write?detail:stderr))return reject(new KnowledgeError('ding-timeout','读取超时。'))
        if(write&&/partial|read.?back|verification|回读|部分成功|部分失败/iu.test(detail))return reject(readFailure())
        if(/\b40[13]\b|auth|access.denied|forbidden|permission.denied|无权限|授权|登录|权限不足/iu.test(detail))return reject(new KnowledgeError('ding-auth','请确认文档访问权限。'))
        if(write&&/validation|invalid[_ .-]?(?:parameter|argument|request|field|value)|business[_ .-]?(?:rejected|error)|rejected|not[_ .-]?editable|拒绝|字段类型|参数错误|不可编辑/iu.test(detail))
          return reject(new KnowledgeError('ding-rejected','钉钉已拒绝修改。'))
        return reject(readFailure())
      }
      if(write&&![parsed,data].some(v=>v.success===true||v.ok===true||v.status==='success'))return reject(readFailure())
      if(args[0]==='sheet'&&args[1]==='list'&&Array.isArray(parsed.data))return resolve({sheets:parsed.data})
      return resolve(data)
    })
    child.stdin?.on?.('error',()=>{ /* EPIPE is possible on early CLI rejection. */ })
    child.stdin?.end(write?.stdin)
  })
}

async function verifyOwner(file:string, noticeId:string, anchor:Anchor, signal:AbortSignal) {
  const me=await readDingIdentity(file,signal)
  if(!me||noticeDigest(me.id)!==anchor.ownerDigest||anchor.orgDigest&&anchor.orgDigest!==me.orgDigest||
      resolveDingNotice(noticeId)!==anchor)stale()
}

async function verifiedTarget(file:string, id:string, anchor:Anchor, signal:AbortSignal) {
  const {conversationId,ms,senderId,onlineRef}=anchor
  // Direct search anchors originate from the authenticated host search only.
  // Do not let a message anchor opt out of message verification.
  if(anchor.docLink!=null){
    const link=anchor.docLink
    if(typeof link!=='string'||!anchor.ownerDigest||conversationId||anchor.messageId||senderId||onlineRef||
      !/^https:\/\/alidocs\.dingtalk\.com\/i\/nodes\/[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/u.test(link)||
      noticeDigest(link)!==anchor.onlineDigest)return stale()
    await verifyOwner(file,id,anchor,signal)
    return link
  }
  const target=onlineRef??anchor
  if(!validId(conversationId)||!conversationId.startsWith('cid')||!validId(anchor.messageId)||
    !validId(senderId)||!validId(target.messageId)||target.senderId!==senderId||
    !Number.isFinite(ms)||!Number.isFinite(target.ms)||Math.abs(target.ms-ms)>600000||
    Math.max(ms,target.ms)>Date.now()||!anchor.ownerDigest)return stale()
  await verifyOwner(file,id,anchor,signal)
  const from=Math.min(ms,target.ms)-60000, to=Math.min(Date.now(),Math.max(ms,target.ms)+60001)
  const fallback=!!anchor.query&&anchor.query.length<=80&&!/[\p{Cc}\p{Cf}@]|\d{7,}|:\/\//u.test(anchor.query)
  const page=await readDingNeighbors(file,conversationId,from,to,signal).catch(e=>{
    signal.throwIfAborted()
    if(!fallback||e?.details?.reason==='ding-auth')throw e
    return {messages:[]}
  })
  let messages=list(page.messages)
  // A direct message can be searchable but inaccessible through --group.
  // Recover only the exact absent message. Never override a conflicting one.
  const needed=new Set([anchor.messageId,target.messageId])
  for(const msg of messages)if(msg.conversationId===conversationId)needed.delete(String(msg.messageId))
  if(needed.size&&fallback){
    const hit=await runSearch(file,anchor.query,from,to,false,signal)
    if(object(hit))messages=messages.concat(list(hit.messages).filter(m=>needed.has(String(m.messageId))))
  }
  const find=(messageId:string,when:number)=>{
    const matches=messages.filter(m=>m.messageId===messageId&&m.conversationId===conversationId)
    if(matches.length!==1||matches[0].senderId!==senderId||timestamp(matches[0].createTime??matches[0].time)!==when)return stale()
    return matches[0]
  }
  const notice=find(anchor.messageId,ms)
  if(!anchor.linkOnly&&(typeof notice.text!=='string'||noticeDigest(noticeText(notice.text))!==anchor.digest))return stale()
  const source=find(target.messageId,target.ms)
  const url=anchor.splitLink?messageOnlineUrls(source).find(link=>noticeDigest(link)===anchor.onlineDigest):extractMessageOnlineUrl(source)
  if(!url||noticeDigest(url)!==anchor.onlineDigest||resolveDingNotice(id)!==anchor)return stale()
  return url
}

const tabSnapshots=new Map<string,{digest:string,expires:number}>()
type Tab={id:string,label:string}
function chooseTab(id:string, tabs:Tab[], tab:number|undefined, anchor:Pick<Anchor,'expires'>) {
  for(const [key,entry] of tabSnapshots)if(entry.expires<=Date.now())tabSnapshots.delete(key)
  if(!tabs.length||new Set(tabs.map(t=>t.id)).size!==tabs.length)throw readFailure()
  const digest=noticeDigest(JSON.stringify(tabs))
  if(tab!==undefined){
    if(tabSnapshots.get(id)?.digest!==digest || !Number.isSafeInteger(tab) || tab<0 || tab>=tabs.length)return stale()
    return tab
  }
  if(tabSnapshots.size>=240)tabSnapshots.delete(tabSnapshots.keys().next().value!)
  tabSnapshots.set(id,{digest,expires:anchor.expires})
  return tabs.length===1?0:undefined
}

type Query = (args:string[])=>Promise<Obj>
function tablePreview(platform:string,tabs:string[],tab:number,labels:string[],
  data:string[][],headerRow:number,truncated:boolean):Preview {
  const columns=labels.map((label,i)=>({key:String.fromCharCode(65+i),label:safe(label,70),i}))
    .filter(c=>!!c.label&&!sensitive(c.label)&&!c.label.startsWith('[已省略]'))
  if(!columns.length)return {...manual(platform,'没有可预览的普通文字列。'),tabs,tab}
  const rows=data.map((row,i)=>({id:i+headerRow+1,cells:Object.fromEntries(columns.map(c=>[c.key,sensitive(row[c.i]||'')?'':row[c.i]||'']))}))
    .filter(r=>Object.values(r.cells).some(Boolean))
  const text=[columns.map(c=>c.label).join(' | '), ...rows.map(r=>columns.map(c=>r.cells[c.key]).join(' | '))].join('\n')
  const table={columns:columns.map(({key,label})=>({key,label})),rows,headerRow,
    truncated:truncated||text.length>5000||labels.length!==columns.length}
  return {platform,status:'ready',tabs,tab,table,text:text.slice(0,5000),
    reason:'仅预览“'+tabs[tab]+'”的部分内容，原表只读。'+(platform==='钉钉 AI 表格'?'行号是预览顺序。':'')}
}

function onlineTabs(catalog:Obj,base:boolean) {
  const raw=list(base?catalog.tables:catalog.sheets??catalog.sheetList??catalog.worksheets)
  const tabs:Tab[]=[]
  for(const entry of raw){
    const id=base?entry.tableId:entry.sheetId??entry.id
    const name=base?entry.tableName??entry.name:entry.name??entry.sheetName??entry.title
    if(hidden(entry)||!token(id)||typeof name!=='string'||sensitive(name)) continue
    const label=safe(name,72)
    if(label)tabs.push({id,label})
    if(tabs.length>=40)break
  }
  return tabs
}

async function loadTable(query:Query,node:string,base:string|undefined,input:Input,anchor:Anchor):Promise<Preview>{
  const platform=base?'钉钉 AI 表格':'钉钉表格'
  const catalog=base ? await query(['aitable','+table-get','--base-id='+base])
    :await query(['sheet','list','--node='+node])
  const tabs=onlineTabs(catalog,!!base)
  if(!tabs.length)return manual(platform,'未找到可读取的工作表。')
  const labels=tabs.map(t=>t.label)
  const tab=chooseTab(input.notificationId,tabs,input.tab,anchor)
  if(tab===undefined)return {platform,status:'manual',tabs:labels,text:'',reason:'请选择要预览的工作表，也可以直接粘贴内容。'}
  const selected=tabs[tab]
  if(base){
    const target=['--base-id='+base,'--table-id='+selected.id]
    const schema=await query(['aitable','+field-get',...target])
    if(schema.tableId!=null&&schema.tableId!==selected.id)throw readFailure()
    const fields=list(schema.fields)
    const allowed=fields.filter(f=>token(f.fieldId)&&!hidden(f)&&!f.aiConfig&&
      typeof f.fieldName==='string'&&!sensitive(f.fieldName)&&/^(?:text|number|date|checkbox|singleSelect|multipleSelect)$/iu.test(String(f.type)))
      .slice(0,maxColumns)
    if(!allowed.length)return {...manual(platform,'该表没有可读取的普通字段。'),tabs:labels,tab}
    const record=await query(['aitable','+record-query',...target,'--field-ids='+allowed.map(f=>f.fieldId).join(','),'--limit',String(maxRows)])
    if(record.tableId!=null&&record.tableId!==selected.id)throw readFailure()
    const rows=list(record.records).slice(0,maxRows).map(r=>{
      const cells=object(r.cells)?r.cells:{}
      return allowed.map(f=>{
        const value=cells[String(f.fieldId)]
        if(['singleselect','multipleselect'].includes(String(f.type).toLowerCase())){
          const names=new Map(list(object(f.config)?f.config.options:null).map(o=>[o.id??o.optionId,o.name??o.label]))
          return (Array.isArray(value)?value:[value]).slice(0,8).map(v=>safe(names.get(v))).filter(Boolean).join('、')
        }
        return typeof value==='string'&&sensitive(value)?'':safe(value)
      })
    })
    return tablePreview(platform,labels,tab,allowed.map(f=>String(f.fieldName)),rows,1,
      fields.length!==allowed.length||!!record.hasMore||!!record.nextCursor||rows.length===maxRows)
  }
  const part=await query(['sheet','range','read','--node='+node,'--sheet-id='+selected.id,
    '--range','A1:L16','--value-render-option','formula'])
  if((part.sheetId!=null&&part.sheetId!==selected.id)||!Array.isArray(part.cells))throw readFailure()
  const data:string[][]=part.cells.slice(0,maxRows+1).map((row:unknown)=>
    Array.isArray(row)?row.slice(0,maxColumns).map(v=>object(v)?(v.formula||hidden(v)?'':safe(v.value)):safe(v)):[])
  // A title line may precede the actual header. Never show a data column
  // lacking a known visible heading; hidden rows and formula text are omitted.
  const header=data.findIndex(row=>row.filter(Boolean).length>=2)
  const start=header<0?data.findIndex(row=>row.some(Boolean)):header
  if(start<0)return {...manual(platform,'前 16 行没有可读取的表头或内容。'),tabs:labels,tab}
  return tablePreview(platform,labels,tab,data[start],data.slice(start+1),start+1,true)
}

async function project(file:string,link:string,input:Input,a:Anchor,signal:AbortSignal):Promise<Preview>{
  if(link.startsWith('https://docs.qq.com/'))return manual('腾讯文档','已定位腾讯文档，当前未接入腾讯正文读取。')
  const node=onlineNode(link)
  if(!node)return manual('钉钉文档','当前不支持该类在线链接。')
  const query:Query=args=>read(file,args,signal)
  const meta=await query(['doc','info','--node='+node])
  const info=object(meta.node)?meta.node:object(meta.dentry)?meta.dentry:meta
  if((info.nodeId!=null&&info.nodeId!==node)||(info.dentryUuid!=null&&info.dentryUuid!==node)||info.linkSourceInfo||info.isShortcut||sensitive(String(info.title||info.name||'')))
    return manual('钉钉文档','文档指向有变或不适合自动提取。')
  const ext=String(info.extension??info.docType??info.type??'').toLowerCase()
  if(/^(able|aitable|notable|base|multidimtable)$/u.test(ext)){
    // For a DingTalk AI table the authenticated node itself is the base.
    // Do not follow pointers to other bases from metadata or linked views.
    if(info.baseId!=null&&info.baseId!==node)throw readFailure()
    return loadTable(query,node,node,input,a)
  }
  if(/^(axls|axlsx|xls|xlsx|sheet|spreadsheet|atable)$/u.test(ext))return loadTable(query,node,undefined,input,a)
  if(input.tab!==undefined)return stale()
  if(!/^(adoc|adocx|doc|docx|document|word|text|md)$/u.test(ext))return manual('钉钉文档','未能确定可读取的文档类型。')
  const doc=await query(['doc','read','--node='+node])
  if(doc.nodeId!=null&&doc.nodeId!==node)throw readFailure()
  const raw=doc.content??doc.markdown??doc.text??doc.markdownContent??doc.data
  if(typeof raw!=='string')return manual('钉钉文档','没有可预览的文字。')
  const excerpt=raw.slice(0,24000).split(/\r?\n/u).slice(0,140)
  const lines:string[]=[]
  let hiddenTable=false
  for(const line of excerpt){
    if(!line.includes('|'))hiddenTable=false
    if(sensitive(line)){if(line.includes('|'))hiddenTable=true;continue}
    if(hiddenTable)continue
    const value=safe(line,460)
    if(value)lines.push(value)
  }
  const text=lines.join('\n').slice(0,5000)
  return text?{platform:'钉钉文档',status:'ready',text,reason:'仅展示文档内容节选，原文档只读。'}
    :manual('钉钉文档','没有可预览的文字。')
}

export async function previewOnlineTask(workspace:string,input:Input,signal:AbortSignal):Promise<Preview>{
  signal.throwIfAborted()
  if(!input||typeof input.notificationId!=='string'||Object.keys(input).some(k=>!['notificationId','tab'].includes(k))||
    (input.tab!==undefined&&(!Number.isSafeInteger(input.tab)||input.tab<0||input.tab>=40)))return stale()
  const id=input.notificationId,a=resolveDingNotice(id)
  if(!a||a.workspace!==workspace||!workspace)return stale()
  if(!a.onlineDigest)return manual('在线文档','未匹配到唯一可核实的在线文档链接。')
  try{
    const file=await executable()
    const link=await verifiedTarget(file,id,a,signal)
    const result=await project(file,link,input,a,signal)
    await verifyOwner(file,id,a,signal)
    signal.throwIfAborted()
    return result
  }catch(e){
    signal.throwIfAborted()
    const reason=e instanceof KnowledgeError?e.details.reason:''
    if(reason==='ding-notice')return manual('在线文档','账号、通知或工作表已变化，请重新查找任务。')
    if(reason==='ding-timeout')return manual('在线文档','读取超时，请稍后重试。')
    if(reason==='ding-auth'||reason==='ding-unavailable')return manual('在线文档','请确认本机钉钉已登录并有文档读取权限。')
    return manual('在线文档','未能读取在线内容，请检查文档、权限和网络。')
  }
}


// Internal primitives shared by the confirmed-edit path. None are SDK routes.
export function onlineNode(link:string) {
  const match=/^https:\/\/(?:alidocs|docs)\.dingtalk\.com\/(?:i\/)?(?:(?:spaces|folders)\/[\w-]+\/)?(?:nodes|docs?|sheets?|pages?|workbooks?|table|notable)\/([\w-]+)\/?$/iu.exec(link)
  return match&&token(match[1])?match[1]:undefined
}
export { verifyOwner, verifiedTarget, stale, object, token, hidden, sensitive, safe,
  chooseTab, onlineTabs, readFailure, type Obj, type Anchor, type Query }
