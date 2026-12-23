import { contractDraft, thresholdWarnings } from './fill-proof.ts'
import { pasted,clean,excerpt,confidential,restrictedColumn } from './ding-clean.ts'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-fs'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { KnowledgeError } from './errors.ts'
import { searchDingFiles } from './ding-search.ts'
import { isLiteralEdit } from './ding-match.ts'
import { resolveWorkbookSheet } from './ding-sheet-choice.ts'
import { executable, resolveDingNotice, noticeDigest } from './ding-read.ts'
import { readDingIdentity } from './ding-context.ts'
import { recentDingFiles } from './ding-recent.ts'
import { handleReturn } from './ding-return.ts'
import type { FileResult } from './fill-tasks.ts'
import { discoverTaskEvidence } from './ding-evidence.ts'
import { discoverAttachments } from './ding-attachments.ts'
import { manualAction,confirmEdits,onlineInfo } from './ding-edits.ts'
import { discoverSources, boundVirtualForm } from './fill-discovery.ts'
import { readForm } from './fill-sheet.ts'
import { allowComparison } from './fill-return.ts'
import { buildFillGrid, validateFillSelection } from './fill-grid.ts'
import { planTaskCells, taskGridPrompt, checkCellDraft, exportCellDraft } from './ding-projection.ts'

type Generate=(payload:string,system:string)=>Promise<{text:string,model:string}>
const fail=(reason='DISCOVERY'):never=>{throw new KnowledgeError(reason,reason)}
const scope=z.object({notificationId:z.union([z.string().uuid(),z.literal('')]).default(''),asOf:z.string().max(16).default('')})
const choice=scope.extend({evidenceId:z.string().uuid().optional(),keys:z.array(z.string().max(128)).max(80).default([])})
const options=choice.extend({form:z.string().min(1).max(512),formVersion:z.string().min(1).max(1024),sheet:z.string().max(128).default(''),
  instruction:z.string().max(2000).default(''),extraText:z.string().max(6000).default(''),english:z.boolean().default(false)})
type Evidence=Awaited<ReturnType<typeof discoverTaskEvidence>>['items']
const evidenceCache=new Map<string,{workspace:string, notificationId:string,asOf:string,items:Evidence,expires:number}>()
function sources(workspace:string,params:z.infer<typeof choice>) {
  const {evidenceId,keys,notificationId,asOf}=params
  if(!evidenceId)return keys.length?fail():[]
  const root=evidenceCache.get(evidenceId)
  if(!root||root.workspace!==workspace||root.notificationId!==notificationId||root.asOf!==asOf||root.expires<=Date.now())return fail()
  const items=root.items.filter(i=>keys.includes(i.key))
  if(items.length!==keys.length)return fail()
  return items.map(({name,date,text},i)=>({id:'S'+(i+1),name,date,text}))
}
async function verify(workspace:string,id:string,signal:AbortSignal) {
  if(!id)return
  const anchor=resolveDingNotice(id)
  if(!anchor||anchor.workspace!==workspace||!anchor.ownerDigest)return fail()
  const me=await readDingIdentity(await executable(),signal)
  signal.throwIfAborted()
  if(!me||noticeDigest(me.id)!==anchor.ownerDigest||anchor.orgDigest&&me.orgDigest!==anchor.orgDigest||resolveDingNotice(id)!==anchor)return fail()
}

// A stable, non-authorizing key is used only for the text of a draft.
// Never let the client provide its own resource identifier or destination.
function withFileKeys<T extends {items:FileResult[]}>(workspace:string,page:T):T {
  for(const item of page.items){
    const a=resolveDingNotice(item.id)
    if(!a||a.workspace!==workspace||!a.ownerDigest) return fail()
    const ref=a.taskRefs?.[0]
    const identity=ref?['file',ref.resourceId,ref.name]:a.onlineDigest?['link',a.onlineDigest]:undefined
    if(!identity)return fail()
    item.draftKey=noticeDigest(JSON.stringify([workspace,a.ownerDigest,a.orgDigest,...identity]))
    item.sourceCount=new Set(a.returnSources?.map(s=>s.conversationId)).size
  }
  return page
}
export async function handleDingTask(ctx:Context,workspace:string,action:string,input:unknown,signal:AbortSignal,generate:Generate,owner=''){
  if(['omniReturnPreview','omniReturnConfirm','omniReturnStatus'].includes(action)){
    if(!owner||!workspace)return fail('ACCESS_DENIED')
    return handleReturn(workspace,owner,action,input,signal)
  }
  if(action==='omniRecent'){
    z.object({}).strict().parse(input)
    return withFileKeys(workspace,await recentDingFiles(workspace,signal))
  }
  if(action==='omniConfirm')return confirmEdits(workspace,owner,input,signal)
  if(action==='omniSearch'){
    const {query,instruction,days}=z.object({query:z.string().max(2000).default(''),instruction:z.string().max(2000).default(''),days:z.number().int().min(1).max(180).default(180)}).parse(input)
    return withFileKeys(workspace,await searchDingFiles(workspace,query.trim()||instruction,days,signal))
  }
  if(action==='omniExport')return exportCellDraft(input)
  const {notificationId,asOf}=scope.parse(input)
  const anchor=notificationId?resolveDingNotice(notificationId):undefined
  if(notificationId&&(!anchor||anchor.workspace!==workspace||!anchor.taskText||noticeDigest(anchor.taskText)!==anchor.digest))return fail()
  const notice=anchor?.taskText||''
  if(action==='omniAttachments'){
    const params=scope.extend({formKey:z.string().uuid().optional(),discoveryId:z.string().uuid().optional(),kind:z.enum(['word','ppt'])}).parse(input)
    if(!anchor||anchor.docLink)return fail()
    return discoverAttachments(workspace,params,signal)
  }
  if(action==='omniOpen'||action==='omniEdit'){
    const params=choice.parse(input)
    const literal=action==='omniOpen'||isLiteralEdit(z.object({instruction:z.string().max(2000).default('')}).parse(input).instruction)
    const references=()=>literal?[]:sources(workspace,params)
    return manualAction(ctx,action,input,{workspace,owner,notificationId,asOf,notice,generate,references,
      verify:async()=>{await verify(workspace,notificationId,signal);references()},
      grid:async()=>{
        const result=await sheetAction(ctx,workspace,'omniGenerate',input,signal,generate,true)
        if('table' in result)return fail('RESULT')
        return result
      }
    },signal)
  }
  if(action==='omniVerify'){
    await verify(workspace,notificationId,signal)
    sources(workspace,choice.parse(input))
    return {verified:true}
  }
  if(action==='omniEvidence'){
    if(!anchor||anchor.docLink)return fail()
    const params=scope.extend({readHistory:z.boolean().default(false),topics:z.array(z.string().max(512)).max(20).optional()}).parse(input)
    const result=await discoverTaskEvidence(workspace,params,signal)
    signal.throwIfAborted()
    const evidenceId=randomUUID()
    for(const [id,s] of evidenceCache)if(s.expires<=Date.now())evidenceCache.delete(id)
    while(evidenceCache.size>=32)evidenceCache.delete(evidenceCache.keys().next().value!)
    evidenceCache.set(evidenceId,{workspace,notificationId,asOf,items:result.items,expires:anchor.expires})
    setTimeout(()=>evidenceCache.delete(evidenceId),Math.max(1,anchor.expires-Date.now())).unref()
    return {...result,evidenceId}
  }
  if(action==='omniOnline'){
    if(asOf||!anchor)return fail()
    return onlineInfo(workspace,notificationId,input,signal)
  }
  if(action==='omniForms'){
    if(!anchor)return fail()
    const {formKey,discoveryId}=z.object({formKey:z.string().uuid().optional(),discoveryId:z.string().uuid().optional()}).parse(input)
    return discoverSources(workspace,{notificationId,notice,asOf,formKey,discoveryId,phase:'forms'},signal,true)
  }
  if(action!=='omniTable'&&action!=='omniGenerate')return fail('INVALID_FILE')
  return sheetAction(ctx,workspace,action,input,signal,generate)
}

async function sheetAction(ctx:Context,workspace:string,action:string,input:unknown,signal:AbortSignal,generate:Generate,editing=false){
  const params=options.parse(input)
  const {notificationId,asOf}=params
  const anchor=notificationId?resolveDingNotice(notificationId):undefined
  const notice=anchor?.taskText||''
  const {form,formVersion,instruction,english,extraText}=params
  const remote=formVersion.startsWith('ding:')
  if(!remote&&(asOf||!/^(?!~\$)[^\\/:\p{Cc}]+\.xlsx$/iu.test(form)))return fail('INVALID_FILE')
  const remoteBytes=()=>boundVirtualForm(workspace,form,formVersion,notificationId,asOf)
  const check=async()=>{
    signal.throwIfAborted()
    const {fs}=ctx
    const root=await fs.resolve(workspace,{signal})
    const stat=await fs.lstat(form,{cwd:workspace},signal)
    if(stat?.type!=='file'||stat.version!==formVersion)return fail('WORKSPACE_CHANGED')
    const source=await fs.resolve(form,{cwd:workspace,signal})
    if(!fs.contains(root,source))return fail('INVALID_FILE')
    return source
  }
  const local=remote?undefined:await check()
  const bytes=local?Buffer.from(await ctx.fs.readBytes(local,signal,20*1024*1024)):remoteBytes()
  const recheck=async()=>{
    signal.throwIfAborted()
    if(local){
      if(local.targetKey!==(await check()).targetKey)return fail('WORKSPACE_CHANGED')
    }else remoteBytes()
  }
  await recheck()
  const sheets=(await readForm(bytes,signal)).sheets.map(s=>s.name)
  const resolved=resolveWorkbookSheet(sheets,instruction,params.sheet)
  let sheet=resolved.sheet
  // An unambiguous business key may identify a worksheet for a fill request.
  // Compare visible identity columns across the whole bounded workbook.
  // Never infer a target from a replacement value or from the first preview.
  if(!sheet&&!resolved.reason&&sheets.length<=8&&bytes.length<=4*1024*1024&&
      /填|补齐|完善|补充/u.test(instruction)&&!isLiteralEdit(instruction)&&
      !/[“”「」"‘’'!！]|改为|改成|换成|更新为|替换|填入|写入|(?:工作表|页签|子表)/u.test(instruction)){
    const norm=(s:string)=>s.normalize('NFKC').toUpperCase().replace(/\s+/gu,'')
    const cue=norm(instruction)
    const matches:string[]=[]
    for(const name of sheets){
      const form=await readForm(bytes,signal,name)
      const view=planTaskCells(form,'','')
      if(view.truncated){matches.length=0;break}
      const columns=view.columns.filter(c=>/^(?:业务模块|模块|产品|项目|课题|事项|任务)(?:名称|名|编号)?$/u.test(norm(c.label)))
      if(view.rows.some(row=>columns.some(c=>{
        const key=norm(row.cells[c.key]||'')
        return key.length>=2&&key.length<=80&&/\p{L}/u.test(key)&&
          !/^(?:项目|产品|模块|其他|其它|名称|汇总|填报|待填|填写|说明|进度|进展|功能|内容|待定|待补充|XX+)$/u.test(key)&&cue.includes(key)
      })))matches.push(name)
      if(matches.length>1)break
    }
    if(matches.length===1)sheet=matches[0]
  }
  if(!sheet){
    const reason=resolved.reason||'这份文件有多个工作表。请写明表名、序号或选择工作表。'
    if(action==='omniTable')return {sheets,sheet:'',resolvedSheet:'',canGrid:false,topics:[],
      table:{targets:[],targetReason:reason,reason,scope:'unresolved',selectedRows:[],selectedColumns:[]}}
    if(editing)return {reason}
    return fail('RESULT')
  }
  const content=await readForm(bytes,signal,sheet)
  const table=planTaskCells(content,instruction,notice)
  const structured=buildFillGrid(content,notice)
  const canGrid=remote&&structured.rows.some(r=>r.selectable)
  const modules=[...new Set(structured.rows.filter(r=>r.selectable&&(!table.selectedRows.length||table.selectedRows.includes(r.id))).map(r=>r.module).filter(Boolean))]
  if(action==='omniTable')return {table:{...table,sheet},sheets,sheet,resolvedSheet:sheet,canGrid,topics:modules.length===1?modules:[]}
  if(editing&&(!table.targets.length||content.protectedSheet)){
    return {reason:content.protectedSheet?'工作表受保护，请打开原件核对。':table.targetReason||table.reason||'未找到可填写的位置，请补充业务行和字段。'}
  }
  if(!table.targets.length||((!anchor||anchor.fileOnly||anchor.linkOnly)&&!instruction.trim()))return fail('RESULT')
  await verify(workspace,notificationId,signal)
  const references=sources(workspace,params)
  const {columns,rows,targets,headerRow}=table
  // Keep identifiers and contact / payroll clauses out of the model request.
  // Table binding and write guards above still use the complete local metadata.
  const summary=notice.split(/[；;。\n]/u).filter(s=>!confidential.test(s)&&!/(?:姓名|联系人|手机号|电话|负责人员|填报人|邮箱|薪水|账户|salary|contact)/iu.test(s)).join('。')
  const payload={instruction:excerpt(instruction,english),notice:excerpt(summary,english),
    sheet:confidential.test(sheet)||restrictedColumn.test(sheet)?'Sheet':clean(sheet,english),headerRow,columns,rows,targets,references,
    asOf:asOf||undefined,extraText:pasted(extraText,english),language:english?'en':'zh-CN'}
  // Apply the established workbench delivery style without changing the
  // cell schema or exposing a submitted workbook to the generator.
  const contract=!english&&/委托开发|合同|功能清单|服务清单/u.test(notice+' '+instruction+' '+form)&&
    columns.some(c=>/功能描述|服务描述|功能说明|服务内容/u.test(c.label))
  const system=contract?[taskGridPrompt,contractDraft.replace('reason','ref'),
    '填交付物的工作范围。text 中按委托开发的口径写名称和可验收的功能描述，不写月报进度、计划开头、证据评价或“材料未表明已完成”等审核意见。依据、尚缺证据和疑问放在 ref。按每行分组和所属模块写，避免串行与重复。保持 cells 格式。'
  ].join('\n'):taskGridPrompt
  const {text,model}=await generate(JSON.stringify(payload),system)
  await recheck()
  sources(workspace,params)
  const cells=checkCellDraft(table,text,english)
  for(const c of cells){
    const ids=new Set(Array.from(c.ref.matchAll(/\bS(\d+)\b/giu),m=>Number(m[1])-1))
    if([...ids].some(i=>!references[i]))c.ref=english?'Source unavailable. Verify.':'未匹配到引用材料，请核实。'
    else if(ids.size){
      const explain=[...ids].map(i=>['S'+(i+1),references[i].name,references[i].date].join(' ')).join(' · ')
      c.ref=(c.ref+'\n'+explain).slice(0,320).replace(/[\uD800-\uDBFF]$/u,'')
    }
  }
  const facts=references.map(r=>r.text).join('\n')
  for(const c of cells){
    const warnings=thresholdWarnings(c.text,facts,english)
    if(warnings.length)c.ref=(warnings.join(' ')+'\n'+c.ref).slice(0,320).replace(/[\uD800-\uDBFF]$/u,'')
  }
  const {title,body}=structured.columns
  const ids=table.selectedRows
  if(canGrid&&anchor?.returned&&ids.length&&ids.length<=80&&table.targets.length===ids.length*2&&
    ids.every((id,i)=>id===ids[0]+i&&table.targets.includes(title+id)&&table.targets.includes(body+id))){
    const picked=structured.rows.filter(r=>ids.includes(r.id))
    if(picked.length===ids.length&&picked.every(r=>r.selectable&&r.moduleId===picked[0].moduleId)){
      const validated=validateFillSelection(content,{rows:ids,title,body},notice)
      const comparison=allowComparison(workspace,notificationId,sheet,validated)
      return {cells,sheet,model,comparison,compareColumns:{title,body}}
    }
  }
  return {cells,sheet,model}
}
