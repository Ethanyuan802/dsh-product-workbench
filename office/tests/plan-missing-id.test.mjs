import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import X from 'xlsx-populate'
import { renderExcelWorkbookFromTemplate as render } from '../src/excel-generate.ts'
import { applyXlsxOperations } from '../src/xlsx.ts'

const Zip = createRequire(import.meta.resolve('xlsx-populate'))('jszip')
const rows = [4, 1, 0].map((estimatedDays, i) => ({
  requirementId: 'R'+(i+1), item: '事项'+(i+1), priority: 'P1', status: '待开始',
  startDate: '2026-12-01', endDate: '2026-12-02', owner: i ? '平台岗' : '产品岗', estimatedDays,
}))
const plan = releaseRows => render({templateId:'pm-release-plan-v1', fields:{productName:'样例',dataNote:'合成复核'},tables:{releaseRows}})
const source = (await plan(rows)).buffer
const open = async b => (await X.fromDataAsync(b)).sheet('版本规划')
const edit = async cells => (await applyXlsxOperations(source,[{type:'xlsx.setCells',sheet:'版本规划',cells}])).buffer
async function fixture(name, bytes) {
  if (!process.env.EXCEL_TEST_DIR) return
  await mkdir(process.env.EXCEL_TEST_DIR,{recursive:true})
  await writeFile(join(process.env.EXCEL_TEST_DIR,'d25-'+name+'.xlsx'),bytes)
}

test('D25: total and visible task counts remain independent of edited IDs and estimates', async () => {
  const sheet = await open(source)
  assert.deepEqual(['A8','H2','I8','J2'].map(a=>sheet.cell(a).value()),['全表 3 条','当前筛选 3 条',5,'可见人日 5'])
  await fixture('normal',source)
  for (const [name,cells] of [['missing',{A5:null}],['partial',{A5:null,I7:null}],['all-missing',{A5:null,A6:null,A7:null}],['incomplete',{A5:null,P6:null}]]){
    const bytes = await edit(cells)
    const s = await open(bytes)
    assert.equal(s.cell('A5').value(),undefined)
    assert.match(s.cell('A8').formula(),/ROWS\(ReleasePlan\[任务编号\]\).*COUNTBLANK\(ReleasePlan\[任务编号\]\).*缺任务编号/)
    assert.match(s.cell('Q5').formula(),/A5.*缺任务编号/)
    assert.match(s.cell('H2').formula(),/SUBTOTAL\(103,ReleasePlan\[证据核查\]\).*缺任务编号/)
    assert.match(s.cell('J2').formula(),/SUBTOTAL\(102,ReleasePlan\[预计人日\]\)=IF\(COUNTBLANK\(ReleasePlan\[任务编号\]\)=0,SUBTOTAL\(103,ReleasePlan\[任务编号\]\),SUBTOTAL\(103,ReleasePlan\[证据核查\]\)\)/)
    for (const summary of ['H2','J2']) assert.match(s.cell(summary).formula(),/COUNTBLANK\(ReleasePlan\[证据核查\]\)>0\),"待核行数"/)
    assert.equal(s.cell('A8').value(),'全表 3 条（缺任务编号）')
    assert.equal(s.cell('Q5').value(),'缺任务编号')
    assert.equal(s.cell('H2').value(),name==='incomplete'?'当前筛选 待核行数':'当前筛选 3 条（缺任务编号）')
    assert.equal(s.cell('J2').value(),name==='incomplete'?'可见人日 待核行数':name==='partial'?'可见人日 待补估算':'可见人日 5')
    await fixture(name,bytes)
  }
})

test('D25: filtering changes the visible denominator only, including a missing ID and a real zero', async () => {
  // Apply the edit after hiding rows, so saved caches reflect the visible rows.
  for(const [name,hidden] of [['product',[6,7]],['zero',[5,6]],['none',[5,6,7]]]){
    const z=await Zip.loadAsync(source)
    const path='xl/worksheets/sheet1.xml'
    let xml=await z.file(path).async('string')
    for(const r of hidden) xml=xml.replace(new RegExp('<row (?=[^>]*\\br="'+r+'")'),'<row hidden="1" ')
    assert.equal((xml.match(/hidden="1"/g)??[]).length,hidden.length)
    z.file(path,xml)
    const filtered=await z.generateAsync({type:'nodebuffer'})
    const {buffer:bytes}=await applyXlsxOperations(filtered,[{type:'xlsx.setCells',sheet:'版本规划',cells:{A5:null,I6:null}}])
    const s=await open(bytes)
    assert.equal(s.cell('I7').value(),0)
    const visible=name==='product'?'1 条（缺任务编号）':name==='zero'?'1 条':'0 条'
    const days=name==='product'?'4':name==='zero'?'0':'无记录'
    assert.equal(s.cell('H2').value(),'当前筛选 '+visible)
    assert.equal(s.cell('J2').value(),'可见人日 '+days)
    assert.equal(s.cell('I8').value(),'待补估算')
    assert.ok(hidden.every(n=>s.row(n).hidden()))
    assert.match(s.cell('J2').formula(),/SUBTOTAL\(103,ReleasePlan\[证据核查\]\)\)=0,"无记录"/)
    assert.match(s.cell('J2').formula(),/SUBTOTAL\(109,ReleasePlan\[预计人日\]\)/)
    assert.doesNotMatch(s.cell('I8').formula(),/SUBTOTAL/)
    await fixture(name,bytes)
  }
})

test('D25: release input rejects missing IDs and empty lists, blank requirements stay blank', async () => {
  await assert.rejects(plan([{...rows[0],requirementId:'  '}]),/requirementId/)
  await assert.rejects(plan([]),/没有明细/)
  const blank=await render({templateId:'pm-requirements-v1',fields:{blankTemplate:true},tables:{requirementRows:[]}})
  const sheet=(await X.fromDataAsync(blank.buffer)).sheet(0)
  assert.equal(sheet.cell('A2').value(),'空白模板')
  assert.equal(sheet.cell('A5').formula(),undefined)
  assert.equal(sheet.cell('H2').formula(),undefined)
})
