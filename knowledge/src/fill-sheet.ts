import { posix } from 'node:path'
import type { Readable } from 'node:stream'
import { XMLParser } from 'fast-xml-parser'
import yauzl, { type Entry, type ZipFile } from 'yauzl'
import { EXTRACTED_CHARS, FILE_BYTES, OFFICE_ENTRY_COUNT, OFFICE_XML_BYTES } from './limits.ts'

type Form = {
  sheetName?: string
  blankRows: Set<number>
  sheets: { name: string; preview: string }[]
  lines: string[]
  cells: Map<string, string>
  locked: Set<string>
  formulas: Set<string>
  merged: Map<string, string>
  protectedSheet: boolean
  hiddenRows: Set<number>
  hiddenColumns: Set<string>
  maxRow: number
  maxCol: number
}
type ZipReader = ZipFile & {
  eachEntry(): AsyncIterable<Entry>
  openReadStreamPromise(entry: Entry): Promise<Readable>
}
type Node = Record<string, unknown>
const invalid = () => new Error('无法安全读取该工作簿，请检查表格格式或工作表名称。')
const limit = () => new Error('工作簿超出读取范围，请缩小表格后重试。')
const decoder = new TextDecoder('utf-8', { fatal: true })
const parser = new XMLParser({
  ignoreAttributes: false, removeNSPrefix: true, parseTagValue: false,
  trimValues: false, processEntities: false, parseAttributeValue: false,
})

// Same ZIP bounds as knowledge extraction. Keep only worksheet content and its
// internal name mapping. No macros, links, drawings, cached external files or paths.
async function readParts(bytes: Buffer, signal: AbortSignal) {
  if (bytes.length > FILE_BYTES) throw limit()
  const zip = await new Promise<ZipReader>((resolve, reject) =>
    yauzl.fromBuffer(bytes, { lazyEntries: true, strictFileNames: true, validateEntrySizes: true },
      (error, file) => error ? reject(error) : resolve(file as ZipReader)))
  const parts = new Map<string, string>()
  let size = 0
  try {
    if (zip.entryCount > OFFICE_ENTRY_COUNT) throw limit()
    for await (const entry of zip.eachEntry()) {
      signal.throwIfAborted()
      const path = entry.fileName
      if (!/^xl\/(?:(?:workbook|sharedStrings|worksheets\/[^/]+)\.xml|_rels\/workbook\.xml\.rels)$/u.test(path)) continue
      if (parts.has(path) || entry.isEncrypted()) throw invalid()
      size += entry.uncompressedSize
      if (size > OFFICE_XML_BYTES) throw limit()
      const stream = await zip.openReadStreamPromise(entry)
      const chunks: Buffer[] = []
      const cancel = () => { stream.destroy() }
      signal.addEventListener('abort', cancel, { once: true })
      try {
        signal.throwIfAborted()
        for await (const chunk of stream) {
          signal.throwIfAborted()
          if (!Buffer.isBuffer(chunk)) throw invalid()
          chunks.push(chunk)
        }
        signal.throwIfAborted()
      } finally {
        signal.removeEventListener('abort', cancel)
        stream.destroy()
      }
      const xml = decoder.decode(Buffer.concat(chunks))
      if (/<!\s*(?:DOCTYPE|ENTITY)\b/iu.test(xml)) throw invalid()
      parts.set(path, xml)
    }
    return parts
  } finally {
    zip.close()
  }
}

function node(value: unknown): Node {
  if (value === '' || value === undefined) return {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid()
  return value as Node
}
function items(value: unknown): Node[] {
  return (value === undefined ? [] : Array.isArray(value) ? value : [value]).map(node)
}
function text(value: unknown): string {
  if (value === undefined) return ''
  if (typeof value !== 'string') return text(node(value)['#text'])
  const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
  return value.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/giu, (_, ref: string) => {
    if (ref[0] !== '#') return entities[ref] ?? _
    const n = ref[1] === 'x' ? Number.parseInt(ref.slice(2), 16) : Number(ref.slice(1))
    if (n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff) || (n < 32 && ![9, 10, 13].includes(n))) throw invalid()
    return String.fromCodePoint(n)
  })
}
function rich(value: unknown) {
  const item = node(value)
  return text(item.t) + items(item.r).map(run => text(run.t)).join('')
}
export function column(n: number) {
  let label = ''
  for (; n > 0; n = Math.floor((n - 1) / 26)) label = String.fromCharCode(65 + (n - 1) % 26) + label
  return label
}
export function address(value: string) {
  const match = /^\$?([A-Z]{1,3})\$?([1-9]\d{0,6})$/u.exec(value.toUpperCase())
  if (!match) throw invalid()
  const col = [...match[1]].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0)
  const row = Number(match[2])
  if (col > 16384 || row > 1048576) throw invalid()
  return { row, col }
}
function hidden(item: Node, size: string) {
  return /^(?:1|true)$/iu.test(text(item['@_hidden'])) ||
    (item[size] !== undefined && Number(item[size]) === 0)
}

/** Read visible values only. A missing sheet name requests the sheet picker,
 * never the first sheet by default. The caller must independently check targets. */
export async function readForm(bytes: Buffer, signal: AbortSignal, sheetName?: string): Promise<Form> {
  signal.throwIfAborted()
  const parts = await readParts(bytes, signal)
  signal.throwIfAborted()
  let tags = 0
  function parse(file: string, root: string) {
    const xml = parts.get(file)
    if (!xml) throw invalid()
    for (let offset = xml.indexOf('<'); offset !== -1; offset = xml.indexOf('<', offset + 1)) {
      if (++tags > 600_000) throw limit()
    }
    const parsed = node(parser.parse(xml, true))
    if (!Object.hasOwn(parsed, root)) throw invalid()
    return node(parsed[root])
  }
  const book = parse('xl/workbook.xml', 'workbook')
  const links = parse('xl/_rels/workbook.xml.rels', 'Relationships')
  const files = new Map<string, string>()
  for (const link of items(links.Relationship)) {
    const type = text(link['@_Type'])
    if ((type && !type.endsWith('/worksheet')) || /^external$/iu.test(text(link['@_TargetMode']))) continue
    const id = text(link['@_Id'])
    const path = posix.resolve('/xl', text(link['@_Target'])).slice(1)
    if (!id || files.has(id) || !/^xl\/worksheets\/[^/]+\.xml$/u.test(path)) throw invalid()
    files.set(id, path)
  }
  const sheets = new Map<string, string>()
  for (const item of items(node(book.sheets).sheet)) {
    if (item['@_state'] !== undefined && item['@_state'] !== 'visible') continue
    const name = text(item['@_name'])
    const file = files.get(text(item['@_id']))
    if (!name || name.length > 128 || sheets.has(name)) throw invalid()
    if (!file) continue // Chart sheets and external relationships are not worksheets.
    if ([...sheets.values()].includes(file)) throw invalid()
    sheets.set(name, file)
    if (sheets.size > 100) throw limit()
  }
  if (!sheets.size || (sheetName !== undefined && !sheets.has(sheetName))) throw invalid()
  const shared = parts.has('xl/sharedStrings.xml') ? items(parse('xl/sharedStrings.xml', 'sst').si).map(rich) : []
  const result: Form = {
    sheetName, blankRows: new Set(),
    sheets: [], lines: [], cells: new Map(), locked: new Set(), hiddenRows: new Set(),
    formulas: new Set(), merged: new Map(), protectedSheet: false,
    hiddenColumns: new Set(), maxRow: 0, maxCol: 0,
  }
  let work = 0, length = 0
  const budget = (count: number) => { if ((work += count) > 250_000) throw limit() }
  for (const [name, file] of sheets) {
    signal.throwIfAborted()
    const selected = name === sheetName
    const ws = parse(file, 'worksheet')
    if (selected && Object.hasOwn(ws, 'sheetProtection')) {
      result.protectedSheet = !/^(?:0|false)$/iu.test(text(node(ws.sheetProtection)['@_sheet']))
    }
    const hiddenCols = selected ? result.hiddenColumns : new Set<string>()
    for (const cols of items(ws.cols)) for (const col of items(cols.col)) {
      if (!hidden(col, '@_width')) continue
      const first = Number(col['@_min']), last = Number(col['@_max'])
      if (!Number.isInteger(first) || !Number.isInteger(last) || first < 1 || last < first || last > 16384) throw invalid()
      budget(last - first + 1)
      for (let c = first; c <= last; c++) hiddenCols.add(column(c))
    }
    const obscured = new Set<string>()
    function lockRange(ref: string, merged: boolean) {
      const bounds = ref.split(':')
      if (bounds.length > 2) throw invalid()
      const start = address(bounds[0]), end = address(bounds[1] ?? bounds[0])
      if (start.row > end.row || start.col > end.col) throw invalid()
      budget((end.row - start.row + 1) * (end.col - start.col + 1))
      if (selected) {
        result.maxRow = Math.max(result.maxRow, end.row)
        result.maxCol = Math.max(result.maxCol, end.col)
      }
      const anchor = column(start.col) + start.row
      for (let c = start.col; c <= end.col; c++) for (let r = start.row; r <= end.row; r++) {
        const key = column(c) + r
        // The text reader keeps group anchors visible. Grid targets need to
        // know about the whole merge, including its top-left cell.
        if (selected && merged) result.merged.set(key, anchor)
        if (merged && key === anchor) continue
        if (merged) obscured.add(key)
        if (selected && !merged) result.formulas.add(key)
        if (selected) result.locked.add(key)
      }
    }
    for (const merge of items(node(ws.mergeCells).mergeCell)) lockRange(text(merge['@_ref']), true)
    // Default-hidden sheets would require expanding a million implicit rows.
    if (/^(?:1|true)$/iu.test(text(node(ws.sheetFormatPr)['@_zeroHeight']))) throw invalid()
    let previous = 0, preview = ''
    for (const row of items(node(ws.sheetData).row)) {
      signal.throwIfAborted()
      const r = Number(row['@_r'] ?? previous + 1)
      if (!Number.isInteger(r) || r <= previous || r > 1048576) throw invalid()
      previous = r
      const invisible = hidden(row, '@_ht')
      if (selected) {
        result.maxRow = r > result.maxRow ? r : result.maxRow
        if (invisible) result.hiddenRows.add(r)
      }
      let col = 0
      const entries: string[] = []
      let hasVisibleCell = false
      for (const cell of items(row.c)) {
        budget(1)
        const pos = cell['@_r'] === undefined ? { row: r, col: col + 1 } : address(text(cell['@_r']))
        if (pos.row !== r || pos.col <= col || pos.col > 16384) throw invalid()
        col = pos.col
        const label = column(col), key = label + r
        const formula = Object.hasOwn(cell, 'f')
        if (selected) {
          result.maxCol = Math.max(result.maxCol, col)
          if (formula) {
            result.locked.add(key)
            result.formulas.add(key)
            if (typeof cell.f === 'object' && node(cell.f)['@_ref']) lockRange(text(node(cell.f)['@_ref']), false)
          }
        }
        if (invisible || hiddenCols.has(label) || obscured.has(key)) continue
        hasVisibleCell = true
        let value = text(cell.v)
        if (cell['@_t'] === 's') {
          if (!/^\d+$/u.test(value) || shared[Number(value)] === undefined) throw invalid()
          value = shared[Number(value)]
        } else if (cell['@_t'] === 'inlineStr') value = rich(cell.is)
        else if (cell['@_t'] === 'b') value = value === '1' ? 'TRUE' : 'FALSE'
        if (!value.trim() && !formula) continue
        if (value.length > 32767) throw limit()
        length += value.length + key.length + 10
        if (length > EXTRACTED_CHARS) throw limit()
        if (selected && value.trim()) result.cells.set(key, value)
        const visible = value.replace(/[\r\n\t]+/gu, ' ')
        const entry = key + '=' + visible + (formula ? (value ? '（公式缓存）' : '（公式）') : '')
        if (selected) entries.push(entry)
        if (preview.length < 180) preview = (preview + (preview ? '  ' : '') + entry).slice(0, 180)
      }
      if (selected && hasVisibleCell && !entries.length) result.blankRows.add(r)
      if (entries.length) result.lines.push('【第' + r + '行】' + entries.join('\t'))
      if (!selected && preview.length >= 180) break
    }
    result.sheets.push({ name, preview })
  }
  return result
}
