import { address, column, type readForm } from './fill-sheet.ts'
import { isRestrictedColumn } from './fill-export.ts'
import { isFillPlaceholder } from './fill-placeholders.ts'

type Form = Awaited<ReturnType<typeof readForm>>
type Field = { key: string, label: string }
type Row = { id: number, cells: Record<string, string> }
export type TaskTable = {
  columns: Field[], rows: Row[], headerRow: number, truncated: boolean, protectedSheet: boolean,
  scope: 'all'|'matched'|'unresolved', reason: string, selectedRows: number[], selectedColumns: string[]
}
const maxColumns=40, maxRows=500, maxChars=250000, maxCell=512
const clean=(s:string)=>s.normalize('NFKC').replace(/[\s\p{Cf}*]/gu,'').toUpperCase()
const heading=/(?:序号|编号|部门|分组|名称|计划|进度|进展|原因|功能|问题|内容|风险|事项|状态|说明|目标|指标|依据|标准|任务|项目|产品|模块|类别|类型|完成情况|日期|时间|备注|描述|需求|里程碑|交付物|成果|建议|措施|负责人|责任人|单位|权重|评分|考核项|项目名|工作项|版本|阶段|优先级|本周|下周|NAME|TYPE|DATE|STATUS|WEEK|PRODUCT|PROJECT|PROGRESS|ITEM|TASK|PLAN|DESCRIPTION|REMARKS?|ID)$/u
const identity=/(?:项目|课题|产品|模块|事项|任务|业务|部门|单位|功能|分组|分类|类别|团队|考核项|指标|需求|工作项|场景|名称|WORKSTREAM|CATEGORY|NAME|GROUP|PROJECT|MODULE|PRODUCT|DEPARTMENT|TASK|FEATURE|ITEM)(?:名称|名|分类|类别|组|线)?$/u
const sensitive=/(?:签名|签字|盖章|电话|手机|联系方式|邮箱|电子邮件|身份证|证件|口令|密码|密钥|令牌|账号|帐号|账户|银行卡|银行|薪资|工资|薪酬|奖金|绩效得分|个人评分|工号|姓名|人员名单|负责人|责任人|联系人|牵头人|填报人|填表人|申请人|编制人|审核人|人员编号|经费|营收|税金|年薪|职级|年龄|性别|家庭住址|PHONE|MOBILE|EMAIL|E-MAIL|EMPLOYEE|PERSONNEL|SALARY|PASSWORD|SECRET|TOKEN|APIKEY|ACCOUNT|SIGNATURE|CONTACT|OWNER|ASSIGNEE)/u
const privateValue=/(?:[@￥¥$€£]|人民币|(?:万|亿|美|欧)元|\d元|\d{9,}|1[3-9](?:-?\d){9}|0\d{2,3}\)?-?\d{7,8}|https?:\/\/|^=)/iu
const excluded=/^(?:示例|样例|填表示例|填写示例|合计|总计|小计|汇总行|签字|签名|盖章|EXAMPLE\b|SAMPLE\b|TOTAL\b|SUBTOTAL\b)/u
const restricted=(s:string)=>isRestrictedColumn(s)||sensitive.test(clean(s))
const label=(s:string)=>clean(s).replace(/\((?:必填项?|选填|请填写|REQUIRED)\)$/u,'')
const known=(s:string)=>s.length<=48 && heading.test(label(s))
const visible=(form:Form,key:string)=>!form.formulas.has(key) && !form.locked.has(key) ? form.cells.get(key)?.trim() || '' : ''
type RawRow=Map<string,string>

// A single title or a long instruction line is not a field header. Prefer
// common field names; otherwise retain the first row as data with column letters.
function headerOf(form:Form, data:Map<number,RawRow>, ids:number[]) {
  // Vertical forms use alternating labels and values, not a header row.
  const records=ids.slice(0,16).map(id=>[...data.get(id)!.values()]).filter(row=>row.length>1)
  if(records[0]?.length===2 && !records[0].every(known) && !records.some(row=>row.length>=3) &&
    records.filter(([a,b])=>(known(a)||restricted(a)) && !known(b)).length>=2)return 0
  let header=0, score=0
  for(const id of ids.slice(0,40)){
    const values=[...data.get(id)!.values()]
    // A private field followed by a free text value on a form is not a
    // column name. Promoting that row would disclose the value in the legend.
    if(values.some((v,i)=>restricted(v) && values[i+1] && !known(values[i+1]) && !restricted(values[i+1])))continue
    // A metadata strip (“填报人 / 姓名 / 日期 / 日期值”) may precede the actual header.
    if(values.length>=2 && values.some(v=>/^(?:申报人|填报人|填表人|填报日期|填报单位|填报时间|编制人|编制日期|制表人)[:：]?$/u.test(clean(v))) &&
      values.some(v=>!known(v)&&!restricted(v)))continue
    const names=values.filter(v=>known(v) || (v.length<=16 && restricted(v))).length
    if(!names || names*2<values.length || (values.length===1 && form.merged.has([...data.get(id)!.keys()][0]+id)))continue
    const weight=names*4+Math.min(values.length,10)
    if(weight>score){header=id;score=weight}
    if(names>=2)break
  }
  if(!header)return 0
  // Multi-line headers may combine vertical labels with grouped subcolumns.
  for(let i=0;i<3;i++){
    const lower=data.get(header+1)
    if(!lower || ![...lower.values()].every(known))break
    const below=[...lower.keys()].filter(key=>form.merged.has(key+header))
    if(!below.length || !below.some(key=>form.merged.get(key+header)!==key+header))break
    header++
  }
  return header
}

function headerPath(form:Form,key:string,id:number,data:Map<number,RawRow>) {
  const parts:string[]=[]
  for(let r=id;r>0 && r>id-4;r--){
    const slot=key+r
    const anchor=form.merged.get(slot) || slot
    const pos=address(anchor)
    if(form.hiddenRows.has(pos.row)||form.hiddenColumns.has(column(pos.col)))break
    if(r!==id && (!form.merged.has(slot) || (pos.col===1 && data.get(pos.row)?.size===1)))break
    const value=visible(form,anchor)
    if(!value || value.length>128)break
    if(value!==parts[0])parts.unshift(value)
  }
  return parts
}

const unspecified='没有唯一匹配的范围。请说明项目、列名或原表行号。'
const outside='指定范围包含未显示、受限或不存在的行列。请核对工作表和原表坐标。'
type Intent = { bounds?: [number,number], keys?:string[], error?:string }
function coordinates(text:string):Intent {
  if(/(?:不填|勿填|不含第|别填|排除|跳过|除外|不要填|除了|或是|或者)/u.test(text))return {error:unspecified}
  const points=[...text.matchAll(/(?<![A-Z0-9])([A-Z]{1,3})([1-9]\d{0,6})(?![A-Z0-9])/gu)]
  const rect=/(?<![A-Z0-9])([A-Z]{1,3})([1-9]\d{0,6})[:~至到—–-]([A-Z]{1,3})([1-9]\d{0,6})(?![A-Z0-9])/u.exec(text)
  const row=[...text.matchAll(/(?<!\d)第?([1-9]\d{0,6})(?:行?[-:~至到—–]第?([1-9]\d{0,6}))?行/gu)]
  const col=[...text.matchAll(/(?<![A-Z0-9])([A-Z]{1,3})(?:列?([:~至到—–和及与、,-])([A-Z]{1,3}))?(?:两|2)?列/gu)]
  const span=(a:string,b:string)=>{
    const first=address(a+'1').col,last=address(b+'1').col
    return last<first||last-first>=maxColumns ? [] : Array.from({length:last-first+1},(_,i)=>column(i+first))
  }
  try{
    if(rect) {
      if(points.length!==2||row.length||col.length)return {error:unspecified}
      return {bounds:[+rect[2],+rect[4]], keys:span(rect[1],rect[3])}
    }
    if(row.length>1 || col.length>1 || /\d[、,和与及](?:第)?\d+行|[A-Z][、,和与及][A-Z][、,和与及][A-Z]+列/u.test(text))return {error:unspecified}
    const intent:Intent={}
    if(row.length)intent.bounds=[+row[0][1],+(row[0][2]||row[0][1])]
    if(col.length){
      const [,a,sep,b]=col[0]
      intent.keys=!b?[a]:/[、,和及与]/u.test(sep)?[a,b]:span(a,b)
    }
    if(!row.length && !col.length && points.length &&
       (points[0][0]===text || /(?:填(?:写|报)?|补齐|更新|单元格|范围|修改|写入|从)[A-Z]{1,3}\d/u.test(text))) {
      if(points.length>1||/\d[:~至到—–-][A-Z\d]/u.test(text))return {error:unspecified}
      return {bounds:[+points[0][2],+points[0][2]],keys:[points[0][1]]}
    }
    return intent
  }catch{return {error:outside}}
}

/** Read-only projection for irregular spreadsheets. This is never an edit
 * grant. The fixed-column service-list workflow still validates its own grid. */
export function buildTaskTable(form:Form,instruction=''):TaskTable {
  const data=new Map<number,RawRow>()
  const existing=new Set<string>()
  const blocked=new Set<string>(), excludedRows=new Set<number>()
  for(const [key,raw] of form.cells){
    const {row,col}=address(key), letter=column(col)
    if(form.hiddenRows.has(row)||form.hiddenColumns.has(letter)||form.locked.has(key)||form.formulas.has(key))continue
    const v=raw.trim()
    if(!v)continue
    let contents=data.get(row)
    if(!contents)data.set(row,contents=new Map())
    contents.set(letter,v)
    existing.add(letter)
    if(excluded.test(clean(v)))excludedRows.add(row)
  }
  const ids=[...data.keys()].sort((a,b)=>a-b)
  const headerRow=headerOf(form,data,ids)
  for(const id of ids){
    const cells=data.get(id)!
    const first=cells.keys().next().value
    const dataHeader=[...cells.values()].filter(known).length>=2
    if(!headerRow && first && restricted(cells.get(first)!)){
      excludedRows.add(id)
      continue
    }
    for(const [key,v] of cells){
      if(blocked.has(key)||!restricted(v))continue
      // Exclude a complete sensitive column, including repeated headers.
      // A key/value form can also contain the actual value in the next cell.
      if(id===headerRow || (!headerRow && v.length<=20 && !/[，。；：:]/u.test(v)) ||
         (id>headerRow && (v.length<=10 && !/[，。；：:]/u.test(v)) && dataHeader))blocked.add(key)
      if(id>headerRow && (!headerRow || /^(?:联系电话|联系方式|负责人|姓名|工号|手机号码?|身份证号?|费用|预算|金额|单价|价格)[:：]?$/u.test(clean(v))))excludedRows.add(id)
    }
  }
  const fields:Field[]=[]
  for(let i=1;i<=form.maxCol;i++){
    const key=column(i)
    if(!existing.has(key) || blocked.has(key) || form.hiddenColumns.has(key))continue
    const labels=headerPath(form,key,headerRow,data)
    if(labels.some(s=>restricted(s)||privateValue.test(clean(s))))continue
    fields.push({key,label:labels.join(' / ').slice(0,128)||key})
  }
  const text=clean(instruction.slice(0,4000)).replace(/\$/gu,'')
    .replace(/(?:不要填|不填|勿填|跳过|排除)(?:写)?(?:工时|人天|金额|单价|价格|报价|费用|预算|税率|其他行|其他列)/gu,'')
  const intent=coordinates(text.replace(/(?<![A-Z0-9])([A-Z]{1,3}):([A-Z]{1,3})(?![A-Z0-9列])/gu,'$1至$2列'))
  const namedSheet=text.match(/([^!,;。]+)!(?=[A-Z]{1,3}(?:\d|:))/u)
  if(namedSheet){
    const specifiedSheet=namedSheet[1].replace(/^(?:请)?(?:只|仅)?(?:填报|填写|填|更新|修改|补齐)?/u,'').replaceAll("'",'')
    if(!form.sheetName || specifiedSheet!==clean(form.sheetName))intent.error='指定的工作表与当前预览不一致。请先切换工作表。'
  }
  const pair=intent.keys?.[0]
  if(pair && pair.length===2 && intent.keys?.length===1 && (!intent.bounds||text.includes(pair+'列')||text.includes(pair+'两列')) && !fields.some(f=>f.key===pair) &&
    pair.charCodeAt(1)===pair.charCodeAt(0)+1 && address(pair+'1').col>form.maxCol)intent.keys=[...pair]
  const rows:Row[]=[]
  const table:TaskTable={
    columns:fields.slice(0,maxColumns),rows,headerRow,truncated:fields.length>maxColumns,protectedSheet:form.protectedSheet,
    scope:'all',reason:'',selectedRows:[],selectedColumns:[]
  }
  const names=fields.filter(f=>identity.test(label(f.label)))
  if(!names.length && fields.length && !headerRow)names.push(fields[0])
  const targetNames=(f:Field)=>f.label.split(' / ').map(label).filter(s=>s.length>=2 && text.includes(s))
  // “协作台模块的二级功能” uses 模块 as a qualifier, not an editable
  // column. Explicit column letters retain their original, stricter checks.
  const targetFields=fields.filter(f=>targetNames(f).length &&
    !/^(?:业务模块|模块|产品|项目|部门|团队)$/u.test(label(f.label)))
  const specified=new Set(intent.keys || [])
  let issue=intent.error||''
  if(!intent.keys?.length && !intent.error){
    // Disambiguate fields by matching the complete path, e.g. “全年目标”.
    const fullyNamed=targetFields.filter(f=>text.includes(label(f.label).replaceAll('/','')))
    const matched=fullyNamed.length?fullyNamed:targetFields
    const found=new Set<string>()
    for(const f of matched){
      const leaf=label(f.label.split(' / ').at(-1)!)
      if(found.has(leaf)){issue=unspecified;break}
      found.add(leaf)
      specified.add(f.key)
    }
  }
  if(intent.keys && (!intent.keys.length || intent.keys.some(k=>!fields.some(f=>k===f.key))))issue=outside
  if(specified.size && !issue) {
    const selected=fields.filter(f=>specified.has(f.key)||names.includes(f))
    if(selected.length>maxColumns)issue=outside
    else {
      table.columns=selected
      table.truncated=false
    }
  }
  function value(id:number,key:string){
    const slot=key+id
    const anchor=form.merged.get(slot)
    if(anchor && anchor!==slot){
      const pos=address(anchor)
      if(column(pos.col)!==key || form.hiddenRows.has(pos.row)||excludedRows.has(pos.row) || pos.row<=headerRow)return ''
      return data.get(pos.row)?.get(key)||''
    }
    return data.get(id)?.get(key)||''
  }
  const available=ids.filter(id=>id>headerRow && !excludedRows.has(id))
  if(headerRow && form.blankRows?.size){
    for(const id of form.blankRows)if(id>headerRow&&!form.hiddenRows.has(id))available.push(id)
    available.sort((a,b)=>a-b)
  }
  let candidates=available
  if(intent.bounds){
    const [start,end]=intent.bounds
    if(start<=headerRow||end<start||end>form.maxRow||end-start>=maxRows)issue=outside
    else {
      const selected=Array.from({length:end-start+1},(_,i)=>i+start)
      if(selected.some(i=>form.hiddenRows.has(i)||excludedRows.has(i)))issue=outside
      else candidates=selected
    }
  }
  const wanted=new Map<string,number[]>()
  const lookupFields=names.slice(0,maxColumns)
  if(text && !issue){
    for(const id of available){
      for(const field of lookupFields){
        const v=value(id,field.key)
        if(v.length<2 || v.length>96 || isFillPlaceholder(v))continue
        const name=clean(v)
        if(name.length<2 || privateValue.test(name) || /^\d+$/u.test(name)|| !text.includes(name))continue
        const same=wanted.get(name)
        if(same)same.push(id)
        else wanted.set(name,[id])
      }
    }
    const matches=[...wanted].sort(([a],[b])=>b.length-a.length)
    if(matches.length){
      const [longest,selected]=matches[0]
      if(matches.some(([name])=>!longest.includes(name)))issue=unspecified
      else if(intent.bounds){
        const subset=new Set(selected)
        if(candidates.some(id=>!subset.has(id)))issue=unspecified
      }else candidates=[...new Set(selected)]
    }else if(!intent.bounds && /(?:仅填|只填|只写|只做|仅写|只更新|仅更新|限于|仅处理|只处理|我负责|我的部分|指定行|按模块|第.+行)/u.test(text)
      && (!specified.size || /(?:项目|部门|产品|团队|模块|负责|的)/u.test(
        targetFields.reduce((s,f)=>s.replace(label(f.label),''),text))))issue=unspecified
  }
  if(text && !intent.bounds && !specified.size && !wanted.size && /(?:[A-Z]\d+[:~-]|第\d+|[A-Z]列)/u.test(text))issue=unspecified
  const scoped=!!(intent.bounds || specified.size || wanted.size)
  if(!issue && scoped && (candidates.length>maxRows||!candidates.length))issue=outside
  if(issue){
    table.columns=fields.slice(0,maxColumns)
    table.truncated=fields.length>maxColumns
    candidates=available
  }
  let chars=0
  const visibleRows=new Set<number>()
  for(const id of candidates){
    if(rows.length>=maxRows){table.truncated=true;break}
    const cells:Record<string,string>={}
    for(const {key} of table.columns){
      const slot=key+id
      const raw=value(id,key)
      if(form.formulas.has(slot)||privateValue.test(clean(raw))||restricted(raw)){
        if(specified.has(key))issue=outside
        continue
      }
      if(specified.has(key) && form.merged.has(slot))issue=outside
      if(!raw)continue
      if(raw.length>maxCell)table.truncated=true
      cells[key]=raw.slice(0,maxCell)
    }
    if(!Object.keys(cells).length&&!intent.bounds&&!form.blankRows?.has(id))continue
    chars+=JSON.stringify(cells).length
    if(chars>maxChars){table.truncated=true;break}
    visibleRows.add(id)
    rows.push({id,cells})
  }
  if(!rows.length || !table.columns.length)issue='此页未找到可预览的普通数据行。可以换工作表，或直接用文字补充要求。'
  if(scoped && !issue && candidates.some(id=>!visibleRows.has(id)))issue=outside
  if(issue){table.scope='unresolved';table.reason=issue}
  else if(scoped){
    table.scope='matched'
    table.selectedRows=rows.map(r=>r.id)
    table.selectedColumns=table.columns.filter(c=>specified.has(c.key)).map(c=>c.key)
  }
  return table
}

/** Bounded, already screened context for the general draft generator. */
export function taskTableText(table:TaskTable,maxLength=12000):string {
  const limit=Number.isFinite(maxLength)?Math.min(40000,Math.max(0,Math.floor(maxLength))):12000
  if(table.scope==='unresolved')return table.reason.slice(0,limit)
  const lines=[table.columns.map(c=>c.key+' '+c.label).join(' | ')]
  let length=lines[0].length
  let partial=table.truncated
  for(const {id,cells} of table.rows){
    const line='第 '+id+' 行  '+table.columns.map(f=>f.key+id+'='+(cells[f.key]||'').replace(/[\r\n\t]+/gu,' ')).join(' | ')
    if(length+line.length+20>limit){partial=true;break}
    lines.push(line)
    length+=line.length+1
  }
  if(partial)lines.push('仅展示部分可见内容。')
  return lines.join('\n').slice(0,limit)
}
