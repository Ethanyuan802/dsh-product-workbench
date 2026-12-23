import { isFillPlaceholder } from './fill-placeholders.ts'
import XlsxPopulate, { type Cell } from 'xlsx-populate'
import { wrappedTextHeight } from '../../office/src/excel-comparison.ts'
import { outputWorkbook } from '../../office/src/xlsx-output.ts'
import { copySameWorkbookStyle } from '../../office/src/xlsx-style.ts'

type ReviewFields = { group: string; title: string; body: string }
type ReviewInput = {
  name: string
  sheet: string
  rows: (ReviewFields & { id: number; reason: string; done: boolean; ref: string })[]
  headers?: ReviewFields
  english?: boolean
}

const widths = [15, 23, 24, 32, 68, 20]
const invalidXml = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF\uFFFE\uFFFF]/u

/** Apply the same field exclusions when mapping source headers and exporting. */
export function isRestrictedColumn(value: string): boolean {
  const label = value.normalize('NFKC').replace(/\p{Cf}/gu, '')
  const compact = label.replace(/[\s\p{P}·]/gu, '')
  if (/单价|总价|报价|金额|价格|含税价|未税价|不含税价|数量|工时|工作量|人月|人天|人日|人时|费率|税率|税额|预算|成本|费用|折扣/u.test(compact)) return true
  const words = label.replace(/([a-z])([A-Z])/gu, '$1 $2').replace(/[_-]/gu, ' ').trim()
  return /\b(?:prices?|pricing|amounts?|quotations?|quotes?|costs?|qty|quantit(?:y|ies)|hours?|workload|effort|(?:man|person)\s*(?:hours?|days?|months?)|fees?|(?:tax|billing|hourly|daily|unit)\s*rates?|tax|vat|budgets?|discounts?)\b|^rates?$/iu.test(words)
}

/** Build only the reviewed projection. Never open the source file or serialize its metadata. */
export async function buildReviewXlsx(input: ReviewInput): Promise<Buffer> {
  const en = input?.english === true
  const invalid = () => new Error(en ? 'Check the selected rows, column names and text lengths.' : '请检查核对行、列名和文字长度。')
  if (!Array.isArray(input?.rows) || !input.rows.length || input.rows.length > 80) throw invalid()
  let remaining = 2_000_000
  function text(value: string, limit = 32767, required = false) {
    if (typeof value !== 'string' || value.length > limit || invalidXml.test(value) ||
        (required && !value.trim())) throw invalid()
    remaining -= value.length
    if (remaining < 0) throw invalid()
    return value.replace(/\r\n?/gu, '\n')
  }

  const source = text(input.sheet, 128, true)
  const fields = input.headers ?? (en
    ? { group: 'Feature group', title: 'Feature', body: 'Description' }
    : { group: '一级功能', title: '二级功能', body: '功能描述' })
  const labels = [fields.group, fields.title, fields.body].map(value => text(value, 128, true))
  if (labels.some(isRestrictedColumn)) {
    throw new Error(en ? 'Remove pricing, quantity, effort, tax and budget columns before export.' : '请移除报价、数量、工时、费率、税额及预算等列再导出核对表。')
  }
  const headings = [en ? 'Source row' : '原行号', en ? 'Worksheet' : '工作表', ...labels, en ? 'Review status' : '核对状态']
  const status = en ? ['Pending', 'Reviewed'] : ['待核对', '已核对']
  const seen = new Set<number>()
  // Snapshot all user-editable values before the first await. The source reader
  // selects visible, non-example rows. Reject flagged rows even on direct calls.
  const data = []
  for (const row of input.rows) {
    if (!row || !Number.isInteger(row.id) || row.id < 1 || row.id > 1048576 || seen.has(row.id) ||
        typeof row.done !== 'boolean' || typeof row.reason !== 'string' || row.reason.length > 32767 ||
        ('hidden' in row && row.hidden) || ('sample' in row && row.sample) || ('example' in row && row.example)) throw invalid()
    if (row.done && [row.title,row.body].some(v=>typeof v!=='string'||!v.trim()||isFillPlaceholder(v))) throw invalid()
    seen.add(row.id)
    const state = row.done ? 1 : 0
    data.push({ state, cells: [row.id, source, text(row.group), text(row.title), text(row.body), status[state]] })
  }

  const book = await XlsxPopulate.fromBlankAsync()
  const sheet = book.sheet(0)!.name(en ? 'Review' : '核对表')
  sheet.freezePanes('B2')
  sheet.pageMarginsPreset('narrow')
  widths.forEach((width, i) => sheet.column(i + 1).width(width))
  const base = { fontFamily: 'Microsoft YaHei', fontSize: 11, verticalAlignment: 'center', wrapText: true }
  const height = (cells: (string | number)[]) =>
    Math.max(34, ...cells.map((value, i) => wrappedTextHeight(value, widths[i] - 4)))
  sheet.row(1).height(height(headings))
  headings.forEach((label, i) => {
    sheet.cell(1, i + 1).value(label).style({
      ...base, fill: '213F5B', bold: true, fontColor: 'FFFFFF', horizontalAlignment: 'center', numberFormat: '@',
    })
  })

  // Reuse styles so the size of the style table is independent of the row count.
  const styles = new Map<string, Cell>()
  data.forEach(({ cells, state }, index) => {
    const row = sheet.row(index + 2).height(height(cells))
    cells.forEach((value, col) => {
      // Only the source row is numeric. Strings (including leading =, +, -, @)
      // are shared-string cells, never formula, hyperlink or relationship nodes.
      const cell = row.cell(col + 1).value(value)
      const key = col === 5 ? 'status' + state : col + '-' + index % 2
      const prior = styles.get(key)
      if (prior) return copySameWorkbookStyle(prior, cell)
      cell.style({
        ...base, bold: col === 3 || col === 5, numberFormat: col === 0 ? '0' : '@',
        horizontalAlignment: col === 0 || col === 5 ? 'center' : 'left',
        fill: col === 5 ? ['FFF0CE', 'DEF5EA'][state] : index % 2 ? 'F3F7FB' : 'FFFFFF',
        fontColor: col === 5 ? ['844405', '116044'][state] : '233B50',
      })
      styles.set(key, cell)
    })
  })
  sheet.range('A1:F' + (data.length + 1)).autoFilter()
  return outputWorkbook(book)
}
