/** Office domain logic for the product workbench. */
import path from 'node:path'
import XlsxPopulate, { type Cell, type Sheet } from 'xlsx-populate'
import {
  EXCEL_TEMPLATES,
  LEGACY_OPERATOR_COMPETITOR_TEMPLATE_ID,
  OPERATOR_COMPETITOR_TEMPLATE_ID,
  getExcelTemplate,
  type ExcelTemplateColumn,
  type ExcelTemplateDefinition,
  type ExcelTemplateValueRules,
} from './excel-templates.ts'
import type {
  ExcelGenerateWorkbookEngineResult,
  ExcelGenerateWorkbookParams,
  OfficeCellValue,
} from './types.ts'

const HEADER_ROW = 4
const DATA_START_ROW = 5
const XLSX_EXT = '.xlsx'
const NULL_CHARACTER = String.fromCharCode(0)
const OPERATOR_EVIDENCE_FIELDS = [
  ['competitorAStatus', 'evidenceA'],
  ['competitorBStatus', 'evidenceB'],
] as const

type NormalizedExcelWorkbookSpec = {
  template: ExcelTemplateDefinition
  title: string
  period: string
  fields: Record<string, OfficeCellValue>
  rows: Array<Record<string, OfficeCellValue>>
  outputName: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function assertString(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${label} required`)
  }
  return value.trim()
}

function optionalString(value: unknown, label: string): string | undefined {
  if (value === undefined || value === null) {
    return undefined
  }
  if (typeof value !== 'string') {
    throw new Error(`${label} must be a string`)
  }
  const trimmed = value.trim()
  return trimmed || undefined
}

function assertCellValue(value: unknown, label: string): OfficeCellValue {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return value
  }
  throw new Error(`${label} must be a string, number, boolean, or null`)
}

function normalizeTemplateValue(
  value: OfficeCellValue | undefined,
  rules: ExcelTemplateValueRules,
  label: string,
): OfficeCellValue {
  if (value === undefined || value === null || value === '') {
    if (rules.required) {
      throw new Error(`${label} required`)
    }
    return value ?? null
  }
  if (rules.valueType === 'text' && (typeof value !== 'string' || !value.trim())) {
    throw new Error(`${label} must be non-empty text`)
  }
  if (rules.allowedValues && !rules.allowedValues.includes(String(value))) {
    throw new Error(`${label} must be one of: ${rules.allowedValues.join(', ')}`)
  }
  if (rules.valueType === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`${label} must be a finite number`)
    }
    if (rules.minimum !== undefined && value < rules.minimum) {
      throw new Error(`${label} must be at least ${rules.minimum}`)
    }
  }
  if (rules.valueType === 'date') {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw new Error(`${label} must be a valid yyyy-mm-dd date`)
    }
    const year = Number(value.slice(0, 4))
    const month = Number(value.slice(5, 7))
    const day = Number(value.slice(8, 10))
    const date = new Date(year, month - 1, day)
    if (
      year < 1900 ||
      date.getFullYear() !== year ||
      date.getMonth() !== month - 1 ||
      date.getDate() !== day
    ) {
      throw new Error(`${label} must be a valid yyyy-mm-dd date`)
    }
    return XlsxPopulate.dateToNumber(date)
  }
  return value
}

function normalizeFields(rawFields: unknown): Record<string, OfficeCellValue> {
  if (rawFields === undefined || rawFields === null) {
    return {}
  }
  if (!isRecord(rawFields)) {
    throw new Error('fields must be an object')
  }
  const fields: Record<string, OfficeCellValue> = {}
  for (const [key, value] of Object.entries(rawFields)) {
    const field = key.trim()
    if (!field) {
      throw new Error('fields contains an empty key')
    }
    fields[field] = assertCellValue(value, `fields.${field}`)
  }
  return fields
}

function normalizeRows(
  rawTables: unknown,
  template: ExcelTemplateDefinition,
): Array<Record<string, OfficeCellValue>> {
  const tables = isRecord(rawTables) ? rawTables : {}
  const rawRows = tables[template.tableKey]
  if (!Array.isArray(rawRows)) {
    throw new Error(`missing required table: ${template.tableKey}`)
  }
  if (rawRows.length > template.maxRows) {
    throw new Error(`table ${template.tableKey} exceeds ${template.maxRows} rows`)
  }
  return rawRows.map((row, rowIndex) => {
    if (!isRecord(row)) {
      throw new Error(`${template.tableKey}[${rowIndex}] must be an object`)
    }
    const normalized: Record<string, OfficeCellValue> = {}
    for (const column of template.columns) {
      if (!Object.hasOwn(row, column.key)) {
        throw new Error(`missing required column ${template.tableKey}[${rowIndex}].${column.key}`)
      }
    }
    for (const [key, value] of Object.entries(row)) {
      const column = key.trim()
      if (!column) {
        throw new Error(`${template.tableKey}[${rowIndex}] contains an empty column`)
      }
      normalized[column] = assertCellValue(value, `${template.tableKey}[${rowIndex}].${column}`)
    }
    for (const column of template.columns) {
      normalized[column.key] = normalizeTemplateValue(
        normalized[column.key],
        column,
        `${template.tableKey}[${rowIndex}].${column.key}`,
      )
    }
    if (template.dateRange) {
      const { startKey, endKey } = template.dateRange
      if (
        typeof normalized[startKey] === 'number' &&
        typeof normalized[endKey] === 'number' &&
        normalized[endKey] < normalized[startKey]
      ) {
        throw new Error(`${template.tableKey}[${rowIndex}].${endKey} must not precede ${startKey}`)
      }
    }
    return normalized
  })
}

function sanitizeFilenamePart(value: string): string {
  return value
    .replace(/[<>:"/\\|?*]+/gu, '-')
    .replaceAll(NULL_CHARACTER, '-')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/^\.+|\.+$/gu, '')
}

function normalizeOutputName(
  template: ExcelTemplateDefinition,
  title: string,
  rawOutputName: unknown,
) {
  const outputName = optionalString(rawOutputName, 'outputName')
  const candidate = outputName ?? `${sanitizeFilenamePart(title) || template.name}${XLSX_EXT}`
  if (candidate.includes('/') || candidate.includes('\\') || candidate.includes('\0')) {
    throw new Error('outputName must be a filename, not a path')
  }
  const extension = path.extname(candidate).toLowerCase()
  if (!extension) {
    return `${candidate}${XLSX_EXT}`
  }
  if (extension !== XLSX_EXT) {
    throw new Error(`outputName extension must be ${XLSX_EXT}`)
  }
  return candidate
}

function normalizeGenerateWorkbookParams(
  rawParams: ExcelGenerateWorkbookParams,
): NormalizedExcelWorkbookSpec {
  if (!isRecord(rawParams)) {
    throw new Error('office.generateWorkbook params required')
  }
  const templateId = assertString(rawParams.templateId, 'templateId')
  const template = getExcelTemplate(templateId)
  if (!template) {
    throw new Error(`unknown Excel template: ${templateId}`)
  }
  const title = optionalString(rawParams.title, 'title') ?? template.name
  const period = optionalString(rawParams.period, 'period') ?? ''
  const fields = normalizeFields(rawParams.fields)
  for (const field of template.fields) {
    fields[field.key] = normalizeTemplateValue(fields[field.key], field, `fields.${field.key}`)
  }
  const rows = normalizeRows(rawParams.tables, template)
  if (template.id === 'pm-competitor-matrix-v1' && !fields.competitorB) {
    for (const [index, row] of rows.entries()) {
      if (row.competitorBStatus || row.evidenceB) {
        throw new Error(`fields.competitorB required when comparisonRows[${index}] contains competitor B status or evidence`)
      }
    }
  }
  const operatorEvidenceFields = template.id === OPERATOR_COMPETITOR_TEMPLATE_ID
    ? OPERATOR_EVIDENCE_FIELDS
    : template.id === LEGACY_OPERATOR_COMPETITOR_TEMPLATE_ID
      ? [['ownStatus', 'ownEvidence'], ...OPERATOR_EVIDENCE_FIELDS]
      : undefined
  if (operatorEvidenceFields) {
    if (rows.length === 0) {
      throw new Error(`table ${template.tableKey} requires at least one comparison row`)
    }
    for (const [index, row] of rows.entries()) {
      for (const [status, evidence] of operatorEvidenceFields) {
        if (row[status] !== '待核实' && !row[evidence]) {
          throw new Error(`${template.tableKey}[${index}].${evidence} required when ${status} is ${row[status]}; use 待核实 when evidence is unavailable`)
        }
      }
    }
  }
  const outputName = normalizeOutputName(template, title, rawParams.outputName)
  return { template, title, period, fields, rows, outputName }
}

function columnNumberToName(columnNumber: number): string {
  let value = columnNumber
  let name = ''
  while (value > 0) {
    const remainder = (value - 1) % 26
    name = String.fromCharCode(65 + remainder) + name
    value = Math.floor((value - 1) / 26)
  }
  return name
}

function setCellValue(cell: Cell, value: OfficeCellValue): void {
  cell.value(value === null ? undefined : value)
}

function styleCell(cell: Cell, values: Record<string, unknown>): void {
  // xlsx-populate otherwise emits an empty <fill/> for newly styled cells,
  // which independent OOXML readers reject. Keep an explicit no-fill pattern.
  cell.style({ fill: { type: 'pattern', pattern: 'none' }, ...values })
}

function styleTableCell(cell: Cell, column: ExcelTemplateColumn): void {
  styleCell(cell, {
    fontFamily: 'Microsoft YaHei',
    fontSize: 11,
    verticalAlignment: 'center',
    wrapText: true,
  })
  if (column.numberFormat) {
    cell.style('numberFormat', column.numberFormat)
  }
}

function configureSheet(sheet: Sheet, columns: ExcelTemplateColumn[]): void {
  sheet.freezePanes('A5')
  sheet.pageMarginsPreset('normal')
  sheet.printOptions('headings', false)
  columns.forEach((column, index) => {
    sheet.column(index + 1).width(column.width)
  })
}

function writeTitle(sheet: Sheet, title: string, columnCount: number, accentColor?: string): void {
  const lastColumn = columnNumberToName(columnCount)
  sheet.range(`A1:${lastColumn}1`).merged(true)
  const titleCell = sheet.cell('A1')
  titleCell.value(title)
  titleCell.style({
    bold: true,
    fontFamily: 'Microsoft YaHei',
    fontSize: 18,
    fontColor: 'FFFFFF',
    fill: accentColor ?? '1F4E79',
    horizontalAlignment: 'center',
    verticalAlignment: 'center',
  })
  sheet.row(1).height(30)
}

function writeMetaRows(sheet: Sheet, spec: NormalizedExcelWorkbookSpec): void {
  sheet.cell('A2').value('期间')
  sheet.cell('B2').value(spec.period)
  styleCell(sheet.cell('A2'), { bold: true, fontFamily: 'Microsoft YaHei' })
  styleCell(sheet.cell('B2'), { fontFamily: 'Microsoft YaHei' })

  const fieldPairsOnRow = Math.floor(spec.template.columns.length / 2)
  spec.template.fields.forEach((field, index) => {
    const overflow = spec.template.id === OPERATOR_COMPETITOR_TEMPLATE_ID && index >= fieldPairsOnRow
    const row = overflow ? 2 : 3
    const labelColumn = overflow ? 3 + (index - fieldPairsOnRow) * 2 : 1 + index * 2
    const valueColumn = labelColumn + 1
    sheet.cell(row, labelColumn).value(field.label)
    setCellValue(
      sheet.cell(row, valueColumn),
      spec.fields[field.key] === null || spec.fields[field.key] === ''
        ? (field.emptyLabel ?? '')
        : (spec.fields[field.key] ?? ''),
    )
    styleCell(sheet.cell(row, labelColumn), { bold: true, fontFamily: 'Microsoft YaHei' })
    styleCell(sheet.cell(row, valueColumn), {
      fontFamily: 'Microsoft YaHei',
      wrapText: Boolean(spec.template.rowHeight),
      verticalAlignment: 'center',
    })
    if (field.numberFormat) {
      sheet.cell(row, valueColumn).style('numberFormat', field.numberFormat)
    }
    if (spec.template.rowHeight) {
      sheet.row(row).height(48)
      sheet.cell(row, labelColumn).style({ wrapText: true, verticalAlignment: 'center' })
    }
  })
}

function writeHeaders(sheet: Sheet, columns: ExcelTemplateColumn[], accentColor?: string): void {
  columns.forEach((column, index) => {
    const cell = sheet.cell(HEADER_ROW, index + 1)
    cell.value(column.label)
    cell.style({
      bold: true,
      fontFamily: 'Microsoft YaHei',
      fontColor: 'FFFFFF',
      fill: accentColor ?? '5B9BD5',
      horizontalAlignment: 'center',
      verticalAlignment: 'center',
      wrapText: true,
    })
  })
  sheet.row(HEADER_ROW).height(24)
}

function writeRows(sheet: Sheet, spec: NormalizedExcelWorkbookSpec): void {
  spec.rows.forEach((row, rowIndex) => {
    const targetRow = DATA_START_ROW + rowIndex
    const estimatedHeight = spec.template.rowHeight
      ? Math.max(
        spec.template.rowHeight,
        ...spec.template.columns.map((column) => {
          const text = String(row[column.key] ?? '')
          const lines = text.split(/\r?\n/).reduce((sum, line) => {
            const width = Array.from(line).reduce(
              (total, char) => total + (char.charCodeAt(0) > 255 ? 2 : 1),
              0,
            )
            return sum + Math.max(1, Math.ceil(width / Math.max(1, column.width - 2)))
          }, 0)
          return lines * 16 + 8
        }),
      )
      : 22
    sheet.row(targetRow).height(Math.min(409, estimatedHeight))
    spec.template.columns.forEach((column, columnIndex) => {
      const cell = sheet.cell(targetRow, columnIndex + 1)
      setCellValue(
        cell,
        (row[column.key] === null || row[column.key] === '') && column.emptyLabel !== undefined
          ? column.emptyLabel
          : (row[column.key] ?? null),
      )
      styleTableCell(cell, column)
      if (column.allowedValues) {
        cell.dataValidation({
          type: 'list',
          // xlsx-populate serializes an omitted operator as an invalid empty
          // attribute. The OOXML default is legal and ignored for list rules.
          operator: 'between',
          formula1: `"${column.allowedValues.join(',')}"`,
          allowBlank: !column.required,
          showErrorMessage: true,
          errorTitle: '请选择列表中的值',
          error: column.allowedValues.join('、'),
        })
      }
    })
  })
}

function writeSummary(sheet: Sheet, spec: NormalizedExcelWorkbookSpec): void {
  const summaryRow = DATA_START_ROW + spec.rows.length
  const dataEndRow = summaryRow - 1
  sheet.row(summaryRow).height(24)
  const labelCell = sheet.cell(summaryRow, 1)
  labelCell.value(`共 ${spec.rows.length} 条`)
  labelCell.style({
    bold: true,
    fontFamily: 'Microsoft YaHei',
    fill: spec.template.summaryColor ?? 'D9EAF7',
    verticalAlignment: 'center',
  })

  spec.template.columns.forEach((column, columnIndex) => {
    const cell = sheet.cell(summaryRow, columnIndex + 1)
    styleTableCell(cell, column)
    cell.style({ bold: true, fill: spec.template.summaryColor ?? 'D9EAF7' })
    if (!column.summary) {
      return
    }
    if (spec.rows.length === 0) {
      cell.value(typeof column.summary === 'object' ? `${column.summary.label}：0` : 0)
      return
    }
    const columnName = columnNumberToName(columnIndex + 1)
    const range = `${columnName}${DATA_START_ROW}:${columnName}${dataEndRow}`
    if (typeof column.summary === 'object') {
      const quote = (value: string) => value.replaceAll('"', '""')
      cell.formula(
        `"${quote(column.summary.label)}："&COUNTIFS(${range},"${quote(column.summary.countValue)}")`,
      )
    } else if (column.summary === 'sum-if-complete') {
      cell.formula(`IF(COUNT(${range})=ROWS(${range}),SUM(${range}),"待补估算")`)
    } else {
      cell.formula(
        column.summary === 'sum'
          ? `SUM(${range})`
          : `IF(COUNT(${range})=0,"",AVERAGE(${range}))`,
      )
    }
  })
}

function renderWorkbook(spec: NormalizedExcelWorkbookSpec) {
  return XlsxPopulate.fromBlankAsync().then((workbook) => {
    const sheet = workbook.sheet(0)
    if (!sheet) {
      throw new Error('blank workbook missing first sheet')
    }
    sheet.name(spec.template.sheetName)
    configureSheet(sheet, spec.template.columns)
    writeTitle(sheet, spec.title, spec.template.columns.length, spec.template.accentColor)
    writeMetaRows(sheet, spec)
    writeHeaders(sheet, spec.template.columns, spec.template.accentColor)
    writeRows(sheet, spec)
    writeSummary(sheet, spec)
    if (spec.template.rowHeight) {
      sheet
        .range(
          `A${HEADER_ROW}:${columnNumberToName(spec.template.columns.length)}${HEADER_ROW + spec.rows.length}`,
        )
        .autoFilter()
    }
    return workbook
  })
}

export function listExcelTemplates(): ExcelTemplateDefinition[] {
  return EXCEL_TEMPLATES.map(template => ({
    ...template,
    ...(template.dateRange ? { dateRange: { ...template.dateRange } } : {}),
    fields: template.fields.map(field => ({
      ...field,
      ...(field.allowedValues ? { allowedValues: [...field.allowedValues] } : {}),
    })),
    columns: template.columns.map(column => ({
      ...column,
      ...(column.allowedValues ? { allowedValues: [...column.allowedValues] } : {}),
      ...(typeof column.summary === 'object' ? { summary: { ...column.summary } } : {}),
    })),
  }))
}

export async function renderExcelWorkbookFromTemplate(
  rawParams: ExcelGenerateWorkbookParams,
): Promise<ExcelGenerateWorkbookEngineResult> {
  const spec = normalizeGenerateWorkbookParams(rawParams)
  const workbook = await renderWorkbook(spec)
  return {
    buffer: Buffer.from(await workbook.outputAsync()),
    outputName: spec.outputName,
    templateId: spec.template.id,
    templateName: spec.template.name,
    summary: [
      `excel.generateWorkbook: rendered ${spec.template.id} with ${spec.rows.length} row(s) in ${spec.template.tableKey}`,
    ],
  }
}
