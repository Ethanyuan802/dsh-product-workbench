/** Host only. The caller owns review and confirmation. A serialized plan cannot authorize a write. */
import { isDeepStrictEqual } from 'node:util'
import { setTimeout as waitForRead } from 'node:timers/promises'
import { executable, resolveDingNotice } from './ding-read.ts'
import { KnowledgeError } from './errors.ts'
import { chooseTab, object, onlineNode, onlineTabs, readFailure, runOnline, stale, verifiedTarget, verifyOwner,
  type Anchor, type Query } from './ding-online.ts'
import { grid, paragraphs, plain, records, type Field, type Page } from './ding-online-fields.ts'
import { resolveEditTab } from './ding-match.ts'

type Access={file:string,link:string,id:string,anchor:Anchor,expires:number}
type Book={name:string,node:string,kind:'doc'|'grid'|'base',tabs?:string[],tab?:number,table?:string}
type Target={id:string,location:string,label:string,before:string,context:string}
type View={name:string,tabs?:string[],tab?:number,reason?:string,targets:Target[],snapshot:unknown,instruction?:string}
type Plan={access:Access,book:Book,fields:Map<string,Field>,revision?:number,baseline?:unknown[]}
type Change={id:string,after:string}
type Result={id:string,status:'done'|'conflict'|'unknown'|'failed',reason?:string}
const plans=new WeakMap<object,Plan>()
const busy=new Set<string>()
const unavailable=(name:string,reason:string):View=>({name,reason,targets:[],snapshot:null})
const confirmOwner=async(a:Access,signal:AbortSignal)=>{
  signal.throwIfAborted()
  if(a.expires<=Date.now())return stale()
  await verifyOwner(a.file,a.id,a.anchor,signal)
}

async function fromTask(workspace:string,id:string,signal:AbortSignal):Promise<Access>{
  signal.throwIfAborted()
  const anchor=resolveDingNotice(id)
  if(!workspace||!anchor||anchor.workspace!==workspace||!anchor.onlineDigest||!anchor.ownerDigest)return stale()
  const file=await executable(),link=await verifiedTarget(file,id,anchor,signal)
  return {file,link,id,anchor,expires:anchor.expires}
}

export async function resolveOnlineLink(workspace:string,notificationId:string,signal:AbortSignal):Promise<string>{
  const access=await fromTask(workspace,notificationId,signal)
  if(access.anchor.docLink){
    const node=onlineNode(access.link)
    if(!node)return stale()
    const meta=await runOnline(access.file,['doc','info','--node='+node],signal)
    checkInfo(meta,node)
  }
  await confirmOwner(access,signal)
  return access.link
}

function checkInfo(meta:Record<string,unknown>,node:string){
  const info=object(meta.node)?meta.node:object(meta.dentry)?meta.dentry:meta
  const name=info.name??info.title
  if([meta,info].some(v=>v.isShortcut||v.linkSourceInfo||
    v.deleted||v.isDeleted||v.trashed||v.canRead===false||v.accessible===false||
    [v.nodeId,v.dentryUuid,v.baseId].some(x=>x!=null&&x!==node))||
    (info.nodeId!==node&&info.dentryUuid!==node))throw readFailure()
  return {name,info}
}

async function identify(query:Query,a:Access,tab?:number,instruction=''):Promise<{book:Book,instruction:string,problem?:string}>{
  const node=onlineNode(a.link)
  if(!node)return stale()
  const meta=await query(['doc','info','--node='+node])
  const {name,info}=checkInfo(meta,node)
  if([info,meta].some(v=>v.readOnly||v.isReadOnly||v.canWrite===false||v.canEdit===false))
    throw new KnowledgeError('ding-readonly','当前钉钉账号仅能查看。请向所有者申请编辑权限，再重新查找。')
  if(!plain(name,150))throw readFailure()
  const ext=String(info.extension??info.docType??info.type).toLowerCase()
  if(/^(adoc|adocx)$/u.test(ext)){
    if(tab!==undefined)return stale()
    return {book:{name,node,kind:'doc'},instruction}
  }
  const base=/^(able|aitable|notable|base|multidimtable)$/u.test(ext)
  if(!base&&!/^(axls|axlsx|sheet|spreadsheet|atable)$/u.test(ext))
    throw new KnowledgeError('ding-unsupported','该在线格式暂不支持直接修改，请打开原件编辑。')
  const catalog=await query(base?['aitable','+table-get','--base-id='+node]:['sheet','list','--node='+node])
  if([catalog.nodeId,catalog.baseId].some(x=>x!=null&&x!==node))throw readFailure()
  const tabs=onlineTabs(catalog,base)
  const labels=tabs.map(t=>t.label)
  if(new Set(labels).size!==labels.length)throw readFailure()
  // Pin the server-provided catalog before resolving the instruction. The
  // existing digest check still guards manual selections and commit-time order.
  chooseTab(a.id,tabs,tab,a)
  const raw=base?catalog.tables:catalog.sheets??catalog.sheetList??catalog.worksheets
  const complete=Array.isArray(raw)&&raw.length===tabs.length&&!catalog.hasMore&&!catalog.nextCursor&&
    !catalog.partial&&!catalog.truncated&&catalog.complete!==false&&raw.every((t,i)=>object(t)&&
      (base?t.tableName??t.name:t.name??t.sheetName??t.title)===labels[i])
  const selection=resolveEditTab(labels,instruction,tab,complete)
  const selected=selection.tab
  return {book:{name,node,kind:base?'base':'grid',tabs:labels,tab:selected,table:selected==null?undefined:tabs[selected].id},
    instruction:selection.instruction,problem:selection.reason}
}
function load(query:Query,b:Book,ids?:string[],instruction=''):Promise<Page>{
  if(b.kind==='doc')return paragraphs(query,b.node)
  const name=b.tabs![b.tab!]
  return b.kind==='base'?records(query,b.node,b.table!,name,ids,instruction):grid(query,b.node,b.table!,name)
}

async function inspect(a:Access,tab:number|undefined,signal:AbortSignal,instruction:string):Promise<View>{
  if(a.link.startsWith('https://docs.qq.com/')){
    await confirmOwner(a,signal)
    return unavailable('腾讯文档','请打开原链接编辑，当前不支持直接回填腾讯文档。')
  }
  const query:Query=args=>runOnline(a.file,args,signal)
  try{
    const {book,problem,instruction:scoped}=await identify(query,a,tab,instruction)
    const {name,tabs,tab:selected}=book
    if(tabs&&selected==null){
      await confirmOwner(a,signal)
      return {...unavailable(name,problem||'请在指令中写明一个工作表名称，或从列表中选择。'),tabs}
    }
    const page=await load(query,book,undefined,scoped)
    await confirmOwner(a,signal)
    const fields=new Map<string,Field>(),targets:Target[]=[]
    // The projection is already bounded. Test uniqueness against all of it,
    // including later rows that would otherwise be mistaken for a sole hit.
    for(const field of page.fields){
      const id='t'+(fields.size+1),{location,label,before,context}=field
      fields.set(id,field)
      targets.push({id,location,label,before,context})
    }
    const snapshot=Object.freeze({})
    if(fields.size)plans.set(snapshot,{access:a,book,fields,revision:page.revision,
      baseline:page.root})
    const reason=!fields.size?'没有可安全编辑的普通文字。请打开原件核实结构、行标识和权限。':
      book.kind==='doc'?'仅修改已选正文段落，提交时按原版本写入整篇文档。版本变化将暂停整篇提交。':
        (book.kind==='base'?'仅检查匹配记录的普通文字字段。':'首列用于定位行，不改动。')+
        '表格不支持按版本锁定。核对后到写入前仍可能覆盖他人修改，请避开同时编辑。'
    return {name,tabs,tab:selected,targets,snapshot,instruction:scoped,reason}
  }catch(e){
    signal.throwIfAborted()
    if(e instanceof KnowledgeError){
      if(e.details.reason==='ding-notice')throw e
      if(['ding-readonly','ding-unsupported','ding-incomplete'].includes(e.details.reason))return unavailable('钉钉文档',e.message)
      if(e.details.reason==='ding-auth')return unavailable('钉钉文档','当前账号无法读取文档。请检查钉钉登录和访问权限后重试。')
      if(e.details.reason==='ding-timeout')return unavailable('钉钉文档','钉钉读取超时。请检查网络后重试，或打开原件查看。')
    }
    return unavailable('钉钉文档','暂时无法核实文档结构或权限。请打开原件查看。')
  }
}

export async function inspectOnline(workspace:string,notificationId:string,tab:number|undefined,signal:AbortSignal,instruction=''):Promise<View>{
  return inspect(await fromTask(workspace,notificationId,signal),tab,signal,instruction)
}

const conflict='目标或原值已变化，已跳过。'
const uncertain='未能确认写入结果，请打开原件核对，勿重复提交。'
// Extract only the server-verified link of this exact pending plan. The UI
// never submits the document URL or the account that a notification refers to.
export function verifiedPlanSource(snapshot:unknown){
  const plan=object(snapshot)?plans.get(snapshot):undefined
  if(plan&&plan.access.anchor.returnSources?.length)return {notificationId:plan.access.id,link:plan.access.link}
}
export async function applyOnline(snapshot:unknown,changes:Change[],signal:AbortSignal):Promise<Result[]>{
  const plan=object(snapshot)&&plans.get(snapshot)
  if(!plan||!Array.isArray(changes)||!changes.length||changes.length>20||
    !changes.every(c=>object(c)&&plan.fields.has(c.id)&&plain(c.after)&&plan.fields.get(c.id)!.before!==c.after)||
    new Set(changes.map(c=>c.id)).size!==changes.length)return stale()
  const {book:b,access:a,fields}=plan
  const batch=changes.map(({id,after})=>({id,after,field:fields.get(id)!}))
  if(busy.has(b.node))return stale()
  plans.delete(snapshot as object)
  busy.add(b.node)
  const results=new Map<string,Result>()
  const query:Query=args=>runOnline(a.file,args,signal)
  let writing=false
  try{
    if(await executable()!==a.file||await verifiedTarget(a.file,a.id,a.anchor,signal)!==a.link)return stale()
    await confirmOwner(a,signal)
    if(!isDeepStrictEqual((await identify(query,a,b.tab)).book,b))return stale()
    // A document has a revision condition. Sheets only offer point updates:
    // recheck each coordinate and its row key, never rewrite surrounding cells.
    const groups=b.kind==='doc'?[batch]:batch.map(c=>[c])
    for(const group of groups){
      const ids=b.kind==='base'?[...new Set(group.map(c=>c.field.recordId!))]:undefined
      const fresh=await load(query,b,ids)
      if(b.kind==='doc'&&(fresh.revision!==plan.revision||!fresh.root||!isDeepStrictEqual(fresh.root,plan.baseline))){
        for(const {id} of group)results.set(id,{id,status:'conflict',reason:'文档版本或内容已变化，整篇未提交。请重新核对。'})
        break
      }
      const index=new Map(fresh.fields.map(f=>[f.key,f]))
      const ready=group.filter(({id,after,field})=>{
        const f=index.get(field.key)
        if(!f||f.guard!==field.guard||f.before!==field.before){
          results.set(id,{id,status:'conflict',reason:conflict})
          return false
        }
        if(f.leaf)f.leaf[2]=after
        return true
      })
      if(!ready.length)continue
      let args:string[],stdin:string|undefined
      if(b.kind==='doc'){
        stdin=JSON.stringify({jsonml:fresh.root})
        args=['doc','+update','--node='+b.node,'--command','overwrite','--doc-format','jsonml',
          '--content','-','--expected-revision',String(plan.revision),'--yes']
      }else if(b.kind==='base'){
        const records=new Map<string,Record<string,string>>()
        for(const {field,after} of ready){
          const recordId=field.recordId!,cells=records.get(recordId)??Object.create(null)
          cells[field.column!]=after
          records.set(recordId,cells)
        }
        args=['aitable','+record-update','--base-id='+b.node,'--table-id='+b.table,'--records',
          JSON.stringify([...records].map(([recordId,cells])=>({recordId,cells}))),'--yes']
      }else{
        const {field,after}=ready[0]
        args=['sheet','range','update','--node='+b.node,'--sheet-id='+b.table,'--range',field.column!,
          '--values',JSON.stringify([[{type:'text',text:after}]]),'--yes']
      }
      await confirmOwner(a,signal)
      writing=true
      for(const {id} of ready)results.set(id,{id,status:'unknown',reason:uncertain})
      let acknowledged=false
      try{
        await runOnline(a.file,args,signal,{stdin})
        acknowledged=true
      }catch(e){
        if(e instanceof KnowledgeError&&e.details.reason==='ding-conflict'){
          for(const {id} of ready)results.set(id,{id,status:'conflict',reason:b.kind==='doc'?
            '文档版本已变化，整篇未提交。请重新核对。':conflict})
          writing=false
          if(b.kind!=='doc')continue
          break
        }
        if(e instanceof KnowledgeError&&['ding-auth','ding-rejected'].includes(e.details.reason)){
          for(const {id} of ready)results.set(id,{id,status:'failed',reason:'钉钉拒绝了修改，请核对权限或字段要求。'})
          writing=false
          if(e.details.reason==='ding-auth')break
          continue
        }
        // A lost acknowledgement cannot establish who wrote a matching value.
      }
      // A successful point update may be visible to the read API a little later.
      // Re-read only; never retry an update or accept a moved or intervening value.
      let pending=ready
      for(const delay of [0,400,1100]){
        if(delay){
          await waitForRead(delay,undefined,{signal})
          await confirmOwner(a,signal)
        }
        const actual=await load(query,b,ids)
        await confirmOwner(a,signal)
        if(b.kind==='doc'&&!isDeepStrictEqual(actual.root,fresh.root)){
          for(const {id} of ready)results.set(id,{id,status:'unknown',reason:'回读时文档其他位置或结构也有变化，请在原件核对。'})
          break
        }
        pending=pending.filter(({id,field,after})=>{
          const hit=actual.fields.find(f=>f.key===field.key&&f.guard===field.guard)
          if(hit?.before===after)
            results.set(id,acknowledged?{id,status:'done'}:
              {id,status:'unknown',reason:'未收到有效写入回执。回查时原件已是目标值，无法确认是否由本次写入，请勿重复提交。'})
          else if(!acknowledged)results.set(id,{id,status:'unknown',reason:'未收到有效写入回执。回查未能核实目标值，请打开原件核对，勿重复提交。'})
          else if(!hit||hit.before!==field.before)
            results.set(id,{id,status:'unknown',reason:'回读时位置或内容已变化，可能有其他人编辑。请打开原件核对，未重复写入。'})
          else if(b.kind!=='doc'){
            results.set(id,{id,status:'unknown',reason:'已收到写入回执，但回读仍为原值。请稍后打开原件核实，勿重复提交。'})
            return true
          }
          return false
        })
        if(!pending.length)break
      }
      writing=false
    }
  }catch(e){
    if(!writing&&e instanceof KnowledgeError&&e.details.reason==='ding-notice'){
      for(const {id} of batch)if(!results.has(id))results.set(id,{id,status:'conflict',reason:conflict})
    }
  }finally{busy.delete(b.node)}
  return batch.map(({id})=>results.get(id)??{id,status:'failed',reason:'未写入，请重新核对账号、权限和原件。'})
}
