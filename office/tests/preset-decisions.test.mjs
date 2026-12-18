/** Verify the instructions exposed by the plugin and the contracts they refer to. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { apply } from '../../index.js'
import { listExcelTemplates, renderExcelWorkbookFromTemplate } from '../src/excel-generate.ts'
import { inspectFile, reviewFiles, registerQualityTools } from '../src/quality-files.ts'
import { validateDeckGenerationSpec } from '../src/presentation-schema.ts'

const prompts = new Map(), sections = new Map(), tools = new Map()
await apply({
  skills: { register: skill => prompts.set(skill.name, skill.content) },
  systemPrompt: { section: item => sections.set(item.name, item.text()) },
  effect() {},
})
registerQualityTools({ tools: { register: tool => tools.set(tool.name, tool) } }, {})
const check = spec => tools.get('office_review_scenarios').execute({ spec })
const skill = name => prompts.get('product-pm-' + name)
const includes = (content, words) => {
  for (const word of words) assert.ok(content?.includes(word), 'Missing instruction: ' + word)
}

test('All shipped PM roles respect narrow requests and the system section binds edit to the inspected version', () => {
  assert.equal(prompts.size, 9)
  for (const content of prompts.values()) {
    includes(content, ['仅要求解释', '不自动生成文件', '分母', '百分点', '不把抽样结果外推总体'])
  }
  const instructions = sections.get('workbench-cloud-pm-reporting')
  includes(instructions, ['宿主 version', 'decision', 'archived:true', 'sourceDigest', 'SHA-256', 'compare:true', '未覆盖项'])
  const source = { path: 'a.docx', version: 'file-sha', workspaceVersion: 'host-v', positions: [{location:'1',text:'保留试点'}] }
  const result = reviewFiles([source], ['试点'], false, 0, '保留试点')
  assert.equal(result.files[0].version, 'file-sha')
  assert.equal(result.files[0].workspaceVersion, 'host-v')
  assert.equal(result.impacts[0].original, source.positions[0].text)
})

test('Requirements and weekly reports use traceable inputs without promoting missing records to results', async () => {
  includes(skill('requirements'), ['反馈原话与位置', '反例', '不得发生的副作用', 'kind:"acceptance"', '核验位置'])
  const evidence = await check({kind:'acceptance',checks:[{id:'R1',expected:'仅生成一份回执'}]})
  assert.deepEqual(evidence.unresolved, ['R1'])
  includes(skill('weekly'), ['上次已核状态', '累计与本期增量', '建议选择及代价', '交付物或记录'])
  const item = {date:'2025-01-06', own:true, confirmed:true, text:'完成回执录入', ref:'本期记录第1行'}
  const week = await check({kind:'weekly',start:'2025-01-06',end:'2025-01-12',asOf:'2025-01-08',
    items:[item,{...item,date:'2025-01-09'},{...item,own:false},{...item,ref:''}]})
  assert.equal(week.included.length, 1)
  assert.equal(week.reference.length, 3)
})

test('Roadmap uses multi-predecessor simulation and distinguishes existing load from insertion impact', async () => {
  includes(skill('roadmap'), ['kind:"capacity"', 'dependsOn', 'predecessorId', 'riskDependencies', 'baselineGap', '申请支援', '不承诺按期'])
  const bucket = { owner:'甲', period:'2025-W01' }
  const items = [
    { ...bucket, id:'A', days:2, status:'committed' },
    { ...bucket, id:'B', days:2, status:'committed' },
    { ...bucket, id:'C', days:3, status:'new', dependsOn:['A','B'] },
  ]
  const result = await check({kind:'capacity', capacities:[{...bucket, available:5}], items})
  assert.deepEqual(result.dependencies.links[0].dependsOn, ['A','B'])
  const [group] = result.groups
  assert.equal(group.baselineGap, 0)
  assert.equal(group.gap, 2)
  assert.equal(group.options.length, 3)
  assert.equal((await check({kind:'capacity',items})).groups[0].gap, null)
})

test('The comparison skill maps price inputs to the actual workbook and leaves an unverified side out of the verdict', async () => {
  const prompt = skill('competition')
  const templateId = 'pm-operator-competitor-matrix-v2'
  const inputs = listExcelTemplates().find(t => t.id === templateId).sourceInputs
  const fields = {scope:'两方报价',competitorA:'甲',competitorB:'乙',checkedDate:'2025-01-10',dataNote:'未核齐'}
  const row = { dimension:'成本',criterion:'同一订购量',competitorAStatus:'已核实',competitorBStatus:'待核实' }
  for (const side of ['A','B']) {
    const data = {
      referenceId: side + '-1', version:'v1',region:'华东',page:'第1页',quote:'按台按月计价',
      checkedDate:'2025-01-08',value:side==='A'?12:18,currency:'CNY',unit:'台',term:'月',
      discount:'原价',effectiveDate:'2025-01-01',expiryDate:'2025-01-31',
    }
    if (side === 'B') delete data.checkedDate
    for (const [name, value] of Object.entries(data)) {
      includes(prompt, [name])
      assert.ok(inputs.some(input => input.key === name + side))
      row[name + side] = value
    }
  }
  const run = r => renderExcelWorkbookFromTemplate({templateId,fields,tables:{comparisonRows:[r]}})
  await assert.rejects(run({...row,conclusion:'建议采购甲'}), /已核实差异/)
  const {outputName,buffer} = await run(row)
  const file = await inspectFile({path:outputName},buffer,new AbortController().signal)
  assert.ok(reviewFiles([file],['按当前报价试算']).hitCount > 0)
})

test('Scene drafts preview before generation, use distinct lead questions and avoid routing the general deck to a scene', async () => {
  const scenes = new Map([
    ['product-delivery-plan','首批实施范围'],
    ['rd-acceptance','实测结果、证据位置'],
    ['product-progress-roadmap','优先路线与替代路线'],
    ['product-launch-plan','放行条件、现有证据'],
  ])
  const reporting = await readFile(new URL('../assets/pm-report/SKILL.md', import.meta.url), 'utf8')
  for (const [id, intent] of scenes) {
    const content = skill(id)
    includes(content, [intent,'禁止传 lead','首张正文','末页'])
    for (const text of [content, reporting]) {
      includes(text, ['office_preview_presentation','不传 outputName','blankPages','fullTemplateBlankPages','office_create_template_presentation'])
      assert.ok(text.indexOf('office_preview_presentation') < text.indexOf('office_create_template_presentation'))
    }
  }
  includes(skill('general-report'), ['本期变化','office_create_presentation','nextSteps'])
  assert.doesNotMatch(skill('general-report'), /office_preview_presentation/)
  for (const kind of ['bar','line']) {
    for (const id of [...scenes.keys(),'general-report']) includes(skill(id), [kind,'chart-with-insights','基期'])
    const slide = {type:'chart-with-insights',title:'同口径数据对比',
      chart:{kind,x:['第1期','第2期'],series:[{name:'用时（分钟）',values:[20,15]}]},insights:['本期减少5分钟']}
    assert.equal(validateDeckGenerationSpec({slides:[slide]}).slides[0].chart.kind, kind)
  }
})
