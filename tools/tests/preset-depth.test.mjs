/** Registration and Office contract checks. Model and network behaviour need separate live runs. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { apply } from '../../index.js'
import { materials } from '../../presets/materials.js'
import { materialSkillName } from '../../presets/material.js'
import { renderExcelWorkbookFromTemplate } from '../../office/src/excel-generate.ts'
import { inspectFile, reviewFiles } from '../../office/src/quality-files.ts'
import { reviewScenarios } from '../../office/src/quality-scenarios.ts'

const prompts = new Map()
await apply({
  skills: { register: ({ name, content }) => prompts.set(name, content) },
  systemPrompt: { section() {} }, effect() {},
})

test('All registered skills require primary evidence for external claims and limit disclosure', () => {
  assert.equal(prompts.size, 9)
  for (const [name, text] of prompts) {
    assert.match(text, /web_search.*web_fetch.*原文/u, name)
    assert.match(text, /禁止联网/u, name)
    assert.match(text, /禁止发送未公开/u, name)
    assert.match(text, /读不全.*未读部分/u, name)
    assert.match(text, /局部修改.*不自动生成文件/u, name)
  }
})

test('Business presentations expand by subject and preview the same fields as generation', () => {
  for (const material of materials) {
    const text = prompts.get(materialSkillName(material))
    assert.match(text, /多页展开.*用户指定范围和篇幅优先/u)
    assert.doesNotMatch(text, /在 fields 内至少写一项/u)
    if (!material.templateId) continue
    assert.match(text, /office_preview_presentation.*lead、flow、headings、labels.*重新预排.*office_create_template_presentation/u)
  }
})

test('A single sourced capability remains visible alongside the unverified alternative without a verdict', async () => {
  const source = '系统甲签收操作手册.pdf 第12页'
  const clause = '允许分批收货并保留剩余数量'
  const followUp = '将一笔调拨分两次签收，核对第二次可收数量和最终库存'
  const fields = { scope: '调拨签收', competitorA: '系统甲', competitorB: '系统乙', checkedDate: '2025-02-01', dataNote: '合成样本' }
  const row = {
    dimension: '分批签收', criterion: '首次部分签收后仍能继续收货',
    competitorAStatus: '支持', evidenceA: '可分批签收 ' + source,
    quoteA: clause, pageA: '签收操作', checkedDateA: fields.checkedDate,
    competitorBStatus: '待核实', followUp,
  }
  const render = item => renderExcelWorkbookFromTemplate({
    templateId: 'pm-operator-competitor-matrix-v2', fields, tables: { comparisonRows: [item] },
  })
  await assert.rejects(render({ ...row, conclusion: '建议采购甲' }), /已核实差异/u)
  const { outputName, buffer } = await render(row)
  const file = await inspectFile({ path: outputName }, buffer, new AbortController().signal)
  const evidence = [clause, source, '待核实', followUp]
  const { hits } = reviewFiles([file], evidence)
  for (const value of evidence) assert.ok(hits.some(hit => hit.text.includes(value)), value)
})

test('A contradictory measurement and a missing test remain distinct release blockers', () => {
  const report = reviewScenarios({
    kind: 'acceptance', stage: 'release',
    checks: [{ id: 'T1', expected: '库存只增加1次' }, { id: 'T2', expected: '保留未收数量' }],
    records: [{ id: 'T1', environment: '联调环境', ref: '测试记录 TC-12', observed: '库存增加2次' }],
  })
  assert.deepEqual(report.results.map(row => row.status), ['记录不符', '待验证'])
  assert.deepEqual(report.unresolved, ['T1', 'T2'])
  assert.equal(report.decision, '无法判断是否具备放行条件')
})
