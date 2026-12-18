/** Public knowledge library values shared by the Host and its clients. */
import type { Branded } from '@deepseek-ai/dsh-brand'

/** Identity of an imported source. */
export type DocumentId = Branded<'ProductPmKnowledgeDocumentId'>
/** Identity of a user-defined collection. */
export type CollectionId = Branded<'ProductPmKnowledgeCollectionId'>
/** Identity of an unfinished browser upload. */
export type UploadId = Branded<'ProductPmKnowledgeUploadId'>

/** Status shown for an imported source. */
export interface KnowledgeDocument {
  documentId: DocumentId
  fileName: string
  collectionId: CollectionId | null
  size: number
  lineCount: number
  status: 'indexed' | 'unindexed'
  issue: 'empty-text' | 'no-pdf-text' | 'no-office-text' | 'invalid-format' | 'extraction-limit' | null
}

/** A library collection. */
export interface KnowledgeCollection {
  collectionId: CollectionId
  name: string
}

/** A paginated library listing. */
export interface KnowledgeListing {
  collections: KnowledgeCollection[]
  /** Opaque identity of the original at listing time, including its name. */
  documents: Array<KnowledgeDocument & { replacementVersion: string }>
  nextOffset: number | null
}

/** A line span in a stored document version. */
export interface KnowledgeCitation {
  documentId: DocumentId
  fileName: string
  startLine: number
  endLine: number
}

/** A lexical hit and the beginning of its cited source span. */
export interface KnowledgeHit extends KnowledgeCitation {
  snippet: string
  startOffset: number
  sourceKind: 'text' | 'notes' | 'filename'
  matchKind: 'exact' | 'terms' | 'relaxed'
  matchedTerms: string
  omittedTerms: string
}

/** A bounded window into extracted source lines. */
export interface KnowledgeExcerpt extends KnowledgeCitation {
  lines: string[]
  startOffset: number
  nextOffset: number
  sourceVersion: string
  lineCount: number
  nextLine: number | null
  truncated: boolean
}

/** Receipt for an accepted import or an already stored identical source. */
export interface KnowledgeImport {
  document: KnowledgeDocument
  deduped: boolean
}

/** Limits for one in-progress browser upload. */
export interface KnowledgeUpload {
  uploadId: UploadId
  chunkBytes: number
}
