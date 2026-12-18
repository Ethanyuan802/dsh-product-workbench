import test from 'node:test'
import assert from 'node:assert/strict'
import {trimRepetition} from '../src/short-report.ts'
test('Condense label/action echoes only when every row repeats and schema accepts',()=>{
 const s={type:'table',title:'下月安排',columns:['所需资源','具体安排','用途'],rows:[['合作事项','统筹合作事项','各自办理'],['测试环境','协调测试环境','集成测试']],note:'上述工作为下月计划安排。'}
 const backup=structuredClone(s)
 trimRepetition(s,()=>{throw Error()});assert.deepEqual(s,backup)
 assert.equal(trimRepetition(s,()=>{}).length,2)
 assert.equal(s.columns.length,2);assert.equal(s.note,undefined)
 backup.rows[1][1]+='两套';backup.note='上述工作为下月计划安排，须待审批。'
 assert.equal(trimRepetition(backup,()=>{}).length,0)
})
test('Keep conditions and next steps in the message, remove only the repeated purpose',()=>{
 const t='为后续按需调度提供测试依据'
 const s={type:'key-message',body:'团队已形成回归记录，'+t+'。',bullets:['应用方向：'+t,'安排第二轮测试']}
 trimRepetition(s,()=>{});assert.deepEqual(s.bullets,['安排第二轮测试'])
})
test('A milestone stays dated and other phases retain their exact object and status',()=>{
 const t={type:'table',columns:['阶段','日期','阶段进展'],rows:[['试点启动','5月','已完成试点启动'],['评审阶段','6月','仅完成材料提交']]}
 trimRepetition(t,()=>{})
 assert.deepEqual(t.rows,[['5月','已完成试点启动'],['6月','评审阶段，仅完成材料提交']])
})
test('Chart body keeps the measured scope and leaves repeated qualification in the insight',()=>{
 const t={type:'chart-with-insights',body:'仅含已签约客户；新增费用以正式合同约定为准。',insights:['新增费用以正式合同约定为准，未计入当期实绩。']}
 trimRepetition(t,()=>{});assert.equal(t.body,'仅含已签约客户。')
})
import {planPeriods} from '../src/short-report.ts'
test('Plan headings track the literal source period without translating it to an invented date',()=>{
 const s={type:'table',title:'下一步工作安排',columns:['方向','下阶段安排'],rows:[['交付','组织联调']]}
 const original=structuredClone(s)
 for(const source of ['下周计划。下月计划','分期计划','下月工作计划。中长期建设'])assert.equal(planPeriods([s],source,'汇报',()=>{}).length,0)
 const source='[正文 7] 二、下月工作计划'
 planPeriods([s],source,'汇报',()=>{throw Error()});assert.deepEqual(s,original)
 planPeriods([s],source,'汇报',()=>{});assert.equal(s.title,'下月工作安排');assert.equal(s.columns[1],'下月安排')
})
import {reportingPeriods} from '../src/short-report.ts'
test('Separate past coordination from the last month and avoid imposing one period across a history',()=>{
 const input='[正文 3] 2025年11月月报\n三、需协调事项\n申请测试资源\n四、附注\n其他说明\n2025年12月月报\n二、下月工作计划\n继续联调\n三、问题\n暂无协调事项'
 assert.deepEqual(reportingPeriods(input).map(v=>v.coordination),[['申请测试资源'],['暂无协调事项']])
 const slide={type:'table',title:'下一步安排',columns:['工作项','计划'],rows:[['业务','试点']]}
 assert.equal(planPeriods([slide],input,'汇报',()=>{}).length,0)
})
test('Only move a repeated delivery requirement if no note will be overwritten',()=>{
 const t={type:'table',columns:['交付物','责任部门','提交时间'],rows:['一','二','三'].map(s=>[s,'本部','下月提交'])}
 const copy=structuredClone(t)
 trimRepetition(t,()=>{throw Error()});assert.deepEqual(t,copy)
 trimRepetition(t,()=>{});assert.equal(t.columns.length,2);assert.match(t.note,/下月提交/u)
})

import {historicalRequest} from '../src/short-report.ts'
test('period comes only from unique earlier coordination text, not dates within the paragraph',()=>{
 const src='2025年4月工作月报\n三、需协调事项\n需协调5月交付条件。\n2025年2月工作月报\n三、需协调事项\n需协调数据导出权限，供后续测试。'
 assert.equal(historicalRequest('本期需协调数据导出权限。',src),'2月提出需协调数据导出权限。')
 assert.equal(historicalRequest('本期需协调数据导出权限。',src.replace('5月交付条件','数据导出权限')),undefined)
 assert.equal(historicalRequest('需协调其他数据权限',src),undefined)
 assert.equal(historicalRequest('需协调数据导出权限',src.replace('2025年2','2026年2')),undefined)
})
