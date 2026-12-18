import test from 'node:test'
import assert from 'node:assert/strict'
import {restoreRuleUnit} from '../src/rule-unit.ts'
const rule='[正文提取行 3] 调度器校验采用“逐任务组尝试、任一满足即可”的判定逻辑，获取任务组列表后按顺序比对。'
const msg='调度器按候选任务逐一比对，任一任务满足即可。'
test('uses the defined group, leaves the independent message alone',()=>{
 const r=restoreRuleUnit(msg+'单一任务不足。',rule+'\n[正文提取行 4] 提示中使用候选任务。')
 assert.equal(r,'调度器按候选任务组逐一比对，任一任务组满足即可。单一任务不足。')
 assert.equal(restoreRuleUnit(r,rule),r)
})
test('does not restore another subject, hypothetical, ambiguous or quoted rule',()=>{
 for(const s of [rule.replace('调度器','接入层'),rule.replace('采用','不采用'),rule.replace('采用','计划采用'),rule+rule,rule+'\n[正文提取行 7] 获取任务列表。',rule.replace('列表','名称')])assert.equal(restoreRuleUnit(msg,s),msg)
 assert.equal(restoreRuleUnit('“'+msg+'”',rule),'“'+msg+'”')
})
test('compact comparisons keep the defined decision unit in both halves',()=>{
 const full='逐任务组尝试，任一任务组满足即可'
 const mixed='逐任务组尝试，任一任务满足即可'
 assert.equal(restoreRuleUnit(mixed,rule),full)
 assert.equal(restoreRuleUnit(mixed+'，避免误判。',rule),full+'，避免误判。')
 for(const text of [full,'逐产品组尝试，任一产品满足即可','逐任务组尝试，任一请求满足即可','“'+mixed+'”'])assert.equal(restoreRuleUnit(text,rule),text)
 for(const src of ['',rule+'\n'+rule,rule+'\n任一任务满足即可',rule.replace('采用','不采用')])assert.equal(restoreRuleUnit(mixed,src),mixed)
})
test('shortened quantifier after a named action only expands with the source match',()=>{
 const v='调度器逐任务组比对，任一候选任务满足即可'
 assert.equal(restoreRuleUnit(v,rule),'调度器逐任务组比对，任一候选任务组满足即可')
 const other=v.replace('调度器','计算器')
 assert.equal(restoreRuleUnit(other,rule),other)
})
