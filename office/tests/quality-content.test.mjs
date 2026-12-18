import test from 'node:test'
import assert from 'node:assert/strict'
import { reviewContent } from '../src/quality.ts'
import { reviewScenarios } from '../src/quality-scenarios.ts'
import { apply } from '../../index.js'
import { tasks } from '../../presets/tasks.js'
import { materials } from '../../presets/materials.js'

const check=(kind,raw)=>reviewContent(kind,raw).join('\n')
const document=(title,...content)=>check('document',{title,blocks:content.map(s=>typeof s==='string'?{type:'paragraph',text:s}:s)})
const template=(templateId,pages)=>check('template',{templateId,slots:Array.from({length:15},(_,i)=>pages[i+1]??{})})
const launch=pages=>template('product-launch-plan',pages)
const acceptance=pages=>template('rd-acceptance',pages)
const deck=(...parts)=>check('deck',{slides:parts.map(body=>({type:'key-message',title:'业务汇报',body}))})
const assertWarn=(s,...patterns)=>patterns.forEach(p=>assert.match(s,p))

test('D01: row evidence has no effect on the next acceptance row',()=>{
  const r={completion_tasks_r1c5:'合成演示已验证',completion_tasks_r1c4:'流程说明',completion_tasks_r2c5:'已验证',completion_tasks_r2c4:'待提供'}
  assert.throws(()=>acceptance({7:r}),/第7页 completion_tasks_r1c5.*同一行/s)
  r.completion_tasks_r1c4='实测记录 TR-102'
  assert.throws(()=>acceptance({7:r}),e=>e.message.includes('r2c5')&&!e.message.includes('r1c5'))
  r.completion_tasks_r2c5='待验证'
  assert.equal(acceptance({7:r}),'')
  assert.throws(()=>acceptance({9:{outcomes_results_r1c3:'合成演示已验证',outcomes_results_r1c4:'待确认'}}),/r1c3/)
  assert.throws(()=>template('product-delivery-plan',{3:{experience_overview:'链路已按设计打通'}}),/第3页/)
  assert.equal(document('验收标准','完成后若测试通过，再进入评审。'),'')
})

test('D01: a file, title or arbitrary ID alone is not a test record',()=>{
  const run=(proof,status='已通过')=>acceptance({7:{completion_tasks_r1c4:proof,completion_tasks_r1c5:status}})
  for(const ref of ['流程说明.docx','《流程说明》','PRD-001','TR-01 未测试','未测试 TR-01','TR-01 无记录','测试流程说明.docx','https://example.org/PRD-001'])
    assert.throws(()=>run(ref),/同一行/,ref)
  for(const ref of ['TR-01','实测记录 TR-100','《实测表》','实测表.xlsx','验证记录 #34','测试报告.pdf','测试日志-15'])
    assert.equal(run(ref),'',ref)
  assert.equal(run('','已通过测试（TR-01）'),'')
  assert.throws(()=>run('','已通过测试（TR-01 未测试）'),/同一行/)
  assert.equal(acceptance({12:{review_review_r1c4:'决议-1'}}),'')
})

test('D01: distinguish completed tests from conditional statements and unrelated decisions',()=>{
  const run=status=>acceptance({7:{completion_tasks_r1c5:status,completion_tasks_r1c4:'未提供测试记录'}})
  for(const status of ['验证通过','验收通过','已通过验收','已通过测试','测试合格','全部用例已通过','通过（拟验收）','测试通过。其余待验证。','若复核通过后发布。联调通过。'])
    assert.throws(()=>run(status),/同一行/,status)
  for(const status of ['未测试','未通过测试','尚未通过验收','未验证通过','测试未通过','测试不合格','没有验证通过','流程完成不代表测试通过','测试通过率','若测试通过，再进入评审。','测试通过后可发布','预期为验证通过','拟通过验收','已通过审批','已完成','通过自动化测试工具采集数据'])
    assert.equal(run(status),'',status)
  const summary=completion_summary=>acceptance({7:{completion_summary}})
  assert.throws(()=>summary('测试通过。其余待验证。'),/completion_summary/)
  assert.throws(()=>summary('全部用例已通过'),/completion_summary/)
  assert.throws(()=>summary('第一项验收通过，第二项待验证。'),/completion_summary/)
  assert.equal(summary('测试通过，测试报告 TR-21。另一个批次未测试。'),'')
  assert.equal(summary('如果测试通过，再进入下一步。其余未测试。'),'')
  assert.throws(()=>summary('第一项测试通过，见 TR-01。第二项测试通过。'),/completion_summary/)
})

test('D01: unresolved observations and untested gates cannot clear acceptance',()=>{
  const base={id:'发',observed:'可发布',ref:'TR-01',environment:'预发布'}
  const run=(patch={},options={})=>reviewScenarios({kind:'acceptance',checks:[{id:'发',expected:'可发布'}],records:[{...base,...patch}],...options})
  for(const patch of [{ref:'流程说明.docx'},{ref:'《流程说明》'},{ref:'PRD-001'},{ref:'TR-01 无记录'},{ref:'未测试 TR-01'},{ref:'TR-01 未测试'},
    {environment:'无记录'},{environment:'环境无记录'},{environment:'未测试'},{observed:'无记录'},{observed:'未测试'},{observed:'待测'}]){
    assert.equal(run(patch).results[0].status,'待验证',JSON.stringify(patch))
    assert.deepEqual(run(patch).unresolved,['发'])
  }
  assert.equal(run({observed:'未发布'}).results[0].status,'记录不符')
  assert.equal(run({ref:'实测表.xlsx'}).results[0].status,'记录相符')
  assert.match(run().scope,/未验证凭据真伪/)
  const gates={范围:'决议-1',测试:'流程说明.docx',物料审核:'审批-21',留存规则:'纪要-2',留存验证:'TR-02 未测试'}
  assert.deepEqual(run({},{stage:'release',retention:true,gates}).gaps,['测试','留存验证'])
  assert.deepEqual(run({},{stage:'release',retention:true,gates:{...gates,测试:'TR-01',留存验证:'实测表.xlsx'}}).gaps,[])
})

test('D01 R09 Q02 W05: match observations by identity and environment, report only supplied records',()=>{
  const spec={kind:'acceptance',checks:[{id:'甲-流程',expected:'已发布'},{id:'乙-流程',expected:'已发布'}],stage:'pilot',retention:true}
  const blank=reviewScenarios(spec)
  assert.deepEqual(blank.results.map(r=>r.status),['待验证','待验证'])
  const record={id:'甲-流程',ref:'TR-71',environment:'预发布 v1',observed:'已发布'}
  const partial=reviewScenarios({...spec,records:[record]})
  assert.deepEqual(partial.results.map(r=>r.status),['记录相符','待验证'])
  assert.deepEqual(partial.gaps,['必填字段','去重键','冲突取值','规则版本','研发验证','留存规则','留存验证'])
  const all=reviewScenarios({...spec,gates:{留存规则:'决议-1'},records:[record,{...record,id:'乙-流程',observed:'未发布'}]})
  assert.deepEqual(all.unresolved,['乙-流程'])
  assert.equal(all.retention.exception,'未提供')
  assert.ok(all.gaps.includes('留存验证'))
  for(const ref of ['','待确认','目标流程','无记录'])assert.equal(reviewScenarios({...spec,records:[{...record,ref}]}).results[0].status,'待验证')
  assert.throws(()=>reviewScenarios({...spec,records:[record,record]}),/唯一编号/)
})

test('P02 W01 W03 W21: conflicts identify precise locations, leave normal text and negative examples intact',()=>{
  assert.throws(()=>document('个人周报','停用后回收容器与结果，结果保留期限待定。'),/blocks\[0\].text.*容器/)
  assert.throws(()=>reviewContent('workbook',{templateId:'pm-release-plan-v1',tables:{releaseRows:[{item:'回收容器和结果',riskDependencies:'暂缓删除'}]}}),/releaseRows\[0\].item/)
  assert.throws(()=>document('PRD','初稿待评审','评审结论：需求成立。'),/初步判断/)
  assert.throws(()=>document('PRD','只提示缺字段。','系统去重并补齐缺失字段。'),/补录/)
  for(const s of ['去重并并列缺字段','去重并并列列出缺字段','去重并列列出缺失字段'])assert.throws(()=>document('周报',s),/重复字词/)
  assert.equal(document('周报','回收容器，结果保留期限待定。容器对反馈去重，并逐条列出缺失字段。'),'')
  assert.equal(document('实验室教学','容器洗涤及回收说明。','测试通过后提交，回放是可选课程。'),'')
  assert.equal(document('数据治理','不回收结果，结果留存七天。'),'')
  assert.equal(check('workbook',{templateId:'sales-daily-report-v1',tables:{salesRows:[{region:'测试通过'}]}}),'')
})

test('D02 D05 D06 D07 D12 D13: do not infer billing outcomes from examples or instance-days',()=>{
  assert.throws(()=>document('周报','重试扣点规则待确认','下周重试后两种方式账单均30点。'),/无重试基准/)
  assert.equal(document('周报','重试扣点规则待确认','无重试基准为30点，重试后仅记录实扣差异。'),'')
  assert.throws(()=>deck('两种方式互斥','合计按30点认定，每实例每天1点。'),/互斥/)
  assert.equal(deck('两种方式互斥，各30点，不合计。每实例每天1点。'),'')
  assertWarn(deck('重试扣点待确认','同一实例同一天不重复计点','设置上限30点','30实例日等于并发30','连续使用30天视为一个长任务'),/上报|重放/,/封顶/,/峰值/,/每天可用/)
})

test('D05 D06 D07 D08 D12 D13 D14: exclusive selection, rates and half-open windows',()=>{
  const quote={basis:'point',price:2},a={id:'A',instances:30,days:1,dailyPoints:1,quote,continuity:'daily'},b={...a,id:'B',instances:1,days:30,continuity:'task'}
  const calculate=(modes,rules)=>reviewScenarios({kind:'usage',modes,rules})
  let r=calculate([{...a,selected:true},b])
  assert.deepEqual(r.modes.map(m=>m.amount),[60,60])
  assert.equal(r.selectedAmount,60)
  assert.equal(r.modes[0].peak,null)
  assert.deepEqual(r.modes[0].expected,{baseline:30,replay:null,retry:null,crossDayRetry:null})
  assert.notEqual(r.modes[0].continuity,r.modes[1].continuity)
  assert.throws(()=>calculate([{...a,selected:true},{...b,selected:true}]),/只能选一个/)
  r=calculate([{...a,instances:20,selected:true},b],{replay:0,retry:1})
  assert.equal(r.selectedPoints,20)
  assert.deepEqual(r.modes[0].expected,{baseline:20,replay:20,retry:21,crossDayRetry:null})
  assert.equal(calculate([{...a,instances:31}]).modes[0].points,31)
  assert.equal(calculate([{...a,quote:{basis:'instanceMonth',reserved:2,months:3,price:7}}]).modes[0].amount,42)
  assert.equal(calculate([{...a,quote:{basis:'instanceMonth',price:7}}]).modes[0].amount,null)
  const t=['08','09','10'].map(h=>'2026-12-01T'+h+':00:00+08:00')
  assert.equal(calculate([{...a,windows:[[t[0],t[2],30]]}]).modes[0].peak,30)
  assert.equal(calculate([{...a,windows:[[t[0],t[1],15],[t[1],t[2],15]]}]).modes[0].peak,15)
  assert.throws(()=>calculate([{...a,windows:[[t[1],t[0],1]]}]),/结束晚于开始/)
})

test('Q01 Q02 Q03 W16 W18 W19 W20: preserve page-specific open items and role boundaries',()=>{
  assertWarn(template('product-delivery-plan',{2:{situation_definition:'客户与正式范围待确认'},3:{experience_main_r1c1:'结果留存期限 P0',experience_notes:'仅验收流程与计点'},5:{marketing_strategy:'推广地区及协同安排待确认'},8:{appendix_evidence:'六项已齐'}}),/第2页/,/第5页/,/仍为草稿/,/留存/)
  assertWarn(template('product-progress-roadmap',{7:{value_scenario_a:'闭环可回放'}}),/回放/)
  assert.equal(template('product-progress-roadmap',{7:{value_scenario_a:'闭环可回放，试验环境，回放记录 TR-18'}}),'')
  assert.match(launch({4:{deployment_mode:'每实例独立容器承载'}}),/容器映射/)
  assert.throws(()=>acceptance({12:{review_review_r1c2:'待确认',review_review_r1c3:'待确认',review_review_r1c4:'按每实例每天1点计量'}}),/未提供专家/)
  assert.equal(acceptance({12:{review_review_r1c4:'未提供预审记录'}}),'')
  assert.throws(()=>acceptance({4:{requirements_main_r1c1:'运营（具体部门待确认）'}}),/提出部门/)
  assert.equal(acceptance({4:{requirements_main_r1c1:'市场部',requirements_summary:'运营上传，登记号 RD-45'}}),'')
  for(const data of [{staffing_team_r1c2:'产品经理'},{staffing_staff_r1c1:'流程助手（系统）'},{staffing_staff_r1c4:'按实例计点'}])assert.throws(()=>template('product-delivery-plan',{6:data}),/人数栏|人员表/)
  assert.equal(template('product-delivery-plan',{6:{staffing_team_r1c2:'2人',staffing_team_r1c4:'待确认'}}),'仍为草稿，请按正文复查未决项，附录不能替代正文。第6页 staffing_team_r1c4')
})

test('P09 D08 W17: release requires separate test and asset evidence, pricing page stands alone',()=>{
  const pages={3:{function_rollout:'试点用户，12月',function_capabilities:'测试待确认'},6:{readiness_summary:'物料审核待确认'},7:{decision_request:'三项规则已定'}}
  assertWarn(launch(pages),/无法判断是否具备放行条件/,/测试结论/,/物料审核/)
  assert.throws(()=>launch({...pages,7:{decision_request:'已具备放行条件'}}),/无法判断/)
  pages[7].decision_request='两种计点方式互斥，提请决策'
  assert.throws(()=>launch(pages),/第5页 pricing_summary/)
  pages[5]={pricing_summary:'两种计点方式互斥，择一测算，不合计'}
  pages[9]={cost_cost_r1c3:'方式A，30点',cost_cost_r2c3:'方式B，30点'}
  assert.throws(()=>launch(pages),/第9页/)
  pages[9]={cost_cost_r1c3:'方式A，30点，已选',cost_cost_r2c3:'方式B，30点，未选'}
  assert.match(launch(pages),/无法判断/)
  pages[3].function_capabilities='测试通过，测试报告 TR-21'
  pages[6]={readiness_summary:'物料审核通过',readiness_assets_r1c4:'通过',readiness_assets_r1c6:'AR-12'}
  assert.equal(launch(pages),'')
  pages[7].decision_request='已具备放行条件'
  for(const statement of ['测试通过，测试报告 0 份','待测试 TR-1','TR-1','测试失败 TR-1','未通过 TR-1','若测试通过，附报告 TR-1','已通过。其他批次 TR-1']){
    pages[3].function_capabilities=statement
    assert.throws(()=>launch(pages),/无法判断/,statement)
  }
  pages[3].function_capabilities='测试通过，测试报告 TR-21 缺陷0项'
  assert.equal(launch(pages),'')
  for(const invalid of [
    {readiness_summary:'物料审核未通过'},{readiness_summary:'物料审核不通过'},{readiness_summary:'尚未完成审核'},
    {readiness_summary:'物料审核通过后再发'},{readiness_summary:'尚未通过审核'},{readiness_assets_r1c4:'不通过'},
    {readiness_assets_r1c4:'已驳回'},{readiness_assets_r1c4:'待确认'},{readiness_assets_r1c4:'未通过'},
    {readiness_assets_r1c6:'AR-12 已作废'},{readiness_assets_r2c4:'不通过',readiness_assets_r2c6:'AR-13'},
    {readiness_assets_r2c1:'另一件物料',readiness_assets_r2c4:'通过'}
  ])assert.throws(()=>launch({...pages,6:{...pages[6],...invalid}}),/物料审核意见和记录/,JSON.stringify(invalid))
})

test('W06 W09 W14: all source rows remain traceable, independent grouping and missing-field checks',()=>{
  const rows=Array.from({length:10},(_,i)=>({id:String(i+1),key:'G'+(i<3?0:i),missing:i===3||i===4?['姓名']:[]}))
  let result=reviewScenarios({kind:'sample',rows,queries:5,minutes:40})
  assert.deepEqual(result.sourceGroups[0],['1','2','3'])
  assert.deepEqual(result.missing.map(x=>x.id),['4','5'])
  assert.equal(result.retained,8)
  assert.equal(result.sourceCount,10)
  assert.equal(result.grouping,null)
  const improved=reviewScenarios({kind:'sample',rows,queries:2,minutes:32})
  assert.ok(improved.queriesPer100<result.queriesPer100)
  assert.equal(improved.sampleMissingRate,result.sampleMissingRate)
  rows[0].missing=['单位']
  const observed=rows.map(r=>({...r,actualGroup:r.key,actualMissing:r.missing}))
  observed[0].actualMissing=[]
  observed[1].actualGroup='G3'
  result=reviewScenarios({kind:'sample',rows:observed})
  assert.deepEqual(result.fieldErrors,[{id:'1',missed:['单位'],extra:[]}])
  assert.deepEqual(result.grouping,{missed:[['1','2','3']],incorrect:[['2','4']]})
})

test('W07 W08 W13 W15 P11: failed and pending paths must not pass',()=>{
  const publish=['pending','rejected','approved'].map((state,i)=>({state,batch:'X',ref:'PUB-'+i,published:i===2,reviewer:i===2?'评审员':'待确认'}))
  const invalidFormat={fieldsComplete:true,formatValid:false,message:'格式无效',validBatch:false,resubmit:'修正后重提',ref:'IN-3'}
  const release={instanceStatus:'stopped',containerId:'C1',inventoryId:'C1',resourceStatus:'released',ref:'INV-4'}
  const [before,stopped,released,after]=['08','09','10','11'].map(h=>'2026-12-01T'+h+':00:00+08:00')
  const download={before,stopped,released,after,batch:'X',downloadBatch:'X',digest:'same',downloadDigest:'same',ref:'DL-4'}
  const run=overrides=>reviewScenarios({kind:'workflow',publish,invalidFormat,release,download,...overrides})
  const good=run()
  assert.ok(good.publish.every(p=>p.status==='记录相符'))
  assert.equal(good.release,'记录相符')
  assert.equal(good.download,'本次下载记录相符')
  assert.equal(good.format,'记录相符')
  assert.equal(run({invalidFormat:{...invalidFormat,fieldsComplete:false}}).format,'待验证')
  assert.equal(run({invalidFormat:{...invalidFormat,validBatch:true}}).format,'记录不符')
  for(const bad of [{after:released},{downloadDigest:'changed'},{downloadBatch:'Y'}])assert.equal(run({download:{...download,...bad}}).download,'记录不符')
  for(const bad of [{resourceStatus:'occupied'},{instanceStatus:'pending',resourceStatus:'pending'},{inventoryId:'C2'}])assert.equal(run({release:{...release,...bad}}).release,'记录不符')
  for(const i of [0,1,2])assert.equal(run({publish:publish.map((r,n)=>n===i?{...r,published:!r.published}:r)}).publish[i].status,'记录不符')
  assert.match(document('产品需求','产品经理复核通过后发布。'),/补正重提/)
})

test('P12 W10 W11 W12: reference files and future plans excluded from personal results',()=>{
  const me={text:'本周本人稿',date:'2026-12-02',confirmed:true,own:true,ref:'本次明确输入'}
  const r=reviewScenarios({kind:'weekly',start:'2026-11-30',end:'2026-12-06',asOf:'2026-12-03',items:[me,{...me,text:'同事稿',own:false},{...me,text:'旧稿',date:'2026-11-25'},{...me,text:'计划',date:'2026-12-04'}]})
  assert.deepEqual(r.included.map(x=>x.text),['本周本人稿'])
  assert.equal(r.reference.length,3)
  assertWarn(document('本周周报','未开展计量联调，计费系统尚未落地。','已有对账计划，先确认规则再排期。','下周执行30天的真实运行。'),/联调进度/,/原排期/,/模拟/)
})

test('R09 R10 D11 D17: verify claims per party and index all unanswered questions',()=>{
  const comparisonRows=[{dimension:'运行形态',descriptionA:'甲常驻',descriptionB:'停用后清理存量',evidenceA:'PRD 表5',evidenceB:'PRD 表5'}]
  const questionRows=Array.from({length:10},(_,i)=>({id:'Q'+(i+1),status:'待确认'}))
  const summaryRows=[{nextStep:'Q1 Q2 Q3 Q4 Q5 Q6 Q7 Q8'}]
  const run=()=>check('workbook',{templateId:'pm-comparison-study-v1',tables:{comparisonRows,questionRows,summaryRows}})
  assertWarn(run(),/evidenceA/,/停用分开验证/,/Q9、Q10/)
  summaryRows[0].nextStep+=' Q9 Q10'
  assert.doesNotMatch(run(),/未覆盖/)
  Object.assign(comparisonRows[0],{descriptionA:'已实现',descriptionB:'待验证'})
  assert.throws(run,/evidenceA/)
  comparisonRows[0].evidenceA='演示记录 DEMO-1'
  assert.doesNotThrow(run)
})

test('W04 U09: skill registration includes conditional methods and bilingual previews',async()=>{
  const skills=[]
  await apply({skills:{register:s=>skills.push(s)},systemPrompt:{section(){}},effect(){}})
  assert.equal(skills.length,9)
  for(const entry of [...tasks,...materials]){
    for(const k of ['example','format','englishExample','englishFormat'])assert.ok(entry[k])
    for(const k of ['outline','recommendedFields','englishOutline','englishRecommendedFields'])assert.ok(Array.isArray(entry[k])&&entry[k].length)
  }
  assert.match(skills.find(s=>s.name==='product-pm-requirements').content,/未说明当前工具、频率、耗时/)
  assert.match(skills.find(s=>s.name==='product-pm-weekly').content,/唯一的 ```text/)
  for(const s of skills)assert.match(s.content,/office_review_files/)
})
test('release quality review blocks cycles and reports both incomplete proof fields',()=>{
  const review=releaseRows=>check('workbook',{templateId:'pm-release-plan-v1',tables:{releaseRows}})
  const first={requirementId:'R1',predecessorId:'R2',status:'已完成',evidence:'待补原件',verificationRecord:'稍后再补'}
  assert.throws(()=>review([first,{requirementId:'R2',predecessorId:'R1'}]),/循环依赖/)
  assert.throws(()=>review([{...first,predecessorId:'r1'}]),/自身依赖/)
  assertWarn(review([first]),/releaseRows\[0\].evidence.*待补证/,/verificationRecord.*待核验/)
  assert.equal(review([{...first,evidence:'测试记录1',verificationRecord:'复核单2'}]),'')
})
