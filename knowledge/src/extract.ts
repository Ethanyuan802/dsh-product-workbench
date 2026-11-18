/** Bounded text extraction for admitted knowledge sources. */
import { Buffer } from 'node:buffer'
import { fileURLToPath } from 'node:url'
import type { Readable } from 'node:stream'
import { XMLParser } from 'fast-xml-parser'
import yauzl, { type Entry, type ZipFile } from 'yauzl'
import { EXTRACTED_CHARS, OFFICE_ENTRY_COUNT, OFFICE_XML_BYTES, PDF_PAGES } from './limits.ts'
import type { KnowledgeDocument } from './types.ts'

type Issue = NonNullable<KnowledgeDocument['issue']>
type Extraction = { lines: string[]; issue: Issue | null }
type ZipReader = ZipFile & {
  eachEntry(): AsyncIterable<Entry>
  openReadStreamPromise(entry: Entry): Promise<Readable>
}

class ExtractionLimit extends Error {}

const decoder = new TextDecoder('utf-8', { fatal: true })
const parser = new XMLParser({
  preserveOrder: true,
  removeNSPrefix: true,
  parseTagValue: false,
  ignoreAttributes: false,
  trimValues: false,
})

function normalized(value: string, emptyIssue: Issue): Extraction {
  if (value.length > EXTRACTED_CHARS) throw new ExtractionLimit()
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/u.test(value)) return { lines: [], issue: 'invalid-format' }
  const text = value.replace(/\r\n?/gu, '\n')
  if (!text.trim()) return { lines: [], issue: emptyIssue }
  const lines = text.split('\n', 100_001)
  if (lines.length > 100_000) throw new ExtractionLimit()
  return { lines, issue: null }
}

class TextParts {
  private size = 0
  private readonly items: string[] = []

  add(text: string): void {
    this.size += text.length + 1
    if (this.size > EXTRACTED_CHARS || this.items.length >= 100_000) throw new ExtractionLimit()
    this.items.push(text)
  }

  text(): string {
    return this.items.join('\n')
  }
}

async function pdfText(bytes: Uint8Array, signal: AbortSignal): Promise<string> {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  signal.throwIfAborted()
  // PDF.js can transfer its input. Preserve the original source for storage.
  const packageUrl = import.meta.resolve('pdfjs-dist/package.json')
  const standardFontDataUrl = fileURLToPath(new URL('standard_fonts/', packageUrl))
  const cMapUrl = fileURLToPath(new URL('cmaps/', packageUrl))
  const task = getDocument({
    data: new Uint8Array(bytes), stopAtErrors: true, useSystemFonts: false,
    maxImageSize: 1, useWasm: false, standardFontDataUrl, cMapUrl, cMapPacked: true,
  })
  let teardown: Promise<void> | undefined
  const cancel = (): void => {
    teardown = task.destroy()
    // Teardown is awaited in finally even when it rejects before the parser settles.
    void teardown.catch((_error: unknown) => {})
  }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const pdf = await task.promise
    if (pdf.numPages > PDF_PAGES) throw new ExtractionLimit()
    const parts = new TextParts()
    for (let number = 1; number <= pdf.numPages; number++) {
      signal.throwIfAborted()
      const page = await pdf.getPage(number)
      const stream = page.streamTextContent().getReader()
      let line = ''
      try {
        while (true) {
          signal.throwIfAborted()
          const result = await stream.read()
          if (result.done) break
          const value: unknown = result.value
          if (!isNode(value) || !Array.isArray(value.items)) throw new Error('Invalid PDF text stream')
          for (const candidate of value.items) {
            const item: unknown = candidate
            if (!isNode(item)) throw new Error('Invalid PDF text item')
            if (!('str' in item)) continue
            if (typeof item.str !== 'string' || typeof item.hasEOL !== 'boolean') throw new Error('Invalid PDF text item')
            if (line.length + item.str.length > EXTRACTED_CHARS) throw new ExtractionLimit()
            line += item.str
            if (item.hasEOL) {
              parts.add(line)
              line = ''
            }
          }
        }
        if (line) parts.add(line)
      } finally {
        stream.releaseLock()
        page.cleanup()
      }
    }
    return parts.text()
  } finally {
    signal.removeEventListener('abort', cancel)
    await (teardown ?? task.destroy())
  }
}

function openArchive(bytes: Buffer): Promise<ZipReader> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(bytes, { lazyEntries: true, strictFileNames: true, validateEntrySizes: true }, (error, zip) => {
      if (error) reject(error)
      else resolve(zip as ZipReader)
    })
  })
}

function relevant(extension: string, path: string): boolean {
  switch (extension) {
    case '.docx': return /^word\/(?:document|header\d+|footer\d+|footnotes|endnotes)\.xml$/u.test(path)
    case '.xlsx': return /^xl\/(?:sharedStrings|worksheets\/sheet\d+)\.xml$/u.test(path)
    case '.pptx': return /^ppt\/(?:slides\/slide\d+|notesSlides\/notesSlide\d+)\.xml$/u.test(path)
    default: return false
  }
}

type XmlNode = Record<string, unknown>

function isNode(value: unknown): value is XmlNode {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function children(value: unknown): XmlNode[] {
  return Array.isArray(value) ? value.filter(isNode) : []
}

function* walk(nodes: XmlNode[]): Iterable<XmlNode> {
  const pending = nodes.slice().reverse()
  while (pending.length) {
    const node = pending.pop()
    if (node === undefined) break
    yield node
    for (const value of Object.values(node).reverse()) {
      for (const child of children(value).reverse()) pending.push(child)
    }
  }
}

function* select(nodes: XmlNode[], tag: string): Iterable<XmlNode> {
  for (const node of walk(nodes)) if (Object.hasOwn(node, tag)) yield node
}

function xmlText(value: unknown): string {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw new Error('Invalid Office XML text')
  return value
}

function inlineText(nodes: XmlNode[]): string {
  const parts: string[] = []
  for (const node of walk(nodes)) {
    if (Object.hasOwn(node, 'br') || Object.hasOwn(node, 'cr')) parts.push('\n')
    else if (Object.hasOwn(node, 'tab')) parts.push('\t')
    else if (Object.hasOwn(node, 't')) parts.push(children(node.t).map(child => xmlText(child['#text'])).join(''))
  }
  return parts.join('')
}

function textOf(nodes: XmlNode[], tag: string): string {
  return Array.from(select(nodes, tag), node => children(node[tag]).map(child => xmlText(child['#text'])).join('')).join('')
}

async function officeText(extension: string, bytes: Buffer, signal: AbortSignal): Promise<string> {
  const zip = await openArchive(bytes)
  const parts = new TextParts()
  const xml = new Map<string, XmlNode[]>()
  let total = 0
  try {
    if (zip.entryCount > OFFICE_ENTRY_COUNT) throw new ExtractionLimit()
    for await (const entry of zip.eachEntry()) {
      signal.throwIfAborted()
      if (!relevant(extension, entry.fileName)) continue
      if (xml.has(entry.fileName)) throw new Error('Duplicate Office XML part')
      total += entry.uncompressedSize
      if (total > OFFICE_XML_BYTES) throw new ExtractionLimit()
      const stream = await zip.openReadStreamPromise(entry)
      const chunks: Buffer[] = []
      const cancel = (): void => { stream.destroy() }
      signal.addEventListener('abort', cancel, { once: true })
      try {
        signal.throwIfAborted()
        for await (const chunk of stream) {
          signal.throwIfAborted()
          if (!Buffer.isBuffer(chunk)) throw new Error('Unexpected Office XML stream data')
          chunks.push(chunk)
        }
        signal.throwIfAborted()
      } finally {
        signal.removeEventListener('abort', cancel)
        stream.destroy()
      }
      const body = decoder.decode(Buffer.concat(chunks))
      if (/<!\s*(?:DOCTYPE|ENTITY)\b/iu.test(body)) throw new Error('External Office XML declarations are forbidden')
      const parsed: unknown = parser.parse(body, true)
      xml.set(entry.fileName, children(parsed))
    }
    const primary = extension === '.docx' ? 'word/document.xml'
      : extension === '.xlsx' ? 'xl/worksheets/sheet' : 'ppt/slides/slide'
    if (![...xml.keys()].some(name => name.startsWith(primary))) throw new Error('Missing primary Office XML part')
    const shared = Array.from(select(xml.get('xl/sharedStrings.xml') ?? [], 'si'), item => textOf(children(item.si), 't'))
    const orderedXml = [...xml.entries()].sort(([left], [right]) => left.localeCompare(right, 'en', { numeric: true }))
    for (const [name, nodes] of orderedXml) {
      signal.throwIfAborted()
      if (name === 'xl/sharedStrings.xml') continue
      if (extension === '.xlsx') {
        for (const row of select(nodes, 'row')) {
          const cells = Array.from(select(children(row.row), 'c'), (cell) => {
            const attrs = cell[':@']
            const type = isNode(attrs) ? attrs['@_t'] : undefined
            const content = children(cell.c)
            const value = textOf(content, 'v')
            if (type === 's') return /^\d+$/u.test(value) ? shared[Number(value)] ?? '' : ''
            return type === 'inlineStr' ? textOf(content, 't') : value
          })
          parts.add(cells.join('\t'))
        }
      } else {
        for (const paragraph of select(nodes, 'p')) parts.add(inlineText(children(paragraph.p)))
      }
    }
    return parts.text()
  } finally {
    zip.close()
  }
}

/**
 * Extract UTF-8 source lines or return an explicit unindexed reason.
 * @param extension - validated lowercase source extension.
 * @param bytes - admitted original source.
 * @param signal - stops extraction before publication.
 * @returns complete extracted lines or an unindexed status.
 */
export async function extract(extension: string, bytes: Buffer, signal: AbortSignal): Promise<Extraction> {
  signal.throwIfAborted()
  try {
    if (extension === '.txt' || extension === '.md' || extension === '.csv') return normalized(decoder.decode(bytes), 'empty-text')
    if (extension === '.pdf') return normalized(await pdfText(bytes, signal), 'no-pdf-text')
    return normalized(await officeText(extension, bytes, signal), 'no-office-text')
  } catch (error) {
    signal.throwIfAborted()
    return { lines: [], issue: error instanceof ExtractionLimit ? 'extraction-limit' : 'invalid-format' }
  }
}
