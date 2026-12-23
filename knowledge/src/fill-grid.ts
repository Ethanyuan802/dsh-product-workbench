import { z } from 'zod'
import { KnowledgeError } from './errors.ts'
import { isRestrictedColumn } from './fill-export.ts'
import { isFillPlaceholder } from './fill-placeholders.ts'
import { address, column, type readForm } from './fill-sheet.ts'

type Form = Awaited<ReturnType<typeof readForm>>
type Fields = { module: string, group: string, title: string, body: string }
type CellState = 'blank' | 'placeholder' | 'existing' | 'formula' | 'locked'
type GridRow = {
  id: number, moduleId: number, groupId: number, module: string, group: string,
  rawModule: string, rawGroup: string, title: string, body: string,
  titleState: CellState, bodyState: CellState, selectable: boolean, reason: string,
  extra: Record<string, string>
}
type Grid = {
  headerRow: number, columns: Fields, headers: Fields, rows: GridRow[],
  allColumns: {key: string, label: string}[], truncated: boolean, reason: string
}
const maxRows = 500, maxColumns = 40, maxPreviewChars = 1_000_000
const moduleHeader = /^(?:模块|业务模块|功能模块|模块名称|产品|所属产品|产品名称|项目名称|项目|业务线|module|product|project)$/iu
const groupHeader = /^(?:分类|类别|分组|组别|一级功能(?:名称)?|功能分类|功能组|一级模块|一级需求|group|category)$/iu
const titleHeader = /^(?:(?:二级|子)?(?:功能|需求|任务|服务|事项|工作项|模块)(?:名称|标题)?|名称|标题|title|name|feature|(?:feature|task|service|requirement)name)$/iu
const bodyHeader = /^(?:(?:二级|子)?(?:功能|需求|工作|任务|服务|事项|模块)?(?:描述|说明|内容|详情|详细说明|详细描述)|(?:feature|task|service|requirement)?description|details|body)$/iu
const excluded = /^(?:示例|样例|填表示例|填写示例|合计|总计|小计|汇总|总价|总金额|金额|税额|税率|增值税|(?:含税|不含税|税前|税后|未税).{0,8}(?:金额|合计|总价|总额)|签字|签名|盖章|example\b|sample\b|(?:grand )?total\b|subtotal\b|vat\b|tax\b)/iu
const compact = (value: string) => value.normalize('NFKC').replace(/[\s\p{Cf}*]+/gu, '')
const heading = (value: string) => compact(value).replace(/\((?:必填项?|请填[写报]|required)\)$/iu, '')
const visible = (form: Form, key: string) => form.locked.has(key) ? '' : form.cells.get(key) ?? ''

function findHeader(form: Form) {
  let found: { headerRow: number, columns: Fields, headers: Fields } | undefined
  for (const [key, value] of form.cells) {
    if (value.length > 128 || !bodyHeader.test(heading(value)) || form.locked.has(key)) continue
    const {row, col} = address(key)
    if (col < 3 || form.hiddenRows.has(row)) continue
    const group = column(col - 2), title = column(col - 1), body = column(col)
    const label = (c: string) => c ? visible(form, c + row).trim() : ''
    const preceding = column(col - 3)
    const module = moduleHeader.test(heading(label(preceding))) ? preceding : group
    const columns = { module, group, title, body }
    const headers = { module: label(module), group: label(group), title: label(title), body: label(body) }
    if ((!groupHeader.test(heading(headers.group)) && !moduleHeader.test(heading(headers.group))) ||
        !titleHeader.test(heading(headers.title)) || Object.values(headers).some(h => h.length > 128 || isRestrictedColumn(h)) ||
        Object.values(columns).some(c => form.hiddenColumns.has(c)) ||
        (module === group && form.hiddenColumns.has(preceding) && !moduleHeader.test(heading(headers.group)))) continue
    // Two plausible sets of targets require a narrower source worksheet.
    if (found) return
    found = {headerRow: row, columns, headers}
  }
  return found
}

// Explicit coordinates constrain the choice, never create a selection.
function noticeLimits(notice: string, columns: Fields) {
  const text = notice.normalize('NFKC').toUpperCase().replace(/\$/gu, '')
  const outside = '超出通知指定的填报范围'
  let start = 1, end = 1048576, reason = ''
  const labels = new Set<string>()
  const constrain = (a: string, b: string) => {
    labels.add(a)
    labels.add(b)
    if (a !== columns.title || b !== columns.body) reason = '通知指定的列与表头不一致，请核对原表'
  }
  for (const [,a,r,b,s] of text.matchAll(/(?<![A-Z0-9])([A-Z]{1,3})(\d{1,7})\s*[:~至到—–-]\s*([A-Z]{1,3})(\d{1,7})(?![A-Z0-9])/gu)) {
    constrain(a,b)
    start = Math.max(start, +r)
    end = Math.min(end, +s)
  }
  for (const [,a,b] of text.matchAll(/(?<![A-Z0-9])([A-Z]{1,3})\s*(?:列\s*)?(?:[、,和及与到至~-]\s*([A-Z]{1,3})\s*(?:两|2)?列)(?![A-Z0-9])/gu)) constrain(a,b)
  for (const [,a,b] of text.matchAll(/(?<![A-Z0-9])([A-Z]{1,3})\s*:\s*([A-Z]{1,3})(?![A-Z0-9])/gu)) constrain(a,b)
  for (const [,a] of text.matchAll(/(?<![A-Z0-9])([A-Z]{1,3})\s*列/gu)) {
    // Adjacent single-letter targets may be written together. Resolve only
    // against an unambiguous pair in this sheet, never split multi-letter columns.
    if(columns.title.length===1 && columns.body.length===1 && a===columns.title+columns.body)constrain(columns.title,columns.body)
    else labels.add(a)
  }
  if (labels.size && (labels.size !== 2 || !labels.has(columns.title) || !labels.has(columns.body)))
    reason = '通知列范围不明确，请核对原表'
  for (const [,r,s] of text.matchAll(/(?:第|仅填[写报]?|限)\s*(\d{1,7})\s*(?:行?\s*[-~至到—–]\s*第?\s*(\d{1,7})\s*)?行/gu)) {
    start = Math.max(start, +r)
    end = Math.min(end, +(s || r))
  }
  return (id: number) => reason || (id < start || id > end ? outside : '')
}

function cellState(form: Form, key: string): CellState {
  if (form.formulas?.has(key)) return 'formula'
  if (form.protectedSheet || form.locked.has(key) || form.merged?.has(key)) return 'locked'
  const value = form.cells.get(key)
  return !value?.trim() ? 'blank' : isFillPlaceholder(value) ? 'placeholder' : 'existing'
}

/** A local, bounded preview. Never pass the extra read-only columns to the model. */
export function buildFillGrid(form: Form, notice = ''): Grid {
  const header = findHeader(form)
  if (!header) {
    const empty = { module: '', group: '', title: '', body: '' }
    return {headerRow: 0, columns: empty, headers: empty, rows: [], allColumns: [], truncated: false,
      reason: '无法确定唯一的分组、名称和描述列，请选择其他工作表或核对表头'}
  }
  const {columns: c, headerRow} = header
  const main = new Set(Object.values(c))
  const allColumns: Grid['allColumns'] = []
  const restricted = new Set<string>()
  let truncated = false, extraCount = 0, chars = 0
  for (let i = 1; i <= form.maxCol; i++) {
    const key = column(i), label = visible(form, key + headerRow).trim()
    if (form.hiddenColumns.has(key) || !label) continue
    if (!main.has(key) && ++extraCount > maxColumns - main.size) { truncated = true; continue }
    allColumns.push({key, label: label.slice(0, 128)})
    if (isRestrictedColumn(label) || /签名|签字|电话|手机|邮箱|身份证|密码|账号|银行|薪资|工资|费率|薪酬|工号/u.test(compact(label))) restricted.add(key)
  }
  const extras = allColumns.filter(({key}) => !main.has(key))
  const ids = new Set<number>(), excludedRows = new Set<number>()
  for (const [key, value] of form.cells) {
    const {row, col} = address(key)
    if (row <= headerRow || form.hiddenRows.has(row) || form.hiddenColumns.has(column(col))) continue
    ids.add(row)
    if (!form.locked.has(key) && excluded.test(value.trim().normalize('NFKC'))) excludedRows.add(row)
  }
  for (const key of form.locked) {
    const {row, col} = address(key)
    if (row > headerRow && !form.hiddenRows.has(row) && main.has(column(col))) ids.add(row)
  }
  const rows: GridRow[] = []
  const byId = new Map<number, GridRow>()
  const limit = noticeLimits(notice, c)
  let previous: GridRow | undefined
  for (const id of [...ids].sort((a,b) => a-b)) {
    if (rows.length >= maxRows) { truncated = true; break }
    if (previous?.id !== id - 1 || excludedRows.has(id)) previous = undefined
    const previewValue = (key: string) => {
      const text = visible(form, key + id)
      return excludedRows.has(id) && text && !excluded.test(text.trim().normalize('NFKC')) ? '—' : text
    }
    const rawModule = previewValue(c.module), rawGroup = previewValue(c.group)
    // A visible merge anchor remains valid after an intervening hidden row.
    // Infer ordinary blank labels only across consecutive visible records.
    function parent(col: string) {
      const key = col + id
      if (form.formulas?.has(key) || excludedRows.has(id)) return
      const anchor = form.merged?.get(key)
      if (anchor) {
        const {row} = address(anchor)
        return anchor === col + row ? byId.get(row) : undefined
      }
      if (!form.locked.has(key) && !form.merged?.has(col + (id - 1))) return previous
    }
    const moduleParent = parent(c.module)
    const module = rawModule.trim() || moduleParent?.module || ''
    const moduleId = module && module === moduleParent?.module ? moduleParent.moduleId : id
    const groupParent = parent(c.group)
    const sameModule = groupParent?.moduleId === moduleId
    const group = rawGroup.trim() || (sameModule ? groupParent.group : '') || ''
    const groupId = sameModule && group && group === groupParent.group ? groupParent.groupId : id
    const titleState = cellState(form, c.title + id), bodyState = cellState(form, c.body + id)
    const states = [titleState, bodyState]
    const reason = form.protectedSheet ? '工作表受保护' : excludedRows.has(id) ? '示例或汇总行' :
      limit(id) || (states.includes('formula') ? '包含公式' : states.includes('locked') ? '包含锁定或合并单元格' :
        !module || !group || isFillPlaceholder(module) || isFillPlaceholder(group) ? '缺少明确的模块或分组' :
        states.every(state => state === 'existing') ? '名称和描述已有内容' : '')
    const extra: Record<string, string> = {}
    for (const {key} of extras) {
      const value = previewValue(key)
      extra[key] = form.formulas?.has(key + id) || (value && restricted.has(key)) ? '—' : value.slice(0, 256)
    }
    const row: GridRow = { id, moduleId, groupId, module, group, rawModule, rawGroup,
      title: previewValue(c.title), body: previewValue(c.body),
      titleState, bodyState, selectable: !reason, reason, extra }
    // A long merged label could otherwise expand hundreds of times on the wire.
    chars += JSON.stringify(row).length
    if (chars > maxPreviewChars) { truncated = true; break }
    rows.push(row)
    previous = excludedRows.has(id) ? undefined : row
    if (previous) byId.set(id, previous)
  }
  return {...header, allColumns, rows, truncated, reason: rows.some(r => r.selectable) ? '' :
    rows[0]?.reason || '表头下没有可填的数据行'}
}

const columnLabel = z.string().regex(/^[A-Z]{1,3}$/u)
const selectionSchema = z.strictObject({
  title: columnLabel, body: columnLabel, rows: z.array(z.number().int().positive().max(1048576)).min(1).max(80),
})
const reject = (): never => { throw new KnowledgeError('RESULT', 'RESULT') }

/** Rebuild from the checked version. Client labels, ranges and flags are not trusted. */
export function validateFillSelection(form: Form, selection: unknown, notice = '') {
  const parsed = selectionSchema.safeParse(selection)
  if (!parsed.success) return reject()
  const {title, body, rows: ids} = parsed.data
  const {headerRow, columns, rows: preview} = buildFillGrid(form, notice)
  if (columns.title !== title || columns.body !== body || ids.some((id, i) => id !== ids[0] + i)) return reject()
  const rows = preview.filter(row => row.id >= ids[0] && row.id <= ids[ids.length-1])
  if (rows.length !== ids.length || rows.some(row => !row.selectable || row.moduleId !== rows[0].moduleId)) return reject()
  return {headerRow, columns, rows, module: rows[0].module, range: title + ids[0] + ':' + body + ids[ids.length-1]}
}
