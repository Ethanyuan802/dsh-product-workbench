import {quoteChecker} from './quote-edit.ts'
/** Office domain logic for the product workbench. */
import { createRequire } from 'node:module'
import { outputWorkbook } from './xlsx-output.ts'
import XlsxPopulate, { type Cell, type Sheet } from 'xlsx-populate'
import { editedTemplate, validateEditedTemplate } from './excel-edits.ts'
import { refreshEditedCaches } from './edited-cache.ts'
import { copySameWorkbookStyle } from './xlsx-style.ts'
// Worker threads do not inherit the host SDK resolver. Keep this module host-independent.
import type {
  OfficeApplyEngineResult,
  OfficeCellValue,
  OfficeOperation,
  XlsxFillRowsOperation,
  XlsxSetCellsOperation,
} from './types.ts'

const MAX_ROW = 1_048_576
const MAX_COLUMN = 16_384
function checkedAddress(input: string, seen: Set<string>): string {
  const match = /^([A-Z]{1,3})([1-9][0-9]{0,6})$/i.exec(input)
  if (!match || columnNameToNumber(match[1]) > MAX_COLUMN || Number(match[2]) > MAX_ROW) {
    throw new Error(`invalid cell address: ${input}`)
  }
  const address = input.toUpperCase()
  if (seen.has(address)) throw new Error(`重复的单元格地址 ${address}，请只保留一次写入。`)
  seen.add(address)
  return address
}
function assertString(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${label} required`)
  }
  return value.trim()
}

function assertCellValue(value: unknown, label: string): OfficeCellValue {
  if (
    value === null ||
    typeof value === 'string' ||
    (typeof value === 'number' && Number.isFinite(value)) ||
    typeof value === 'boolean'
  ) {
    return value
  }
  throw new Error(`${label} must be a string, number, boolean, or null`)
}

function assertPositiveInteger(value: unknown, label: string, fallback: number): number {
  if (value === undefined || value === null) {
    return fallback
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new Error(`${label} must be a positive integer`)
  }
  return value
}

function normalizeSetCellsOperation(raw: { sheet?: unknown; cells?: unknown }): XlsxSetCellsOperation {
  const sheet = assertString(raw.sheet, 'sheet')
  const seen = new Set<string>()
  if (Array.isArray(raw.cells)) {
    const cells = raw.cells.map((entry: unknown, index) => {
      if (!entry || typeof entry !== 'object') {
        throw new Error(`cells[${index}] must be an object`)
      }
      const cell = assertString((entry as { cell?: unknown }).cell, `cells[${index}].cell`)
      return {
        cell: checkedAddress(cell, seen),
        value: assertCellValue((entry as { value?: unknown }).value, `cells[${index}].value`),
      }
    })
    if (cells.length === 0) {
      throw new Error('cells must not be empty')
    }
    return { type: 'xlsx.setCells', sheet, cells }
  }

  if (!raw.cells || typeof raw.cells !== 'object') {
    throw new Error('cells must be an array or object')
  }
  const cells: Record<string, OfficeCellValue> = {}
  for (const [cell, value] of Object.entries(raw.cells)) {
    cells[checkedAddress(cell.trim(), seen)] = assertCellValue(value, `cells.${cell}`)
  }
  if (Object.keys(cells).length === 0) {
    throw new Error('cells must not be empty')
  }
  return { type: 'xlsx.setCells', sheet, cells }
}

function normalizeFillRowsOperation(raw: {
  sheet?: unknown
  rows?: unknown
  headerRow?: unknown
  startRow?: unknown
  templateRow?: unknown
}): XlsxFillRowsOperation {
  const sheet = assertString(raw.sheet, 'sheet')
  if (!Array.isArray(raw.rows) || raw.rows.length === 0) {
    throw new Error('rows must be a non-empty array')
  }
  const headerRow = assertPositiveInteger(raw.headerRow, 'headerRow', 1)
  const startRow = assertPositiveInteger(raw.startRow, 'startRow', headerRow + 1)
  if (startRow <= headerRow) throw new Error('startRow 必须位于 headerRow 之后。')
  if (startRow + raw.rows.length - 1 > MAX_ROW) throw new Error('填行范围超出工作表末行 1048576。')
  const rows = raw.rows.map((row: unknown, rowIndex) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      throw new Error(`rows[${rowIndex}] must be an object`)
    }
    if (Object.keys(row).length === 0) throw new Error(`rows[${rowIndex}] 为空，目标行 ${startRow + rowIndex}。`)
    const normalized: Record<string, OfficeCellValue> = Object.create(null)
    for (const [key, value] of Object.entries(row)) {
      const header = key.trim()
      if (!header) {
        throw new Error(`rows[${rowIndex}] contains an empty header`)
      }
      if (Object.hasOwn(normalized, header)) throw new Error(`rows[${rowIndex}] 表头重复 ${header}`)
      normalized[header] = assertCellValue(value, `rows[${rowIndex}].${header}`)
    }
    return normalized
  })
  const templateRow =
    raw.templateRow === undefined
      ? undefined
      : assertPositiveInteger(raw.templateRow, 'templateRow', startRow)
  if (templateRow !== undefined && templateRow > MAX_ROW) throw new Error('templateRow 超出工作表末行。')
  return { type: 'xlsx.fillRows', sheet, headerRow, startRow, ...(templateRow === undefined ? {} : { templateRow }), rows }
}

function getSheet(workbook: Awaited<ReturnType<typeof XlsxPopulate.fromDataAsync>>, name: string) {
  const sheet = workbook.sheet(name)
  if (!sheet) {
    throw new Error(`找不到工作表 ${JSON.stringify(name.slice(0, 31))}。请核对工作簿中的工作表名称后重试。`)
  }
  return sheet
}

function normalizeXlsxOperation(
  operation: OfficeOperation,
): XlsxSetCellsOperation | XlsxFillRowsOperation {
  if (operation.type === 'xlsx.setCells') {
    return normalizeSetCellsOperation(operation)
  }
  if (operation.type === 'xlsx.fillRows') {
    return normalizeFillRowsOperation(operation)
  }
  throw new Error(`unsupported xlsx operation: ${operation.type}`)
}

function setCellValue(cell: Cell, value: OfficeCellValue): void {
  cell.value(value === null ? undefined : value)
}

// xlsx-populate 1.21 exposes merged() only for an exact range. Excel retains
// the visible value at its top-left cell, even when other cells contain XML.
function mergedWriteGuard(sheet: Sheet) {
  const merges = (sheet as Sheet & { _mergeCells?: Record<string, unknown> })._mergeCells
  if (!merges) throw new Error('无法核对工作表合并区域，已停止写入。')
  const areas = Object.keys(merges).map(ref => {
    const match = /^([A-Z]{1,3})([1-9]\d*)(?::([A-Z]{1,3})([1-9]\d*))?$/u.exec(ref.replaceAll('$', '').toUpperCase())
    if (!match) throw new Error('工作表合并区域地址无效，已停止写入。')
    const left = columnNameToNumber(match[1]), top = Number(match[2])
    const right = columnNameToNumber(match[3] ?? match[1]), bottom = Number(match[4] ?? match[2])
    if (right < left || bottom < top || bottom > MAX_ROW || right > MAX_COLUMN) {
      throw new Error('工作表合并区域范围无效，已停止写入。')
    }
    return { left, top, right, bottom, ref, anchor: match[1] + match[2] }
  })
  return (cell: Cell) => {
    if (!areas.length) return
    const address = cell.address()
    const [, letters, digits] = /^([A-Z]+)(\d+)$/u.exec(address)!
    const col = columnNameToNumber(letters), row = Number(digits)
    for (const area of areas) {
      if (row < area.top || row > area.bottom || col < area.left || col > area.right) continue
      if (row !== area.top || col !== area.left) {
        throw new Error(`${address} 位于合并区域 ${area.ref}，请改写左上角单元格 ${area.anchor}。`)
      }
    }
  }
}

type CheckWrite = (cell: Cell) => void
function applySetCells(sheet: Sheet, operation: XlsxSetCellsOperation, check: CheckWrite): string {
  const entries = Array.isArray(operation.cells)
    ? operation.cells
    : Object.entries(operation.cells).map(([cell, value]) => ({ cell, value }))
  for (const entry of entries) {
    const cell = sheet.cell(entry.cell)
    check(cell)
    setCellValue(cell, entry.value)
  }
  return `xlsx.setCells: wrote ${entries.length} cell(s) on ${operation.sheet}`
}

function columnNameToNumber(name: string): number {
  const upperName = name.toUpperCase()
  let value = 0
  for (let index = 0; index < upperName.length; index += 1) {
    value = value * 26 + (upperName.charCodeAt(index) - 64)
  }
  return value
}

function resolveUsedEndColumn(sheet: Sheet, fallback: number): number {
  const address = sheet.usedRange()?.address()
  if (!address) {
    return fallback
  }
  const endAddress = address.split(':').at(-1) ?? address
  const match = /^([A-Z]+)/iu.exec(endAddress)
  return match?.[1] ? Math.max(fallback, columnNameToNumber(match[1])) : fallback
}

function readHeaderMap(sheet: Sheet, headerRow: number, minColumns: number): Map<string, number[]> {
  const headers = new Map<string, number[]>()
  const endColumn = resolveUsedEndColumn(sheet, minColumns)
  for (let column = 1; column <= endColumn; column += 1) {
    const raw = sheet.cell(headerRow, column).value()
    const header = typeof raw === 'string' ? raw.trim() : raw === undefined ? '' : String(raw)
    if (header) headers.set(header, [...(headers.get(header) ?? []), column])
  }
  return headers
}

function copyTemplateCellStyle(params: {
  sheet: Sheet
  templateRow: number
  targetRow: number
  column: number
}): void {
  if (params.templateRow === params.targetRow) {
    return
  }
  const source = params.sheet.cell(params.templateRow, params.column)
  const target = params.sheet.cell(params.targetRow, params.column)
  copySameWorkbookStyle(source, target)
}

function copyTemplateRowBasics(sheet: Sheet, templateRow: number, targetRow: number): void {
  if (templateRow === targetRow) {
    return
  }
  const sourceRow = sheet.row(templateRow)
  const targetRowRef = sheet.row(targetRow)
  const height = sourceRow.height()
  if (height !== undefined) {
    targetRowRef.height(height)
  }
  targetRowRef.hidden(sourceRow.hidden())
}

function applyFillRows(sheet: Sheet, operation: XlsxFillRowsOperation, check: CheckWrite): string {
  const uniqueHeaders = Array.from(
    new Set(operation.rows.flatMap(row => Object.keys(row).map(key => key.trim()))),
  )
  const headerRow = operation.headerRow ?? 1
  const candidates = readHeaderMap(sheet, headerRow, uniqueHeaders.length)
  const headerMap = new Map<string, number>()
  for (const header of uniqueHeaders) {
    const explicit = /^@([a-z]{1,3})$/i.exec(header)
    if (explicit) {
      const number = columnNameToNumber(explicit[1])
      if (number > MAX_COLUMN || !String(sheet.cell(headerRow, number).value() ?? '').trim()) {
        throw new Error(`指定列 ${header} 无有效表头。`)
      }
      headerMap.set(header, number)
      continue
    }
    const matches = candidates.get(header)
    if (!matches) throw new Error(`header not found on ${operation.sheet}: ${header}`)
    if (matches.length !== 1) {
      const cells = matches.map(column => sheet.cell(headerRow, column).address())
      throw new Error(`表头“${header}”重复（${cells.join('、')}），请用 @B 等明确指定列。`)
    }
    headerMap.set(header, matches[0])
  }

  const startRow = operation.startRow ?? headerRow + 1
  let changedRows = 0
  let changedCells = 0
  operation.rows.forEach((row, rowIndex) => {
    const targetRow = startRow + rowIndex
    const assigned = new Set<number>()
    const before = changedCells
    if (operation.templateRow !== undefined) {
      copyTemplateRowBasics(sheet, operation.templateRow, targetRow)
    }
    for (const [header, value] of Object.entries(row)) {
      const column = headerMap.get(header)
      if (!column) {
        throw new Error(`header not found on ${operation.sheet}: ${header}`)
      }
      if (assigned.has(column)) throw new Error(`第 ${targetRow} 行重复指定了列 ${header}`)
      assigned.add(column)
      const cell = sheet.cell(targetRow, column)
      check(cell)
      if (operation.templateRow !== undefined) {
        copyTemplateCellStyle({
          sheet,
          templateRow: operation.templateRow,
          targetRow,
          column,
        })
      }
      if (cell.formula() || (cell.value() ?? null) !== value) {
        setCellValue(cell, value)
        changedCells++
      }
    }
    if (before !== changedCells) changedRows++
  })
  return `xlsx.fillRows: changed ${changedRows} row(s), ${changedCells} cell(s) on ${operation.sheet}`
}

// Some valid producers leave an empty inline-string cell without the optional <is>.
// Keep the original cell address, style and workbook parts. Only normalize empty cells.
async function openWorkbook(input:Buffer) {
  try { return await XlsxPopulate.fromDataAsync(input) }
  catch (cause) {
    if (!(cause instanceof TypeError) || !cause.message.includes('children')) throw cause
    const JSZip=createRequire(import.meta.resolve('xlsx-populate'))('jszip')
    const zip=await JSZip.loadAsync(input)
    let changed=false
    for(const key of Object.keys(zip.files)) {
      if(!/^xl\/worksheets\/[^/]+\.xml$/u.test(key))continue
      const xml:string=await zip.file(key).async('string')
      const fixed=xml.replace(/<c\s[^<>]*?(?:\/>|>\s*<\/c>)/gu,
        tag=>tag.replace(/\s+t\s*=\s*(?:"inlineStr"|'inlineStr')/u,''))
      if(fixed!==xml){zip.file(key,fixed);changed=true}
    }
    if(!changed)throw cause
    return XlsxPopulate.fromDataAsync(await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'}))
  }
}

// xlsx-populate converts numeric-looking text nodes to numbers during XML
// parsing. Restore only cells explicitly typed as strings by their producer.
async function preserveTextTypes(book:Awaited<ReturnType<typeof openWorkbook>>){
  const archive=(book as typeof book & {_zip:{file:(name:string)=>{async:(type:string)=>Promise<string>}|null}})._zip
  for(const [i,sheet] of book.sheets().entries()){
    const xml=await archive.file('xl/worksheets/sheet'+(i+1)+'.xml')?.async('string')
    if(!xml)continue
    for(const [tag] of xml.matchAll(/<c\s+[^<>]*>/gu)){
      if(!/\st=["'](?:s|inlineStr|str)["']/u.test(tag))continue
      const address=/\sr=["']([A-Z]{1,3}[1-9]\d{0,6})["']/u.exec(tag)?.[1]
      if(!address)continue
      const cell=sheet.cell(address)
      const v=cell.value()
      if(typeof v==='number'&&Number.isFinite(v)&&!cell.formula())cell.value(String(v))
    }
  }
}

export async function applyXlsxOperations(
  input: Buffer,
  operations: OfficeOperation[],
  stage?: (name:string)=>void,
): Promise<OfficeApplyEngineResult> {
  stage?.('open')
  const workbook = await openWorkbook(input)
  await preserveTextTypes(workbook)
  stage?.('edit')
  const summary: string[] = []
  // Track resolved addresses across the entire batch, including explicit clears
  // and no-op fills. Different sheet objects own independent address spaces.
  const checkQuotes=quoteChecker(workbook.sheets())
  const templates = new Map<Sheet, ReturnType<typeof editedTemplate>>()
  const writes = new Map<Sheet, Map<string, number>>()
  for (const [index, rawOperation] of operations.entries()) {
    const operation = normalizeXlsxOperation(rawOperation)
    const sheet = getSheet(workbook, operation.sheet)
    if (!templates.has(sheet)) templates.set(sheet,editedTemplate(sheet))
    const targets = writes.get(sheet) ?? new Map<string, number>()
    writes.set(sheet, targets)
    const guard = mergedWriteGuard(sheet)
    const check: CheckWrite = cell => {
      guard(cell)
      const address = cell.address()
      const first = targets.get(address)
      if (first !== undefined) {
        throw new Error(`操作 ${first} 和 ${index + 1} 重复写入 ${operation.sheet}!${address}，请只保留一次写入。`)
      }
      targets.set(address, index + 1)
    }
    if (operation.type === 'xlsx.setCells') {
      summary.push(applySetCells(sheet, operation, check))
    } else {
      summary.push(applyFillRows(sheet, operation, check))
    }
  }
  for(const [sheet,edits] of writes)validateEditedTemplate(sheet,templates.get(sheet),edits,summary)
  checkQuotes?.(writes,summary)
  for(const name of ['版本规划说明','竞品研究结论']){
    const brief=workbook.sheet(name)
    if(!brief||!brief.range('A1:B1').merged()||writes.has(brief))continue
    const changed=[...writes.keys()].some(s=>name==='版本规划说明'?s.name()==='版本规划':['竞品对比','产品与竞品对比','资料与计价'].includes(s.name()))
    if(changed)summary.push('明细已修改，请核对“'+name+'”中的判断和后续安排是否仍与新内容一致。')
  }
  stage?.('serialize')
  return {
    buffer: await refreshEditedCaches(workbook, Buffer.from(await outputWorkbook(workbook)), summary),
    summary,
  }
}
