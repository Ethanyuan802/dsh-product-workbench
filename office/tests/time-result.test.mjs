import assert from 'node:assert/strict'
import test from 'node:test'
import {restoreTimeResult,timeComparisons} from '../src/time-result.ts'
const raw='[正文提取行 4] （一）工单响应从小时级缩短到分钟级\n[正文提取行 5] 以往工单需等候人工分派，现在工单到达后自动转入值班队列。'
const cells=[{id:3,field:'deck.slides.1.body',text:'已在工单系统上线新流程。',max:80}]
test('restores a bounded time comparison and sends the supporting mechanism for review',()=>{
 const a=restoreTimeResult(cells,raw,'给领导讲清楚工作成效')
 assert.equal(a.text,cells[0].text+'工单响应从小时级缩短到分钟级。')
 assert.equal(a.id,3)
 assert.match(timeComparisons(raw)[0].前后做法,/自动转入/)
})
test('no time claim for a promise, a conflicting period, omitted context, unrelated subject or a restricted request',()=>{
 for(const e of [raw.replace('工单响应','目标工单响应'),raw+raw,raw.split('\n')[0],raw.replaceAll('工单','业务'),raw+'\n工单响应尚未达标。'])assert.equal(restoreTimeResult(cells,e,'汇报效果'),undefined)
 assert.equal(restoreTimeResult(cells,raw,'汇报成效但不要列时间'),undefined)
 assert.equal(restoreTimeResult([{...cells[0],max:13}],raw,'汇报效果'),undefined)
})
test('a matching action alone is insufficient without the same outcome in the comparison row',()=>{
 const data=[{...cells[0],text:'已上线自动分派功能。'}]
 const row=['工单分派','过去需要询问','自动分派工单'].map((text,i)=>({field:'deck.slides.4.rows.1.'+i,text,id:i+4,max:48}))
 assert.equal(restoreTimeResult(data,raw,'汇报效果'),undefined)
 assert.equal(restoreTimeResult([...data,...row],raw,'汇报效果')?.quote,'工单响应从小时级缩短到分钟级')
 assert.equal(restoreTimeResult([...data,...row.slice(0,-1)],raw,'汇报效果'),undefined)
})
test('an unrelated unit or output task is not a timing disagreement',()=>{
 const more='\n[正文提取行 8] 工单系统可输出报表。每月工单量100笔/月。'
 assert.equal(restoreTimeResult(cells,raw+more,'汇报作用')?.quote,'工单响应从小时级缩短到分钟级')
 assert.equal(restoreTimeResult(cells,raw+more+'工单响应时间尚未核定。','汇报作用'),undefined)
})
test('billing duration listed with an export operation is not a performance target',()=>{
 const extra='\n[正文提取行 8] 计费时长、折扣，输出工单明细。'
 assert.equal(restoreTimeResult(cells,raw+extra,'汇报作用')?.quote,'工单响应从小时级缩短到分钟级')
 assert.equal(restoreTimeResult(cells,raw+extra+'工单响应计划进入分钟级。','汇报作用'),undefined)
})
