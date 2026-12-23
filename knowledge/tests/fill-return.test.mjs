import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import X from 'xlsx-populate'
import { readForm } from '../src/fill-sheet.ts'
import { buildFillGrid, validateFillSelection } from '../src/fill-grid.ts'
import { compareSubmittedRows } from '../src/fill-return.ts'

const JSZip = createRequire(import.meta.resolve('xlsx-populate'))('jszip')
const signal = new AbortController().signal
const grant = {headerRow:1,columns:{module:'B',group:'C',title:'D',body:'E'},
  rows:[{id:2,module:'模块甲',group:'功能组'}]}
const rejects = (form, selection = grant) => assert.throws(() => compareSubmittedRows(form,selection),
  error => error.details?.reason === 'RETURN')

async function fixture(protectedSheet = true) {
  const book = await X.fromBlankAsync()
  const sheet = book.sheet(0).name('清单')
  sheet.range('B1:F3').value([
    ['模块','一级功能','二级功能','功能描述','备注'],
    ['模块甲','功能组','文件校验','核实文件格式','其他列'],
    ['模块乙','另一组','其他行','另一个描述','其他备注'],
  ])
  const bytes = await book.outputAsync()
  if (!protectedSheet) return readForm(bytes,signal,'清单')
  const zip = await JSZip.loadAsync(bytes)
  const path = 'xl/worksheets/sheet1.xml'
  const xml = await zip.file(path).async('string')
  zip.file(path,xml.replace('</sheetData>','</sheetData><sheetProtection sheet="1"/>'))
  return readForm(await zip.generateAsync({type:'nodebuffer'}),signal,'清单')
}

test('visible submitted text is readable on a protected sheet without changing it or enabling edits', async () => {
  const form = await fixture()
  const before = structuredClone(form)
  const grid = buildFillGrid(form)
  assert.equal(form.protectedSheet,true)
  assert.equal(grid.rows[0].titleState,'locked')
  assert.deepEqual(compareSubmittedRows(form,grant),{rows:[{id:2,title:'文件校验',body:'核实文件格式'}]})
  assert.deepEqual(form,before)
  assert.throws(() => validateFillSelection(form,{title:'D',body:'E',rows:[2]}),
    error => error.details?.reason === 'RESULT')
})

test('hidden, individually locked, formula and merged targets remain ineligible even with visible cached text', async () => {
  const form = await fixture()
  for (const field of ['locked','formulas','merged','hiddenRows','hiddenColumns']) {
    for (const col of ['D','E']) {
      const copy = structuredClone(form)
      const key = col+'2'
      if (field === 'merged') copy.merged.set(key,key)
      else copy[field].add(field === 'hiddenRows' ? 2 : field === 'hiddenColumns' ? col : key)
      rejects(copy)
    }
  }
})

test('read-only comparison requires the same header, columns, row and grouping and retains placeholder behavior', async () => {
  const form = await fixture(false)
  rejects(form,{...grant,headerRow:2})
  rejects(form,{...grant,columns:{...grant.columns,title:'F'}})
  for (const patch of [{id:3},{id:4},{module:'模块乙'},{group:'另一组'}]) {
    rejects(form,{...grant,rows:[{...grant.rows[0],...patch}]})
  }
  form.cells.set('D2','XXX')
  assert.deepEqual(compareSubmittedRows(form,grant),{rows:[{id:2,title:'',body:'核实文件格式'}]})
  form.cells.set('E2','XXX')
  rejects(form)
})
