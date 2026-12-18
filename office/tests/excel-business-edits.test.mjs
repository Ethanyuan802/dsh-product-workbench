import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import X from 'xlsx-populate'
import { renderExcelWorkbookFromTemplate as render } from '../src/excel-generate.ts'
import { applyXlsxOperations as edit } from '../src/xlsx.ts'
const Zip=createRequire(import.meta.resolve('xlsx-populate'))('jszip')
const read=async(buffer,name=0)=>(await X.fromDataAsync(buffer)).sheet(name)
const values=(s,...keys)=>keys.map(k=>s.cell(k).value())
const set=(sheet,cells)=>({type:'xlsx.setCells',sheet,cells})
const fill=(sheet,startRow,rows)=>({type:'xlsx.fillRows',sheet,headerRow:4,templateRow:5,startRow,rows})
const sales=salesRows=>render({templateId:'sales-daily-report-v1',tables:{salesRows}})
const east={region:'东',dealCount:1,leadCount:2}
const west={region:'西',dealCount:2,leadCount:10}
const report='销售日报'
test('01 Simultaneous, backfilled and manual input use identical conversion denominators',async()=>{
  const direct=await sales([east,west])
  const expect=async({buffer},manual)=>{
    const s=await read(buffer)
    assert.deepEqual(values(s,'D6','D8','D9','G6'),[.2,.35,.25,manual])
    assert.match(s.cell('D6').formula(),/E6\/F6/)
    if(manual)assert.match(s.cell('H6').value(),/手填冲突/)
  }
  await expect(direct)
  await expect(await sales([east,{...west,conversionRate:.3}]),.3)
  for(const conversionRate of [undefined,.3]){
    const base=await sales([east,{region:'西',...(conversionRate?{conversionRate}:{})}])
    const fixed=await edit(base.buffer,[set(report,{E6:2}),fill(report,6,[{有效线索数:10}])])
    await expect(fixed,conversionRate)
    if(conversionRate){
      assert.match(fixed.summary.join(' '),/冲突.*G6/)
      const reverted=await edit(fixed.buffer,[set(report,{E6:null,F6:null})])
      assert.deepEqual(values(await read(reverted.buffer),'D6','D8','D9','H6'),[.3,.4,'缺少有效分母','手填'])
    }
  }
})
test('02/20 Impossible counts and duplicate normalized regions stop before serialization',async()=>{
  const base=await sales([east,west])
  await assert.rejects(sales([{...east,dealCount:20},west]),/第 5 行.*E5.*F5.*暂停/)
  await assert.rejects(sales([east,west,{...west,region:' 西　'}]),/重复.*6、7/)
  for(const [cells,error] of [[{E5:20},/第 5 行.*E5.*F5.*暂停/],[{F5:null},/成对/],[{E5:-1},/E5/],[{F5:2.1},/F5/],[{A6:'东'},/重复.*5、6/]]){
    const stages=[]
    await assert.rejects(edit(base.buffer,[set(report,cells)],s=>stages.push(s)),error)
    assert.ok(!stages.includes('serialize'))
  }
  const fixed=await edit(base.buffer,[set(report,{E5:2})])
  assert.equal((await read(fixed.buffer)).cell('D9').value(),4/12)
  assert.equal((await read(base.buffer)).cell('D9').value(),.25)
})
test('03 Release edits validate the entire graph, including same-day cycles, while preserving approval',async()=>{
  const fields={productName:'样品',dataNote:'合成'}
  const releaseRows=['A','B','C'].map((requirementId,i)=>({requirementId,item:'任务'+i,priority:'P0',status:'待开始',
    approvalStatus:'已批准',planningCategory:'本版交付',startDate:'2026-12-01',endDate:'2026-12-01',estimatedDays:.5,
    predecessorId:[null,'A','B'][i]}))
  const {buffer}=await render({templateId:'pm-release-plan-v1',fields,tables:{releaseRows}})
  const run=cells=>edit(buffer,[set('版本规划',cells)])
  for(const [cells,error] of [[{N5:'B'},/循环依赖.*A → B → A.*不可执行/],[{N5:' c '},/A → C → B → A/],
    [{A7:' a '},/重复.*5、7/],[{H5:null},/第 5 行.*执行状态/],[{H5:'　'},/执行状态/],[{N5:'a'},/自身依赖/]]){
    await assert.rejects(run(cells),error)
  }
  const fixed=await run({N5:'B',N6:null})
  assert.deepEqual(values(await read(fixed.buffer),'M5','R5','R6','S5'),['已批准','正常','无前置','已承诺'])
  assert.deepEqual(values(await read(buffer),'M5','N5','S5'),['已批准',undefined,'已承诺'])
})
test('12 Blank acceptance form gains full validations, evidence formulas and movable totals',async()=>{
  const {buffer}=await render({templateId:'pm-requirements-v1',fields:{blankTemplate:true},tables:{requirementRows:[]}})
  const name='需求与验收'
  const first=await edit(buffer,[fill(name,5,['甲','乙'].map(需求编号=>({需求编号,验收结果:'通过'})))])
  const s=await read(first.buffer)
  assert.deepEqual(values(s,'K5','K6','A7','G7','H7'),['待补证','待补证','全表 2 条','申报通过 2 条','待补证 2 条'])
  for(const r of [5,6]){
    assert.match(s.cell('K'+r).formula(),new RegExp('G'+r))
    for(const c of ['G','D'])assert.equal(s.cell(c+r).dataValidation().type,'list')
  }
  const next=await edit(first.buffer,[set(name,{A7:'丙',G7:'通过',H5:'证据1',J5:'核查1'})])
  const t=await read(next.buffer)
  assert.deepEqual(values(t,'K5','K7','A8','G8','H8','J8'),['已填记录','待补证','全表 3 条','申报通过 3 条','待补证 2 条','已填记录 1 条'])
  const xml=await (await Zip.loadAsync(next.buffer)).file('xl/worksheets/sheet1.xml').async('string')
  assert.deepEqual(xml.match(/<autoFilter [^>]+>/gu),['<autoFilter ref="A4:K7"/>'])
  await assert.rejects(edit(next.buffer,[set(name,{G6:'合格'})]),/G6/)
})
test('13 Reconciliation counts literal values, including zero, and isolates the independent delta',async()=>{
  const study=dailyRows=>render({templateId:'pm-comparison-study-v1',
    fields:{scope:'区域',competitorA:'甲',competitorB:'乙',checkedDate:'2024-03-01',dataNote:'合成'},
    tables:{comparisonRows:[{dimension:'形态',criterion:'周期',descriptionA:'常驻',descriptionB:'按需'}],
      usageRows:[{mode:'常驻',instances:2,days:30,dailyPoints:5},{mode:'按需',instances:2,days:1,dailyPoints:5}],
      dailyRows,questionRows:[],summaryRows:[]}})
  const name='使用方式'
  const base=await study([{day:1,pointsA:10}])
  const a=await read(base.buffer,name)
  assert.deepEqual(values(a,'H5','H6','K5','L5','K6','L6'),['部分核对（独立数据 1/30 天），合计一致','纯推导（独立数据 0/30 天）',1,0,0,'待确认'])
  const next=await edit(base.buffer,[set(name,{B19:0,C19:0})])
  const b=await read(next.buffer,name)
  assert.deepEqual(values(b,'K5','L5','K6','L6'),[2,-10,1,0])
  assert.match(b.cell('H5').value(),/部分核对.*2\/30.*相差10点/)
  const full=await study(Array.from({length:30},(_,i)=>({day:i+1,pointsA:10})))
  for(const bytes of [full.buffer,(await edit(full.buffer,[set(name,{A5:'常驻乙'})])).buffer]){
    const s=await read(bytes,name)
    assert.deepEqual(values(s,'H5','K5','L5'),['完整核对（独立数据 30/30 天），合计一致',30,0])
  }
})
test('14/19 Missing task names and calendar dates keep consistent meaning after edits',async()=>{
  const {buffer}=await render({templateId:'project-schedule-v1',tables:{taskRows:[{owner:'A'},{owner:'B'}]}})
  const changed=await edit(buffer,[set('项目排期',{B5:'C'})])
  for(const data of [buffer,changed.buffer])assert.equal((await read(data)).cell('A7').value(),'全表 0 条（另有 2 条缺任务名）')
  const contact=dates=>render({templateId:'customer-followup-v1',tables:{customerRows:dates.map(lastContactDate=>({customerName:'甲',lastContactDate}))}})
  for(const bad of ['2026-02-30','2025-02-29','1900-02-29'])await assert.rejects(contact([bad]),/lastContactDate/)
  const base=await contact(['2024-02-29','2024-03-01'])
  const s=await read(base.buffer)
  assert.equal(s.cell('D6').value()-s.cell('D5').value(),1)
  assert.equal(s.cell('D5').style('numberFormat'),'yyyy-mm-dd')
  await assert.rejects(edit(base.buffer,[set('客户跟进',{D5:'2026-02-30'})]),/D5/)
  const result=await edit(base.buffer,[set('客户跟进',{D5:'2024-02-28'})])
  assert.equal((await read(result.buffer)).cell('D5').value(),s.cell('D6').value()-2)
})
