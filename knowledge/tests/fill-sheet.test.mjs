import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import X from 'xlsx-populate'
import { readForm } from '../src/fill-sheet.ts'

const JSZip = createRequire(import.meta.resolve('xlsx-populate'))('jszip')
const signal = new AbortController().signal

async function source() {
  const book = await X.fromBlankAsync()
  const sheet = book.sheet(0).name('任务 & 进度')
  sheet.cell('A1').value('组别')
  sheet.cell('B1').value('隐藏列的内容')
  sheet.column('B').hidden(true)
  sheet.cell('A2').value('隐藏行的内容')
  sheet.row(2).hidden(true)
  sheet.cell('A3').value('研发\n& 测试')
  sheet.cell('C3').value('0012')
  sheet.cell('D3').value(0)
  sheet.cell('E3').formula('SUM(D3:D3)')
  sheet.range('A3:A5').merged(true)
  sheet.cell('A4').value('合并后遮挡的内容')
  sheet.cell('AA6').value('核对')
  book.addSheet('不可见表').hidden(true).cell('A1').value('隐私')
  book.addSheet('周报').cell('A1').value('迭代')
  return book.outputAsync()
}

test('sheet picker lists visible sheets in workbook order and returns no selection by default', async () => {
  const bytes = await source()
  const result = await readForm(bytes, signal)
  assert.deepEqual(result.sheets.map(x => x.name), ['任务 & 进度', '周报'])
  assert.match(result.sheets[0].preview, /A1=组别/u)
  assert.doesNotMatch(JSON.stringify(result.sheets), /隐藏|隐私|不可见表|遮挡|SUM/u)
  assert.equal(result.maxRow + result.maxCol + result.cells.size + result.lines.length + result.locked.size, 0)
  for (const name of ['不可见表', 'Missing', '']) await assert.rejects(readForm(bytes, signal, name))
  const other = await readForm(bytes, signal, '周报')
  assert.deepEqual([...other.cells], [['A1', '迭代']])
  assert.deepEqual([...other.hiddenRows], [])
  assert.deepEqual([...other.hiddenColumns], [])
})

test('visible values preserve gaps, line breaks and string IDs, excluding formula source and non-anchor cells', async () => {
  const result = await readForm(await source(), signal, '任务 & 进度')
  assert.deepEqual([...result.cells], [['A1', '组别'], ['A3', '研发\n& 测试'], ['C3', '0012'], ['D3', '0'], ['AA6', '核对']])
  assert.deepEqual([...result.hiddenColumns], ['B'])
  assert.deepEqual([...result.hiddenRows], [2])
  assert.deepEqual(result.locked, new Set(['A4', 'A5', 'E3']))
  assert.equal(result.maxRow, 6)
  assert.equal(result.maxCol, 27)
  assert.equal(result.lines.length, 3)
  assert.match(result.lines[1], /A3=研发 & 测试\tC3=0012\tD3=0\tE3=（公式）/u)
  assert.doesNotMatch(result.lines.join(''), /隐藏|迭代|隐私|遮挡|SUM/u)
})

async function fixture(body, target = '/xl/worksheets/test.xml') {
  const zip = new JSZip()
  zip.file('xl/workbook.xml', '<workbook xmlns:r="urn:rel"><sheets><sheet name="A" r:id="r7"/></sheets></workbook>')
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="r7" Target="' + target + '"/></Relationships>')
  zip.file('xl/worksheets/test.xml', body)
  return zip.generateAsync({ type: 'nodebuffer' })
}

test('inline rich text, implicit positions, hidden column ranges and cached array formulas', async () => {
  const bytes = await fixture(`<worksheet>
    <cols><col min="3" max="5" width="0"/></cols><sheetData>
    <row><c t="inlineStr"><is><r><t>第一</t></r><r><t>组&#x26;项目&amp;#12;</t></r></is></c>
    <c t="b"><v>1</v></c><c><v>9900</v></c><c r="F1"><f t="array" ref="F1:G2">SECRET()</f><v>12</v></c></row>
    <row ht="0"><c><v>8888</v></c></row>
    </sheetData></worksheet>`)
  const result = await readForm(bytes, signal, 'A')
  assert.deepEqual([...result.cells], [['A1', '第一组&项目&#12;'], ['B1', 'TRUE'], ['F1', '12']])
  assert.deepEqual([...result.hiddenColumns], ['C', 'D', 'E'])
  assert.deepEqual(result.locked, new Set(['F1', 'G1', 'F2', 'G2']))
  assert.doesNotMatch(JSON.stringify(result.sheets), /SECRET|9900|8888/u)
  assert.match(result.lines[0], /F1=12（公式缓存）/u)
})

test('reject malformed positions, unsupported links, invalid XML, oversized merges and cancellation', async () => {
  for (const xml of [
    '<worksheet><sheetData><row r="1"><c r="A2"/></row></sheetData></worksheet>',
    '<worksheet><sheetData><row><c r="A1"/><c r="A1"/></row></sheetData></worksheet>',
    '<worksheet><sheetData><row><c t="s"><v>10</v></c></row></sheetData></worksheet>',
    '<!DOCTYPE worksheet><worksheet/>',
    '<worksheet><mergeCells><mergeCell ref="A1:XFD1048576"/></mergeCells></worksheet>',
    '<worksheet><sheetData><row><c t="inlineStr"><is><t>' + 'x'.repeat(32768) + '</t></is></c></row></sheetData></worksheet>',
  ]) await assert.rejects(readForm(await fixture(xml), signal, 'A'))
  await assert.rejects(readForm(await fixture('<worksheet/>', 'https://invalid.example/file.xml'), signal, 'A'))
  await assert.rejects(readForm(Buffer.from('not a workbook'), signal))
  await assert.rejects(readForm(await source(), AbortSignal.abort()), { name: 'AbortError' })
})
