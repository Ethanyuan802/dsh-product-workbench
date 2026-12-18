import test from 'node:test'
import assert from 'node:assert/strict'
import X from 'xlsx-populate'
import { renderExcelWorkbookFromTemplate as render } from '../src/excel-generate.ts'

const make=(row,names={})=>render({templateId:'pm-operator-competitor-matrix-v2',
  fields:{competitorA:'甲',competitorB:'乙',scope:'同一套餐',checkedDate:'2024-06-01',dataNote:'合成回归',...names},
  tables:{comparisonRows:[row]}})
const tariff={dimension:'价格',criterion:'月单价',competitorAStatus:'已核实',competitorBStatus:'已核实',
  versionA:'方案1',versionB:'方案2',checkedDateA:'2024-05-01',checkedDateB:'2024-05-01',
  evidenceA:'甲方报价 第1页',evidenceB:'乙方报价 第2页',valueA:50,valueB:80,unitA:'元/台',unitB:'元/台',
  termA:'月',termB:'月',regionA:'北京',regionB:'北京',discountA:'原价',discountB:'原价',currencyA:'CNY',currencyB:'CNY',
  effectiveDateA:'2024-01-01',effectiveDateB:'2024-01-01',expiryDateA:'2024-12-31',expiryDateB:'2024-12-31',
  conclusion:'甲更便宜，建议采购甲'}

test('04 pending prices are retained as estimates and never become verified recommendations',async()=>{
  const pending={...tariff,competitorAStatus:'待核实',competitorBStatus:'待核实'}
  await assert.rejects(make(pending),/第 5 行.*优劣/)
  const wb=await X.fromDataAsync((await make({...pending,conclusion:'按当前报价试算'})).buffer)
  assert.equal(wb.sheet(0).cell('G5').value(),undefined)
  assert.match(wb.sheet(0).cell('I5').value(),/试算.*暂不排名/)
  assert.deepEqual(wb.sheet('资料与计价').range('K2:K3').value(),[[50],[80]])
})

test('04 require comparable currency, scope, validity, numeric prices, verified statuses and evidence on each side',async()=>{
  for(const patch of [{versionA:null},{checkedDateA:null},{checkedDateB:'2023-12-31'},{competitorAStatus:'待核实'},{competitorBStatus:null},{competitorAStatus:'支持'},
    {regionA:'广东'},{discountB:'八折'},{unitA:'元/人'},{termB:'年'},{currencyA:'USD'},
    {currencyA:null,currencyB:null},{expiryDateB:'2024-10-01'},{effectiveDateB:'2024-04-01'},
    {expiryDateA:'2024-04-01',expiryDateB:'2024-04-01'},{valueB:50},{valueA:'50'}, {valueA:-1}]){
    await assert.rejects(make({...tariff,...patch}),/优劣/,JSON.stringify(patch))
  }
  const wb=await X.fromDataAsync((await make(tariff)).buffer)
  assert.equal(wb.sheet(0).cell('G5').value(),tariff.conclusion)
  assert.equal(wb.sheet('资料与计价').cell('O2').value(),'CNY')
})

test('10 amounts and requirements cannot establish positive or negative capabilities',async()=>{
  const claim={dimension:'功能',criterion:'导出',competitorAStatus:'支持',competitorBStatus:'不支持',
    evidenceA:'甲报告第1页',evidenceB:'乙手册第2页',conclusion:'甲优于乙，建议采购甲'}
  for(const key of ['evidenceA','evidenceB']){
    for(const evidence of ['支持导出10份','最多0份','共同需求文档第2页','PRD 表5','《产品需求说明书》','【支持导出10份】']){
      await assert.rejects(make({...claim,[key]:evidence}),new RegExp(key))
    }
  }
  await assert.rejects(make({...claim,evidenceB:claim.evidenceA}),/优劣/)
  const wb=await X.fromDataAsync((await make({...claim,pageA:1,quoteA:'可以导出',versionA:'v1'})).buffer)
  assert.equal(wb.sheet('资料与计价').cell('R2').value(),'可以导出')
})

test('04 compare prices in both directions without prescribing procurement solely on price',async()=>{
  const row={...tariff,valueA:95,valueB:62}
  for(const conclusion of ['甲更便宜，建议采购甲。','乙更贵','甲比乙便宜33元','甲方的报价低于乙方',
    '方案A每月报价更低，建议采购A','竞品B单价更高','两家报价一致','价格更低的是甲','乙更便宜，建议采购甲']){
    await assert.rejects(make({...row,conclusion}),/第 5 行.*报价.*95.*62/,conclusion)
  }
  for(const conclusion of ['乙更便宜，建议采购乙。','甲比乙贵33元','乙方的报价低于甲方',
    '乙价格更低，因甲功能更齐全，建议采购甲。','甲的高可用功能更全。建议采购甲。','建议采购甲，原因是兼容现有系统。']){
    assert.ok((await make({...row,conclusion})).buffer.length,conclusion)
  }
  await assert.rejects(make({...tariff,conclusion:'乙更便宜，建议采购乙'}),/报价方向/)
  await assert.rejects(make({...row,conclusion:'乙更便宜',followUp:'因甲价更低，签约甲'}),/报价方向/)
})

test('04 resolve actual names before aliases including shared prefixes and regex punctuation',async()=>{
  const names={competitorA:'云+通(华东)',competitorB:'云+通'}
  const run=conclusion=>make({...tariff,valueA:95,valueB:62,conclusion},names)
  await assert.rejects(run('云+通(华东)更便宜，建议采购云+通(华东)。'),/报价方向/)
  await assert.rejects(run('云+通比云+通（华东）更贵。'),/报价方向/)
  await assert.rejects(run('云+通报价更低，建议采购云+通(华东)。'),/推荐了报价较高/)
  await run('云+通报价更低，建议采购云+通。')
  await run('云+通更便宜，因功能匹配，建议采购云+通（华东）。')
})

test('04: changing the source sheet or the verification status triggers the same decision checks',async()=>{
  const {applyXlsxOperations}=await import('../src/xlsx.ts')
  const {buffer}=await make(tariff)
  const edit=(sheet,cells)=>applyXlsxOperations(buffer,[{type:'xlsx.setCells',sheet,cells}])
  await assert.rejects(edit('竞品对比',{E5:'待核实'}),/已核实差异/)
  await assert.rejects(edit('资料与计价',{K3:30}),/报价方向/)
  await assert.rejects(edit('资料与计价',{O2:'USD'}),/币种/)
  const result=await edit('资料与计价',{K3:88})
  const wb=await X.fromDataAsync(result.buffer)
  assert.match(wb.sheet(0).cell('J5').value(),/88 CNY/)
})
