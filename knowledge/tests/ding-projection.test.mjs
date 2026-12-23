import test from 'node:test'
import assert from 'node:assert/strict'
import X from 'xlsx-populate'
import {readForm} from '../src/fill-sheet.ts'
import {buildTaskTable} from '../src/ding-table.ts'
import {planTaskCells,checkCellDraft,exportCellDraft} from '../src/ding-projection.ts'

async function fixture(populate){
  const book=await X.fromBlankAsync()
  const s=book.sheet(0).name('工作安排')
  populate(s)
  return readForm(await book.outputAsync(),new AbortController().signal,'工作安排')
}
function week(s){
  s.range('A1:F1').merged(true).value('项目周报')
  s.range('A3:F3').value([['序号','产品名称','本周进展','风险','下周计划','预算']])
  s.range('A4:B5').value([[1,'AI协作台'],[2,'其他产品']])
}
function matrix(s,merged=false){
  s.range('A2:F2').value([['编号','模块','一级功能','二级功能','功能描述','工时']])
  for(const i of [3,12]){
    const label=i===3?'产品一':'AI协作台'
    if(merged)s.range('B'+i+':B'+(i+8)).merged(true).value(label)
    else s.cell('B'+i).value(label)
    for(let j=i;j<i+9;j+=3)s.cell('C'+j).value('业务组'+j)
  }
  s.range('D3:E20').value('XXX')
  s.range('A21:F21').merged(true).value('说明文字')
}
const area=Array.from({length:9},(_,i)=>12+i)
const slots=area.flatMap(i=>['D'+i,'E'+i])
test('continuous service sections inherit headings without touching input; footer merges do not invalidate matching rows',async()=>{
  const form=await fixture(matrix)
  const before=[...form.cells]
  const notice='请各产品填写DE列。'
  const initial=planTaskCells(form,'',notice)
  assert.equal(initial.scope,'all')
  assert.deepEqual(initial.targets,[])
  assert.match(initial.targetReason,/项目|行号/u)
  for(const q of ['只填 AI 协作台','只填AI协作台，填写D、E列','只填 AI 协作台模块的二级功能和功能描述','D12:E20','第12至20行，填DE列']){
    const t=planTaskCells(form,q,notice)
    assert.deepEqual(t.selectedRows,area,q+' '+t.targetReason)
    assert.deepEqual(t.targets,slots,q)
    assert.deepEqual(t.selectedColumns,['D','E'])
    assert.equal(t.rows[8].cells.B,'AI协作台')
    assert.equal(t.rows[8].cells.C,'业务组18')
  }
  assert.deepEqual([...form.cells],before)
})
test('a named merged module is a qualifier, not a target column; vague or unknown modules never absorb other teams',async()=>{
  const form=await fixture(s=>matrix(s,true))
  const notice='仅填写 D3:E20'
  for(const q of ['只填AI协作台模块','只填 AI协作台 模块的二级功能和功能描述']){
    assert.deepEqual(buildTaskTable(form,q).selectedRows,area)
    assert.deepEqual(planTaskCells(form,q,notice).targets,slots)
  }
  for(const q of ['只填D和E列','请填写业务产品A的D、E列','把协作台这部分填好','补全AI桌面，只填D、E列','帮我填产品线A的D、E列','只填不存在的模块','我负责的部分','只填第10至13行的AI协作台']){
    const t=planTaskCells(form,q,notice)
    assert.deepEqual(t.targets,[],q)
    assert.ok(t.targetReason,q)
  }
})
test('row and column constraints are intersected, including a single cell and headers',async()=>{
  const form=await fixture(week)
  for(const [q,n,targets] of [
    ['只填第4行','单独填E4',['E4']],['只填AI协作台','请填写本周进展和下周计划',['C4','E4']],
    ['只填C和E列','仅填第4行',['C4','E4']],['只填第4行','请填写C:E',['C4','D4','E4']],
    ['仅填 AI 协作台','请填C4:E5',['C4','D4','E4']],['只填第4行','请填写第4行的下周计划',['E4']],
    ['只填第4行','请填写工作安排!E4',['E4']],['仅填第4行','填写 C列和E列，不填预算',['C4','E4']],
    ['只填第4行','版本V2，填写C列。费用留空。',['C4']]
  ]){
    const t=planTaskCells(form,q,n)
    assert.deepEqual(t.targets,targets,q+' / '+n+' / '+t.targetReason)
  }
})
test('negations, out-of-scope columns, multi-area notices and row conflicts return actionable reasons',async()=>{
  const form=await fixture(week)
  for(const [q,n] of [
    ['填E4','填写C列'],['第5行','第4行'],['第4行','不要填D列'],['第4行','请填C4:E4和C5:E5'],
    ['只填第4行','请填C列至F列'],['请填E4','只填第5行'],['只填第4行','请填其他页!E4'],
    ['只填第4行','填C4和E4'],['只填第4行','请填写F列'],['只填第4行','请填C4:F5'],
    ['只填第4行','请填C列，不填D列'],['请填C4','请填写第4行的下周计划'],
    ['第4行','请填写预算'],['填第4行预算',''],['第4行','请填第4行的联系方式'],['不填C4','填第4行']
  ]){
    const t=planTaskCells(form,q,n)
    assert.deepEqual(t.targets,[],q+' / '+n)
    assert.ok(t.targetReason)
  }
})
test('one-line report defaults to visible blanks; formulas, hidden and existing values are not implicitly suggested',async()=>{
  const form=await fixture(s=>{
    s.range('A2:E2').value([['项目名称','本周进展','问题','下周计划','其他内容']])
    s.cell('A3').value('项目甲')
    s.cell('B3').value('完成部分工作')
    s.cell('C3').formula('1+2')
    s.column('E').hidden(true)
  })
  assert.deepEqual(planTaskCells(form,'','请填写周报').targets,['D3'])
  assert.deepEqual(planTaskCells(form,'请更新B3','').targets,['B3'])
  assert.deepEqual(planTaskCells(form,'请更新C3','').targets,[])
  assert.deepEqual(planTaskCells(form,'请填E3','').targets,[])
  assert.deepEqual(planTaskCells({...form,protectedSheet:true},'填写D3','').targets,[])
})
test('review-only export preserves original values, checks allowed addresses and flags missing evidence',async()=>{
  const form=await fixture(week)
  const t=planTaskCells(form,'只填第4行','填写C、E列')
  const result=(...cells)=>checkCellDraft(t,JSON.stringify({cells}),false)
  const ok={address:'C4',text:'已开展讨论',ref:'S1'}
  const cells=result(ok)
  assert.equal(cells[0].ref,'S1')
  assert.equal(cells[1].text,'')
  assert.match(cells[1].ref,/待核/u)
  for(const bad of [{...ok,address:'D4'},{...ok,address:'E5'},{...ok,text:'=2+3'},{...ok,text:'＠SUM(1)'},{...ok,text:'待填写'}])
    assert.throws(()=>result(bad))
  assert.throws(()=>result(ok,ok))
  const out=await exportCellDraft({sheet:'工作安排',cells})
  const review=(await X.fromDataAsync(Buffer.from(out.base64,'base64'))).sheet(0)
  assert.equal(review.name(),'核对稿')
  assert.equal(review.cell('B2').value(),'C4')
  assert.equal(review.cell('E2').value(),ok.text)
  assert.equal(review.cell('G3').value(),'待补充')
  assert.ok(!form.cells.has('C4'))
})
