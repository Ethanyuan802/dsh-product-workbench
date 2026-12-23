import {randomUUID} from 'node:crypto'
import {resolveDingNotice} from './ding-read.ts'
import {getSubmittedWorkbook} from './ding-context.ts'
import {readForm} from './fill-sheet.ts'
import {buildFillGrid, type validateFillSelection} from './fill-grid.ts'
import {KnowledgeError} from './errors.ts'
import {isFillPlaceholder} from './fill-placeholders.ts'

type Selection=ReturnType<typeof validateFillSelection>
type Grant={workspace:string, noticeId:string, sheet:string, expires:number, columns:Selection['columns'],
  headerRow:number, rows:{id:number,module:string,group:string}[]}
const grants=new Map<string,Grant>()
const reject=():never=>{throw new KnowledgeError('RETURN','RETURN')}

// Created only after a successful model round trip. No submission content or
// attachment capability is sent to the model, client lookup request or disk.
export function allowComparison(workspace:string,noticeId:string,sheet:string,selection:Selection) {
  const anchor=resolveDingNotice(noticeId)
  if(!anchor?.returned||anchor.workspace!==workspace)return
  for(const [id,value] of grants)if(value.expires<=Date.now())grants.delete(id)
  if(grants.size>=24)grants.delete(grants.keys().next().value!)
  const id=randomUUID()
  grants.set(id,{workspace,noticeId,sheet,expires:anchor.expires,columns:selection.columns,
    headerRow:selection.headerRow,rows:selection.rows.map(({id,module,group})=>({id,module,group}))})
  return id
}

export async function compareSubmitted(workspace:string,token:string,signal:AbortSignal) {
  const grant=grants.get(token)
  if(!grant||grant.workspace!==workspace||grant.expires<=Date.now())return reject()
  const data=await getSubmittedWorkbook(grant.noticeId,signal)
  const original=await readForm(data,signal,grant.sheet)
  signal.throwIfAborted()
  return compareSubmittedRows(original,grant)
}

export function compareSubmittedRows(original:Awaited<ReturnType<typeof readForm>>,
  grant:Pick<Grant,'headerRow'|'columns'|'rows'>) {
  const grid=buildFillGrid(original)
  if(grid.headerRow!==grant.headerRow||grid.columns.title!==grant.columns.title||
    grid.columns.body!==grant.columns.body||grid.columns.group!==grant.columns.group||
    grid.columns.module!==grant.columns.module)return reject()
  const rows=grant.rows.map(({id,module,group})=>{
    const row=grid.rows.find(r=>r.id===id)
    if(!row||row.module!==module||row.group!==group||original.hiddenRows.has(id))return reject()
    // Sheet protection denies editing. For comparison, check each visible
    // target independently without changing the sheet or its editing rules.
    for(const column of [grant.columns.title,grant.columns.body]){
      const key=column+id
      if(original.hiddenColumns.has(column)||original.locked.has(key)||
        original.formulas.has(key)||original.merged.has(key))return reject()
    }
    return {id,title:isFillPlaceholder(row.title)?'':row.title,body:isFillPlaceholder(row.body)?'':row.body}
  })
  if(!rows.some(item=>item.title.trim()||item.body.trim()))return reject()
  return {rows}
}

