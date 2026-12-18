import {test} from 'node:test'
import assert from 'node:assert/strict'
import {metricKeys,losesMetric} from '../src/verified-metric.ts'
const s='生产检验合格率达到 98%。\n二、批次质检合格率达到98%。'
const keys=metricKeys(s,'向领导汇报进展')
const body={location:'第1页·正文',slide:1,text:'5月合格率达到 98%。'}
const remove={type:'pptx.replaceText',find:'达到 98%',replace:'较高',slide:1}
test('Final revision preserves the last attested metric, not just a copy in notes',()=>{
 assert.equal(keys.length,1)
 assert.ok(losesMetric(keys,[body,{...body,location:'第1页·备注'}],[remove]))
 assert.ok(!losesMetric(keys,[body,{...body,slide:2}],[remove]))
 assert.ok(losesMetric(keys,[body,{...body,slide:2}],[remove,{...remove,slide:2}]))
 assert.ok(!losesMetric(keys,[body],[{...remove,replace:'达到98%'}]))
})
test('No guard for unstated, disputed, forecast or user-excluded figures',()=>{
 for(const value of [s.split('。')[0],s.replace(' 98','99'),s.replace('生产','目标'),s.replaceAll('合格率','分成比例')])assert.deepEqual(metricKeys(value,''),[])
 assert.deepEqual(metricKeys(s,'删除合格率'),[])
})
test('A goal in an earlier table does not change later measured results',()=>{
 const source='[段1] 规划目标\n[段2] 后续项目\n[段3] 目前的运行情况如下：\n[段4] 本周办理成功率超过98%。\n[段5] 上线后办理成功率超过 98%。'
 assert.equal(metricKeys(source,'汇报').length,1)
 assert.equal(metricKeys(source.replace('本周办理','目标为办理'),'汇报').length,0)
})
