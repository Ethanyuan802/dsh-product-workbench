/** Validated citation receipts from committed knowledge document reads. */
import type { KnowledgeExcerpt, KnowledgeCitation } from './types.ts'

/** Only the knowledge reader's successful structured result creates this receipt. */
export interface KnowledgeSourceReceipt extends KnowledgeCitation {
  sourceDigest: string
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u
const line = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 1 && Number(value) <= 4_000_000
const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Canonical source window identity; no file-system path or account data. */
export function sourceWindowPayload(value: KnowledgeExcerpt): string {
  return JSON.stringify([value.documentId, value.startLine, value.endLine, value.lines, value.truncated])
}

/** Read the host-owned result metadata, never assistant prose or rendered JSON. */
export function sourceReceipt(value: unknown): KnowledgeSourceReceipt | undefined {
  if (!record(value) || value.kind !== 'workbench-knowledge-source' || value.version !== 1 || value.tool !== 'knowledge_document_get') return undefined
  if (typeof value.documentId !== 'string' || !UUID.test(value.documentId)
    || typeof value.fileName !== 'string' || !value.fileName || value.fileName.length > 360 || /[\u0000-\u001f\u007f]/u.test(value.fileName)
    || !line(value.startLine) || !line(value.endLine) || value.endLine < value.startLine || value.endLine - value.startLine >= 40
    || typeof value.sourceDigest !== 'string' || !/^[0-9a-f]{64}$/u.test(value.sourceDigest)) return undefined
  return { documentId: value.documentId as KnowledgeSourceReceipt['documentId'], fileName: value.fileName,
    startLine: value.startLine, endLine: value.endLine, sourceDigest: value.sourceDigest }
}

/** Validate the fresh authenticated reader response before hashing or painting it. */
export function sourceWindowMatches(value: KnowledgeExcerpt, citation: KnowledgeSourceReceipt): boolean {
  return value.documentId === citation.documentId && value.startLine === citation.startLine && value.endLine === citation.endLine
    && Number.isSafeInteger(value.lineCount) && value.lineCount >= value.endLine
    && Array.isArray(value.lines) && value.lines.length === value.endLine - value.startLine + 1
    && value.lines.every(text => typeof text === 'string') && typeof value.truncated === 'boolean'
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
