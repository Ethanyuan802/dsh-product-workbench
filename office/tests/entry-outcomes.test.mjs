import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import X from 'xlsx-populate'
import {renderExcelWorkbookFromTemplate as render} from '../src/excel-generate.ts'
import {applyXlsxOperations as edit} from '../src/xlsx.ts'
import {loadPresentationCatalog} from '../src/presentation-catalog.ts'
import {openingReview} from '../src/scenario-writing.ts'
import {reviewContent} from '../src/quality.ts'
import {reviewScenarios} from '../src/quality-scenarios.ts'
import {weeklyDocumentText} from '../../ui/workflows.js'
const Zip=createRequire(import.meta.resolve('xlsx-populate'))('jszip')
const plan={templateId:'pm-release-plan-v1',fields:{productName:'会议室管理',dataNote:'需求评审记录'},tables:{releaseRows:[
  {requirementId:'A',item:'阻止同一房间重复预约',priority:'P0',status:'待开始',planningCategory:'本版交付'},
  {requirementId:'B',item:'批量预约',priority:'P1',predecessorId:'A',planningCategory:'下版候选'}]}}
const study={templateId:'pm-operator-competitor-matrix-v2',fields:{scope:'场地预约',competitorA:'甲',competitorB:'乙',checkedDate:'2025-01-01',dataNote:'同一房间和时间'},tables:{comparisonRows:[
  {dimension:'并发预约',criterion:'两人同时提交',competitorAStatus:'支持',competitorBStatus:'不支持',evidenceA:'甲手册第7页',evidenceB:'乙手册第9页',conclusion:'甲支持冲突提示'}]}}
const overview={businessContext:'前台每天协调冲突。',currentState:'两人都可能收到回执。',keyFinding:'一间会议室只应给一人成功回执。',tradeoff:'先处理冲突，再支持批量预约。',nextAction:'同一时间并发提交。'}
const instructions=(spec,extra)=>({...spec,fields:{...spec.fields,...extra}})
const set=(sheet,cells)=>({type:'xlsx.setCells',sheet,cells})
for(const [spec,name,detail,key] of [[study,'竞品研究结论','竞品对比','G5'],[plan,'版本规划说明','版本规划','J5']]){
 test(name+' preserves an editable brief, table and dynamic row heights through subsequent edits',async()=>{
  const current=await render(instructions(spec,overview))
  const original=await X.fromDataAsync((await render(spec)).buffer)
  const book=await X.fromDataAsync(current.buffer)
  assert.equal(original.sheet(0).name(),detail)
  assert.equal(book.sheet(0).name(),name)
  assert.equal(book.sheet(1).name(),detail)
  assert.deepEqual(Object.values(overview),[2,3,4,5,6].map(i=>book.sheet(0).cell(i,2).value()))
  for(const addr of ['A4','A5','B5','C4','D2','F3'])assert.equal(book.sheet(1).cell(addr).value(),original.sheet(0).cell(addr).value())
  const edited=await edit(current.buffer,[set(name,{B2:'案'.repeat(180)}),set(detail,{[key]:'原'.repeat(243)})])
  const reread=await X.fromDataAsync(edited.buffer)
  assert.ok(reread.sheet(0).row(2).height()>book.sheet(0).row(2).height())
  assert.ok(reread.sheet(1).row(5).height()>book.sheet(1).row(5).height())
  const update=await edit(current.buffer,[set(detail,{[key]:'修改说明'})])
  assert.match(update.summary.join(''),/核对.*判断/)
  if(spec===plan)for(const item of [current,edited]){
   const zip=await Zip.loadAsync(item.buffer)
   const rel=await zip.file('xl/worksheets/_rels/sheet2.xml.rels').async('string')
   assert.match(rel,/table1.xml/)
   assert.match(await zip.file('xl/worksheets/sheet2.xml').async('string'),/tableParts/)
   assert.doesNotMatch(await zip.file('xl/worksheets/sheet1.xml').async('string'),/tableParts/)
   assert.match(await zip.file('xl/tables/table1.xml').async('string'),/ReleasePlan/)
  }
 })
}
test('Omit empty brief, preserve facts, and do not silently truncate paragraphs',async()=>{
 const data=await render(instructions(study,{businessContext:' ',currentState:null}))
 assert.equal((await X.fromDataAsync(data.buffer)).sheet(0).name(),'竞品对比')
 await assert.rejects(render(instructions(study,{businessContext:'字'.repeat(181)})),/180/)
 await assert.rejects(render(instructions(plan,{keyFinding:'a\n'.repeat(7)})),/6 行/)
 await assert.rejects(render({...instructions(study,overview),templateId:'pm-comparison-study-v1'}),/未定义/)
})
test('A timestamp on a planned activity is not proof of completion',()=>{
 const items=['下周计划整理名单。','下月拟组织培训。','预计将完成演练。','本周已编制下周安排。','下周安排已提交。'].map(text=>({text,date:'2025-01-06',ref:'会议纪要第3项',confirmed:true,own:true}))
 const result=reviewScenarios({kind:'weekly',start:'2025-01-06',end:'2025-01-12',asOf:'2025-01-15',items})
 assert.deepEqual(result.included.map(x=>x.text),items.slice(-2).map(x=>x.text))
 assert.equal(result.reference.length,3)
})
test('Weekly copy uses full, dated, current Word body only',()=>{
 const lines=['个人工作周报','报告周期 2025-01-06 至 2025-01-12','本周核实了排期。','下周跟进评审。']
 const data={lines,wordBodyOnly:true,truncated:false}
 assert.equal(weeklyDocumentText(data),lines.join('\n'))
 for(const patch of [{truncated:true},{wordBodyOnly:false},{lines:lines.slice(1)},{lines:[...lines,'附件路径 /Users/test/a.docx']},{lines:[lines[0],'本周 2025-01-12 至 2025-01-06']}])assert.equal(weeklyDocumentText({...data,...patch}),'')
})
test('Zero passes are not approvals. Keep rejecting unsupported positive verdicts including multiples of ten',()=>{
 const check=tests_description=>reviewContent('template',{templateId:'rd-acceptance',fields:{tests_description}})
 for(const s of ['17项未执行，0项通过，0项失败。','未测试，验收通过0项。','本期测试无一项通过。','零项通过。'])assert.doesNotThrow(()=>check(s))
 for(const s of ['10项通过。','验收通过10项。','0项通过，另10项通过。','0项通过但实测通过。'])assert.throws(()=>check(s),/实测|测试记录/)
})
const catalog=await loadPresentationCatalog(fileURLToPath(new URL('../assets',import.meta.url)),2000000)
for(const [id,keys] of [['rd-acceptance',['overview_facts','completion_summary','tests_description','proof_evidence_r1c1','handover_summary','decision_request']],['product-progress-roadmap',['background_conclusion','current_definition','value_conclusion','roadmap_position','delivery_summary']]]){
 test(id+' orders linked sections for discussion only without changing full template slots',async()=>{
  const fields={title:'项目',...Object.fromEntries([...keys].reverse().map(k=>[k,'示例'+k]))}
  const discussion=await catalog.prepare(id,fields,'discussion'),full=await catalog.prepare(id,fields,'full')
  const given=plan=>plan.slots.flatMap(s=>Object.keys(s).filter(k=>keys.includes(k)))
  assert.deepEqual(given(discussion),keys)
  assert.notDeepEqual(given(full),keys)
  assert.deepEqual(full.sections.map(s=>s.title),catalog.list(id).slides.map(s=>s.title))
  for(const p of [discussion,full])for(const [i,s] of p.slots.entries())for(const k of keys)if(s[k])assert.ok(s[k]===fields[k]&&p.sections[i].fields.some(f=>f.key===k))
 })
}
test('Review surfaces an internal opening or a test ID used as an observable acceptance criterion',()=>{
 const check=title=>openingReview('rd-acceptance',{title},[{title:'项目'},{completion_tasks_r1c3:'TC-01、TC-02'}]).join(' ')
 assert.match(check('验收对象与当前判断'),/首次汇报/)
 assert.match(check('验收对象与当前判断'),/只有编号/)
 assert.match(openingReview('product-progress-roadmap',{title:'方案已成稿，产品化尚未启动'},[{}]).join(' '),/首次汇报/)
})
