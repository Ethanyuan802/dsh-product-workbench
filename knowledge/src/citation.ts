/** Validated citation receipts from committed knowledge document reads. */
import type { KnowledgeExcerpt, KnowledgeCitation } from './types.ts'

/** Only the knowledge reader's successful structured result creates this receipt. */
export interface KnowledgeSourceReceipt extends KnowledgeCitation {
  sourceDigest: string
  versionTag?: string
  sourceVersion?: string
  startOffset?: number
}
// Only a single explicit V-number on the actual first line can identify a version.
// No excerpt text, arbitrary document instructions or guessed dates go into a button.
const TAG = /^V\d{1,5}(?:\.\d{1,5}){0,3}$/u
export function versionTag(value: { startLine:number, startOffset?:number, lines:readonly string[] }): string | undefined {
  if (value.startLine !== 1 || (value.startOffset ?? 0) !== 0) return
  const tags = (value.lines[0] ?? '').match(/(?<![A-Za-z0-9_.])[vV]\d{1,5}(?:\.\d{1,5}){0,3}(?![A-Za-z0-9_.-])/gu)
  return tags?.length === 1 ? tags[0].toUpperCase() : undefined
}

// Stable short IDs for old receipts, indistinguishable annotations, or long-line windows.
export function sourceMarkers(sources:readonly KnowledgeSourceReceipt[]):string[] {
  const groups = new Map<string,number[]>()
  const marks = sources.map(()=>'')
  sources.forEach((source,i)=>{
    const key=source.fileName.normalize('NFC').toLowerCase()
    const group=groups.get(key) ?? []
    group.push(i)
    groups.set(key,group)
  })
  for(const group of groups.values()){
    if(group.length<2)continue
    const keys=group.map(i=>sources[i].sourceDigest)
    const tags=group.map(i=>sources[i].versionTag)
    const allUnique=tags.every(Boolean) && new Set(tags).size===group.length
    let chars=6
    while(chars<64 && new Set(keys.map(d=>d.slice(0,chars))).size<keys.length)chars+=2
    group.forEach((idx,n)=>{
      marks[idx]=allUnique ? tags[n]! : [tags[n], '#'+keys[n].slice(0,chars)].filter(Boolean).join(' · ')
    })
  }
  return marks
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u
const line = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 1 && Number(value) <= 4_000_000
const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Canonical source window identity; no file-system path or account data. */
export function sourceWindowPayload(value: KnowledgeExcerpt, legacy = false): string {
  const window = [value.documentId, value.startLine, value.endLine, value.lines, value.truncated]
  return JSON.stringify(legacy ? window : [...window, value.startOffset, value.fileName, value.sourceVersion])
}

/** Read the host-owned result metadata, never assistant prose or rendered JSON. */
export function sourceReceipt(value: unknown): KnowledgeSourceReceipt | undefined {
  if (!record(value) || value.kind !== 'workbench-knowledge-source' || (value.version !== 1 && value.version !== 2) || value.tool !== 'knowledge_document_get') return undefined
  if (typeof value.documentId !== 'string' || !UUID.test(value.documentId)
    || typeof value.fileName !== 'string' || !value.fileName || value.fileName.length > 360 || /[\u0000-\u001f\u007f]/u.test(value.fileName)
    || !line(value.startLine) || !line(value.endLine) || value.endLine < value.startLine || value.endLine - value.startLine >= 40
    || typeof value.sourceDigest !== 'string' || !/^[0-9a-f]{64}$/u.test(value.sourceDigest)) return undefined
  if (value.version === 2 && (typeof value.sourceVersion !== 'string' || !/^[0-9a-f]{64}$/u.test(value.sourceVersion)
    || typeof value.startOffset !== 'number' || !Number.isSafeInteger(value.startOffset) || value.startOffset < 0 || value.startOffset > 4_000_000)) return undefined
  return { ...(value.version === 2 && typeof value.versionTag === 'string' && TAG.test(value.versionTag) ? {versionTag:value.versionTag} : {}),
    ...(value.version === 2 ? { sourceVersion: value.sourceVersion as string, startOffset: value.startOffset as number } : {}),
    documentId: value.documentId as KnowledgeSourceReceipt['documentId'], fileName: value.fileName,
    startLine: value.startLine, endLine: value.endLine, sourceDigest: value.sourceDigest }
}

/** Validate the fresh authenticated reader response before hashing or painting it. */
export function sourceWindowMatches(value: KnowledgeExcerpt, citation: KnowledgeSourceReceipt): boolean {
  return value.fileName === citation.fileName && (citation.sourceVersion === undefined || value.sourceVersion === citation.sourceVersion)
    && (value.startOffset ?? 0) === (citation.startOffset ?? 0)
    && value.documentId === citation.documentId && value.startLine === citation.startLine && value.endLine === citation.endLine
    && Number.isSafeInteger(value.lineCount) && value.lineCount >= value.endLine
    && Array.isArray(value.lines) && value.lines.length === value.endLine - value.startLine + 1
    && value.lines.every(text => typeof text === 'string') && typeof value.truncated === 'boolean'
    && (!citation.versionTag || versionTag(value) === citation.versionTag)
}

/** Extract a committed successful result; the caller also requires the matching named tool/call. */
export function committedSource(event: { type: string; data: unknown }): { callId: string; citation: KnowledgeSourceReceipt } | undefined {
  if (event.type !== 'tool/result' || !record(event.data)) return undefined
  const message = event.data.message
  if (!record(message) || message.role !== 'tool' || message.isError === true || !record(message.source) || message.source.kind !== 'tool'
    || typeof message.source.callId !== 'string' || !message.source.callId || message.source.callId.length > 512) return undefined
  const citation = sourceReceipt(event.data.meta)
  return citation === undefined ? undefined : { callId: message.source.callId, citation }
}
