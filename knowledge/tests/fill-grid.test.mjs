import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import X from 'xlsx-populate'
import { readForm } from '../src/fill-sheet.ts'
import { buildFillGrid, validateFillSelection } from '../src/fill-grid.ts'

const JSZip = createRequire(import.meta.resolve('xlsx-populate'))('jszip')
const signal = new AbortController().signal
const ids = (a, b) => Array.from({length:b-a+1}, (_,i) => a+i)
const select = (...rows) => ({ title:'D', body:'E', rows })
const rejects = (form, selection, notice = '') =>
  assert.throws(() => validateFillSelection(form, selection, notice), e => e.details?.reason === 'RESULT')

async function fixture(setup, patch) {
  const book = await X.fromBlankAsync()
  const sheet = book.sheet(0).name('服务清单')
  sheet.range('A2:I2').value([['编号','模块','一级功能','二级功能','功能描述','工时（人月）','单价','总价','备注']])
  for (const r of [3,12]) {
    sheet.cell('A'+r).value(r === 3 ? 1 : 2)
    sheet.cell('B'+r).value(r === 3 ? '模块甲' : '模块乙')
    sheet.range('B'+r+':B'+(r+8)).merged(true)
    for (const n of [r,r+3,r+6]) {
      sheet.cell('C'+n).value('功能组'+n)
      sheet.range('C'+n+':C'+(n+2)).merged(true)
    }
  }
  sheet.range('D3:E20').value('XXX')
  sheet.cell('F12').value(79876)
  sheet.cell('G12').value(86753)
  sheet.cell('H12').formula('F12*G12')
  sheet.cell('I12').value('业务注解')
  sheet.cell('A21').value('不含税金额')
  sheet.cell('D21').value(198279)
  setup?.(sheet)
  let bytes = await book.outputAsync()
  if (patch) {
    const archive = await JSZip.loadAsync(bytes)
    const path = 'xl/worksheets/sheet1.xml'
    archive.file(path,patch(await archive.file(path).async('string')))
    bytes = await archive.generateAsync({type:'nodebuffer'})
  }
  return readForm(bytes,signal,'服务清单')
}

test('preview uses real labels, raw blanks and source IDs while hiding restricted values', async () => {
  const form = await fixture()
  const grid = buildFillGrid(form,'填写 D 列「二级功能」和 E 列「功能描述」。')
  assert.equal(grid.reason,'')
  assert.equal(grid.headerRow,2)
  assert.deepEqual(grid.columns, {module:'B',group:'C',title:'D',body:'E'})
  assert.deepEqual(grid.allColumns.map(col=>col.key), [...'ABCDEFGHI'])
  assert.doesNotMatch(JSON.stringify(grid),/79876|86753|198279|F12\*G12/u)
  const chosen = grid.rows.filter(r=>r.moduleId===12 && r.selectable)
  assert.deepEqual(chosen.map(r=>r.id),ids(12,20))
  assert.deepEqual(chosen.map(r=>r.groupId),[12,12,12,15,15,15,18,18,18])
  assert.deepEqual(chosen[0].extra,{A:'2',F:'—',G:'—',H:'—',I:'业务注解'})
  assert.deepEqual([chosen[1].rawModule,chosen[1].rawGroup,chosen[1].module,chosen[1].group],
    ['','','模块乙','功能组12'])
  assert.equal(grid.rows.at(-1).selectable,false)
  const result = validateFillSelection(form,select(...ids(12,20)),'表内填写 D、E 两列')
  assert.equal(result.range,'D12:E20')
  assert.equal(result.module,'模块乙')
  assert.equal(validateFillSelection(form,select(13,14)).rows[0].group,'功能组12')
})

test('server rejects forged coordinates, empty, mixed, gapped and out-of-notice selections', async () => {
  const form = await fixture()
  for (const bad of [select(),select(2),select(11,12),select(12,14),select(12,12),select(13,12),
    select(12.1),select('12'),select(21),select(999),{...select(12),title:'C'},{...select(12),body:'F'},
    {...select(12),module:'伪造'},null,{}]) rejects(form,bad)
  for (const notice of ['D13:E20','只填 $D$3：$E$11','按第 13 至 18 行填写','D12:E20 和 D5:E9',
    '只填 F、G 两列','请填写 C:E','只填 C 列和 D 列','只填 D 列','仅填写第13行','D12:F12']) rejects(form,select(12),notice)
  assert.equal(validateFillSelection(form,select(12,13),'限Ｄ１２：Ｅ２０').range,'D12:E13')
  assert.equal(validateFillSelection(form,select(12,13),'各组填 2–3 行，填 D、E 列').range,'D12:E13')
})

test('hidden rows, columns, formulas, arrays, protected sheets and merged targets stay read-only', async () => {
  const form = await fixture(sheet => {
    sheet.row(4).hidden(true)
    sheet.column('I').hidden(true)
    sheet.cell('D4').value('不可见')
    sheet.cell('D12').formula('SECRET()')
    sheet.range('E15:E16').merged(true)
    sheet.cell('D17').value('已有名称')
    sheet.cell('D18').value('已有名称')
    sheet.cell('E18').value('已有描述')
    sheet.cell('E19').value(null)
  },xml => xml.replace('<f>SECRET()</f>', '<f t="array" ref="D12:D13">SECRET()</f><v>839878</v>'))
  const grid = buildFillGrid(form)
  assert.doesNotMatch(JSON.stringify(grid),/不可见|备注|业务注解|839878|SECRET/u)
  const row = id => grid.rows.find(r=>r.id===id)
  assert.equal(row(4),undefined)
  assert.equal(validateFillSelection(form,select(5)).rows[0].group,'功能组3')
  rejects(form,select(3,4,5))
  assert.equal(row(12).titleState,'formula')
  assert.equal(row(13).titleState,'formula')
  assert.equal(row(15).bodyState,'locked')
  assert.equal(row(16).bodyState,'locked')
  assert.equal(row(17).titleState,'existing')
  assert.equal(row(17).bodyState,'placeholder')
  assert.equal(row(17).selectable,true)
  assert.equal(row(19).bodyState,'blank')
  for (const n of [4,12,13,15,16,18]) rejects(form,select(n))
  const protectedForm = await fixture(undefined,xml => xml.replace('</sheetData>', '</sheetData><sheetProtection sheet="1"/>'))
  assert.ok(buildFillGrid(protectedForm).rows.every(r=>!r.selectable))
  rejects(protectedForm,select(12))
  for (const col of ['B','C','D','E']) rejects(await fixture(s=>s.column(col).hidden(true)),select(12))
})

test('equivalent three-column tables support blank continuation, AA columns and exact size bounds', async () => {
  const book = await X.fromBlankAsync()
  const sheet = book.sheet(0)
  sheet.range('Z1:AB1').value([['模块','任务名称','任务说明']])
  sheet.cell('Z2').value('排队')
  sheet.range('AA2:AB505').value('待填写')
  const form = await readForm(await book.outputAsync(),signal,sheet.name())
  const grid = buildFillGrid(form)
  assert.equal(grid.truncated,true)
  assert.equal(grid.rows.length,500)
  assert.deepEqual(grid.columns,{module:'Z',group:'Z',title:'AA',body:'AB'})
  const selected = {title:'AA',body:'AB',rows:ids(2,81)}
  assert.equal(validateFillSelection(form,selected).range,'AA2:AB81')
  rejects(form,{...selected,rows:ids(2,82)})
  rejects(form,{...selected,rows:[502]})
})

test('unsupported and ambiguous headers never broaden the selection', async () => {
  for (const setup of [
    s=>s.cell('D2').value('单价'),
    s=>s.cell('E2').value('描述（含税金额）'),
    s=>s.cell('C2').value('签名'),
    s=>s.range('J2:L2').value([['模块','需求名称','需求描述']]),
  ]) {
    const form = await fixture(setup)
    assert.ok(buildFillGrid(form).reason)
    rejects(form,select(12))
  }
})

test('adjacent letters without punctuation require a matching pair on the verified worksheet',async()=>{
  const form=await fixture()
  for(const note of ['填写DE列','填写 ｄｅ 列','请填写D、E列']){
    assert.equal(validateFillSelection(form,select(12,13),note).range,'D12:E13')
  }
  for(const note of ['填写ED列','填写DF列','填写DE列，另填 F 列','填写D列']){
    rejects(form,select(12,13),note)
  }
})
