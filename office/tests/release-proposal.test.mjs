import test from 'node:test'
import assert from 'node:assert/strict'
import X from 'xlsx-populate'
import { renderExcelWorkbookFromTemplate as render } from '../src/excel-generate.ts'
import { applyXlsxOperations as edit } from '../src/xlsx.ts'

const fields={productName:'试点产品',dataNote:'仅供讨论的建议稿，尚未确定具体日期和人日。'.repeat(18)}
const plan=releaseRows=>render({templateId:'pm-release-plan-v1',fields,tables:{releaseRows}})
const draft=['CD-01','CD-02','CD-03','CD-04'].map((requirementId,i)=>({
  requirementId,item:'试点任务'+(i+1),priority:'P0',status:'不适用',planningCategory:'本版交付',
  approvalStatus:i===3?null:'待审批',predecessorId:i?'CD-01':null,
}))
const read=async result=>(await X.fromDataAsync(result.buffer)).sheet(0)
const update=(file,cells)=>edit(file.buffer,[{type:'xlsx.setCells',sheet:'版本规划',cells}])

test('Undated proposals remain unapproved, with missing status distinguished from genuine inapplicability',async()=>{
  const file=await plan(draft)
  assert.match(file.summary.join('\n'),/尚未启动.*待开始/)
  for(const result of [file,await update(file,{B6:'修订试点任务'})]){
    const s=await read(result)
    assert.equal(s.cell('H5').value(),'不适用')
    assert.equal(s.cell('R6').value(),'前置状态待核')
    assert.equal(s.cell('M5').value(),'待审批')
    assert.equal(s.cell('M8').value(),undefined)
    assert.equal(s.cell('S6').value(),'未承诺')
    assert.ok(s.row(3).height()>48)
  }
  const confirmed=await read(await update(file,{M5:'已批准'}))
  assert.equal(confirmed.cell('R6').value(),'前置不适用')
  assert.equal(confirmed.cell('S5').value(),'未承诺')
})

test('J declarations cannot disappear behind one valid N dependency on generation or later edits',async()=>{
  const rows=draft.map((r,i)=>({...r,status:'待开始',approvalStatus:'已批准',startDate:'2024-03-01',endDate:'2024-03-01',
    riskDependencies:[null,'依赖CD-01清单。若不通过则暂停CD-03。','完整前置：CD-01、CD-02（仅列主前置）。','依赖CD-01试点通过和CD-02外设缺口结论。'][i]}))
  const file=await plan(rows)
  assert.match(file.summary.join('\n'),/第 7 行.*CD-02/)
  for(const result of [file,await update(file,{B6:'修订试点任务'})]){
    const s=await read(result)
    assert.equal(s.cell('R6').value(),'正常')
    for(const r of [7,8]){
      assert.equal(s.cell('R'+r).value(),'另有前置待核')
      assert.equal(s.cell('S'+r).value(),'已承诺（前置有风险）')
      assert.equal(s.cell('M'+r).value(),'已批准')
    }
  }
  const fixed=await read(await update(file,{J7:'依赖CD-01清单。',J8:null}))
  assert.equal(fixed.cell('R7').value(),'正常')
  assert.equal(fixed.cell('R8').value(),'正常')
  await assert.rejects(update(file,{N7:'CD-01、CD-02'}),/第 7 行.*一个前置/)
  await assert.rejects(plan([...rows,{...rows[2],requirementId:'CD-05',predecessorId:'CD-01,CD-02'}]),/第 9 行.*一个前置/)
})
