import test from 'node:test'
import assert from 'node:assert/strict'
import {reviewContent} from '../src/quality.ts'
const table=(columns,rows)=>({type:'table',columns,rows})
const doc=(...blocks)=>reviewContent('document',{title:'产品需求文档',blocks}).join('\n')
const spec=table(['需求编号','可验收要求','必测用例'],[['FR-04','完成业务系统提交','TC-01、TC-03'],['FR-06','代理异常时仍有提示','TC-08']])
const cases=rows=>table(['编号','前置与操作','预期结果'],rows)
test('Unrelated acceptance rows cannot close a requirement',()=>{
 const res=doc(spec,cases([['TC-01','签名','成功'],['TC-03','重连','成功'],['TC-08','普通用户停止代理','拒绝'],['TC-09','模拟组件异常','提交成功']]))
 assert.match(res,/FR-04.*业务提交结果/);assert.match(res,/FR-06.*故障/)
})
test('Direct acceptance of submission and service failure clears both warnings',()=>{
 assert.doesNotMatch(doc(spec,cases([['TC-01','签名','成功'],['TC-03','重连','提交成功'],['TC-08','模拟代理异常','仍有提示']])),/未见业务提交|未见组件|未找到/)
})
test('Missing links and phase drift are distinguished',()=>{
 const r=doc(table(['编号','优先级','验收判据'],[['R-01','P0','AC-03、AC-09']]),cases([['AC-03（P1）','操作','结果']]))
 assert.match(r,/未找到 AC-09/);assert.match(r,/仅关联了低优先级/)
})
test('Sample-only evidence does not prove complete coverage',()=>{
 const metric=(label,evidence)=>doc(table(['编号','指标','目标','证据'],[['M-04',label,'100%',evidence]]))
 assert.match(metric('审计完整率','审计抽查'),/M-04.*抽样证据/)
 assert.doesNotMatch(metric('样本内合格率','审计抽查')+metric('完整率','全量对账后抽检'),/抽样证据/)
})
