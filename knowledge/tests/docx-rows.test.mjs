import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { extract } from '../src/extract.ts'
import { EXTRACTED_CHARS } from '../src/limits.ts'

const require = createRequire(import.meta.url)
const JSZip = require(require.resolve('jszip', { paths: [require.resolve('xlsx-populate')] }))
const p = text => '<w:p><w:r><w:t>' + text + '</w:t></w:r></w:p>'
const cell = (body, format = '') => '<w:tc><w:tcPr>' + format + '</w:tcPr>' + body + '</w:tc>'
const row = (...cells) => '<w:tr>' + cells.join('') + '</w:tr>'
const table = (...rows) => '<w:tbl>' + rows.join('') + '</w:tbl>'
async function read(body, signal = new AbortController().signal) {
  const zip = new JSZip()
  zip.file('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + body + '</w:body></w:document>')
  return extract('.docx', await zip.generateAsync({ type: 'nodebuffer' }), signal)
}

test('Word paragraphs and wrapped table rows stay in source order with short states and empty columns', async () => {
  const grid = table(
    row(cell(p('事项')), cell(p('进展')), cell(p('计划'))),
    '<w:sdt><w:sdtContent>' + row(cell(p('发货') + p('加急')), cell(p('在途')), cell(p(''))) + '</w:sdtContent></w:sdt>',
    row(cell(p('核对') + '<w:p><w:r><w:t>A</w:t><w:tab/><w:t>B</w:t><w:br/><w:t>C</w:t></w:r></w:p>'), cell(p('待审')), cell(p('明日'))),
  )
  const result = await read(p('开始 &amp; 说明') + p('') + grid + p('结尾') + '<w:p><w:r><w:t>甲</w:t><w:br/><w:t>乙</w:t></w:r></w:p>')
  assert.deepEqual(result, { issue: null, lines: [
    '开始 & 说明', '', '事项\t进展\t计划', '发货；加急\t在途\t', '核对；A B；C\t待审\t明日', '结尾', '甲', '乙',
  ] })
})

test('Nested Word rows occur once inside their original cell, without shifting adjacent cells', async () => {
  const nested = table(row(cell(p('甲')), cell(p('完成'))), row(cell(p('乙')), cell(p('待办'))))
  const result = await read(table(row(cell(p('前') + nested + p('后')), cell(p('备注')))))
  assert.deepEqual(result, { issue: null, lines: ['前；〔甲｜完成〕；〔乙｜待办〕；后\t备注'] })
})

test('Merged and omitted grid columns retain their place without repeating visible labels', async () => {
  const span = '<w:gridSpan w:val="2"/>'
  const result = await read(table(
    row(cell(p('批次'), span + '<w:vMerge w:val="restart"/>'), cell(p('甲'))),
    row(cell(p('批次'), span + '<w:vMerge/>'), cell(p('乙'))),
    row(cell(p('总计'), '<w:hMerge w:val="restart"/>'), cell(p('总计'), '<w:hMerge w:val="continue"/>'), cell(p('丙'))),
    row('<w:trPr><w:gridBefore w:val="1"/><w:gridAfter w:val="1"/></w:trPr>', cell(p('丁'))),
  ))
  assert.deepEqual(result, { issue: null, lines: ['批次\t\t甲', '\t\t乙', '总计\t\t丙', '\t丁\t'] })
})

test('Word joining cannot bypass limits, XML safeguards or cancellation', async () => {
  const limit = { lines: [], issue: 'extraction-limit' }
  assert.deepEqual(await read(table(row(cell(p('A'), '<w:gridSpan w:val="9999999999"/>')))), limit)
  assert.deepEqual(await read(table(row(cell(p('A'.repeat(EXTRACTED_CHARS)))))), limit)
  assert.deepEqual(await read(table(row(cell(p('A' + '\n'.repeat(100_000)))))), limit)
  assert.deepEqual(await read(table(row(cell(p('\n'.repeat(100_000)), '<w:vMerge/>')))), limit)
  let nested = p('文字')
  // Omit table wrappers to exercise our own limit before the XML parser's depth limit.
  for (let i = 0; i < 33; i++) nested = row(cell(nested))
  assert.deepEqual(await read(nested), limit)
  assert.deepEqual(await read('<!DOCTYPE test>' + p('A')), { lines: [], issue: 'invalid-format' })
  assert.deepEqual(await read(table(row(cell(p('&#0;'))))), { lines: [], issue: 'invalid-format' })
  assert.deepEqual(await read(table(row(cell(p('')), cell(p(''))))), { lines: [], issue: 'no-office-text' })
  assert.deepEqual(await read(table(row(cell(table(row(cell(p('')))))))), { lines: [], issue: 'no-office-text' })
  await assert.rejects(read(p('A'), AbortSignal.abort()), { name: 'AbortError' })
})
