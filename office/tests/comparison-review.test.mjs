import test from 'node:test'
import assert from 'node:assert/strict'
import X from 'xlsx-populate'
import { renderExcelWorkbookFromTemplate as render } from '../src/excel-generate.ts'
import { applyXlsxOperations } from '../src/xlsx.ts'

const fields={scope:'外设策略',competitorA:'甲产品',competitorB:'乙产品',checkedDate:'2024-06-10',dataNote:'合成测试，仅核对资料范围。'}
const make=(rows,metadata={})=>render({templateId:'pm-operator-competitor-matrix-v2',
  fields:{...fields,...metadata},tables:{comparisonRows:rows}})
const row={dimension:'规则冲突',criterion:'同一设备命中三种配置',
  competitorAStatus:'支持',competitorBStatus:'支持',
  evidenceA:'由管理员和用户分别配置。',evidenceB:'按设备和类别配置。',
  referenceIdA:'手册 A-1',referenceIdB:'手册 B-2',pageA:'第1页',pageB:'第2页',
  conclusion:'甲按设置者区分优先级，乙按设备和类别区分。',followUp:'同时配置管理员拒绝、用户白名单、推荐规则，记录最终生效项。'}

test('Named rule settings are descriptive, while verdicts anywhere in the same row still require a difference',async()=>{
  const {buffer}=await make([row])
  const sheet=(await X.fromDataAsync(buffer)).sheet(0)
  assert.equal(sheet.cell('G5').value(),row.conclusion)
  assert.equal(sheet.cell('I5').value(),row.followUp)
  assert.doesNotMatch(sheet.cell('C5').dataValidation().formula1,/已核实/)
  for(const suffix of ['推荐甲产品','建 议 采 购 甲','甲更优','首选乙产品','优先采购乙']){
    await assert.rejects(make([{...row,followUp:row.followUp+suffix}]),/优劣/)
  }
  await assert.rejects(applyXlsxOperations(buffer,[{type:'xlsx.setCells',sheet:'竞品对比',cells:{I5:row.followUp+'推荐甲。'}}]),/优劣/)
})

test('Preserve conflicting documentation and concrete checks without publishing a verified finding',async()=>{
  const incomplete={...row,competitorAStatus:'待核实',followUp:'组合测试名单与类别开关，记录结果。'}
  for(const conclusion of ['两份正式说明对允许效果描述相反，当前不能把该行为作为安全承诺。','用户能否自助操作必须实测，不能据此认定不支持。']){
    const sheet=(await X.fromDataAsync((await make([{...incomplete,conclusion}])).buffer)).sheet(0)
    assert.equal(sheet.cell('G5').value(),undefined)
    assert.ok(sheet.cell('I5').value().includes(incomplete.followUp))
    assert.ok(sheet.cell('I5').value().includes(conclusion))
    await assert.rejects(make([{...incomplete,conclusion:conclusion+'建议采购乙。'}]),/优劣/)
  }
  await assert.rejects(make([{...incomplete,conclusion:'甲肯定能执行该规则。'}]),/conclusion.*followUp/)
  await assert.rejects(make([{...incomplete,followUp:null,conclusion:'两份文档相互冲突，必须实测。'}]),/conclusion.*followUp/)
})

test('One rejection identifies all affected rows including unverifiable sources and both non-price statuses',async()=>{
  await assert.rejects(make([
    {...row,referenceIdA:'暂无证据'},
    {...row,dimension:'自助入口',competitorAStatus:'待核实',conclusion:'用户必然可以覆盖管理员策略。'},
    {...row,dimension:'通道联动',competitorAStatus:'已核实',competitorBStatus:'已核实'},
    {...row,dimension:'审计',referenceIdB:'共同需求文档第3页'},
  ]),/第 5 行.*evidenceA\n?.*\n.*第 6 行.*conclusion.*followUp.*\n.*第 7 行.*competitorAStatus、competitorBStatus.*报价.*\n.*第 8 行.*evidenceB/)
})

test('Long scope, notes, source passages and references wrap without losing evidence or moving price columns',async()=>{
  const quoteA='类别关闭后检查设备是否可连接，再核对按设备配置的例外规则。'.repeat(6)
  const referenceIdA='https://docs.vendor-a.cn/cloud-desktop/admin-guide/usb/priority'
  const scope='核对用户、组和桌面池下发同一设备规则时的覆盖顺序。'.repeat(4)
  const dataNote='本次仅核对产品文档，未测试具体终端型号、登录状态和驱动组合。'.repeat(12)
  const wb=await X.fromDataAsync((await make([{...row,quoteA,referenceIdA}],{scope,dataNote})).buffer)
  const main=wb.sheet(0),sources=wb.sheet('资料与计价')
  assert.equal(main.cell('B3').value(),scope)
  assert.equal(main.cell('D2').value(),dataNote)
  assert.ok(main.row(3).height()>48 && main.row(2).height()>48)
  assert.equal(sources.cell('E2').value(),referenceIdA)
  assert.equal(sources.cell('R2').value(),quoteA)
  assert.ok(sources.row(2).height()>60)
  assert.equal(sources.column('K').hidden(),true)
  assert.equal(sources.column('Q').hidden(),false)
  const priced=await X.fromDataAsync((await make([{...row,valueA:12,valueB:13,conclusion:null,followUp:'请核对报价'}])).buffer)
  assert.equal(priced.sheet('资料与计价').column('K').hidden(),false)
  assert.equal(priced.sheet('资料与计价').cell('K2').value(),12)
})

test('Reserved and malformed example links cannot serve as sources, including with an apparent file extension',async()=>{
  for(const referenceIdA of ['https://example.com/a.pdf','https://fake.invalid/source','https://...','https://待核实/123','https://']){
    await assert.rejects(make([{...row,referenceIdA}]),/evidenceA/,referenceIdA)
  }
})

test('Eight empty optional columns hide together and reopen on a zero quote without shifting the check date or source',async()=>{
  const {buffer}=await make([{...row,checkedDateA:'2024-06-09',quoteA:'操作说明'}])
  const hidden=sheet=>[...'ABCDEFGHIJKLMNOPQR'].filter(c=>sheet.column(c).hidden())
  const before=(await X.fromDataAsync(buffer)).sheet('资料与计价')
  assert.deepEqual(hidden(before),[...'HJKLMNOP'])
  const change=(input,cells)=>applyXlsxOperations(input,[{type:'xlsx.setCells',sheet:'资料与计价',cells}])
  const revised=await change(buffer,{J2:'2024-07-01'})
  const after=(await X.fromDataAsync(revised.buffer)).sheet('资料与计价')
  assert.deepEqual(hidden(after),[])
  assert.equal(after.cell('I2').value(),before.cell('I2').value())
  assert.equal(after.cell('R2').value(),'操作说明')
  const cleared=await change(revised.buffer,{J2:null})
  assert.deepEqual(hidden((await X.fromDataAsync(cleared.buffer)).sheet('资料与计价')),[...'HJKLMNOP'])
  const priced=await make([{...row,valueA:0,conclusion:null,followUp:'请核对报价'}])
  assert.deepEqual(hidden((await X.fromDataAsync(priced.buffer)).sheet('资料与计价')),[])
})
