/** Resolve FTS document candidates against original lines, not overlapping index windows. */
import type { DocumentId, KnowledgeHit } from './types.ts'

const segmenter = new Intl.Segmenter('zh', { granularity: 'word' })
const fold = (text: string) => text.normalize('NFKC').toLowerCase()
const question = /^(?:几(?:天|个|时|次|月|年|人)?|多少|什么|何时|如何|怎么|哪[个些里]?|吗|呢|请问|多久|when|what|how|many|which|is|are)$/iu

export function keywords(query: string): string[] {
  return [...new Set(Array.from(segmenter.segment(fold(query)))
    .filter(part => part.isWordLike).map(part => part.segment))]
}

export function relaxedKeywords(terms: string[]): string[] {
  return terms.filter(term => !question.test(term))
}

export type Candidate = { documentId: DocumentId; fileName: string; extracted: string }
type Line = { number: number; text: string; normalized: string; matched: string[]; first: number; context: string }

function safeStart(text: string, index: number): number {
  return index > 0 && /[\uDC00-\uDFFF]/u.test(text.charAt(index)) ? index - 1 : Math.max(0, index)
}

function snippet(line: Line, index: number): string {
  if (line.text.length <= 520) return line.text
  const start = safeStart(line.text, index - 90)
  const end = safeStart(line.text, start + 520)
  return (start ? '…' : '') + line.text.slice(start, end) + (line.text.length > end ? '…' : '')
}

const graphemes = new Intl.Segmenter('zh', { granularity: 'grapheme' })
function sourceIndex(line: Line, index: number): number {
  if (line.text.length === line.normalized.length) return index
  let n = 0
  for (const item of graphemes.segment(line.text)) {
    n += fold(item.segment).length
    if (n > index) return item.index
  }
  return line.text.length
}

// Check each occurrence, including snippets and file names. A real hit later
// on the line must not validate a partial identifier earlier on that line.
function matcher(value: string, all = false): RegExp {
  const body = value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const left = /^[\p{Script=Latin}\p{N}]/u.test(value) ? '(?<![\\p{Script=Latin}\\p{N}])' : ''
  const right = /[\p{Script=Latin}\p{N}]$/u.test(value) ? '(?![\\p{Script=Latin}\\p{N}])' : ''
  const beforeNumber = /^\p{N}/u.test(value) ? '(?<!\\p{N}\\.)' : ''
  const afterNumber = /\p{N}$/u.test(value) ? '(?!\\.\\p{N})' : ''
  return new RegExp(left + beforeNumber + body + afterNumber + right, all ? 'gu' : 'u')
}

export function* locations(doc: Candidate, query: string, terms: string[], omitted: string[], includeNotes: boolean): Iterable<KnowledgeHit> {
  const { documentId, fileName } = doc
  const phrase = fold(query.trim())
  const common = { documentId, fileName, matchedTerms: terms.join(' · '), omittedTerms: omitted.join(' · ') }
  if (!phrase || !terms.length) return
  const checks = terms.map(term => matcher(term))
  const exact = matcher(phrase, true)
  const isSlides = /\.pptx$/iu.test(fileName)
  const isWorkbook = /\.xlsx$/iu.test(fileName)
  let previous: Line | undefined
  let found = false
  for (const [i, text] of doc.extracted.split('\n').entries()) {
    const notes = isSlides && /^【第\d+页·备注】/u.test(text)
    if (!includeNotes && notes) { previous = undefined; continue }
    const normalized = fold(text)
    // An adjacent worksheet or slide is a separate source, even when
    // extraction put its first line immediately after the preceding one.
    const context = isSlides ? /^【第\d+页·(?:正文|备注)】/u.exec(text)?.[0]
      : isWorkbook ? /^【(.+?) 第\d+行】/u.exec(text)?.[1] : 'plain'
    let first = normalized.length
    const matched = terms.filter((_, idx) => {
      const pos = normalized.search(checks[idx])
      if (pos >= 0) first = Math.min(first, pos)
      return pos >= 0
    })
    const line = { number: i + 1, text, normalized, matched, first, context: context ?? '' }
    const sourceKind = notes ? 'notes' : 'text'
    if (matched.length === terms.length) {
      exact.lastIndex = 0
      let at = omitted.length ? null : exact.exec(normalized)
      if (at) {
        do {
          const index = sourceIndex(line, at.index)
          yield { ...common, sourceKind, matchKind: 'exact', startLine: i + 1, endLine: i + 1,
            startOffset: safeStart(line.text, index - 90), snippet: snippet(line, index) }
          at = exact.exec(normalized)
        } while (at)
      } else {
        const index = sourceIndex(line, first)
        yield { ...common, sourceKind, matchKind: omitted.length ? 'relaxed' : 'terms', startLine: i + 1, endLine: i + 1,
          startOffset: safeStart(line.text, index - 90), snippet: snippet(line, index) }
      }
      found = true
    } else if (matched.length && previous?.matched.length && previous.matched.length < terms.length
      && context && context === previous.context && new Set([...matched, ...previous.matched]).size === terms.length) {
      const index = sourceIndex(previous, previous.first)
      const next = sourceIndex(line, first)
      yield { ...common, sourceKind, matchKind: omitted.length ? 'relaxed' : 'terms', startLine: i, endLine: i + 1,
        startOffset: safeStart(previous.text, index - 90), snippet: snippet(previous, index) + '\n' + snippet(line, next) }
      found = true
    }
    previous = line
  }
  if (!found && !omitted.length && matcher(phrase).test(fold(fileName))) {
    yield { ...common, sourceKind: 'filename', matchKind: 'exact', startLine: 1, endLine: 1, startOffset: 0, snippet: fileName }
  }
}
