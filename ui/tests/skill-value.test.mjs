/** Exercise the registered prompts and their real Office contracts with a different product. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { apply } from '../../index.js'
import { tasks } from '../../presets/tasks.js'
import { materials } from '../../presets/materials.js'
import { apply as applyTask } from '../../presets/task.js'
import { apply as applyMaterial, materialSkillName } from '../../presets/material.js'
import { materialValue } from '../../presets/skills/material-value.js'
import { commonReview } from '../../presets/review.js'
import { validateDocumentSpec } from '../../office/src/document-schema.ts'
import { listExcelTemplates, renderExcelWorkbookFromTemplate } from '../../office/src/excel-generate.ts'
import { loadPresentationCatalog } from '../../office/src/presentation-catalog.ts'
import { validateDeckGenerationSpec } from '../../office/src/presentation-schema.ts'
import { inspectFile, registerQualityTools, reviewFiles } from '../../office/src/quality-files.ts'
import { reviewContent } from '../../office/src/quality.ts'

const skills = new Map()
await apply({
  skills: { register: skill => skills.set(skill.name, skill) },
  systemPrompt: { section() {} }, effect() {},
})
const tools = {}
registerQualityTools({ tools: { register: tool => { tools[tool.name] = tool } } }, {})
const checkScenario = spec => tools.office_review_scenarios.execute({ spec })
const catalog = await loadPresentationCatalog(fileURLToPath(new URL('../../office/assets/', import.meta.url)), 20 * 1024 * 1024)

test('All nine presets load their registered skill, respect scope and separate proposals from evidence', () => {
  assert.equal(skills.size, 9)
  assert.doesNotMatch(commonReview, /计点|容器|去重键|回问轮次|每百条/u)
  for (const entry of [...tasks, ...materials]) {
    const skill = skills.get(entry.skill ?? materialSkillName(entry))
    const sections = []
    const ctx = { systemPrompt: { section: value => sections.push(value) } }
    if (entry.skill) applyTask(ctx, { taskId: entry.id })
    else applyMaterial(ctx, { materialId: entry.id })
    assert.ok(sections.some(({ text }) => text({}).includes(skill.name)), entry.id)
    assert.equal(skill.invocation.modelInvocable, true)
    assert.equal(skill.invocation.userInvocable, true)
    assert.doesNotMatch(skill.content, /客户服务试点项目|流程助手（系统）|CUC Harness|^---/u)
    for (const term of ['指定文件', 'knowledge_document_get', '已证实', '拟议', '待核验', 'office_review_files', 'present']) {
      assert.ok(skill.content.includes(term), entry.id + ' missing ' + term)
    }
  }
})

const title = '会议室预约'
const criterion = '同一时段仅首个请求占用，后一个请求保留输入并提示改期'
const fields = { productName: title, dataNote: '设计假设，未立项，未安排开发' }
async function sheetFor(skillId, spec) {
  const template = listExcelTemplates().find(t => t.id === spec.templateId)
  const prompt = skills.get(skillId).content
  for (const key of [template.id, template.tableKey, 'office_list_templates', 'office_generate_workbook']) {
    assert.ok(prompt.includes(key), skillId + ' missing ' + key)
  }
  reviewContent('workbook', spec)
  const { outputName, buffer } = await renderExcelWorkbookFromTemplate(spec)
  return inspectFile({ path: outputName }, buffer, new AbortController().signal)
}

test('Requirements and release drafts preserve one acceptance rule without inventing dates or approval', async () => {
  const prd = skills.get('product-pm-requirements').content
  assert.match(prd, /假设用例/u)
  assert.match(prd, /正常、边界和失败/u)
  assert.match(prd, /office_create_document/u)
  const item = '并发预约冲突处理'
  const document = validateDocumentSpec({ title: title + '需求分析', blocks: [
    { type: 'heading', text: '拟评审事项' },
    { type: 'paragraph', text: '假设两人同时选择同一会议室，需避免重复占用。' },
    { type: 'table', columns: ['编号', '能力', '预期'], rows: [['R1', item, criterion]] },
  ] })
  assert.deepEqual(reviewContent('document', document), [])
  const req = await sheetFor('product-pm-requirements', {
    templateId: 'pm-requirements-v1', fields, tables: { requirementRows: [{
      id: 'R1', requirement: item, scenario: '两名同事同时提交同一时段', priority: 'P0',
      acceptanceCriteria: criterion, result: '待验收',
    }] },
  })
  const roadmap = await sheetFor('product-pm-roadmap', {
    templateId: 'pm-release-plan-v1', fields, tables: { releaseRows: [{
      requirementId: 'R1', item, priority: 'P0', planningCategory: '后续验证', status: '不适用', riskDependencies: criterion,
    }] },
  })
  const review = reviewFiles([req, roadmap], [criterion, '待验收', '未承诺', '待补日期'])
  assert.equal(review.conflictCount, 0)
  assert.equal(review.hits.filter(hit => hit.text.includes(criterion)).length, 2)
  for (const term of ['待验收', '未承诺', '待补日期']) assert.ok(review.hits.some(hit => hit.text.includes(term)), term)
})

test('Without comparable sources the workbook keeps a concrete differentiating experiment and no winner', async () => {
  const followUp = '同时提交两次申请，检查占用记录数和失败方能否直接改期'
  const row = { dimension: '冲突处理', criterion, competitorAStatus: '待核实', followUp }
  const sheet = await sheetFor('product-pm-competition', {
    templateId: 'pm-competitor-matrix-v1', fields: { ...fields, competitorA: '按序人工确认' },
    tables: { comparisonRows: [{ ...row, ownStatus: '待核实' }] },
  })
  const pairs = await sheetFor('product-pm-competition', {
    templateId: 'pm-operator-competitor-matrix-v2',
    fields: { scope: title, checkedDate: '2025-01-01', competitorA: '按序人工确认', competitorB: '提交即占用', dataNote: '方案推演' },
    tables: { comparisonRows: [{ ...row, competitorBStatus: '待核实' }] },
  })
  for (const file of [sheet, pairs]) {
    const { hits } = reviewFiles([file], [followUp, '待核实', '优于'])
    assert.ok(hits.some(hit => hit.text.includes(followUp)))
    assert.equal(hits.filter(hit => hit.text === '待核实').length, 2)
    assert.ok(hits.every(hit => !hit.text.includes('优于')))
  }
})

test('The weekly contract keeps only attributable progress within the reporting window', async () => {
  const content = skills.get('product-pm-weekly').content
  assert.match(content, /kind:"weekly",start,end,asOf,items/u)
  assert.match(content, /下周工作建议/u)
  const current = { text: '整理预约冲突用例', own: true, confirmed: true, ref: '本周个人记录第3行', date: '2025-01-06' }
  const result = await checkScenario({
    kind: 'weekly', start: '2025-01-06', end: '2025-01-12', asOf: '2025-01-08',
    items: [current, { ...current, own: false }, { ...current, date: '2025-01-10' }, { ...current, confirmed: false }],
  })
  assert.deepEqual(result.included.map(row => row.text), [current.text])
  assert.equal(result.reference.length, 3)
})

test('All guided presentation fields exist and accept topic-specific, unverified discussion drafts', async () => {
  const drafts = {
    'product-delivery-plan': {
      situation_definition: '建议先试用单间预约并发处理',
      research_risks: '发现一室双占时暂停自助预约，由前台按原始提交时间协调。',
    },
    'rd-acceptance': {
      completion_tasks_r1c3: criterion, completion_tasks_r1c5: '待验证',
      tests_description: '建议两名申请人同时提交同一房间，对照成功回执和占用记录。',
    },
    'product-progress-roadmap': {
      roadmap_position: '建议先解决重复占用，再考虑周期预约。',
      delivery_summary: '以冲突请求能否改期作为扩大试用前的核验条件。',
    },
    'product-launch-plan': {
      function_scenes: '拟先开放单次预约',
      decision_request: '无法判断是否具备放行条件，待测试人员补充冲突记录后复审。',
    },
  }
  for (const [templateId, values] of Object.entries(drafts)) {
    const entry = materials.find(m => m.templateId === templateId)
    const prompt = skills.get(materialSkillName(entry)).content
    assert.ok(prompt.includes(templateId))
    assert.match(prompt, /mode="discussion"/u)
    const info = catalog.list(templateId)
    assert.ok(prompt.includes(info.tool))
    const keys = new Set([...info.slides, ...(info.discussionGuide.additionalSections ?? [])].flatMap(slide => slide.fields.map(field => field.key)))
    const guide = materialValue(templateId)
    assert.ok(prompt.includes(guide))
    for (const [key] of guide.matchAll(/[a-z]+(?:_[a-z0-9]+)+/gu)) {
      if (!key.startsWith('office_')) assert.ok(keys.has(key), templateId + ' unknown field ' + key)
    }
    const result = await catalog.prepare(templateId, { title, ...values }, 'discussion')
    reviewContent('template', { templateId, slots: result.slots })
    for (const [key, value] of Object.entries(values)) {
      assert.ok(result.slots.some(page => page[key] === value), key)
    }
  }
})

test('Missing test and signoff records survive the acceptance and launch checks', async () => {
  const checks = [{ id: 'R1', expected: criterion }]
  const acceptance = await checkScenario({ kind: 'acceptance', checks })
  assert.deepEqual(acceptance.unresolved, ['R1'])
  const launch = await checkScenario({ kind: 'acceptance', stage: 'release', checks, gates: {} })
  assert.deepEqual(launch.gaps, ['范围', '测试', '物料审核'])
  assert.equal(launch.decision, '无法判断是否具备放行条件')
})

test('General material uses the editable deck route and names the exception handler', () => {
  const prompt = skills.get('product-pm-general-report').content
  const info = catalog.list('pm-report-v1')
  assert.ok(prompt.includes(info.tool))
  assert.doesNotMatch(prompt, /office_create_template_presentation/u)
  const { slides } = validateDeckGenerationSpec({ title, slides: [
    { type: 'key-message', title: '优先核对同一房间能否重复预约', body: '建议比较提交回执和占用清单。' },
    { type: 'flow', title: '并发预约验证', steps: [
      { actor: '申请人', action: '同时申请同一会议室' }, { actor: '前台', action: '核对占用记录' },
    ], exception: '前台协助冲突方改期' },
    { type: 'closing', nextSteps: ['复核同一时段是否仅有一份成功回执'] },
  ] })
  assert.equal(slides[1].exception, '前台协助冲突方改期')
})
