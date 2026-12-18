import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import X from 'xlsx-populate'
import { renderExcelWorkbookFromTemplate as render, listExcelTemplates } from '../src/excel-generate.ts'
import { applyXlsxOperations } from '../src/xlsx.ts'
const JSZip = createRequire(import.meta.resolve('xlsx-populate'))('jszip')
const output=process.env.EXCEL_TEST_DIR
async function save(name,buffer){
  if(output){await mkdir(output,{recursive:true});await writeFile(join(output,name+'.xlsx'),buffer)}
}
async function open(spec,name){
  const {buffer}=await render(spec)
  if(name)await save(name,buffer)
  const wb=await X.fromDataAsync(buffer)
  const zip=await JSZip.loadAsync(buffer)
  return {wb,sheet:wb.sheet(0),buffer,xml:p=>zip.file(p).async('string')}
}
const meta={productName:'合成试点',dataNote:'仅供代码回归'}
const rel=(rows)=>({templateId:'pm-release-plan-v1',fields:meta,period:'2026-12-01 至 2026-12-08',tables:{releaseRows:rows}})
const releaseRows=['本版交付','下版候选','后续验证'].map((planningCategory,i)=>({
  requirementId:'R'+(i+1),item:'任务'+(i+1),version:'V1',priority:'P0',owner:['产品岗','平台岗','计费岗'][i],
  startDate:'2026-12-0'+[1,3,7][i],endDate:'2026-12-0'+[2,4,8][i],planningCategory,approvalStatus:'已批准',status:i?null:'进行中',
  predecessorId:i?'R'+i:null,
}))
const external={competitorA:'甲',competitorB:'乙',scope:'测试范围',checkedDate:'2024-02-29',dataNote:'测试资料'}
const compare=(rows,fields=external,templateId='pm-operator-competitor-matrix-v2')=>({templateId,fields,tables:{comparisonRows:rows}})
const example={dimension:'功能',criterion:'同一用量',competitorAStatus:'支持',competitorBStatus:'不支持',evidenceA:'手册 A 第1页',evidenceB:'报告 B 第2页',conclusion:'甲方支持'}
const study=()=>({...compare([],external,'pm-comparison-study-v1'),title:'合成试点方案比较',tables:{
  comparisonRows:Array.from({length:17},(_,i)=>({dimension:'维度'+(i+1),criterion:'同一用量下的形态与流程',descriptionA:'常驻',descriptionB:'按任务创建',evidenceA:'示例第1页',evidenceB:'示例第2页',conclusion:'使用形式不同'})),
  usageRows:[{mode:'集中使用',instances:30,days:1,dailyPoints:1},{mode:'连续使用',instances:1,days:30,dailyPoints:1}],
  questionRows:Array.from({length:10},(_,i)=>({id:'Q'+(i+1),question:'问题'+(i+1),needed:'核验记录',scope:'全部',impact:'未实测前不做结论',status:i<7?'待确认':i<9?'无数据':'假设待确认'})),
  summaryRows:[{topic:'形态差异',finding:'按任务与常驻',nextStep:'验证资源与留存假设'}]
}})
test('D20 D22–28 P15 release table, native controls, initial caches and edits', async()=>{
  const {sheet,buffer,xml}=await open(rel(releaseRows),'release')
  assert.equal(sheet.cell('H8').value(),'申报完成 0 条')
  assert.equal(sheet.cell('I8').value(),'待补估算')
  assert.equal(sheet.cell('D2').value(),'2026-12-01 至 2026-12-08')
  assert.deepEqual([5,6,7].map(n=>sheet.cell('S'+n).value()),['已承诺','未承诺','未承诺'])
  assert.equal(sheet.cell('H6').value(),'不适用')
  assert.match(sheet.cell('R6').formula(),/INDEX\(ReleasePlan/)
  assert.match(sheet.cell('H2').formula(),/SUBTOTAL\(103/)
  assert.match(sheet.cell('J2').formula(),/SUBTOTAL\(109/)
  const raw=await xml('xl/worksheets/sheet1.xml')
  assert.match(raw,/topLeftCell="B5"/);assert.doesNotMatch(raw,/undefined/)
  for(const address of ['F5','G5','I5','H6','E7'])assert.match(raw,new RegExp('sqref="'+address+'"'))
  assert.match(await xml('xl/tables/table1.xml'),/ref="A4:S8"/)
  const {sheet:blank}=await open(rel([{...releaseRows[0],startDate:'',endDate:null,estimatedDays:''},{...releaseRows[1],estimatedDays:0}]),'blank')
  for(const cell of ['F5','G5','I5'])assert.equal(blank.cell(cell).value(),undefined)
  assert.equal(blank.cell('I6').value(),0)
  const next=await open(rel([...releaseRows,{...releaseRows[2],requirementId:'R4',endDate:'2026-12-10'}]),'extended')
  assert.equal(next.sheet.cell('A9').value(),'全表 4 条')
  assert.match(next.sheet.cell('D2').value(),/12-10/)
  await save('release-edit',(await applyXlsxOperations(buffer,[{type:'xlsx.setCells',sheet:'版本规划',cells:{G5:X.dateToNumber(new Date(2026,11,4)),I7:-1,G7:X.dateToNumber(new Date(2026,11,6))}}])).buffer)
})
test('M12 M17 M25 retained claims, split evidence, extra keys, explicit blank',async()=>{
  const row={id:'A',requirement:'测试',scenario:'任务',priority:'P0',acceptanceCriteria:'可导出',result:'通过',evidence:'记录1',verificationRecord:'复核单2'}
  const req=rows=>({templateId:'pm-requirements-v1',fields:meta,tables:{requirementRows:rows}})
  const {sheet}=await open(req([row,{...row,id:'B',evidence:null}]),'requirements')
  assert.deepEqual(sheet.range('G7:J7').value()[0],['申报通过 2 条','待补证 1 条','待核验 0 条','已填记录 1 条'])
  const plan=await open(rel(releaseRows.slice(0,2).map((r,i)=>({...r,status:'已完成',evidence:i?'待确认':'记录1'}))))
  assert.equal(plan.sheet.cell('H7').value(),'申报完成 2 条')
  assert.deepEqual(plan.sheet.range('K7:M7').value()[0],['待补证 1 条','待核验 1 条','已填记录 0 条'])
  const extra=req([{...row,审批人:'示例'}]);extra.tables.里程碑=[]
  await assert.rejects(render(extra),e=>e.message.includes('里程碑')&&e.message.includes('审批人')&&e.message.includes('[0]'))
  await assert.rejects(render(req([])),/没有明细/)
  const blank=await render({...req([]),fields:{blankTemplate:true}})
  assert.match(blank.summary[0],/空白模板/)
})
test('M14 M15 M16 dates, numeric units, regional and aggregate denominators',async()=>{
  const task=(startDate,endDate)=>({templateId:'project-schedule-v1',tables:{taskRows:[{taskName:'任务',startDate,endDate}]}})
  for(const pair of [['2026-02-31','2026-03-01'],['2026-02-28','2026-02-27']])await assert.rejects(render(task(...pair)))
  assert.equal((await open(task('2024-02-29','2024-03-01'))).sheet.cell('C5').value(),X.dateToNumber(new Date(2024,1,29)))
  const sales=rows=>({templateId:'sales-daily-report-v1',tables:{salesRows:rows}})
  for(const row of [{amount:'1万元'},{customerCount:'两位'},{customerCount:0.5},{conversionRate:30},{conversionRate:-0.3}])await assert.rejects(render(sales([{region:'华东',...row}])))
  const {sheet}=await open(sales([{region:'东',dealCount:1,leadCount:1},{region:'西',dealCount:0,leadCount:99}]),'sales')
  assert.equal(sheet.cell('D8').value(),.5);assert.equal(sheet.cell('D9').value(),.01)
  assert.equal((await open(sales([{region:'北',conversionRate:0.3}]))).sheet.cell('D5').style('numberFormat'),'0.00%')
})
test('M13 P17 R01 R02 R03 R04 R05 R07 declarations, scope, time, owners',async()=>{
  const ordinary={...meta,competitorA:'甲'}
  const own={...example,ownStatus:'部分支持',ownEvidence:'本品第1页'}
  delete own.competitorBStatus;delete own.evidenceB
  for (const evidenceA of [null,'','暂无依据','待核实','未提供','  ']){
    for(const state of ['支持','部分支持','不支持']){
      await assert.rejects(render(compare([{...example,evidenceA,competitorAStatus:state}])),/evidenceA/)
      await assert.rejects(render(compare([{...own,evidenceA,competitorAStatus:state}],ordinary,'pm-competitor-matrix-v1')),/evidenceA/)
    }
  }
  const one=await open(compare([own],ordinary,'pm-competitor-matrix-v1'))
  assert.doesNotMatch(JSON.stringify(one.sheet.range('A3:K4').value()),/竞品 B|未填写/)
  const three=await open(compare([{...example,ownStatus:'支持',ownEvidence:'本品文档1'}],{...ordinary,competitorB:'乙'},'pm-competitor-matrix-v1'))
  assert.match(JSON.stringify(three.sheet.range('A3:K4').value()),/竞品 B/)
  const gap={dimension:'测试',criterion:'同口径',competitorAStatus:'待核实',competitorBStatus:'待核实'}
  await assert.rejects(render(compare([{...gap,conclusion:'甲明显领先，应直接采购'}])),/优劣/)
  const draft=await open(compare([{...gap,followUp:'待补充报告'}]))
  assert.equal(draft.sheet.cell('H5').value(),'待确认')
  assert.equal((await open(compare([{...gap,owner:null}]))).sheet.cell('H5').value(),'待确认')
  await assert.rejects(render(compare([{...gap,dimension:null}])),/dimension/)
  await assert.rejects(render(compare([example,{...example,competitorAStatus:'不支持',competitorBStatus:'支持'}])),/第 5、6 行/)
  await assert.rejects(render(compare([example],{...external,competitorB:' 甲 '})),/同名同范围/)
  const now=new Date();const today=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')
  await render(compare([example],{...external,checkedDate:today(now)}))
  now.setDate(now.getDate()+1)
  await assert.rejects(render(compare([example],{...external,checkedDate:today(now)})),/晚于今天/)
  await assert.rejects(render(compare([{...example,checkedDateB:today(now)}])),/晚于今天/)
  await render(compare([{...example,versionA:'1.0',versionB:'2.0'}],{...external,competitorB:'甲'}))
})
test('R06 R08 raw tariff terms, per-party dates and regional evidence',async()=>{
  const prices={dimension:'计价',criterion:'单实例',valueA:'按时',valueB:'包月',unitA:'元/时',unitB:'元/月',referenceIdA:'A01',referenceIdB:'B01',versionA:'v1',versionB:'v2',regionA:'北京',regionB:'北京',checkedDateA:'2024-01-01',checkedDateB:'2024-02-01',effectiveDateA:'2023-01-01'}
  await assert.rejects(render(compare([{...prices,conclusion:'甲更便宜'}])))
  const {wb}=await open(compare([prices,{...prices,regionA:'天津',regionB:'天津',checkedDateA:'2024-03-01'}]),'tariffs')
  const info=wb.sheet('资料与计价')
  assert.equal(info.cell('K2').value(),'按时');assert.equal(info.cell('K3').value(),'包月')
  assert.equal(info.cell('L3').value(),'元/月');assert.notEqual(info.cell('I2').value(),info.cell('I4').value())
})
test('D03 D04 D15 D16 D18 D19 Q04 Z39 Z40 native study, caches, list checks and chart',async()=>{
  const spec=study()
  assert.ok(listExcelTemplates().some(t=>t.id===spec.templateId&&t.additionalTables.length===4))
  const {wb,xml,buffer}=await open(spec,'study')
  assert.deepEqual(wb.sheets().map(s=>s.name()),['说明','对比矩阵','使用方式','待确认清单','结论摘要'])
  const s=wb.sheet(2),q=wb.sheet(3)
  assert.deepEqual(s.range('E5:E7').value(),[[30],[30],[undefined]])
  assert.deepEqual(s.range('B48:C48').value(),[[30,30]])
  assert.match(q.cell('A3').value(),/待确认 7 .*无数据 2 .*假设待确认 1/)
  assert.match(await xml('xl/worksheets/sheet4.xml'),/errorStyle="stop"/)
  assert.match(await xml('xl/charts/chart1.xml'),/catAx>.*delete val="0"/)
  for (const i of [1,2,3,4,5]) {
    const sheet=await xml(`xl/worksheets/sheet${i}.xml`)
    assert.equal(sheet.match(/<pageMargins [^>]*bottom="([^"]+)"/u)?.[1],i===3?'0.55':'0.4')
  }
  assert.match(await xml('xl/worksheets/sheet3.xml'),/fitToHeight="1"/)
  assert.match(await xml('xl/workbook.xml'),/Print_Titles/)
  for (const [name,cells] of Object.entries({count:{B5:20},half:{C5:.5},missing:{B5:null},daily:{B18:29},peak:{B18:0,B27:30}})) {
    await save(name,(await applyXlsxOperations(buffer,[{type:'xlsx.setCells',sheet:'使用方式',cells},{type:'xlsx.setCells',sheet:'待确认清单',cells:{F6:'已确认',F7:name==='half'?'错误状态':'待确认'}}])).buffer)
  }
})
test('D24 D25 formula inputs for an inserted table row and saved owner filter',async()=>{
  const filled=releaseRows.map((row,i)=>({...row,estimatedDays:i}))
  const {buffer}=await open(rel(filled),'all-owners')
  const input=await JSZip.loadAsync(buffer)
  const tab='xl/tables/table1.xml',path='xl/worksheets/sheet1.xml'
  const raw=(await input.file(path).async('string')).replace(/(<\/f>)<v>[^<]*<\/v>/g,'$1')
  const table=await input.file(tab).async('string')
  // Replay the native filtered state without relying on any formula caches.
  input.file(path,raw.replace(/<row r="([67])"/g,'<row r="$1" hidden="1"'))
  input.file(tab,table.replace('<autoFilter ref="A4:S7"/>','<autoFilter ref="A4:S7"><filterColumn colId="3"><filters><filter val="产品岗"/></filters></filterColumn></autoFilter>'))
  await save('filtered',await input.generateAsync({type:'nodebuffer'}))
  // Emulate inserting one data row before totals. All original subtotal
  // expressions are kept; only standard table bounds and row addresses move.
  const insert='<row r="8"><c r="A8" t="inlineStr"><is><t>R4</t></is></c>'+
    '<c r="F8"><v>'+X.dateToNumber(new Date(2026,11,9))+'</v></c>'+
    '<c r="G8"><v>'+X.dateToNumber(new Date(2026,11,10))+'</v></c><c r="I8"><v>2</v></c></row>'
  const extended=raw.replace(/<row r="8".*?<\/row>/,total=>insert+total.replace(/r="([A-Z]*)8"/g,'r="$19"'))
  assert.match(extended,/row r="9"/)
  input.file(path,extended)
  input.file(tab,table.replace('ref="A4:S8"','ref="A4:S9"').replace('ref="A4:S7"','ref="A4:S8"'))
  await save('inserted',await input.generateAsync({type:'nodebuffer'}))
})
test('strict workbook content types and negated recommendations',async()=>{
  const spec=study()
  spec.tables.summaryRows[0].finding='不能判断哪一方更快'
  const {xml}=await open(spec)
  const manifest=await xml('[Content_Types].xml')
  for(let i=1;i<=5;i++)assert.equal(manifest.split('PartName="/xl/worksheets/sheet'+i+'.xml"').length,2)
  spec.tables.summaryRows[0].finding+='，但直接采购甲'
  await assert.rejects(render(spec),/采购/)
})
test('release generation rejects self-links and same-day multi-task cycles in any order', async()=>{
  const task=(requirementId,predecessorId)=>({...releaseRows[0],requirementId,predecessorId,endDate:'2026-12-01'})
  await assert.rejects(render(rel([task('R1',' r1 ')])),/自身依赖/)
  await assert.rejects(render(rel([task('R1','R2'),task('R2','r1')])),/循环依赖.*R1.*R2.*R1/)
  await assert.rejects(render(rel([task('R4','R1'),task('R2','R3'),task('R1','R2'),task('R3','R1')])),/循环依赖.*R1.*R2.*R3.*R1/)
  const {sheet}=await open(rel([task('R1','R2'),task('R2','EXT'),task('R3','R2')]))
  assert.deepEqual(sheet.range('R5:R7').value().flat(),['待核实','待核实','待核实'])
  assert.match(sheet.cell('K2').value(),/手改.*依赖环/)
})
test('release proof caches flag placeholders, only declare filled records, and match formula vocabulary',async()=>{
  const pairs=[['待补原件','稍后再补'],['记录1','稍后再补'],['记录1','复核单2'],['待 补证据。','确认单4'],['记录2','TBD'],['','']]
  const {sheet}=await open(rel(pairs.map(([evidence,verificationRecord],i)=>({...releaseRows[0],requirementId:'R'+(i+1),status:'已完成',evidence,verificationRecord}))))
  assert.deepEqual(sheet.range('P5:P10').value().flat(),['待补证','待核验','已填记录','待补证','待核验','待补证'])
  assert.deepEqual(sheet.range('K11:M11').value()[0],['待补证 3 条','待核验 2 条','已填记录 1 条'])
  const f=sheet.cell('P5').formula()
  assert.match(f,/待补.*再补.*已填记录/)
  assert.ok(f.length<8192,'Excel formula length '+f.length)
  for(const literal of f.matchAll(/"([^"]*)"/gu))assert.ok(literal[1].length<256)
})

test('After an edit, cached daily points, chart and details agree without opening a spreadsheet app', async()=>{
  const {buffer}=await render(study())
  const edit=async (input,cells)=>{
    const result=await applyXlsxOperations(input,[{type:'xlsx.setCells',sheet:'使用方式',cells}])
    const z=await JSZip.loadAsync(result.buffer)
    const chart=await z.file('xl/charts/chart1.xml').async('string')
    const sheet=(await X.fromDataAsync(result.buffer)).sheet('使用方式')
    const points=[...chart.matchAll(/<c:val>.*?<c:numCache>(.*?)<\/c:numCache>/gsu)].map(m=>[...m[1].matchAll(/<c:pt idx="(\d+)"><c:v>([^<]*)<\/c:v>/gu)].map(p=>[+p[1],+p[2]]))
    assert.equal(points.length,2)
    return {sheet,points,chart,...result}
  }
  const first=await edit(buffer,{B5:20,A5:'示例 <甲> & 第一种'})
  assert.equal(first.sheet.cell('B18').value(),20)
  assert.equal(first.sheet.cell('B48').value(),20)
  assert.equal(first.sheet.cell('H5').value(),'纯推导（独立数据 0/30 天）')
  assert.deepEqual(first.points[0][0],[0,20])
  assert.match(first.chart,/示例 &lt;甲&gt; &amp; 第一种/u)
  const next=await edit(first.buffer,{B18:0,B27:29})
  assert.deepEqual(next.points[0][0],[0,0])
  assert.deepEqual(next.points[0][9],[9,29])
  assert.equal(next.sheet.cell('F5').value(),29)
  assert.equal(next.sheet.cell('H5').value(),'部分核对（独立数据 2/30 天），相差9点')
  assert.match(next.sheet.cell('B12').value(),/第 10 天，29 点/u)
  const sorted=await edit(buffer,{A18:10,A27:1,B18:30,B27:0})
  assert.equal(sorted.sheet.cell('B12').value(),'第 10 天，30 点')
  assert.equal(sorted.sheet.cell('B13').value(),'第 1 天，1 点')
  assert.equal(sorted.sheet.cell('H5').value(),'部分核对（独立数据 2/30 天），合计一致')
  assert.match(sorted.chart,/<c:cat>.*?<c:pt idx="0"><c:v>10<\/c:v>/su)
  for(const day of [null,3,2.5,31,'x']){
    const invalid=await edit(sorted.buffer,{A18:day})
    for(const k of ['B12','B13','H5','H6','B48','C48'])assert.equal(invalid.sheet.cell(k).value(),'待确认',k)
  }
  const missing=await edit(next.buffer,{B27:null})
  assert.equal(missing.points[0].some(([i])=>i===9),false)
  assert.equal(missing.sheet.cell('F5').value(),'待确认')
  assert.equal(missing.sheet.cell('H5').value(),'待确认')
})

test('An edited release retains formula text, verified totals and dependency checks, including zero and missing estimates',async()=>{
  const {buffer}=await render(rel(releaseRows))
  const edit=async(input,cells)=>applyXlsxOperations(input,[{type:'xlsx.setCells',sheet:'版本规划',cells}])
  const result=await edit(buffer,{G5:46360,I5:0,I6:1,I7:2})
  const s=(await X.fromDataAsync(result.buffer)).sheet('版本规划')
  assert.equal(s.cell('R6').value(),'前置冲突')
  assert.equal(s.cell('H8').value(),'申报完成 0 条')
  assert.equal(s.cell('I8').value(),3)
  assert.match(s.cell('I8').formula(),/ReleasePlan/u)
  const partial=await edit(result.buffer,{A5:null,I7:null})
  const r=(await X.fromDataAsync(partial.buffer)).sheet('版本规划')
  assert.match(r.cell('H2').value(),/3 条.*缺任务编号/u)
  assert.equal(r.cell('I8').value(),'待补估算')
  assert.equal(r.cell('J2').value(),'可见人日 待补估算')
})

test('Unresolved formulas do not acquire fabricated numeric caches after unrelated edits',async()=>{
  const workbook=await X.fromBlankAsync()
  const sheet=workbook.sheet(0).name('检查')
  sheet.cell('B1').formula('UNAVAILABLE(A1)')
  sheet.cell('C1').formula('B1+1')
  sheet.cell('D1').formula('D1+1')
  const r=await applyXlsxOperations(await workbook.outputAsync(),[{type:'xlsx.setCells',sheet:'检查',cells:{A1:42}}])
  assert.match(r.summary.join(' '),/3 项公式.*重算/u)
  const xml=await (await JSZip.loadAsync(r.buffer)).file('xl/worksheets/sheet1.xml').async('string')
  assert.equal((xml.match(/<f>/gu)??[]).length,3)
  assert.doesNotMatch(xml,/<\/f><v>/u)
})

test('Every Excel template and the explicit blank form omit the upstream local save path',async()=>{
  const specs=[
    {templateId:'sales-daily-report-v1',tables:{salesRows:[{region:'华东'}]}},
    {templateId:'project-schedule-v1',tables:{taskRows:[{taskName:'任务'}]}},
    {templateId:'customer-followup-v1',tables:{customerRows:[{customerName:'客户'}]}},
    {templateId:'pm-requirements-v1',fields:meta,tables:{requirementRows:[
      {id:'A',requirement:'导出',scenario:'任务',priority:'P0',acceptanceCriteria:'可打开',result:'待验收'}
    ]}},
    compare([{...example,ownStatus:'支持',ownEvidence:'资料第1页'}],{...meta,competitorA:'甲',competitorB:'乙'},'pm-competitor-matrix-v1'),
    compare([example]),study(),rel(releaseRows),
    {templateId:'pm-requirements-v1',fields:{blankTemplate:true},tables:{requirementRows:[]}}
  ]
  assert.deepEqual(new Set(specs.map(s=>s.templateId)),new Set(listExcelTemplates().map(t=>t.id)))
  const affected=[]
  for(const spec of specs){
    const {xml}=await open(spec)
    const body=await xml('xl/workbook.xml')
    if(/<(?:[\w.-]+:)?absPath\b/u.test(body))affected.push(spec.fields?.blankTemplate?'blank':spec.templateId)
    assert.ok(!/<mc:AlternateContent\s*[^>]*\/>/u.test(body))
  }
  assert.deepEqual(affected,[])
})
