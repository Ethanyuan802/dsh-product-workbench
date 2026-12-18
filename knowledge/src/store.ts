/** SQLite owner of original sources, extracted lines and the lexical index. */
import { createHash, randomUUID } from 'node:crypto'
import { closeSync, lstatSync, mkdirSync, openSync } from 'node:fs'
import { extname, isAbsolute, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { brandString } from '@deepseek-ai/dsh-brand'
import { extract } from './extract.ts'
import { keywords, relaxedKeywords, locations, type Candidate } from './search.ts'
import { KnowledgeError } from './errors.ts'
import { SOURCE_WINDOW_CHARS } from './limits.ts'
import type { CollectionId, DocumentId, KnowledgeCollection, KnowledgeDocument, KnowledgeExcerpt, KnowledgeHit, KnowledgeImport, KnowledgeListing } from './types.ts'

const SCHEMA_VERSION = 1
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu
const SPAN_CHARS = 640
const SPAN_OVERLAP = 100
// Windows uses the inherited DSH-home ACL. Node's Windows mode bits only express writability.
const posixModeIsPublic = (mode: number): boolean => process.platform !== 'win32' && (mode & 0o077) !== 0
const fields = 'id AS documentId, name AS fileName, collection AS collectionId, size, line_count AS lineCount, issue'

type DocumentRow = Omit<KnowledgeDocument, 'status'>
type Extracted = { lines: string[]; issue: KnowledgeDocument['issue'] }
type SourceVersion = { digest: string; fileName: string }
type Source = SourceVersion & { bytes: Uint8Array }

function indexedText(text: string): string {
  return text.normalize('NFKC').replace(CJK, letter => ' ' + letter + ' ')
}

function* spans(lines: string[]): Iterable<{ start: number; end: number; text: string }> {
  let buffer = ''
  let start = 1
  for (const [index, line] of lines.entries()) {
    const number = index + 1
    if (buffer && buffer.length + line.length + 1 > SPAN_CHARS) {
      yield { start, end: index, text: buffer }
      buffer = ''
      start = number
    }
    if (line.length > SPAN_CHARS) {
      const characters = Array.from(line)
      for (let offset = 0; offset < characters.length;) {
        yield { start: number, end: number, text: characters.slice(offset, offset + SPAN_CHARS).join('') }
        if (offset + SPAN_CHARS >= characters.length) break
        offset += SPAN_CHARS - SPAN_OVERLAP
      }
      start = number + 1
      continue
    }
    if (buffer) buffer += '\n'
    else start = number
    buffer += line
  }
  if (buffer) yield { start, end: lines.length, text: buffer }
}

function safeFile(path: string, create = false): void {
  const info = lstatSync(path, { throwIfNoEntry: false })
  if (info !== undefined && (!info.isFile() || info.nlink !== 1 || posixModeIsPublic(info.mode))) {
    throw new KnowledgeError('unsafe-storage', 'Knowledge storage requires a private regular database file.')
  }
  if (info === undefined && create) closeSync(openSync(path, 'wx', 0o600))
}

function openStorage(directory: string): DatabaseSync {
  if (!isAbsolute(directory)) throw new KnowledgeError('unsafe-storage', 'Knowledge dataDirectory must be absolute.')
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const info = lstatSync(directory)
  if (!info.isDirectory() || posixModeIsPublic(info.mode)) {
    throw new KnowledgeError('unsafe-storage', 'Knowledge dataDirectory must be an owner-private directory.')
  }
  const path = join(directory, 'knowledge.sqlite')
  safeFile(path, true)
  for (const suffix of ['-journal', '-wal', '-shm']) safeFile(path + suffix)
  return new DatabaseSync(path, { enableForeignKeyConstraints: true })
}

function replacementVersion(id: DocumentId, source: SourceVersion): string {
  return createHash('sha256').update(JSON.stringify([id, source.fileName, source.digest])).digest('hex')
}

function document(row: DocumentRow): KnowledgeDocument {
  return { ...row, status: row.issue === null ? 'indexed' : 'unindexed' }
}

function missing(): never {
  throw new KnowledgeError('not-found', 'The selected knowledge document or collection no longer exists.')
}

/** Transactional storage for one product library. */
export class KnowledgeStore {
  private readonly db: DatabaseSync
  private readonly maxDocuments: number
  private readonly maxCollections: number

  /**
   * Open one database and initialize its schema when empty.
   * @param directory - an absolute owner-private library directory.
   * @param maxDocuments - committed document capacity.
   * @param maxCollections - named collection capacity.
   */
  constructor(directory: string, maxDocuments: number, maxCollections: number) {
    this.maxDocuments = maxDocuments
    this.maxCollections = maxCollections
    this.db = openStorage(directory)
    try {
      this.db.exec('PRAGMA busy_timeout = 5000; PRAGMA secure_delete = ON;')
      const version = this.db.prepare('PRAGMA user_version').get()?.user_version
      if (version === 0) this.transaction(() => { this.db.exec(
        'CREATE TABLE collections (id TEXT PRIMARY KEY, name TEXT NOT NULL) STRICT;' +
        'CREATE TABLE documents (id TEXT PRIMARY KEY, name TEXT NOT NULL, collection TEXT REFERENCES collections(id) ON DELETE SET NULL,' +
        ' size INTEGER NOT NULL, digest TEXT UNIQUE NOT NULL, source BLOB NOT NULL, extracted TEXT NOT NULL, line_count INTEGER NOT NULL, issue TEXT) STRICT;' +
        'CREATE VIRTUAL TABLE knowledge_search USING fts5(id UNINDEXED, start UNINDEXED, end UNINDEXED, text UNINDEXED, terms);' +
        "INSERT INTO knowledge_search(knowledge_search, rank) VALUES ('secure-delete', 1);" +
        'PRAGMA user_version = ' + String(SCHEMA_VERSION),
      ) })
      else if (version !== SCHEMA_VERSION) throw new KnowledgeError('schema-version', 'The library requires a compatible product version.')
      this.db.exec('CREATE TABLE IF NOT EXISTS delivery_receipts (scope TEXT NOT NULL, token TEXT NOT NULL, session TEXT NOT NULL, stamp INTEGER NOT NULL, PRIMARY KEY(scope, token)) STRICT')
      // A separate name index allows a rollback to keep using the original four-column receipt table.
      this.db.exec('CREATE TABLE IF NOT EXISTS delivery_names (scope TEXT NOT NULL, token TEXT NOT NULL, nameToken TEXT NOT NULL, PRIMARY KEY(scope,token)) STRICT')
      // Only the opaque session/task key is stored. No prompts, drafts or file names.
      this.db.exec('CREATE TABLE IF NOT EXISTS guided_sessions (key TEXT PRIMARY KEY) STRICT')
      // An additive migration keeps v1 stores readable. Requeue stale Office sources after a rollback.
      this.db.exec('CREATE TABLE IF NOT EXISTS knowledge_extraction (id TEXT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE, digest TEXT NOT NULL) STRICT')
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  // No file names, absolute paths, document text or message bodies in this index.
  private receiptKey(input:string) { return createHash('sha256').update(input).digest('hex') }

  recordDelivery(workspace:string, name:string, version:string, session:string) {
    const scope=this.receiptKey(workspace)
    this.db.prepare('INSERT OR REPLACE INTO delivery_names VALUES(?,?,?)')
      .run(scope,this.receiptKey(JSON.stringify([name,version])),this.receiptKey(JSON.stringify([name])))
    this.db.prepare('INSERT OR REPLACE INTO delivery_receipts VALUES(?,?,?,?)')
      .run(scope,this.receiptKey(JSON.stringify([name,version])),session,Date.now())
    this.db.prepare('DELETE FROM delivery_receipts WHERE rowid IN (SELECT rowid FROM delivery_receipts ORDER BY stamp DESC,rowid DESC LIMIT -1 OFFSET 4000)').run()
    this.db.exec('DELETE FROM delivery_names WHERE NOT EXISTS (SELECT 1 FROM delivery_receipts r WHERE r.scope=delivery_names.scope AND r.token=delivery_names.token)')
  }

  deliveryReceipts(workspace:string) {
    return this.db.prepare('SELECT token,session,stamp,nameToken FROM delivery_receipts LEFT JOIN delivery_names USING(scope,token) WHERE scope=? ORDER BY stamp DESC LIMIT 500')
      .all(this.receiptKey(workspace))
  }

  private transaction<T>(run: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = run()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  /** Close storage after pending extraction operations have drained. */
  guidance(session: string, preset: string, enabled?: boolean): boolean {
    const key = createHash('sha256').update(JSON.stringify([session, preset])).digest('hex')
    if (enabled === true) this.db.prepare('INSERT OR IGNORE INTO guided_sessions(key) VALUES(?)').run(key)
    if (enabled === false) this.db.prepare('DELETE FROM guided_sessions WHERE key=?').run(key)
    return !!this.db.prepare('SELECT 1 FROM guided_sessions WHERE key=?').get(key)
  }

  close(): void { this.db.close() }

  private get(id: DocumentId): KnowledgeDocument {
    const row = this.db.prepare('SELECT ' + fields + ' FROM documents WHERE id = ?').get(id) as DocumentRow | undefined
    if (row === undefined) missing()
    return document(row)
  }

  private collection(id: CollectionId): void {
    if (this.db.prepare('SELECT id FROM collections WHERE id = ?').get(id) === undefined) missing()
  }

  /** Rebuild only legacy Office sources, one file at a time. Never discard a working index on failure. */
  async refreshLegacyOffice(signal: AbortSignal): Promise<number> {
    const records = this.db.prepare('SELECT d.id FROM documents d LEFT JOIN knowledge_extraction e ON d.id=e.id AND e.digest=(CASE WHEN lower(substr(d.name,-5))=\'.docx\' THEN \'39:\' ELSE \'38:\' END)||d.digest ' +
      "WHERE e.id IS NULL AND lower(substr(d.name, -5)) IN ('.xlsx', '.pptx', '.docx')").all()
    let failures = 0
    for (const row of records) {
      if (signal.aborted) break
      try {
        const id = brandString<DocumentId>(String(row.id))
        const source = this.source(id)
        const result = await extract(extname(source.fileName).toLowerCase(), Buffer.from(source.bytes), signal)
        signal.throwIfAborted()
        this.reindex(id, result, source)
      } catch {
        // A deleted, replaced, unreadable or cancelled file cannot overwrite the committed index.
        failures++
      }
    }
    return failures
  }

  private insertSpans(id: DocumentId, extracted: Extracted): void {
    this.db.prepare('INSERT OR REPLACE INTO knowledge_extraction SELECT id, (CASE WHEN lower(substr(name,-5))=\'.docx\' THEN \'39:\' ELSE \'38:\' END)||digest FROM documents WHERE id = ?').run(id)
    const insert = this.db.prepare('INSERT INTO knowledge_search(id, start, end, text, terms) VALUES (?, ?, ?, ?, ?)')
    for (const { start, end, text } of spans(extracted.lines)) {
      insert.run(id, start, end, text, indexedText(text))
    }
  }

  /**
   * Commit a fully extracted import, or return the receipt for an identical existing source.
   * @param fileName - safe display name.
   * @param bytes - original document bytes.
   * @param collectionId - destination, or null for unfiled.
   * @param extracted - detached source lines and extraction status.
   * @returns the committed or deduplicated document receipt.
   */
  put(fileName: string, bytes: Uint8Array, collectionId: CollectionId | null, extracted: Extracted): KnowledgeImport {
    const digest = createHash('sha256').update(bytes).digest('hex')
    return this.transaction(() => {
      if (collectionId !== null) this.collection(collectionId)
      const existing = this.db.prepare('SELECT ' + fields + ' FROM documents WHERE digest = ?').get(digest) as DocumentRow | undefined
      if (existing) return { document: document(existing), deduped: true }
      if (Number(this.db.prepare('SELECT COUNT(*) AS total FROM documents').get()?.total) >= this.maxDocuments) {
        throw new KnowledgeError('document-limit', 'The library is full. Delete an existing document before importing.')
      }
      const id = brandString<DocumentId>(randomUUID())
      this.db.prepare('INSERT INTO documents VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
        id, fileName, collectionId, bytes.byteLength, digest, bytes, extracted.lines.join('\n'), extracted.lines.length, extracted.issue,
      )
      this.insertSpans(id, extracted)
      return { document: this.get(id), deduped: false }
    })
  }

  /**
   * Read the retained original for reindexing.
   * @param id - stored document ID.
   * @returns original bytes and display name.
   */
  source(id: DocumentId): Source {
    const source = this.db.prepare('SELECT source AS bytes, name AS fileName, digest FROM documents WHERE id = ?').get(id) as Source | undefined
    if (source === undefined) missing()
    return source
  }

  /**
   * Capture the retained source identity without loading its bytes.
   * @param id - stored document ID.
   * @param expectedVersion - optional version from the owner's listing before confirming a replacement.
   * @returns digest and name used to reject obsolete extraction results.
   */
  version(id: DocumentId, expectedVersion?: string): SourceVersion {
    const value = this.db.prepare('SELECT digest, name AS fileName FROM documents WHERE id = ?').get(id) as SourceVersion | undefined
    if (value === undefined) missing()
    if (expectedVersion !== undefined && expectedVersion !== replacementVersion(id, value)) {
      throw new KnowledgeError('source-changed', 'The selected source changed. Review the latest file before replacing it.')
    }
    return value
  }

  private assertVersion(id: DocumentId, expected: SourceVersion): void {
    const current = this.version(id)
    if (current.digest !== expected.digest || current.fileName !== expected.fileName) {
      throw new KnowledgeError('source-changed', 'The source changed while processing. Choose the file again.')
    }
  }

  /**
   * Commit a successfully extracted replacement without changing identity or current collection.
   * @param id - existing document to replace.
   * @param expected - source captured when the upload began.
   * @param fileName - validated replacement name.
   * @param bytes - complete replacement source.
   * @param extracted - replacement extraction; failures leave all stored values unchanged.
   * @returns the updated document receipt.
   */
  replace(id: DocumentId, expected: SourceVersion, fileName: string, bytes: Uint8Array, extracted: Extracted): KnowledgeImport {
    const digest = createHash('sha256').update(bytes).digest('hex')
    return this.transaction(() => {
      this.assertVersion(id, expected)
      if (extracted.issue !== null || extracted.lines.length === 0) {
        throw new KnowledgeError(extracted.issue ?? 'empty-text', 'The replacement could not be indexed. The original source and index were kept.')
      }
      if (this.db.prepare('SELECT id FROM documents WHERE digest = ? AND id <> ?').get(digest, id) !== undefined) {
        throw new KnowledgeError('source-duplicate', 'This file already belongs to another library document. Choose a different file.')
      }
      this.db.prepare('UPDATE documents SET name = ?, size = ?, digest = ?, source = ?, extracted = ?, line_count = ?, issue = NULL WHERE id = ?').run(
        fileName, bytes.byteLength, digest, bytes, extracted.lines.join('\n'), extracted.lines.length, id,
      )
      this.db.prepare('DELETE FROM knowledge_search WHERE id = ?').run(id)
      this.insertSpans(id, extracted)
      return { document: this.get(id), deduped: false }
    })
  }

  /**
   * Replace extraction and index in the same transaction.
   * @param id - stored document ID.
   * @param extracted - replacement extraction result.
   * @param expected - source identity captured before extraction.
   * @returns the committed document status.
   */
  reindex(id: DocumentId, extracted: Extracted, expected: SourceVersion): KnowledgeDocument {
    return this.transaction(() => {
      this.assertVersion(id, expected)
      const before = this.get(id)
      if (before.status === 'indexed' && extracted.issue !== null) {
        throw new KnowledgeError(extracted.issue, 'Reindexing failed. The existing extracted text and search index were kept.')
      }
      this.db.prepare('DELETE FROM knowledge_search WHERE id = ?').run(id)
      this.db.prepare('UPDATE documents SET extracted = ?, line_count = ?, issue = ? WHERE id = ?').run(
        extracted.lines.join('\n'), extracted.lines.length, extracted.issue, id,
      )
      this.insertSpans(id, extracted)
      return this.get(id)
    })
  }

  /**
   * List all collections and one ordered page of documents.
   * @param collectionId - collection, null for unfiled, or undefined for all documents.
   * @param offset - zero-based start of the page.
   * @param limit - maximum documents in the page.
   * @returns the list and continuation offset.
   */
  list(collectionId: CollectionId | null | undefined, offset: number, limit: number): KnowledgeListing {
    if (collectionId != null) this.collection(collectionId)
    const filter = collectionId === undefined ? '' : ' WHERE collection IS ?'
    const rows = this.db.prepare('SELECT ' + fields + ', digest FROM documents' + filter + ' ORDER BY rowid DESC LIMIT ? OFFSET ?')
      .all(...(collectionId === undefined ? [] : [collectionId]), limit + 1, offset) as Array<DocumentRow & { digest: string }>
    const collections = this.db.prepare('SELECT id AS collectionId, name FROM collections ORDER BY name, id').all().map(row => ({
      collectionId: brandString<CollectionId>(row.collectionId as string), name: row.name as string,
    }))
    return {
      collections,
      documents: rows.slice(0, limit).map(({ digest, ...row }) => ({
        ...document(row), replacementVersion: replacementVersion(row.documentId, { digest, fileName: row.fileName }),
      })),
      nextOffset: rows.length > limit ? offset + limit : null,
    }
  }

  /**
   * Rank lexical hits and return source spans without exposing paths.
   * @param query - search terms.
   * @param collectionId - optional collection or unfiled filter.
   * @param limit - maximum returned hits.
   * @returns ranked excerpts and citation fields.
   */
  search(query: string, collectionId: CollectionId | null | undefined, limit: number, offset = 0,
    includeNotes = true, sort = 'rank', relaxed = true): KnowledgeHit[] {
    if (collectionId != null) this.collection(collectionId)
    const words = keywords(query)
    if (!words.length) return []
    const filter = collectionId === undefined ? '' : ' AND d.collection IS ?'
    const bindings = collectionId === undefined ? [] : [collectionId]
    const collect = (terms: string[], omitted: string[]): KnowledgeHit[] => {
      // Use the most specific term for candidate retrieval. Check every term on source lines,
      // even when a span boundary lies between them. Rank distinct documents ahead of repetitions.
      const anchor = terms.reduce((a, b) => a.length >= b.length ? a : b)
      const token = indexedText(anchor).replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()
      if (!token) return []
      const order = sort === 'name' ? 'd.name COLLATE NOCASE, d.id' : 's.score IS NULL, s.score, d.id'
      const candidates = this.db.prepare(
        'SELECT d.id AS documentId, d.name AS fileName, s.score AS score FROM documents d LEFT JOIN ' +
        '(SELECT id, min(rank) AS score FROM knowledge_search WHERE knowledge_search MATCH ? GROUP BY id) s ON s.id = d.id ' +
        'WHERE d.issue IS NULL' + filter + ' ORDER BY ' + order
      )
      const rows = candidates.all('"' + token + '"', ...bindings)
      const read = this.db.prepare('SELECT extracted FROM documents WHERE id = ?')
      const first: KnowledgeHit[] = []
      const extra: KnowledgeHit[] = []
      const count = offset + limit
      for (const row of rows) {
        const fileName = String(row.fileName)
        const documentId = brandString<DocumentId>(String(row.documentId))
        if (row.score === null && !fileName.normalize('NFKC').toLowerCase().includes(query.trim().normalize('NFKC').toLowerCase())) continue
        const doc: Candidate = { documentId, fileName, extracted: String(read.get(documentId)?.extracted ?? '') }
        let initial = true
        for (const hit of locations(doc, query, terms, omitted, includeNotes)) {
          if (sort === 'name' || initial) first.push(hit)
          else extra.push(hit)
          initial = false
          if (first.length + extra.length >= count) break
        }
        if (first.length >= count) break
      }
      return [...first, ...extra]
    }
    let hits = collect(words, [])
    if (!hits.length && relaxed) {
      const kept = relaxedKeywords(words)
      if (kept.length && kept.length < words.length) hits = collect(kept, words.filter(word => !kept.includes(word)))
    }
    return hits.slice(offset, offset + limit)
  }

  /**
   * Read a bounded, one-based line window from the stored text.
   * @param id - stored document ID.
   * @param start - first line to read.
   * @param limit - maximum lines.
   * @returns the extracted source window and continuation.
   */
  excerpt(id: DocumentId, start: number, limit: number, startOffset = 0): KnowledgeExcerpt {
    const item = this.get(id)
    if (item.status !== 'indexed') throw new KnowledgeError('unindexed', 'This document has no extracted text. Check its import status.')
    if (start > item.lineCount) throw new KnowledgeError('line-range', 'The starting line is beyond the end of the document.')
    const row = this.db.prepare('SELECT extracted, digest FROM documents WHERE id = ?').get(id) as { extracted: string; digest: string }
    const lines = row.extracted.split('\n').slice(start - 1, start - 1 + limit)
    if (startOffset < 0 || (startOffset && startOffset >= lines[0].length)) throw new KnowledgeError('line-range', 'Invalid source offset.')
    if (/[\uDC00-\uDFFF]/u.test(lines[0].charAt(startOffset))) startOffset--
    lines[0] = lines[0].slice(startOffset)
    let remaining = SOURCE_WINDOW_CHARS
    let nextOffset = 0
    const window: string[] = []
    for (const line of lines) {
      if (window.length && line.length + 1 > remaining) break
      let length = Math.min(line.length, remaining)
      if (length < line.length && /[\uD800-\uDBFF]/u.test(line.charAt(length - 1))) length--
      window.push(line.slice(0, length))
      if (length < line.length) { nextOffset = startOffset + length; break }
      remaining -= length + 1
    }
    const endLine = start + window.length - 1
    return {
      documentId: id, fileName: item.fileName, startLine: start, endLine, lineCount: item.lineCount,
      sourceVersion: createHash('sha256').update(id).update(row.digest).digest('hex'), startOffset, nextOffset,
      lines: window, nextLine: nextOffset ? endLine : endLine < item.lineCount ? endLine + 1 : null,
      truncated: nextOffset > 0 || startOffset > 0,
    }
  }

  /**
   * Create a collection with a validated display name.
   * @param name - validated display name.
   * @returns the persisted collection.
   */
  createCollection(name: string): KnowledgeCollection {
    return this.transaction(() => {
      if (Number(this.db.prepare('SELECT COUNT(*) AS total FROM collections').get()?.total) >= this.maxCollections) {
        throw new KnowledgeError('collection-limit', 'Delete an existing collection before creating another.')
      }
      const collectionId = brandString<CollectionId>(randomUUID())
      this.db.prepare('INSERT INTO collections (id, name) VALUES (?, ?)').run(collectionId, name)
      return { collectionId, name }
    })
  }

  /**
   * Rename an existing collection.
   * @param collectionId - collection to rename.
   * @param name - validated replacement name.
   * @returns the persisted collection.
   */
  renameCollection(collectionId: CollectionId, name: string): KnowledgeCollection {
    if (!this.db.prepare('UPDATE collections SET name = ? WHERE id = ?').run(name, collectionId).changes) missing()
    return { collectionId, name }
  }

  /**
   * Unfile the collection’s documents and delete only the collection.
   * @param id - collection to remove.
   * @returns whether a collection was removed.
   */
  deleteCollection(id: CollectionId): boolean {
    return Boolean(this.db.prepare('DELETE FROM collections WHERE id = ?').run(id).changes)
  }

  /**
   * Move one document into a collection or the unfiled library.
   * @param id - document to move.
   * @param collectionId - target collection, or null to unfile.
   * @returns the updated document.
   */
  moveDocument(id: DocumentId, collectionId: CollectionId | null): KnowledgeDocument {
    return this.transaction(() => {
      if (collectionId !== null) this.collection(collectionId)
      if (!this.db.prepare('UPDATE documents SET collection = ? WHERE id = ?').run(collectionId, id).changes) missing()
      return this.get(id)
    })
  }

  /**
   * Remove one source and all its index entries atomically.
   * @param id - document to delete.
   * @returns whether a document was removed.
   */
  deleteDocument(id: DocumentId): boolean {
    return this.transaction(() => {
      this.db.prepare('DELETE FROM knowledge_search WHERE id = ?').run(id)
      return Boolean(this.db.prepare('DELETE FROM documents WHERE id = ?').run(id).changes)
    })
  }
}
