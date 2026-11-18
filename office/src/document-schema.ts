/** Bounded native DOCX content accepted from a model tool call. */
import { OfficeError } from './runtime.ts'
import type { DocxReplaceTextOperation } from './types.ts'

/** Native paragraphs, headings and tables; no executable content or embedded files. */
export type DocumentBlock =
  | { type: 'paragraph'; text: string }
  | { type: 'heading'; text: string; level: 1 | 2 | 3 }
  | { type: 'table'; columns: string[]; rows: string[][] }

/** New Word document content; output is always a separate file. */
export interface DocumentSpec {
  title: string
  blocks: DocumentBlock[]
}

function fail(message: string): never {
  throw new OfficeError('OFFICE_ARGUMENT', message)
}

function object(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`${field} 必须是对象。`)
  return value as Record<string, unknown>
}

function text(value: unknown, field: string, maximum: number, empty = false): string {
  if (typeof value !== 'string') fail(`${field} 必须是文本。`)
  if (!empty && !value.trim()) fail(`${field} 不能为空。`)
  if (Array.from(value).length > maximum) fail(`${field} 最多 ${maximum} 个字符，请拆分内容。`)
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/u.test(value)) fail(`${field} 包含 Word 不支持的控制字符。`)
  return value
}

/**
 * Validate model JSON before starting the managed Office process.
 * @param value - new document content supplied by the caller.
 * @returns bounded native content, preserving supplied text and unknown-value labels.
 */
export function validateDocumentSpec(value: unknown): DocumentSpec {
  const spec = object(value, 'document')
  const title = text(spec.title, 'title', 200)
  if (!Array.isArray(spec.blocks) || spec.blocks.length === 0 || spec.blocks.length > 100) {
    fail('blocks 必须包含 1 至 100 个段落、标题或表格。')
  }
  const blocks = spec.blocks.map((raw, index): DocumentBlock => {
    const field = `blocks[${index}]`
    const block = object(raw, field)
    if (block.type === 'paragraph') return { type: 'paragraph', text: text(block.text, `${field}.text`, 10000) }
    if (block.type === 'heading') {
      const level = block.level ?? 1
      if (level !== 1 && level !== 2 && level !== 3) fail(`${field}.level 仅支持 1、2、3。`)
      return { type: 'heading', text: text(block.text, `${field}.text`, 200), level }
    }
    if (block.type === 'table') {
      if (!Array.isArray(block.columns) || block.columns.length === 0 || block.columns.length > 12) fail(`${field}.columns 必须有 1 至 12 列。`)
      const columns = block.columns.map((column, columnIndex) => text(column, `${field}.columns[${columnIndex}]`, 200))
      if (!Array.isArray(block.rows) || block.rows.length === 0 || block.rows.length > 100) fail(`${field}.rows 必须有 1 至 100 行。`)
      const rows = block.rows.map((row, rowIndex) => {
        if (!Array.isArray(row) || row.length !== columns.length) fail(`${field}.rows[${rowIndex}] 的列数必须与 columns 一致。`)
        return row.map((cell, columnIndex) => text(cell, `${field}.rows[${rowIndex}][${columnIndex}]`, 2000, true))
      })
      return { type: 'table', columns, rows }
    }
    return fail(`${field}.type 仅支持 paragraph、heading、table；不支持嵌入文件、宏或复杂媒体。`)
  })
  return { title, blocks }
}

/** Limit Word edits to literal single-line replacements before reading a source document. */
export function validateDocumentEdits(value: readonly unknown[]): DocxReplaceTextOperation[] {
  return value.map((raw, index) => {
    const field = `operations[${index}]`
    const op = object(raw, field)
    if (op.type !== 'docx.replaceText') fail(`${field}.type 必须为 docx.replaceText。`)
    const find = text(op.find, `${field}.find`, 2000)
    const replace = text(op.replace, `${field}.replace`, 10000, true)
    if (/[\t\n\r\ud800-\udfff]/u.test(find) || /[\t\n\r\ud800-\udfff]/u.test(replace)) {
      fail(`${field} 必须使用单行文字。`)
    }
    const occurrence = op.occurrence
    if (occurrence === undefined) return { type: 'docx.replaceText', find, replace }
    if (typeof occurrence !== 'number' || !Number.isSafeInteger(occurrence) || occurrence < 1) {
      fail(`${field}.occurrence 必须是从 1 开始的出现次数。`)
    }
    return { type: 'docx.replaceText', find, replace, occurrence }
  })
}
