import assert from 'node:assert/strict'
import test from 'node:test'
import {restorePlan} from '../src/unsupported-state.ts'

const source='[正文 3] 二、下月工作计划\n[正文 4] 1、推进邮箱插件接入。'
test('Restore the attested plan in a row or full clause, preserving other facts',()=>{
 assert.equal(restorePlan('尚未接入',source,'邮箱插件｜尚未接入'),'下月推进接入')
 assert.equal(restorePlan('已试点3家，邮箱插件目前尚未接入；限授权用户。',source,''),'已试点3家，下月推进邮箱插件接入；限授权用户。')
 assert.equal(restorePlan('甲系统暂未验收','下周组织甲系统验收',''),'下周组织甲系统验收')
})
test('Require both the exact subject and action and an explicit time',()=>{
 for(const [text,context] of [['尚未接入',''],['尚未接入','企业邮箱插件'],['尚未接入','日历插件｜邮箱插件'],['尚未接入','邮箱插件、日历插件'],['云端插件未接入','邮箱插件'],['邮箱插件未上线','邮箱插件']]){
  assert.equal(restorePlan(text,source,context),text)
 }
 for(const doc of ['推进邮箱插件接入','下月工作计划\n三、其他事项\n推进邮箱插件接入','下月推进企业邮箱插件接入','下月推进邮箱插件接入测试']){
  assert.equal(restorePlan('邮箱插件未接入',doc,''),'邮箱插件未接入')
 }
})
test('Preserve negative evidence, conflicts, ambiguous rows and conditions',()=>{
 for(const doc of ['邮箱插件尚未接入。\n'+source,source+'\n邮箱插件 | 尚未完成接入',source+'\n下周推进邮箱插件接入',source+'\n启动邮箱插件接入','下月工作计划：若获批，推进邮箱插件接入','下月工作计划\n待审批后\n推进邮箱插件接入','下月工作计划\n其他事项\n推进邮箱插件接入']){
  assert.equal(restorePlan('尚未接入',doc,'邮箱插件 | 日历插件'),'尚未接入')
 }
 for(const text of ['若邮箱插件尚未接入，继续等待','邮箱插件尚未接入3家','“邮箱插件尚未接入”','邮箱插件尚未接入，日历插件未上线']){
  assert.equal(restorePlan(text,source,''),text)
 }
})

const plan='二、下月工作计划\n• 完善甲、乙插件功能，推进丙插件接入和三类应用端到端联调，补充资源权限适配及跨应用数据传递验证。'
const evidence='• 完成甲、乙插件首轮接口适配与联调，形成丙插件接口、权限及典型操作流程设计，初步建立三类应用统一插件接入与资源权限适配框架。\n'+plan
test('Delete only a leading unsupported state if its plan is already quoted',()=>{
 const next='下月推进丙接入和三类应用端到端联调。'
 assert.equal(restorePlan('尚未接入，'+next,'甲插件已接入。乙插件未接入。\n'+evidence,'丙插件'),'下月推进丙接入和三类应用端到端联调。')
 assert.equal(restorePlan('尚未接入，'+next,'丙插件未接入。\n'+evidence,'丙插件'),'尚未接入，'+next)
})
test('A retained result and its plan need independent evidence for the same subject',()=>{
 const draft='甲、乙完成首轮适配联调，丙形成设计但尚未接入。'
 assert.equal(restorePlan(draft,evidence,''),'甲、乙完成首轮适配联调，丙形成设计，下月推进接入。')
 for(const doc of [plan,plan+'\n形成丙插件设计',evidence.replace('形成丙','形成甲'),evidence.replace('推进丙','推进乙'),evidence.replace('形成丙','拟形成丙')]){
  assert.equal(restorePlan(draft,doc,''),draft)
 }
})
