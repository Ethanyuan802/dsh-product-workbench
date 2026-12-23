import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { XMLParser, XMLValidator } from 'fast-xml-parser'
import X from 'xlsx-populate'
import { buildReviewXlsx, isRestrictedColumn } from '../src/fill-export.ts'

const JSZip = createRequire(import.meta.resolve('xlsx-populate'))('jszip')
const row = { id: 17, group: '项目 A', title: '创建任务', body: '分配负责人', reason: '私有建议', done: false, ref: 'https://private.invalid/source' }
const source = { name: '/private/原件报价.xlsx', sheet: '任务分工', rows: [row] }

test('review export contains just the selected editable fields, with original row numbers and statuses', async () => {
  const rows = [
    { ...row, price: 712345, amount: 812345, memo: '附加列' },
    { ...row, id: 3, done: true, body: '首行\r\n第二行\n第三行' },
    { ...row, id: 1048576, reason: '  ', title: '追加说明', body: '' },
  ]
  const exporting = buildReviewXlsx({ ...source, rows })
  rows[0].body = '导出中途的修改'
  const bytes = await exporting
  assert.ok(Buffer.isBuffer(bytes))
  const book = await X.fromDataAsync(bytes)
  assert.deepEqual(book.sheets().map(s => s.name()), ['核对表'])
  const sheet = book.sheet(0)
  assert.equal(sheet.usedRange().address(), 'A1:F4')
  assert.deepEqual(sheet.usedRange().value(), [
    ['原行号', '工作表', '一级功能', '二级功能', '功能描述', '核对状态'],
    [17, '任务分工', '项目 A', '创建任务', '分配负责人', '待核对'],
    [3, '任务分工', '项目 A', '创建任务', '首行\n第二行\n第三行', '已核对'],
    [1048576, '任务分工', '项目 A', '追加说明', undefined, '待核对'],
  ])
  assert.ok(sheet.row(3).height() > sheet.row(2).height())
  assert.ok(sheet.column('E').width() > sheet.column('D').width())
  assert.equal(sheet.cell('E3').style('wrapText'), true)
  sheet.cell('D2').value('修改任务')
  assert.equal((await X.fromDataAsync(await book.outputAsync())).sheet(0).cell('D2').value(), '修改任务')

  const zip = await JSZip.loadAsync(bytes)
  const xml = await zip.file('xl/worksheets/sheet1.xml').async('string')
  assert.match(xml, /<pane [^>]*topLeftCell="B2"/u)
  assert.match(xml, /<autoFilter ref="A1:F4"/u)
  for (const file of Object.values(zip.files)) {
    if (file.dir) continue
    assert.match(file.name, /\.(?:xml|rels)$/u)
    const content = await file.async('string')
    assert.equal(XMLValidator.validate(content), true, file.name)
    assert.doesNotMatch(content, /absPath|原件报价|私有建议|private\.invalid|712345|812345|附加列|导出中途|sheetProtection|TargetMode="External"/u)
    assert.doesNotMatch(content, /<(?:col|row) [^>]*hidden="(?:1|true)"|<sheet [^>]*state="(?:hidden|veryHidden)"/u)
  }
})

test('custom and English labels are plain text, even for formula-like strings and XML fragments', async () => {
  const headers = { group: '所属区域', title: '任务 & 负责人', body: '验收要求' }
  const rows = [
    { ...row, reason: '', group: '+1', title: '=1+1', body: '</t><f>9</f><t> & 🧭' },
    { ...row, id: 2, group: '-2', title: '@SUM(A2)', body: '=HYPERLINK("https://invalid.example","x")', done: true },
  ]
  const bytes = await buildReviewXlsx({ ...source, english: true, headers, rows })
  const sheet = (await X.fromDataAsync(bytes)).sheet('Review')
  assert.deepEqual(sheet.range('A1:F1').value()[0], ['Source row', 'Worksheet', '所属区域', '任务 & 负责人', '验收要求', 'Review status'])
  assert.deepEqual(sheet.range('D2:F3').value(), rows.map(r => [r.title, r.body, r.done ? 'Reviewed' : 'Pending']))
  const zip = await JSZip.loadAsync(bytes)
  assert.equal(Object.keys(zip.files).some(name => /externalLinks|vbaProject|sheet1\.xml\.rels/u.test(name)), false)
  const xml = await zip.file('xl/worksheets/sheet1.xml').async('string')
  assert.doesNotMatch(xml, /<f(?:\s|>)|<hyperlink/u)
  assert.equal(xml.match(/<c r="[B-F][23]" t="s"/gu)?.length, 10)
  // xlsx-populate's reader coerces numeric-looking <t> values. Inspect the
  // actual string table with a separate parser that does not coerce them.
  const parser = new XMLParser({ parseTagValue: false, trimValues: false })
  const strings = parser.parse(await zip.file('xl/sharedStrings.xml').async('string')).sst.si
  const records = parser.parse(xml).worksheet.sheetData.row.slice(1)
  assert.deepEqual(records.map(record => strings[record.c[2].v].t), ['+1', '-2'])
  const english = await X.fromDataAsync(await buildReviewXlsx({ ...source, english: true }))
  assert.deepEqual(english.sheet(0).range('C1:E1').value()[0], ['Feature group', 'Feature', 'Description'])
})

test('source mapping and every exported field reject pricing, volume, effort, tax and budget columns', async () => {
  for (const label of [
    '报价', '金额（万元）', '价\n格', '采购数量', '工 时', '人·月', '人/天', '人日', '人时',
    '费率', '税率（%）', '预算', '工作量', '成本', '单\u200b价', '未税价', '不含税价', '总费用',
    'Price (USD)', 'totalAmount', 'ＱＴＹ', 'Quantity', 'Working hours', 'person-months',
    'Man days', 'fee_rate', 'taxRate', 'Project budget', 'Unit cost', 'Quotation', 'VAT',
  ]) {
    assert.equal(isRestrictedColumn(label), true, label)
    for (const key of ['group', 'title', 'body']) {
      const headers = { group: '组别', title: '事项', body: '说明', [key]: label }
      await assert.rejects(buildReviewXlsx({ ...source, headers }), /请移除/u)
    }
  }
  for (const label of ['模块', '一级功能', '功能描述', '任务名称', '验收指标', '负责人', 'Feature', 'Success rate', 'Product name']) {
    assert.equal(isRestrictedColumn(label), false, label)
  }
})

test('reject invalid source positions, flagged rows and oversized values without truncating', async () => {
  for (const edit of [
    { id: 0 }, { id: 1048577 }, { id: 1.5 }, { id: '12' }, { done: 'false' },
    { hidden: true }, { sample: true }, { example: true }, { body: 'a\0b' },
    { title: '\ud800' }, { group: {} }, { body: 'x'.repeat(32768) },
  ]) await assert.rejects(buildReviewXlsx({ ...source, rows: [{ ...row, ...edit }] }), /请检查/u)
  for (const title of ['单价（元）', 'Unit price', '金额', 'x'.repeat(129), ' ']) {
    await assert.rejects(buildReviewXlsx({ ...source, headers: { group: '组', title, body: '说明' } }))
  }
  const body = '字'.repeat(32767)
  const batch = Array.from({ length: 81 }, (_, i) => ({ ...row, id: i + 1 }))
  for (const rows of [[], [row, row], batch, Array.from({ length: 62 }, (_, i) => ({ ...row, id: i + 1, body }))]) {
    await assert.rejects(buildReviewXlsx({ ...source, rows }), /请检查/u)
  }
  const bytes = await buildReviewXlsx({ ...source, rows: batch.slice(0, 80) })
  const book = await X.fromDataAsync(bytes)
  assert.equal(book.sheet(0).usedRange().address(), 'A1:F81')
  assert.equal(book.sheet(0).cell('A81').value(), 80)
})
