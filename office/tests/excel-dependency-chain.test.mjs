import test from 'node:test'
import assert from 'node:assert/strict'
import X from 'xlsx-populate'
import { renderExcelWorkbookFromTemplate as render } from '../src/excel-generate.ts'
import { applyXlsxOperations as edit } from '../src/xlsx.ts'

const fields={productName:'冷链追溯',dataNote:'合成验证'}
const rows=['R1','R2','R3'].map((requirementId,i)=>({
  requirementId,item:'任务'+i,version:'V1.5',priority:'P0',status:'待开始',estimatedDays:1,
  startDate:'2026-12-2'+(i+1),endDate:'2026-12-2'+(i+1),planningCategory:'本版交付',approvalStatus:'已批准',
  predecessorId:i?'R'+i:null
}))
const make=releaseRows=>render({templateId:'pm-release-plan-v1',fields,tables:{releaseRows}})
const update=(buffer,cells,sheet='版本规划')=>edit(buffer,[{type:'xlsx.setCells',sheet,cells}])
const read=async({buffer})=>(await X.fromDataAsync(buffer)).sheet(0)
const extracted=(sheet,...addresses)=>addresses.map(a=>sheet.cell(a).value())

test('03 A withdrawn, moved, held or pending predecessor affects direct and indirect commitments on create and edit',async()=>{
  const base=await make(rows)
  for(const [patch,cells,label] of [
    [{status:'已取消'},{H5:'已取消'},'前置已取消'],
    [{planningCategory:'下版候选',approvalStatus:'待审批',status:'不适用'},{L5:'下版候选',M5:'待审批',H5:'不适用'},'前置非本版'],
    [{status:'不适用'},{H5:'不适用'},'前置不适用'],
    [{approvalStatus:'待审批'},{M5:'待审批'},'前置审批待核'],
    [{status:'受阻'},{H5:'受阻'},'前置受阻'],
  ]){
    const created=await make([{...rows[0],...patch},...rows.slice(1)])
    const saved=await update(base.buffer,cells)
    for(const result of [created,saved]){
      const s=await read(result)
      assert.deepEqual(extracted(s,'R6','R7','M6','M7'),[label,label,'已批准','已批准'])
      assert.deepEqual(extracted(s,'S6','S7'),['已承诺（前置有风险）','已承诺（前置有风险）'])
      assert.match(s.cell('R7').formula(),/前置已取消/)
      assert.match(s.cell('S7').formula(),/R7/)
    }
    const restored=await read(await update(saved.buffer,{H5:'待开始',L5:'本版交付',M5:'已批准'}))
    assert.deepEqual(extracted(restored,'R6','R7','S6','S7'),['正常','正常','已承诺','已承诺'])
  }
})
test('03 Reordered rows propagate risks by ID, completed cross-release handoffs remain valid',async()=>{
  const reordered=await make([rows[2],rows[1],{...rows[0],status:'已取消'}])
  for(const res of [reordered,await update(reordered.buffer,{B6:'改名'})]){
    assert.deepEqual(extracted(await read(res),'R5','R6'),['前置已取消','前置已取消'])
  }
  const valid=await update(reordered.buffer,{H7:'已完成',C7:'V1.4',L7:'下版候选'})
  assert.deepEqual(extracted(await read(valid),'R5','R6'),['正常','正常'])
  const later=await make([rows[0],{...rows[1],version:'V1.6',planningCategory:'下版候选'}])
  assert.deepEqual(extracted(await read(later),'R6','S6'),['正常','未承诺'])
})
test('12 Counts include incomplete rows, disclose missing IDs and reject duplicate normalized IDs',async()=>{
  const requirementRows=['CC-47','CC-48'].map(id=>({id,requirement:'补传',scenario:'断线',priority:'P0',acceptanceCriteria:'保留',result:'通过'}))
  const generate=requirementRows=>render({templateId:'pm-requirements-v1',fields,tables:{requirementRows}})
  const name='需求与验收'
  const original=await generate(requirementRows)
  await assert.rejects(generate([requirementRows[0],{...requirementRows[1],id:' CC-47 '}]),/需求编号.*重复.*5、6/)
  await assert.rejects(update(original.buffer,{A6:'ｃｃ-47'},name),/需求编号.*重复.*5、6/)
  const missing=await update(original.buffer,{A5:null},name)
  assert.deepEqual(extracted(await read(missing),'A7','G7','H7'),['全表 2 条（缺需求编号 1 条）','申报通过 2 条','待补证 2 条'])
  const corrected=await update(missing.buffer,{A5:'CC-49'},name)
  assert.deepEqual(extracted(await read(corrected),'A7','G7'),['全表 2 条','申报通过 2 条'])
})
test('03 A 500-row chain refreshes through the last commitment within the existing calculation budget',async()=>{
  const plan=await make(Array.from({length:500},(_,i)=>({...rows[0],requirementId:'R'+(i+1),predecessorId:i?'R'+i:null})))
  const saved=await update(plan.buffer,{H5:'已取消'})
  assert.doesNotMatch(saved.summary.join(' '),/未能复算/)
  assert.deepEqual(extracted(await read(saved),'R504','S504'),['前置已取消','已承诺（前置有风险）'])
})
