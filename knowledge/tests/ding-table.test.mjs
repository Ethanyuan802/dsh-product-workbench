import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import X from 'xlsx-populate'
import { buildTaskTable, taskTableText } from '../src/ding-table.ts'
import { readForm } from '../src/fill-sheet.ts'
import { buildFillGrid, validateFillSelection } from '../src/fill-grid.ts'
const Zip = createRequire(import.meta.resolve('xlsx-populate'))('jszip')
const signal = new AbortController().signal
async function fixture(fn, patch) {
  const book=await X.fromBlankAsync()
  const sheet=book.sheet(0).name('工作安排')
  fn(sheet,book)
  let bytes=await book.outputAsync()
  if(patch){
    const zip=await Zip.loadAsync(bytes)
    const path='xl/worksheets/sheet1.xml'
    zip.file(path,patch(await zip.file(path).async('string')))
    bytes=await zip.generateAsync({type:'nodebuffer'})
  }
  return readForm(bytes,signal,'工作安排')
}
const weekly=s=>{
  s.range('A1:G1').merged(true).value('项目周报')
  s.cell('A2').value('请在周五前提交')
  s.range('A4:G4').value([['序号','项目名称','本周进展','风险','下周计划','联系人','预算（元）']])
  s.range('A5:G7').value([
    [1,'协作台','已发布','资源紧张','上线','不能出现甲',50001],
    [2,'AI 协作台','开发中','暂无','测试','不能出现乙',60002],
    [3,'AI 协作台','待上线','待确认','联调','不能出现丙',70003]
  ])
}
test('one sentence filters exact project and headings; shorter nested project does not leak',async()=>{
  const form=await fixture(weekly)
  const t=buildTaskTable(form,'仅填 AI 协作台')
  assert.equal(t.scope,'matched')
  assert.equal(t.headerRow,4)
  assert.deepEqual(t.selectedRows,[6,7])
  assert.deepEqual(t.columns.map(c=>c.key),['A','B','C','D','E'])
  assert.deepEqual(t.selectedColumns,[])
  assert.doesNotMatch(JSON.stringify(t),/不能出现|风险紧张|资源紧张|预算|60002|70003|联系人|周五/u)
  const scoped=buildTaskTable(form,'只填 AI协作台的本周进展和下周计划')
  assert.deepEqual(scoped.selectedRows,[6,7])
  assert.deepEqual(scoped.selectedColumns,['C','E'])
  assert.equal(scoped.rows[0].cells.C,'开发中')
  assert.match(taskTableText(scoped),/E7=联调/u)
  assert.doesNotMatch(taskTableText(scoped),/D7=|资源紧张|待确认/u)
  assert.equal(buildTaskTable(form,'写一份供下次讨论的简报').scope,'all')
})
test('coordinates, non-adjacent selected fields, fullwidth characters and mixed row/column clauses',async()=>{
  const form=await fixture(weekly)
  for(const [q,r,c] of [['请填 C5:E6',[5,6],['C','D','E']],['第５至７行，Ｃ和Ｅ列',[5,6,7],['C','E']],
    ['补齐第6行',[6],[]],['填写$E$7',[7],['E']],['只填C至E列',[5,6,7],['C','D','E']],
    ['第6行，填写下周计划',[6],['E']]]){
    const t=buildTaskTable(form,q)
    assert.equal(t.scope,'matched',q)
    assert.deepEqual(t.selectedRows,r,q)
    assert.deepEqual(t.selectedColumns,c,q)
  }
})
test('unknown or unsafe selectors keep preview but never select the entire worksheet',async()=>{
  const form=await fixture(weekly)
  for(const q of ['只填不存在的项目','只填不存在的项目的下周计划','只填我负责的','C5:E6 和 C7:E7','第5、7行','E6:D7','C6:G7','C5:E8','C4:E5','第7行和第5行','跳过第5行','只填A1','第6行 F列','只填 C、D、E 列']){
    const t=buildTaskTable(form,q)
    assert.equal(t.scope,'unresolved',q)
    assert.ok(t.rows.length && t.reason,q)
    assert.deepEqual(t.selectedRows,[])
    assert.doesNotMatch(taskTableText(t),/开发中|已发布|待上线/u)
  }
})
test('one-line weekly sheet without a module or service headers still opens',async()=>{
  const form=await fixture(s=>{
    s.range('A1:C2').value([['本周进展','下周计划','需要协调事项'],['已有结论','下周优化','']])
  })
  assert.equal(buildFillGrid(form).rows.length,0)
  const t=buildTaskTable(form)
  assert.equal(t.headerRow,1)
  assert.equal(t.rows[0].id,2)
  assert.equal(t.rows[0].cells.B,'下周优化')
  assert.equal(t.scope,'all')
  assert.equal(t.protectedSheet,false)
})
test('nested headers preserve year and quarter and do not conflate repeated labels',async()=>{
  const form=await fixture(s=>{
    s.range('A1:E1').merged(true).value('能力考核表')
    s.range('A3:A4').merged(true).value('指标名称')
    s.range('B3:C3').merged(true).value('第三季度')
    s.range('D3:E3').merged(true).value('全年')
    s.range('B4:E4').value([['目标','设定依据','目标','设定依据']])
    s.range('A5:E5').value([['稳定性','季度目标','业务需求','年度目标','立项要求']])
  })
  const t=buildTaskTable(form,'只填全年设定依据')
  assert.equal(t.headerRow,4)
  assert.equal(t.scope,'matched')
  assert.deepEqual(t.selectedColumns,['E'])
  assert.equal(t.columns[1].label,'全年 / 设定依据')
  assert.equal(t.rows[0].cells.E,'立项要求')
  assert.equal(buildTaskTable(form,'只填设定依据').scope,'unresolved')
})
test('only visible cells of selected tab survive; formulas, roster, phone, protected labels and totals do not',async()=>{
  const form=await fixture((s,b)=>{
    s.range('A2:H2').value([['项目','状态','结果','姓名','联系方式','内部说明','备注','费用']])
    s.range('A3:H3').value([['项目甲','开发中','','姓名不应出现','13212345678','内部不应出现','备注内容',52212]])
    s.column('F').hidden(true)
    s.cell('C3').formula('H3*8')
    s.cell('B4').value('隐藏不应出现')
    s.row(4).hidden(true)
    s.cell('A5').value('总计')
    s.cell('G5').value('总计不应出现')
    b.addSheet('其他页').cell('A1').value('别页不应出现')
  },raw=>raw.replace('</f>','</f><v>417696</v>').replace('</sheetData>','</sheetData><sheetProtection sheet="1"/>'))
  const before=JSON.stringify([...form.cells])
  const preview=buildTaskTable(form)
  assert.equal(preview.protectedSheet,true)
  assert.equal(preview.rows[0].id,3)
  assert.deepEqual(preview.rows.map(r=>r.id),[3])
  assert.match(JSON.stringify(preview),/备注内容/u)
  assert.doesNotMatch(JSON.stringify(preview),/不应出现|电话|13212345678|费用|52212|417696|H3/u)
  assert.equal(buildTaskTable(form,'仅填 C3').scope,'unresolved')
  assert.equal(buildTaskTable(form,'第3至4行').scope,'unresolved')
  assert.equal(form.protectedSheet,true)
  assert.equal(JSON.stringify([...form.cells]),before)
})
test('module selection uses visible merge anchors, keeps original row numbers and does not change old validation',async()=>{
  const form=await fixture(s=>{
    s.range('A2:E2').value([['序号','模块','一级功能','二级功能','功能描述']])
    s.range('B12:B20').merged(true).value('AI协作台')
    for(const r of [12,15,18])s.range('C'+r+':C'+(r+2)).merged(true).value('功能组'+r)
    s.range('D12:E20').value('XXX')
  })
  assert.deepEqual(buildTaskTable(form,'仅填 AI 协作台').selectedRows,[12,13,14,15,16,17,18,19,20])
  assert.equal(validateFillSelection(form,{title:'D',body:'E',rows:[15,16,17]}).range,'D15:E17')
})
test('large sheets are bounded and named selections can still locate late rows',async()=>{
  const form=await fixture(s=>{
    s.range('A1:B1').value([['产品名称','进展']])
    for(let i=2;i<=650;i++)s.cell('A'+i).value('产品'+i)
    s.cell('B650').value('二'.repeat(1024))
  })
  const t=buildTaskTable(form)
  assert.equal(t.truncated,true)
  assert.equal(t.rows.length,500)
  const late=buildTaskTable(form,'仅填产品650')
  assert.deepEqual(late.selectedRows,[650])
  assert.equal(late.rows[0].cells.B.length,512)
  assert.equal(late.truncated,true)
  assert.ok(taskTableText(t,180).length<=180)
})
test('cross-sheet addresses and conflicting project/row cues do not silently choose this sheet',async()=>{
  const form=await fixture((s,b)=>{weekly(s);b.addSheet('其他页').cell('A1').value('其他页的内容')})
  assert.equal(form.sheetName,'工作安排')
  assert.equal(buildTaskTable(form,'其他页!C6:E7').scope,'unresolved')
  assert.deepEqual(buildTaskTable(form,"'工作安排'!C6:E7").selectedRows,[6,7])
  assert.equal(buildTaskTable(form,'只填AI协作台第5行').scope,'unresolved')
  assert.deepEqual(buildTaskTable(form,'只填AI协作台的DE列，不填工时').selectedColumns,['D','E'])
  assert.deepEqual(buildTaskTable(form,'第6行AI协作台').selectedRows,[6])
})
test('blank styled rows remain visible and cannot bring in unformatted empty padding',async()=>{
  const form=await fixture(s=>{
    s.range('A2:C2').value([['项目名称','进展','下周计划']])
    s.range('A5:C6').style('numberFormat','@')
    s.row(7).height(18)
    s.cell('A10').value('示例')
  })
  const t=buildTaskTable(form)
  assert.deepEqual(t.rows.map(r=>r.id),[5,6])
  assert.deepEqual(buildTaskTable(form,'请填第5至6行').selectedRows,[5,6])
})
test('two-column registration forms retain field names without revealing adjacent private values',async()=>{
  const form=await fixture(s=>{
    s.range('A1:B5').value([['项目名称','业务案例甲'],['负责人','不应出现'],['项目说明','试点范围待定'],['工时',888],['联系方式','13212345678']])
  })
  const t=buildTaskTable(form)
  assert.equal(t.headerRow,0)
  assert.deepEqual(t.rows.map(r=>r.id),[1,3])
  assert.match(taskTableText(t),/业务案例甲/u)
  assert.doesNotMatch(JSON.stringify(t),/不应出现|工时|888|13212345678|负责人/u)
})
test('single-row weekly request accepts a first field label without treating it as project name',async()=>{
  const form=await fixture(s=>s.range('A1:B2').value([['本周进展','下周计划'],['已完成验证','发布']]))
  const t=buildTaskTable(form,'只填本周进展')
  assert.deepEqual(t.selectedColumns,['A'])
  assert.deepEqual(t.selectedRows,[2])
})
test('metadata, merged report title and empty formatting outside the business area are not field headers',async()=>{
  const t=buildTaskTable(await fixture(s=>{
    s.range('A1:D1').merged(true).value('附件三服务清单及报价')
    s.cell('K1').style('numberFormat','@')
    s.range('A2:D2').value([['填报人','不应出现','填报日期','日期值']])
    s.range('A3:D3').value([['项目名称','本周进展','下周计划','金额']])
    s.range('A4:D4').value([['产品A','已完成','继续跟进',3333]])
  }))
  assert.equal(t.headerRow,3)
  assert.deepEqual(t.columns.map(c=>c.label),['项目名称','本周进展','下周计划'])
  assert.doesNotMatch(JSON.stringify(t),/不应出现|3333|日期值/u)
})
test('A1 column-only ranges and explicit column names can be selected on their own',async()=>{
  const form=await fixture(weekly)
  assert.deepEqual(buildTaskTable(form,'请填 C:E').selectedColumns,['C','D','E'])
  assert.deepEqual(buildTaskTable(form,'只填项目名称').selectedColumns,['B'])
  assert.deepEqual(buildTaskTable(form,'仅填项目名称和下周计划').selectedColumns,['B','E'])
})
test('sensitive body cells do not hide unrelated rows or leak through the model text',async()=>{
  const form=await fixture(s=>{
    weekly(s)
    s.cell('C5').value('联系电话：13811112222')
    s.cell('C6').value('预算金额：9991')
  })
  const t=buildTaskTable(form)
  assert.doesNotMatch(JSON.stringify(t),/13811112222|9991/u)
  assert.equal(t.rows.find(row=>row.id===7).cells.C,'待上线')
  assert.equal(buildTaskTable(form,'请填 C5').scope,'unresolved')
})
test('private metadata on an empty form cannot become a user-visible column title',async()=>{
  const form=await fixture(s=>s.range('A1:B1').value([['姓名','不得展示']]))
  assert.doesNotMatch(JSON.stringify(buildTaskTable(form)),/不得展示/u)
})
test('a hidden multi-letter column cannot be reinterpreted as adjacent single-letter columns',async()=>{
  const form=await fixture(s=>{
    weekly(s)
    s.cell('DE4').value('隐藏列')
    s.column('DE').hidden(true)
  })
  assert.equal(buildTaskTable(form,'只填DE列').scope,'unresolved')
  assert.equal(buildTaskTable(form,'总工作安排!D5:E6').scope,'unresolved')
})
