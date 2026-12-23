import type { Context } from '@deepseek-ai/cordis'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { noticeDigest } from './ding-read.ts'
import { issueReturn } from './ding-return.ts'
import { inspectOnline,resolveOnlineLink,applyOnline,verifiedPlanSource } from './ding-online-edit.ts'
import { plain } from './ding-online-fields.ts'
import { readOriginal,openLink,openOriginal,saveCopy } from './ding-files.ts'
import { inspectLocal, applyLocal } from './ding-local.ts'
import { readForm } from './fill-sheet.ts'
import { resolveWorkbookSheet } from './ding-sheet-choice.ts'
import { matchEdits, isLiteralEdit } from './ding-match.ts'
import { KnowledgeError } from './errors.ts'
import { isFillPlaceholder } from './fill-placeholders.ts'
import type { Target } from './ding-local-xml.ts'

const action=z.object({kind:z.enum(['word','ppt','excel','online']),form:z.string().max(512).default(''),
  formVersion:z.string().max(1024).default(''),sheet:z.string().max(128).default(''),
  instruction:z.string().max(2000).default(''),extraText:z.string().max(6000).default(''),english:z.boolean().default(false),
  copyToken:z.string().uuid().optional(),tab:z.number().int().min(0).max(39).optional()})
type Reference={id:string,name:string,date:string,text:string}
type Generate=(payload:string,system:string)=>Promise<{text:string,model:string}>
type Cells={sheet:string,model:string,comparison?:string,compareColumns?:{title:string,body:string},
  cells:{address:string,text:string,ref:string}[]}
type Change={id:string,location:string,before:string,after:string,address?:string,ref?:string}
type Batch={workspace:string,owner:string,name:string,expires:number,snapshot:unknown,changes:Change[],
  model?:string,unresolved:string[],message?:string}
type Call={workspace:string,owner:string,notificationId:string,asOf:string,notice:string,
  verify:()=>Promise<void>,references:()=>Reference[],generate:Generate,
  grid:()=>Promise<Cells|{reason:string}>}
const batches=new Map<string,Batch>()
const bad=(code='RESULT'):never=>{throw new KnowledgeError(code,code)}
const publicChange=({id,...shown}:Change)=>shown
const describe=(target:Target,after:string):Change=>({
  id:target.id,location:target.location,before:target.before,after
})
const report=(name:string,reason:string)=>({name,changes:[],unresolved:[reason]})
const running=new Set<string>()

// A one-use capability ties approval to the displayed delta, never to new client-supplied content.
export async function confirmEdits(workspace:string,owner:string,input:unknown,signal:AbortSignal){
  const {token}=z.object({token:z.string().uuid()}).strict().parse(input)
  const batch=batches.get(token)
  if(!batch||batch.workspace!==workspace||batch.owner!==owner||batch.expires<=Date.now())return bad('STALE_CHANGE')
  batches.delete(token)
  const {name,model,changes,unresolved,snapshot}=batch
  const source=verifiedPlanSource(snapshot)
  const results=await applyOnline(snapshot,changes.map(({id,after})=>({id,after})),signal)
  const byId=new Map(results.map(r=>[r.id,r]))
  const complete=changes.length>0&&!unresolved.length&&changes.every(c=>byId.get(c.id)?.status==='done')
  const receipt=source&&results.some(r=>r.status==='done'||r.status==='unknown')
    ?issueReturn(workspace,owner,source.notificationId,complete?{kind:'online',name,link:source.link,
      version:noticeDigest(JSON.stringify(changes.map(c=>[c.id,c.after])))}:undefined):undefined
  return {name,model,unresolved,...(receipt?{receipt}:{}),changes:changes.map(c=>{
    const row=byId.get(c.id)
    return {...publicChange(c),status:row?.status??'unknown',reason:row?.reason}
  })}
}
export async function onlineInfo(workspace:string,id:string,input:unknown,signal:AbortSignal){
  const {tab,instruction}=action.pick({tab:true,instruction:true}).parse(input)
  const {name,tabs,tab:chosen,reason,targets}=await inspectOnline(workspace,id,tab,signal,instruction)
  return {name,tabs,tab:chosen??null,reason,available:targets.length>0}
}

export async function manualAction(ctx:Context,op:string,input:unknown,call:Call,signal:AbortSignal){
  const {workspace,notificationId,asOf,notice,owner,generate}=call
  const parsed=action.parse(input)
  const ref={...parsed,notificationId,asOf}
  const {kind,instruction,extraText,english,tab}=ref
  const args={kind,instruction,extraText,english,notice}
  if(op==='omniEdit'&&!instruction.trim())return bad()
  await call.verify()
  if(kind==='online'){
    if(!notificationId||asOf||ref.copyToken)return bad('DISCOVERY')
    if(op==='omniOpen')return openLink(await resolveOnlineLink(workspace,notificationId,signal),signal)
    const view=await inspectOnline(workspace,notificationId,tab,signal,instruction)
    const {name,targets,snapshot,reason,tabs}=view
    const selected={tabs,tab:view.tab??null}
    if(!targets.length)return {...selected,...report(name,reason||'未定位到可编辑内容。请打开原件核实权限和位置。')}
    const {changes:proposed,model,unresolved}=await matchEdits({...args,instruction:view.instruction??instruction,references:call.references(),targets},generate)
    signal.throwIfAborted()
    await call.verify()
    const changes:Change[]=[]
    for(const row of proposed){
      const t=targets.find(t=>t.id===row.id)
      if(t&&plain(row.after)&&t.before!==row.after&&changes.length<20)changes.push(describe(t,row.after))
      else unresolved.push((t?.location||'此项')+' 无法安全写入，请核对文字及长度。')
    }
    let token:string|undefined
    if(changes.length){
      token=randomUUID()
      while(batches.size>=64)batches.delete(batches.keys().next().value!)
      batches.set(token,{workspace,owner,expires:Date.now()+600000,snapshot,changes,name,model,unresolved})
      const key=token
      setTimeout(()=>batches.delete(key),600000).unref()
    }
    return {...selected,name,token,model,message:reason,unresolved,changes:changes.map(c=>({...publicChange(c),status:'pending'}))}
  }
  const file=await readOriginal(ctx,workspace,ref,signal)
  if(op==='omniOpen')return openOriginal(file,signal)
  const key=JSON.stringify([file.path,file.name,ref.copyToken])
  if(running.has(key))return bad('BUSY')
  running.add(key)
  try {
    const {targets,partial}=await inspectLocal(file.name,file.bytes,signal)
    const lookup=new Map(targets.map(t=>[t.id,t]))
    const sheets=kind==='excel'?(await readForm(file.bytes,signal)).sheets.map(s=>s.name):[]
    const resolved=kind==='excel'?resolveWorkbookSheet(sheets,instruction,ref.sheet):{sheet:'',instruction}
    const selection=kind==='excel'?{sheets,sheet:resolved.sheet}:{}
    const stop=(reason:string)=>({...selection,...report(file.name,reason)})
    if(resolved.reason)return stop(resolved.reason)
    // Bare addresses may refer to another sheet where the cell is protected,
    // hidden or unallocated. Do not treat a single editable hit as unique.
    if(kind==='excel'&&!resolved.sheet&&/(?<![A-Z0-9_-])[A-Z]{1,3}[1-9]\d{0,6}(?![A-Z0-9_-])/iu.test(instruction))
      return stop('请在指令中写明工作表名称或选择工作表，再指定单元格。')
    const changes:Change[]=[],unresolved:string[]=[]
    let model:string|undefined,meta:Partial<Pick<Cells,'sheet'|'comparison'|'compareColumns'>>={}
    // New table entries follow the original task's exact row/column projection.
    // Replacing existing text follows the literal edit path, even inside an Excel file.
    const grid=kind==='excel'&&!ref.copyToken&&!isLiteralEdit(resolved.instruction)&&!/(?:改为|改成|修改为|调整为|更改为|变为|替换|换成|设为|设置为|更新为|replace\b|change\b)/iu.test(instruction)
    if(grid){
      const output=await call.grid()
      if('reason' in output)return stop(output.reason)
      const {sheet,comparison,compareColumns}=output
      model=output.model
      meta={sheet,comparison,compareColumns}
      for(const cell of output.cells){
        const t=lookup.get(sheet+'!'+cell.address)
        if(!t||t.before.trim()&&!isFillPlaceholder(t.before)){
          unresolved.push(sheet+' · '+cell.address+' 已有内容或受保护，未覆盖。');continue
        }
        if(!cell.text.trim()){
          unresolved.push(sheet+' · '+cell.address+' '+(cell.ref||'缺少填写依据。'));continue
        }
        changes.push({...describe(t,cell.text),address:cell.address,ref:cell.ref})
      }
    }else{
      if(partial&&!(kind==='excel'&&resolved.sheet&&/^[^。；;\n]*?[A-Z]{1,3}[1-9]\d{0,6}\s*(?:改为|改成|替换为|设为)[^。；;\n]*[。]?$/iu.test(instruction)))
        return stop('原件只能读取部分内容，无法确认唯一位置。请缩小文件范围，或选定工作表并指明单元格。')
      const scoped=kind==='excel'&&resolved.sheet?targets.filter(t=>t.id.slice(0,t.id.lastIndexOf('!'))===resolved.sheet):targets
      const draft=await matchEdits({...args,instruction:resolved.instruction,references:call.references(),targets:scoped},generate)
      model=draft.model
      unresolved.push(...draft.unresolved)
      for(const c of draft.changes){
        const t=lookup.get(c.id)
        if(!t)return bad()
        changes.push(describe(t,c.after))
      }
    }
    signal.throwIfAborted()
    if(!changes.length)return {...selection,name:file.name,model,changes:[],unresolved:unresolved.length?unresolved:['没有可确认的改动，请指定原句、章节或业务行。']}
    const data=await applyLocal(file.name,file.bytes,changes,signal)
    await call.verify()
    const copy=await saveCopy(workspace,ref,file,data,signal)
    const receipt=notificationId?issueReturn(workspace,owner,notificationId,
      !unresolved.length&&!asOf&&ref.formVersion.startsWith('ding:')?{kind:'local',...copy}:undefined):undefined
    return {...copy,...selection,...meta,model,unresolved,...(receipt?{receipt}:{}),changes:changes.map(c=>({...publicChange(c),status:'done'}))}
  }finally{running.delete(key)}
}
