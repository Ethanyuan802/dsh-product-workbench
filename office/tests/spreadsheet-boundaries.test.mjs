import test from 'node:test'
import assert from 'node:assert/strict'
import X from 'xlsx-populate'
import { renderExcelWorkbookFromTemplate as render } from '../src/excel-generate.ts'
import { applyXlsxOperations as apply } from '../src/xlsx.ts'
const meta={productName:'样品',dataNote:'合成测试'}
const set=(cells,sheet='甲')=>({type:'xlsx.setCells',sheet,cells})
const fill=(rows,startRow=2)=>({type:'xlsx.fillRows',sheet:'甲',rows,startRow})
const open=async buffer=>(await X.fromDataAsync(buffer)).sheet(0)

test('M21 same target across operations is rejected before serialization, including clears and no-op fills',async()=>{
  const book=await X.fromBlankAsync()
  for(const sheet of [book.sheet(0).name('甲'),book.addSheet('乙')]){
    sheet.range('A1:B1').value([['姓名','编号']])
    sheet.cell('A2').value('原文')
  }
  const input=await book.outputAsync()
  for(const operations of [
    [set({a2:'甲'}),set([{cell:'A2',value:'乙'}])],
    [set({A2:null}),fill([{'@a':'丙'}])],
    [fill([{姓名:'原文'}]),set({a2:null})],
    [fill([{姓名:'甲'},{姓名:'乙'}]),fill([{'@A':'丙'}],3)]
  ]){
    const stages=[]
    await assert.rejects(apply(input,operations,s=>stages.push(s)),/操作 1 和 2.*甲!A[23]/u)
    assert.ok(!stages.includes('serialize'))
  }
  const result=await apply(input,[set({a2:null}),set({A2:'同址异表'},'乙'),fill([{编号:0}]),set({A3:'新行'})])
  const reopened=await X.fromDataAsync(result.buffer)
  assert.equal(reopened.sheet('甲').cell('A2').value(),undefined)
  assert.equal(reopened.sheet('乙').cell('A2').value(),'同址异表')
  assert.equal(reopened.sheet('甲').cell('B2').value(),0)
  assert.equal(reopened.sheet('甲').cell('A3').value(),'新行')
  assert.equal((await open(input)).cell('A2').value(),'原文')
})

test('M13 wrapped declarations and dated placeholders do not establish a source for either comparison template', async()=>{
  for(const own of [true,false]){
    const make=patch=>render({
      templateId:own?'pm-competitor-matrix-v1':'pm-operator-competitor-matrix-v2',
      fields:own?{...meta,competitorA:'甲'}:{competitorA:'甲',competitorB:'乙',scope:'试点',checkedDate:'2024-02-29',dataNote:'合成测试'},
      tables:{comparisonRows:[{dimension:'功能',criterion:'导出',competitorAStatus:'不支持',
        ...own?{ownStatus:'支持',ownEvidence:'手册第2页'}:{competitorBStatus:'支持',evidenceB:'[报告B]'},...patch}]},
    })
    for(const marker of [null,'','【待核实】','[无证据]','【无】','待补充（2026年12月）','待提供1','《暂无依据》','【待确认】第1页']){
      await assert.rejects(make({evidenceA:marker}),/evidenceA/)
      await assert.rejects(make({referenceIdA:marker}),/evidenceA/)
    }
    for(const patch of [{evidenceA:'《测试报告》'},{referenceIdA:'REP-123'},{competitorAStatus:'待核实',evidenceA:null}]){
      assert.ok((await make(patch)).buffer.length)
    }
  }
})

const release=async()=> (await render({templateId:'pm-release-plan-v1',fields:meta,tables:{releaseRows:[0,1].map(i=>({
  requirementId:'R'+(i+1),item:'事项'+i,priority:'P0',status:'已完成',approvalStatus:'已批准',planningCategory:'本版交付',
  startDate:i?'2026-12-03':'2026-12-01',endDate:i?'2026-12-04':'2026-12-02',predecessorId:i?'R1':null,
  estimatedDays:i,evidence:i?'验收单1':'【无】',verificationRecord:i?'【未知】':'复核单2'
}))}})).buffer
const edit=async(input,cells)=>(await apply(input,[set(cells,'版本规划')])).buffer
const values=(s,...addresses)=>addresses.map(a=>s.cell(a).value())

test('D22 D23 invalid boundaries and wildcard IDs do not resolve a dependency, valid dates recover',async()=>{
  const input=await release()
  for(const [addr,val] of [['G5',60],['G5',46020.5],['G5',2958466],['G5',46356],['F6',60],['F6',46361],['G5','文本']]){
    const s=await open(await edit(input,{[addr]:val}))
    assert.match(s.cell('Q'+addr.slice(1)).value(),/日期异常|日期倒序/)
    assert.deepEqual(values(s,'D2','R6'),['日期异常','待核实'])
  }
  for(const cells of [{G5:null},{F6:null},{N6:'R*1'},{N6:'R?'},{N6:'R~1'}]){
    assert.equal((await open(await edit(input,cells))).cell('R6').value(),'待核实')
  }
  const conflict=await edit(input,{G5:46360})
  assert.equal((await open(conflict)).cell('R6').value(),'前置冲突')
  assert.equal((await open(await edit(conflict,{G5:46358}))).cell('R6').value(),'正常')
})

test('M12 D22 D25 proof markers, whitespace IDs, pasted estimates and withdrawn items have consistent totals',async()=>{
  const input=await release()
  assert.deepEqual(values(await open(input),'P5','P6','I7','S5'),['待补证','待核验',1,'已承诺'])
  for(const blank of ['   ','　','\t','\u00a0']){
    const s=await open(await edit(input,{A5:blank,I6:'三天',H5:'已取消'}))
    assert.deepEqual(values(s,'P5','P6','Q5','Q6','I7','J2','S5'),['未申报','待核验','缺任务编号','人日异常','人日异常','可见人日 人日异常','未承诺'])
    for(const a of ['H2','A7'])assert.match(s.cell(a).value(),/2 条（缺任务编号）/)
  }
  const filtered=await X.fromDataAsync(input)
  filtered.sheet(0).row(6).hidden(true)
  const one=await open(await edit(await filtered.outputAsync(),{A5:'　',I5:''}))
  assert.deepEqual(values(one,'H2','J2','I7'),['当前筛选 1 条（全表有缺号）','可见人日 待补估算','待补估算'])
  const s=await open(await edit(input,{I5:null,H6:'不适用',K5:'记录1'}))
  assert.deepEqual(values(s,'P5','I7','J2','S6'),['已填记录','待补估算','可见人日 待补估算','未承诺'])
})
