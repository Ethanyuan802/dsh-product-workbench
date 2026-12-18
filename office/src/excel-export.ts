/** OOXML features absent from xlsx-populate. Only process generated blank
 * workbooks, never parse user-provided archives through this serializer. */
import { createRequire } from 'node:module'
import { outputWorkbook } from './xlsx-output.ts'
import type { Sheet, Workbook } from 'xlsx-populate'
const JSZip = createRequire(import.meta.resolve('xlsx-populate'))('jszip')
type Cache = string | number
const caches = new WeakMap<Sheet, Map<string, Cache>>()
export function formula(sheet:Sheet, address:string, expression:string, initial:Cache) {
  if(typeof initial==='number' && !Number.isFinite(initial))throw new Error(`无法计算 ${address} 的初始结果`)
  sheet.cell(address).formula(expression)
  if(!caches.has(sheet))caches.set(sheet,new Map())
  caches.get(sheet)!.set(address,initial)
}
export function validation(error:string, defaults:Record<string,unknown>) {
  return {type:'custom',operator:'between',allowBlank:true,showErrorMessage:true,
    errorTitle:'请检查输入',error,showInputMessage:false,prompt:'',promptTitle:'',...defaults}
}
export function listRule(items:string[],allowBlank=true) {
  return validation('可选值为'+items.join('、'),{type:'list',formula1:'"'+items.join(',')+'"',allowBlank})
}
export function letters(column:number) {
  let name=''
  for(let i=column;i>0;i=Math.floor((i-1)/26))name=String.fromCharCode(65+(i-1)%26)+name
  return name
}
function escapeXml(input:Cache) {
  return String(input).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
}
const main='http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const relationship='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const relStart='<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
const rel=(type:string,path:string)=>relStart+'<Relationship Id="rId1" Type="'+relationship+'/'+type+'" Target="'+path+'"/></Relationships>'
function attachChart(zip:any, points:(number|string)[][], names:string[]) {
  const drawingNS='http://schemas.openxmlformats.org/drawingml/2006'
  // Leave the left three columns for day-level corrections and the chart at right.
  const marker=(tag:string,col:number,row:number)=>`<xdr:${tag}><xdr:col>${col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:${tag}>`
  zip.file('xl/worksheets/_rels/sheet3.xml.rels',rel('drawing','../drawings/drawing1.xml'))
  zip.file('xl/drawings/_rels/drawing1.xml.rels',rel('chart','../charts/chart1.xml'))
  zip.file('xl/drawings/drawing1.xml',`<xdr:wsDr xmlns:xdr="${drawingNS}/spreadsheetDrawing" xmlns:a="${drawingNS}/main"><xdr:twoCellAnchor>${marker('from',3,17)}${marker('to',12,38)}<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="2" name="逐日点数"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="${drawingNS}/chart"><c:chart xmlns:c="${drawingNS}/chart" xmlns:r="${relationship}" r:id="rId1"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>`)
  const ref=(col:string,values:Cache[])=>`<c:numRef><c:f>'使用方式'!$${col}$18:$${col}$47</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="30"/>${values.map((v,i)=>typeof v==='number'?`<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`:'').join('')}</c:numCache></c:numRef>`
  const days=ref('A',Array.from({length:30},(_,i)=>i+1))
  const series=points.map((values,i)=>`<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx><c:strRef><c:f>'使用方式'!$A$${5+i}</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${escapeXml(names[i])}</c:v></c:pt></c:strCache></c:strRef></c:tx><c:spPr><a:solidFill><a:srgbClr val="${i?'D78022':'295D8B'}"/></a:solidFill></c:spPr><c:cat>${days}</c:cat><c:val>${ref(i?'C':'B',values)}</c:val></c:ser>`).join('')
  const axis=(category:boolean)=>`<c:axId val="${category?1:2}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${category?'b':'l'}"/>${category?'':'<c:majorGridlines/>'}<c:tickLblPos val="nextTo"/><c:crossAx val="${category?2:1}"/><c:crosses val="autoZero"/>`
  zip.file('xl/charts/chart1.xml',`<c:chartSpace xmlns:c="${drawingNS}/chart" xmlns:a="${drawingNS}/main"><c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="zh-CN" sz="1400"/><a:t>逐日点数（第 1 至 30 天）</a:t></a:r></a:p></c:rich></c:tx></c:title><c:plotArea><c:layout/><c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>${series}<c:gapWidth val="55"/><c:axId val="1"/><c:axId val="2"/></c:barChart><c:catAx>${axis(true)}<c:auto val="1"/><c:lblAlgn val="ctr"/><c:tickLblSkip val="1"/></c:catAx><c:valAx>${axis(false)}<c:crossBetween val="between"/></c:valAx></c:plotArea><c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>`)
}
export type TableLayout={headers:string[],last:number,computed:Record<number,string>}
function attachRelease(zip:any, table:TableLayout, sheetIndex:number) {
  const end=letters(table.headers.length)
  const columns=table.headers.map((header,i)=>{
    const expression=table.computed[i+1]
    return `<tableColumn id="${i+1}" name="${escapeXml(header)}">${expression?'<calculatedColumnFormula>'+escapeXml(expression)+'</calculatedColumnFormula>':''}</tableColumn>`
  })
  zip.file(`xl/worksheets/_rels/sheet${sheetIndex+1}.xml.rels`,rel('table','../tables/table1.xml'))
  zip.file('xl/tables/table1.xml',`<table xmlns="${main}" id="1" name="ReleasePlan" displayName="ReleasePlan" ref="A4:${end}${table.last+1}" totalsRowCount="1" totalsRowShown="1"><autoFilter ref="A4:${end}${table.last}"/><tableColumns count="${columns.length}">${columns.join('')}</tableColumns><tableStyleInfo name="TableStyleMedium2" showFirstColumn="0" showLastColumn="0" showRowStripes="1" showColumnStripes="0"/></table>`)
}
export async function finish(workbook:Workbook, options:{table?:TableLayout;tableSheet?:number;overview?:boolean;chart?:{points:Cache[][],names:string[]};headerRows?:number[];fit?:boolean[]}={}):Promise<Buffer> {
  const zip=await JSZip.loadAsync(await outputWorkbook(workbook))
  const read=(p:string):Promise<string>=>zip.file(p).async('string')
  const manifest=await read('[Content_Types].xml')
  let overrides=''
  for (const [i] of workbook.sheets().entries()) {
    const path='/xl/worksheets/sheet'+(i+1)+'.xml'
    if(!manifest.includes('PartName="'+path+'"'))
      overrides+='<Override PartName="'+path+'" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
  }
  const tableSheet=options.tableSheet??0
  if(options.table){
    attachRelease(zip,options.table,tableSheet)
    overrides+='<Override PartName="/xl/tables/table1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml"/>'
  }
  if(options.chart){
    attachChart(zip,options.chart.points,options.chart.names)
    overrides+='<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/><Override PartName="/xl/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>'
  }
  zip.file('[Content_Types].xml',manifest.replace('</Types>',overrides+'</Types>'))
  const titles:string[]=[]
  for (const [i,sheet] of workbook.sheets().entries()){
    const path=`xl/worksheets/sheet${i+1}.xml`
    const header=options.headerRows?.[i]??(i===0?4:1)
    if(header)titles.push(`<definedName name="_xlnm.Print_Titles" localSheetId="${i}">'${escapeXml(sheet.name())}'!$1:$${header}</definedName>`)
    const cached=caches.get(sheet)
    let xml=await read(path)
    if(cached){
      let count=0
      xml=xml.replace(/<c ([^>]*\br="([A-Z]+\d+)"[^>]*)><f>([^<]*)<\/f><\/c>/gu,(cell,attrs,address,expression)=>{
        if(!cached.has(address))return cell
        count++
        const value=cached.get(address)!
        return `<c ${attrs}${typeof value==='string'?' t="str"':''}><f>${expression}</f><v>${escapeXml(value)}</v></c>`
      })
      if(count!==cached.size)throw new Error('公式缓存与导出单元格数量不一致。')
    }
    if(!xml.includes('<sheetPr')) xml=xml.replace('<sheetViews>', '<sheetPr/><sheetViews>')
    if(!xml.includes('<pageMargins ')) xml=xml.replace('</worksheet>','<pageMargins /></worksheet>')
    const fit=options.fit?.[i]??false
    // Reserve the bottom of the daily chart sheet for the total row in WPS print.
    const bottom=options.chart&&i===2?'0.55':'0.4'
    const overview=options.overview&&i===0
    const paper=overview?'9':options.table&&i===tableSheet?'66':'8'
    if(overview){
      xml=xml.replace(/<printOptions[^/]*\/>/u,'').replace('<pageMargins ','<printOptions horizontalCentered="1" verticalCentered="1"/><pageMargins ')
    }
    xml=xml.replace('<sheetPr/>','<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>')
      .replace(/<sheetView /gu,'<sheetView showGridLines="0" ')
      .replace(/<dataValidation /gu,'<dataValidation errorStyle="stop" ')
      .replace(/<pageMargins [^>]*\/>/u,`<pageMargins left="0.28" right="0.28" top="0.4" bottom="${bottom}" header="0.16" footer="0.16"/><pageSetup paperSize="${paper}" orientation="landscape" fitToWidth="1" fitToHeight="${fit?1:0}"/>`)
    if(options.chart&&i===2)xml=xml.replace('</worksheet>','<drawing r:id="rId1"/></worksheet>')
    if(options.table&&i===tableSheet)xml=xml.replace('</worksheet>','<tableParts count="1"><tablePart r:id="rId1"/></tableParts></worksheet>')
    zip.file(path,xml)
  }
  let xml=(await read('xl/workbook.xml')).replace(/<calcPr [^>]*\/>/u,'<calcPr calcId="152511" calcMode="auto" fullCalcOnLoad="1" forceFullCalc="1"/>')
  xml=xml.includes('</definedNames>')?xml.replace('</definedNames>',titles.join('')+'</definedNames>'):xml.replace('</sheets>','</sheets><definedNames>'+titles.join('')+'</definedNames>')
  zip.file('xl/workbook.xml',xml)
  return zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'})
}
