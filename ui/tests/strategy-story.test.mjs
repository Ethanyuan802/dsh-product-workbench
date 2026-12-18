import assert from 'node:assert/strict'
import test from 'node:test'
import { apply } from '../../index.js'
import { tasks } from '../../presets/tasks.js'
import { listExcelTemplates } from '../../office/src/excel-generate.ts'

const registered = new Map()
await apply({
  skills: { register(skill) { registered.set(skill.name, skill.content) } },
  systemPrompt: { section() {} }, effect() {},
})
function prompt(name) {
  const task = tasks.find(t => t.id === 'task-' + name)
  return registered.get(task.skill)
}
const templates = listExcelTemplates()
const byId = id => templates.find(t => t.id === id)
const competition = prompt('competition')
const roadmap = prompt('roadmap')

test('Strategy entries guide the business overview before detail, with no case-specific input', () => {
  for (const [content, id] of [[competition, 'pm-competitor-matrix-v1'],
                               [competition, 'pm-operator-competitor-matrix-v2'],
                               [roadmap, 'pm-release-plan-v1']]) {
    const fields = byId(id).fields.filter(f => f.placement === 'overview')
    const overview = fields.map(f => f.key)
    assert.deepEqual(overview, ['businessContext', 'currentState', 'keyFinding', 'tradeoff', 'nextAction'])
    assert.ok(fields.every(f => f.maxLength === 180 && !f.required))
    assert.match(content, /默认.{0,30}fields.{0,30}业务首页/u)
    const lines = content.split('\n').filter(s => /^- [a-zA-Z]+ /u.test(s))
    const keys = lines.map(s => s.split(' ')[1]).filter(k => overview.includes(k))
    assert.deepEqual(keys, overview)
    assert.match(content, /每项最多 180 字/u)
    assert.match(content, /只要明细.+固定格式.+不传这五项/u)
    assert.doesNotMatch(content, /数字助理|云桌面|终端适配|能引用、能失败、能留存/u)
    assert.ok(content.indexOf('businessContext') < content.indexOf('office_generate_workbook'))
  }
})

test('The comparison entry keeps official checks and separates findings from evidence gaps', () => {
  for (const id of ['pm-competitor-matrix-v1', 'pm-operator-competitor-matrix-v2', 'pm-comparison-study-v1']) {
    const template = byId(id)
    assert.ok(competition.includes(template.id))
    assert.ok(competition.includes(template.tableKey))
  }
  assert.match(competition, /同一份输入/u)
  assert.match(competition, /web_search.+web_fetch/u)
  assert.match(competition, /缺证.{0,20}conclusion 留空.+followUp/u)
  assert.match(competition, /五表底稿时不传这五项/u)
  assert.ok(!byId('pm-comparison-study-v1').fields.some(f => f.placement === 'overview'))
  assert.match(competition, /缺证不能推断为不支持/u)
})

test('Roadmap entry keeps planned checks out of actual evidence and separates priority from approval', () => {
  const template = byId('pm-release-plan-v1')
  assert.ok(roadmap.includes(template.id))
  for (const key of [template.tableKey, 'planningCategory', 'approvalStatus', 'riskDependencies',
                     'predecessorId', 'verificationRecord', 'evidence']) {
    assert.ok(roadmap.includes(key), key)
  }
  assert.match(roadmap, /无批准依据时明确为建议/u)
  assert.match(roadmap, /验收用例和预期记录.+evidence.+verificationRecord.+没有实绩时留空/u)
  assert.match(roadmap, /没有排期依据的建议归候选或后续验证/u)
  assert.match(roadmap, /用户暂时如何完成任务/u)
})
