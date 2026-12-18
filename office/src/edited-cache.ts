/** Restore the supported formula values discarded by xlsx-populate after an edit.
 * Keep formulas, sheet styling, tables and chart formatting intact. No formula
 * code is executed, and a missing result is never silently converted to zero.
 */
import { createRequire } from 'node:module'
import type { Workbook } from 'xlsx-populate'
import { templateEvaluator } from './template-evaluator.ts'

const JSZip = createRequire(import.meta.resolve('xlsx-populate'))('jszip')
type Eval = ReturnType<typeof templateEvaluator>
type Archive = {file:(name:string,data?:string)=>any; files:Record<string,unknown>;generateAsync:(options:object)=>Promise<Buffer>}
const xml = (v:unknown)=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const getXml = async (zip:Archive, path:string):Promise<string> => (await zip.file(path)?.async('string'))??''

/** Structured references in our version plan have a single fixed header and total. */
async function releaseRange(zip:Archive, index:number) {
  const rels=await getXml(zip,'xl/worksheets/_rels/sheet'+index+'.xml.rels')
  const tableNames=Array.from(rels.matchAll(/<Relationship\s[^>]*\bTarget="\.\.\/tables\/(table\d+\.xml)"[^>]*>/gu))
  if(tableNames.length!==1)return
  const t=await getXml(zip,'xl/tables/'+tableNames[0][1])
  const attrs=t.match(/<table\s[^>]+>/u)?.[0]??''
  if(!/\bdisplayName="ReleasePlan"/u.test(attrs)||!/\btotalsRowCount="1"/u.test(attrs))return
  const end=Number(attrs.match(/\bref="A4:S(\d+)"/u)?.[1])
  if(!Number.isInteger(end)||end<6||end>10005)return
  const columns=new Map<string,string>()
  for(const [,label] of t.matchAll(/<tableColumn\s[^>]*\bname="([^"]+)"[^>]*>/gu)){
    if(columns.has(label)||columns.size>=19)return
    columns.set(label,String.fromCharCode(65+columns.size))
  }
  if(columns.size!==19||columns.get('任务编号')!=='A'||columns.get('证据核查')!=='P')return
  return {first:5,last:end-1,columns}
}

function cachedCell(attrs:string, formula:string, value:string|boolean|number) {
  const type=typeof value==='string'?' t="str"':typeof value==='boolean'?' t="b"':''
  const v=typeof value==='boolean'?Number(value):value
  return '<c '+attrs.replace(/\s+t="[^"]*"/gu,'')+type+'>'+formula+'<v>'+xml(v)+'</v></c>'
}

/** Refresh only the 30-day comparison chart's bounded, internal references.
 * A blank value is a gap. Keep a reference without its cache if it is unknown. */
function pointCache(source:string, evaluate:Eval, state:{points:number, unknown:number}):string {
  return source.replace(/<c:(num|str)Ref><c:f>('使用方式'!\$([ABC])\$(\d+)(?::\$\3\$(\d+))?)<\/c:f>(?:<c:\1Cache>[\s\S]*?<\/c:\1Cache>)?<\/c:\1Ref>/gu,
    (whole,kind:string,ref:string,col:string,start:string,end:string|undefined)=>{
      const first=Number(start),last=Number(end??start)
      if(kind==='num'?first!==18||last!==47:col!=='A'||first!==last||![5,6].includes(first))return whole
      const head='<c:'+kind+'Ref><c:f>'+ref+'</c:f>',tail='</c:'+kind+'Ref>'
      const items:string[]=[]
      for(let i=first;i<=last;i++){
        const v=evaluate(col+i)
        if(v===undefined || (kind==='num'&&v!==null&&v!==''&&(typeof v!=='number'||!Number.isFinite(v)))) {
          state.unknown++
          return head+tail
        }
        if(v!==null && v!=='')items.push('<c:pt idx="'+(i-first)+'"><c:v>'+xml(v)+'</c:v></c:pt>')
      }
      state.points++
      return head+'<c:'+kind+'Cache>'+(kind==='num'?'<c:formatCode>General</c:formatCode>':'')+
        '<c:ptCount val="'+(last-first+1)+'"/>'+items.join('')+'</c:'+kind+'Cache>'+tail
    })
}

export async function refreshEditedCaches(workbook:Workbook, bytes:Buffer, summary:string[]):Promise<Buffer> {
  const zip:Archive=await JSZip.loadAsync(bytes)
  const state={cells:0,points:0,unknown:0}
  let usage:Eval|undefined
  const meta=await getXml(zip,'xl/workbook.xml')
  const is1904=/<workbookPr\s[^>]*\bdate1904="(?:1|true)"/u.test(meta)
  for(const [idx,sheet] of workbook.sheets().entries()){
    const path='xl/worksheets/sheet'+(idx+1)+'.xml'
    const source=await getXml(zip,path)
    if(!source.includes('<f>')&&sheet.name()!=='使用方式')continue
    const table=source.includes('ReleasePlan[')?await releaseRange(zip,idx+1):undefined
    const evaluate=templateEvaluator(sheet,table)
    if(sheet.name()==='使用方式')usage=evaluate
    const result=source.replace(/<c ([^<>]*\br="([A-Z]{1,3}\d+)"[^<>]*)>(<f>[^<]*<\/f>)(?:<v>[^<]*<\/v>)?<\/c>/gu,
      (cell,attrs:string,address:string,formula:string)=>{
        const value=is1904?undefined:evaluate(address)
        if(value==null || (typeof value==='number'&&!Number.isFinite(value))){
          state.unknown++
          return cell.replace(/<v>[^<]*<\/v>/u,'')
        }
        state.cells++
        return cachedCell(attrs,formula,value)
      })
    if(result!==source)zip.file(path,result)
  }
  if(usage)for(const path of Object.keys(zip.files)){
    if(!/^xl\/charts\/chart\d+\.xml$/u.test(path))continue
    const chart=await getXml(zip,path)
    const result=pointCache(chart,usage,state)
    if(result!==chart)zip.file(path,result)
  }
  if(!state.cells&&!state.points&&!state.unknown)return bytes
  if(state.cells||state.points)summary.push('已刷新 '+state.cells+' 个公式结果及 '+state.points+' 组图表引用。')
  if(state.unknown)summary.push('另有 '+state.unknown+' 项公式或图表引用未能复算，请在 Excel 或 WPS 重算后核对。')
  return zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'})
}
