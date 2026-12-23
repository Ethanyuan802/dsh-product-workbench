/** Project editable plaintext only. Source IDs, positions and JSONML stay in the host. */
import { hidden, object, readFailure, safe, sensitive, token, type Obj, type Query } from './ding-online.ts'
import { KnowledgeError } from './errors.ts'

export type Field = {
  key:string, guard:string, location:string, label:string, before:string, context:string,
  recordId?:string, column?:string, leaf?:unknown[]
}
export type Page = {fields:Field[],revision?:number,root?:unknown[]}
export const plain=(s:unknown,n=1400):s is string=>typeof s==='string'&&!!s&&s.length<=n&&
  !sensitive(s)&&safe(s,n)===s&&!/^[=+@-]|[\p{Cc}\p{Cf}\p{Cs}]|\[.*已省略\]/u.test(s.normalize('NFKC'))
const unique=(values:unknown[])=>new Set(values).size===values.length
const key=(...values:unknown[])=>JSON.stringify(values)
function bound(data:Obj,node:string,tab?:string){
  if((data.nodeId!=null&&data.nodeId!==node)||(data.baseId!=null&&data.baseId!==node)||
    (data.sheetId!=null&&data.sheetId!==tab)||(data.tableId!=null&&data.tableId!==tab)||
    data.partial||data.truncated||data.complete===false)throw readFailure()
}
function singleLeaf(block:unknown[]):unknown[]|undefined {
  let part=block
  for(const type of ['text','leaf']){
    if(part.length!==3||!Array.isArray(part[2]))return
    part=part[2]
    if(part[0]!=='span'||!object(part[1])||part[1]['data-type']!==type||hidden(part[1]))return
  }
  if(part.length===3&&typeof part[2]==='string')return part
}

export async function paragraphs(query:Query,node:string):Promise<Page>{
  const data=await query(['doc','read','--node='+node,'--content-format','jsonml'])
  bound(data,node)
  const root=data.jsonml,revision=data.revision
  if(!Array.isArray(root)||root[0]!=='root'||!object(root[1])||hidden(root[1])||data.hasMore||
    typeof revision!=='number'||!Number.isSafeInteger(revision)||revision<0)throw readFailure()
  const seen=new Set<string>(),fields:Field[]=[]
  let section='',paragraph=0
  for(const [i,block] of root.slice(2).entries()){
    if(!Array.isArray(block)||!object(block[1])||!token(block[1].uuid)||seen.has(block[1].uuid))throw readFailure()
    const id=block[1].uuid
    seen.add(id)
    const leaf=singleLeaf(block),before=leaf?.[2]
    if(/^h[1-6]$/u.test(block[0]))section=plain(before,120)&&!hidden(block[1])?before:''
    if(block[0]==='p')paragraph++
    if(block[0]!=='p'||!leaf||hidden(block[1])||!plain(before))continue
    fields.push({key:id,guard:section,location:'正文第 '+paragraph+' 段 · 第 '+(i+1)+' 块',label:section||'正文',before,context:section,leaf})
  }
  return {root,revision,fields}
}

type Column={id:string,label:string}
const identifier=/编号|序号|标识|唯一键|^id$|^(?:记录|业务|事项|测试|产品|任务|项目)id$|^(?:record|task|product|project)[ _-]?id$/iu
function projectRow(fields:Field[],tab:string,cols:Column[],values:(string|undefined)[],identity:string,
  recordId?:string,row?:number){
  const context=cols.flatMap((c,i)=>values[i]?[c.label+'＝'+values[i]!.slice(0,100)]:[]).join('，').slice(0,480)
  for(let i=1;i<cols.length;i++){
    const {id,label}=cols[i],before=values[i]
    if(before===undefined||identifier.test(label))continue
    const column=recordId?id:id+row
    fields.push({key:key(recordId,column),guard:key(cols[0],identity,label),
      location:tab+' · '+identity+' · '+label+(recordId?'':' · '+column),label,before,context,recordId,column})
  }
}

export async function records(query:Query,node:string,tab:string,name:string,ids?:string[],instruction=''):Promise<Page>{
  const dest=['--base-id='+node,'--table-id='+tab]
  const schema=await query(['aitable','+field-get',...dest])
  bound(schema,node,tab)
  if(!Array.isArray(schema.fields)||schema.hasMore||schema.nextCursor||
    !schema.fields.every((f:unknown)=>object(f)&&token(f.fieldId))||
    !unique(schema.fields.map(f=>f.fieldId)))throw readFailure()
  // DWS does not guarantee field order. Prefer an explicit business key,
  // then an unambiguous primary field. A positional fallback could target progress.
  const allowed=schema.fields.filter(f=>!hidden(f)&&!f.aiConfig&&!f.formula&&f.type==='text'&&plain(f.fieldName,70))
  const numbered=allowed.filter(f=>identifier.test(f.fieldName.normalize('NFKC').replace(/\s/gu,'')))
  const primary=allowed.filter(f=>f.isPrimary===true||f.primary===true||f.isPrimaryField===true||
    f.fieldId===schema.primaryFieldId)
  const candidates=numbered.length===1?numbered:primary.filter(f=>!numbered.length||numbered.includes(f))
  if(candidates.length!==1||!unique(allowed.map(f=>f.fieldName)))return {fields:[]}
  const identity=candidates[0]
  const editable=allowed.filter(f=>f!==identity&&!f.readOnly&&!f.isReadOnly&&!identifier.test(f.fieldName))
    .sort((a,b)=>a.fieldId<b.fieldId?-1:a.fieldId>b.fieldId?1:0)
  const cols:Column[]=[identity,...editable.slice(0,15)].map(f=>({id:f.fieldId,label:f.fieldName}))
  if(cols.length<2)return {fields:[]}
  // For one explicit business key, narrow the remote search first. DingTalk's
  // full-text match is only a hint, so still check the exact identity locally.
  const left=instruction.split(/改为|改成|修改为|调整为|更改为|替换为|设为|换成|更新为|填入|填写/u)[0]
  const keys=left.match(/(?<![A-Z0-9_-])[A-Z]{1,10}(?:[-_]\d{1,6}){1,4}(?![A-Z0-9_-])/giu)
  const hint=!ids&&!/[。；;\n].+|[，,]\s*(?:并|再|把|将|请)/u.test(instruction)&&
    keys?.length===1&&plain(keys[0],48)&&numbered.includes(identity)&&
    (left.includes(identity.fieldName)||left.trim().replace(/^(?:请|将|把|给|在|对|\s)+/u,'').startsWith(keys[0]))
    ?keys[0]:undefined
  const result=await query(['aitable','+record-query',...dest,'--field-ids='+cols.map(c=>c.id).join(','),
    ...(hint?['--query='+hint]:[]),
    ...(ids?['--record-ids='+ids.join(',')]:['--limit','50'])])
  if(result.hasMore||result.nextCursor||result.partial||result.truncated||result.complete===false)
    throw new KnowledgeError('ding-incomplete','记录不完整，无法核实唯一位置。请在指令中写明业务编号，或打开原件核对。')
  bound(result,node,tab)
  const rows=result.records
  if(!Array.isArray(rows)||!rows.every(r=>object(r)&&token(r.recordId)&&object(r.cells)&&(!ids||ids.includes(r.recordId)))||
    !unique(rows.map(r=>r.recordId)))throw readFailure()
  const fields:Field[]=[]
  const identities=rows.map(r=>r.cells[identity.fieldId])
  if(hint&&identities.filter(value=>value===hint).length!==1)
    throw new KnowledgeError('ding-incomplete','未找到唯一匹配的业务编号。请核对工作表和编号，或打开原件检查重复记录。')
  for(const r of rows){
    const rowKey=r.cells[identity.fieldId]
    if(hint&&rowKey!==hint)continue
    if(identities.indexOf(rowKey)!==identities.lastIndexOf(rowKey))continue
    if(hidden(r)||r.readOnly||r.isReadOnly)continue
    const values=cols.map(({id})=>{
      const value=r.cells[id]
      return value==null||value===''?'':plain(value)?value:undefined
    })
    if(values[0]&&values[0].length<=120)projectRow(fields,name,cols,values,values[0],r.recordId)
  }
  return {fields}
}

function cell(v:unknown,identifier=false):string|undefined{
  if(!object(v)||hidden(v)||v.dataValidation||v.formula||v.hyperlink||v.richText||v.readOnly||
    v.isProtected||v.merged||v.isMerged||!Object.hasOwn(v,'value'))return
  if(v.value===null||v.value==='')return ''
  const s=identifier&&typeof v.value==='number'?String(v.value):v.value
  return plain(s)?s:undefined
}
function hasEntries(v:unknown){
  return v!=null&&!(Array.isArray(v)&&!v.length)&&!(object(v)&&Object.keys(v).length===0)
}

export async function grid(query:Query,node:string,tab:string,name:string):Promise<Page>{
  const dest=['--node='+node,'--sheet-id='+tab]
  const info=await query(['sheet','info',...dest,'--include','hidden_rows,hidden_cols'])
  bound(info,node,tab)
  if((info.id??info.sheetId)!==tab||(info.name??info.sheetName)!==name||
    !Array.isArray(info.mergedRanges)||!Array.isArray(info.hiddenRows)||!Array.isArray(info.hiddenCols??info.hiddenColumns)||
    hidden(info)||info.isProtected||info.protected||hasEntries(info.mergedRanges)||hasEntries(info.hiddenRows)||
    hasEntries(info.hiddenColumns)||hasEntries(info.hiddenCols)||!object(info.nonEmptyRange))throw readFailure()
  // Require the entire small rectangle so row labels are unique across the sheet.
  const range=info.nonEmptyRange.range
  const match=typeof range==='string'&&/^A1:([B-Z])([1-9]\d{0,2})$/u.exec(range)
  if(!match||Number(match[2])>101)return {fields:[]}
  const width=match[1].charCodeAt(0)-64,height=Number(match[2])
  const part=await query(['sheet','range','read',...dest,'--range',String(range),'--value-render-option','formula'])
  bound(part,node,tab)
  const rows=part.cells
  if(part.hasMore!==false||hasEntries(part.truncationReasons)||part.returnedRange!==range||
    !Array.isArray(part.rowIndices)||part.rowIndices.length!==height||!part.rowIndices.every((v,i)=>v===i+1)||
    !Array.isArray(part.colIndices)||part.colIndices.length!==width||!part.colIndices.every((v,i)=>v===String.fromCharCode(65+i))||
    !Array.isArray(rows)||rows.length!==height||!rows.every(r=>Array.isArray(r)&&r.length===width))throw readFailure()
  const cols:Column[]=[]
  rows[0].forEach((c:unknown,i:number)=>{
    const label=cell(c)
    if(label&&label.length<=70)cols.push({label,id:String.fromCharCode(65+i)})
  })
  if(cols.length<2||cols[0].id!=='A'||!unique(cols.map(c=>c.label)))return {fields:[]}
  const names=rows.slice(1).map(r=>cell(r[0],true))
  const fields:Field[]=[]
  for(const [i,label] of names.entries()){
    if(!label||label.length>120||names.indexOf(label)!==names.lastIndexOf(label))continue
    const values=cols.map(c=>cell(rows[i+1][c.id.charCodeAt(0)-65],c.id==='A'))
    projectRow(fields,name,cols,values,label,undefined,i+2)
  }
  return {fields}
}
