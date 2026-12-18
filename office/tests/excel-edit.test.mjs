import test from 'node:test'
import assert from 'node:assert/strict'
import X from 'xlsx-populate'
import { createRequire } from 'node:module'
import { applyXlsxOperations as apply } from '../src/xlsx.ts'
const JSZip = createRequire(import.meta.resolve('xlsx-populate'))('jszip')
async function checkSavePath(buffer){
  const metadata=await (await JSZip.loadAsync(buffer)).file('xl/workbook.xml').async('string')
  assert.ok(!/<(?:[\w.-]+:)?absPath\b/u.test(metadata))
}
const workbook = await X.fromBlankAsync()
const sheet = workbook.sheet(0)
sheet.name('测试')
sheet.range('A4:D4').value([['负责人', '负责人', '时间', '金额']])
sheet.range('A5:D5').value([['甲', '乙', 46020, 10]])
sheet.range('A5:D5').style({ fill: 'DEEAF0', border: true })
sheet.cell('C5').style('numberFormat', 'yyyy-mm-dd')
sheet.cell('D5').style('numberFormat', '#,##0.00')
const data = await workbook.outputAsync()
const fill = (rows, opts = {}) => apply(data, [{type: 'xlsx.fillRows', sheet:'测试', headerRow:4, rows, ...opts}])
const set = cells => apply(data, [{type:'xlsx.setCells', sheet:'测试', cells}])
test('M20 M22 M23 ambiguity, header overlap, empty rows, changed counts', async () => {
  await assert.rejects(fill([{负责人:'丙'}]), /A4、B4/)
  for (const startRow of [3,4]) await assert.rejects(fill([{'@B':'丙'}],{startRow}), /startRow/)
  for (const rows of [[{}],[{金额:1},{}]]) await assert.rejects(fill(rows), new RegExp('目标行 '+(4+rows.length)))
  await assert.rejects(fill([{'@C':1,时间:2}]), /重复/)
  const {buffer,summary}=await fill([{'@B':'丙',金额:10}])
  await checkSavePath(buffer)
  assert.match(summary[0], /1 row\(s\), 1 cell/)
  assert.deepEqual((await X.fromDataAsync(buffer)).sheet(0).range('A5:B5').value(),[['甲','丙']])
})
test('M21 M24 address normalization and Excel grid bounds',async()=>{
  await assert.rejects(set({a1:'甲',A1:'乙'}),/重复/)
  await assert.rejects(set([{cell:'a1',value:'甲'},{cell:'A1',value:'乙'}]),/重复/)
  for(const a of ['XFE2','A1048577','A0','AAAA100']) await assert.rejects(set({[a]:1}),/invalid cell/)
  await assert.rejects(fill([{时间:1},{时间:2}],{startRow:1048576}),/超出/)
  await assert.rejects(fill([{时间:1}],{templateRow:1048577}),/超出/)
  const {buffer}=await set({XFD1048576:'末格'})
  assert.equal((await X.fromDataAsync(buffer)).sheet(0).cell('XFD1048576').value(),'末格')
})
test('M40 reopened styles including borders, date, number and fill match source',async()=>{
  const {buffer}=await fill([{时间:46021,金额:20},{时间:46022,金额:30}],{startRow:6,templateRow:5})
  const zip = await JSZip.loadAsync(buffer)
  const styles = await zip.file('xl/styles.xml').async('string')
  const xml = await zip.file('xl/worksheets/sheet1.xml').async('string')
  assert.match(styles,/DEEAF0/);assert.match(styles,/yyyy-mm-dd/)
  assert.match(styles,/borderId="[1-9]/);assert.match(styles,/numFmtId="[1-9]/)
  for(const col of ['C','D']){
    const ids=[5,6,7].map(row=>xml.match(new RegExp('<c [^>]*r="'+col+row+'"[^>]*>'))[0].match(/ s="(\d+)"/)[1])
    assert.ok(+ids[0]>0);assert.equal(new Set(ids).size,1)
  }
  const reopened = (await X.fromDataAsync(buffer)).sheet(0)
  for(const col of ['C','D'])for(const attr of ['fill','border','numberFormat']){
    for(const row of [6,7])assert.deepEqual(reopened.cell(col+row).style(attr),reopened.cell(col+'5').style(attr))
  }
})
test('legacy empty inline string with and without closing element retains address and style',async()=>{
  const zip=await JSZip.loadAsync(data)
  const key='xl/worksheets/sheet1.xml'
  const original=await zip.file(key).async('string')
  const patched=original.replace('</sheetData>','<row r="6"><c r="D6" t="inlineStr"></c><c r="E6" t="inlineStr"/><c r="F6" t="inlineStr"><is><t>保留</t></is></c></row></sheetData>')
  zip.file(key,patched)
  const result=await apply(await zip.generateAsync({type:'nodebuffer'}),[{type:'xlsx.setCells',sheet:'测试',cells:{D6:'新内容'}}])
  await checkSavePath(result.buffer)
  const saved=(await X.fromDataAsync(result.buffer)).sheet(0)
  assert.equal(saved.cell('D6').value(),'新内容')
  assert.equal(saved.cell('F6').value(),'保留')
  assert.equal(saved.cell('D5').style('numberFormat'),'#,##0.00')
})
test('setCells rejects hidden merge targets, preserves the anchor and adjacent cells', async () => {
  const book = await X.fromBlankAsync()
  const target = book.sheet(0).name('合并')
  target.range('Z2:AA3').merged(true)
  target.cell('Z2').value('旧结论')
  const bytes = await book.outputAsync()
  const edit = cells => apply(bytes, [{ type: 'xlsx.setCells', sheet: '合并', cells }])
  await assert.rejects(edit({ AA2: '不可见' }), /AA2.*Z2:AA3.*左上角.*Z2/)
  await assert.rejects(edit([{ cell: 'Z3', value: null }]), /Z3.*左上角.*Z2/)
  assert.equal((await X.fromDataAsync(bytes)).sheet(0).cell('Z2').value(), '旧结论')
  const { buffer } = await edit({ Z2: '新结论', AB3: '相邻' })
  const reopened = (await X.fromDataAsync(buffer)).sheet(0)
  assert.ok(reopened.range('Z2:AA3').merged())
  assert.equal(reopened.cell('Z2').value(), '新结论')
  assert.equal(reopened.cell('AB3').value(), '相邻')
})
test('fillRows rejects both named and explicit columns inside a merge before serialization', async () => {
  const book = await X.fromBlankAsync()
  const target = book.sheet(0).name('合并')
  target.range('A1:B1').value([['事项', '要求']])
  target.range('A2:B2').merged(true)
  target.cell('A2').value('旧要求')
  const bytes = await book.outputAsync()
  const edit = rows => apply(bytes, [{ type: 'xlsx.fillRows', sheet: '合并', rows, templateRow: 3 }])
  await assert.rejects(edit([{ 事项: '已改', 要求: '不可见' }]), /B2.*A2:B2.*左上角.*A2/)
  await assert.rejects(edit([{ '@B': null }]), /B2.*左上角.*A2/)
  const { buffer } = await edit([{ 事项: '新要求' }])
  const reopened = (await X.fromDataAsync(buffer)).sheet(0)
  assert.equal(reopened.cell('A2').value(), '新要求')
  assert.ok(reopened.range('A2:B2').merged())
})

test('Edits remove only Excel local save metadata, keeping source, business paths and links intact',async()=>{
  const book=await X.fromBlankAsync()
  const path=String.raw`C:\example\business\file.xlsx`
  const link='https://example.org/absPath?ref=report'
  book.sheet(0).cell('A1').value(path).hyperlink(link)
  const zip=await JSZip.loadAsync(await book.outputAsync())
  const xml=await zip.file('xl/workbook.xml').async('string')
  const ns='http://schemas.microsoft.com/office/spreadsheetml/2010/11/ac'
  const custom='<mc:AlternateContent xmlns:a="'+ns+'"><mc:Choice Requires="x15">'+
    '<a:absPath url="file:///tmp/local/"/><a:absPath url="/tmp/local/"/>'+
    '<a:absPath url="https://example.org/shared/"/><a:absPath xmlns:a="urn:custom" url="/keep/"/>'+
    '</mc:Choice><mc:Fallback><p:other xmlns:p="urn:custom"/></mc:Fallback></mc:AlternateContent>'
  zip.file('xl/workbook.xml',xml.replace(/<workbook\b[^>]*>/u,tag=>tag+custom))
  const input=await zip.generateAsync({type:'nodebuffer'})
  const original=Buffer.from(input)
  const {buffer}=await apply(input,[{type:'xlsx.setCells',sheet:book.sheet(0).name(),cells:{B1:'已改'}}])
  assert.deepEqual(input,original)
  const output=await JSZip.loadAsync(buffer)
  const metadata=await output.file('xl/workbook.xml').async('string')
  assert.ok(!metadata.includes('/tmp/local/'))
  assert.equal(metadata.match(/<(?:[\w.-]+:)?absPath\b/gu)?.length,2)
  for(const item of ['/keep/','https://example.org/shared/','<p:other','mc:Fallback'])assert.ok(metadata.includes(item))
  const reopened=(await X.fromDataAsync(buffer)).sheet(0)
  assert.equal(reopened.cell('A1').value(),path)
  assert.equal(reopened.cell('A1').hyperlink(),link)
  assert.equal(reopened.cell('B1').value(),'已改')
})
