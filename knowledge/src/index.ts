/** Owner-only knowledge library, Typert endpoints and read-only model tools. */
import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import { basename, extname, isAbsolute } from 'node:path'
import { Service, type Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { MessageSource } from '@deepseek-ai/dsh-llm'
import { brandString } from '@deepseek-ai/dsh-brand'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import { FsError, type FsVersion } from '@deepseek-ai/dsh-fs'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import type {} from '@deepseek-ai/dsh-working-directory'
import { Remote, TypertRemoteService, principalOf } from '@deepseek-ai/dsh-typert-protocol'
import { z } from 'zod'
import { KnowledgeError } from './errors.ts'
import { extract } from './extract.ts'
import { CHUNK_BYTES, FILE_BYTES, SUPPORTED_EXTENSIONS } from './limits.ts'
import { KnowledgeStore } from './store.ts'
import { registerKnowledgeTools } from './tools.ts'
import type { CollectionId, DocumentId, KnowledgeCollection, KnowledgeDocument, KnowledgeExcerpt, KnowledgeHit, KnowledgeImport, KnowledgeListing, KnowledgeUpload, UploadId } from './types.ts'

export type * from './types.ts'
export { KnowledgeError } from './errors.ts'

/** Deployment-owned capacity and private storage. */
const configSchema = z.object({
  dataDirectory: z.string().refine(isAbsolute, 'Expected an absolute private data directory')
    .default(() => dshHomePath('product-pm-workbench', 'knowledge')),
  maxDocuments: z.number().int().min(1).max(1000).default(1000),
  maxCollections: z.number().int().min(1).max(100).default(100),
  maxPendingUploads: z.number().int().min(1).max(4).default(2),
  uploadIdleMs: z.number().int().min(10_000).max(3_600_000).default(300_000),
  extractionTimeoutMs: z.number().int().min(1000).max(300_000).default(45_000),
}).prefault({})

/** Validated configuration. */
type Config = z.output<typeof configSchema>

declare module '@deepseek-ai/cordis' {
  interface Context {
    productPmKnowledge: ProductPmKnowledge
  }
}

interface PendingUpload {
  readonly fileName: string
  readonly collectionId: CollectionId | null
  readonly replacement: { id: DocumentId; version: ReturnType<KnowledgeStore['version']> } | undefined
  readonly bytes: Buffer
  readonly controller: AbortController
  offset: number
  touched: number
  finishing: boolean
}

function safeName(fileName: string): string {
  const name = fileName.trim()
  if (!name || name.length > 180 || /[/\\:*?"<>|\p{Cc}]/u.test(name) || name === '.' || name === '..') {
    throw new KnowledgeError('file-name', 'Choose a file with a safe base name of at most 180 characters.')
  }
  if (!SUPPORTED_EXTENSIONS.includes(extname(name).toLowerCase())) {
    throw new KnowledgeError('file-type', 'Choose a TXT, MD, CSV, PDF, DOCX, XLSX or PPTX document.')
  }
  return name
}

function collectionName(name: string): string {
  const value = name.replace(/\s+/gu, ' ').trim()
  if (!value || Array.from(value).length > 80 || /\p{Cc}/u.test(value)) {
    throw new KnowledgeError('collection-name', 'Enter a collection name between 1 and 80 characters.')
  }
  return value
}

function checkedId(id: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(id)) {
    throw new KnowledgeError('invalid-id', 'Choose a valid library item.')
  }
  return id
}

function collectionFilter(id: string | null | undefined): CollectionId | null | undefined {
  return id == null ? id : brandString<CollectionId>(checkedId(id))
}

function bounded(value: number, min: number, max: number): number {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new KnowledgeError('range', 'A requested number is outside the supported range.')
  }
  return value
}

function fileSize(value: number): number {
  if (!Number.isInteger(value) || value < 0 || value > FILE_BYTES) {
    throw new KnowledgeError('file-size', 'Choose a file no larger than 50 MiB.')
  }
  return value
}

function ownerInput(source: MessageSource): boolean {
  if (source.kind !== 'user') return false
  if (!('principal' in source) || source.principal === undefined) return true
  const principal = source.principal
  return principal !== null && typeof principal === 'object' && 'kind' in principal && principal.kind === 'owner'
}

function decodeChunk(encoded: string): Buffer {
  if (encoded.length > 4 * Math.ceil(CHUNK_BYTES / 3)) {
    throw new KnowledgeError('chunk-size', 'Send at most the advertised chunk size.')
  }
  const bytes = Buffer.from(encoded, 'base64')
  if (bytes.byteLength === 0 || bytes.byteLength > CHUNK_BYTES || bytes.toString('base64') !== encoded) {
    throw new KnowledgeError('chunk-data', 'Send a nonempty chunk using canonical base64.')
  }
  return bytes
}

/** A private, single-owner library with an independently cancellable import lifecycle. */
export default class ProductPmKnowledge extends TypertRemoteService {
  static inject = ['tools', 'agents', 'fs', 'workingDirectory', 'sandboxPolicy']
  static Config = configSchema

  private readonly config: Config
  private readonly lifetime = new AbortController()
  private readonly pending = new Map<UploadId, PendingUpload>()
  private readonly operations = new Set<Promise<unknown>>()
  private readonly turns = new WeakMap<Agent, { turn: number; authorized: boolean }>()
  private store!: KnowledgeStore

  /**
   * Create an instance for the Host profile.
   * @param ctx - the Host plugin context.
   * @param config - private library settings.
   */
  constructor(ctx: Context, config: Config) {
    super(ctx, 'productPmKnowledge')
    this.config = configSchema.parse(config)
  }

  protected [Service.init](): void {
    this.store = new KnowledgeStore(this.config.dataDirectory, this.config.maxDocuments, this.config.maxCollections)
    this.ctx.effect(() => {
      const timer = setInterval(() => { this.expireUploads() }, Math.min(this.config.uploadIdleMs, 30_000))
      timer.unref()
      return async () => {
        clearInterval(timer)
        this.lifetime.abort()
        this.pending.clear()
        await Promise.allSettled(this.operations)
        this.store.close()
      }
    }, 'workbench knowledge: release library')
    this.ctx.on('agent/pre-step', async ({ agent, messages, turn }, next) => {
      const decision = await next()
      if (decision.kind === 'enter') {
        const prior = this.turns.get(agent)
        // Check the claimed input, before system or plugin projections replace it.
        // An unverified producer can narrow a turn. Later owner input cannot widen it.
        const authorized = (prior?.turn === turn ? prior.authorized : messages.length > 0)
          && messages.every(message => ownerInput(message.source))
        this.turns.set(agent, { turn, authorized })
      }
      return decision
    })
    registerKnowledgeTools(this.ctx, this, (agent, signal) => { this.authorizeModelTurn(agent, signal) })
  }

  private owner(): AbortSignal {
    const invocation = this.ctx.invocation
    if (principalOf(invocation) !== undefined) {
      throw new KnowledgeError('access-denied', 'The knowledge library is available only to the product owner.')
    }
    const signal = invocation === undefined ? this.lifetime.signal : AbortSignal.any([this.lifetime.signal, invocation.signal])
    signal.throwIfAborted()
    return signal
  }

  private authorizeAgent(agent: Agent | undefined, signal: AbortSignal): Agent {
    this.owner()
    signal.throwIfAborted()
    if (agent === undefined || this.ctx.agents.get(agent.id) !== agent || agent.session.header.isSeeded
      || agent.session.header.origin === 'subagent'
      || this.ctx.sandboxPolicy.resolve({ session: agent.session }).mode === 'read-only') {
      throw new KnowledgeError('access-denied', 'Knowledge requires the owner’s live root work session.')
    }
    return agent
  }

  private authorizeModelTurn(agent: Agent | undefined, signal: AbortSignal): void {
    const caller = this.authorizeAgent(agent, signal)
    const authority = this.turns.get(caller)
    const boundary = this.ctx.agents.turnBoundaryOf(caller.session)
    if (boundary.openTurnStartSeq === null || authority?.authorized !== true || authority.turn !== boundary.lastTurn) {
      throw new KnowledgeError('access-denied', 'Knowledge tools require a turn started by direct owner input.')
    }
  }

  private run<T>(signal: AbortSignal, work: (operationSignal: AbortSignal) => Promise<T>): Promise<T> {
    if (this.operations.size >= this.config.maxPendingUploads) {
      throw new KnowledgeError('busy', 'Wait for an active import or reindex operation to finish.')
    }
    const operationSignal = AbortSignal.any([signal, AbortSignal.timeout(this.config.extractionTimeoutMs)])
    const operation = Promise.resolve().then(() => work(operationSignal))
      .finally(() => { this.operations.delete(operation) })
    this.operations.add(operation)
    return operation
  }

  private async importBytes(
    fileName: string,
    bytes: Buffer,
    collectionId: CollectionId | null,
    signal: AbortSignal,
  ): Promise<KnowledgeImport> {
    fileSize(bytes.byteLength)
    const result = await extract(extname(fileName).toLowerCase(), bytes, signal)
    signal.throwIfAborted()
    return this.store.put(fileName, bytes, collectionId, result)
  }

  private expireUploads(): void {
    const deadline = Date.now() - this.config.uploadIdleMs
    for (const [id, upload] of this.pending) {
      if (!upload.finishing && upload.touched <= deadline) this.pending.delete(id)
    }
  }

  private upload(id: string): PendingUpload {
    this.expireUploads()
    const upload = this.pending.get(brandString<UploadId>(checkedId(id)))
    if (upload === undefined) throw new KnowledgeError('upload-missing', 'The upload expired or was cancelled. Choose the file again.')
    if (upload.finishing) throw new KnowledgeError('upload-finishing', 'The upload is already being indexed.')
    return upload
  }

  /**
   * List collections and a document page. Omit the collection for all files, or pass null for unfiled.
   * @param collectionId - optional collection filter.
   * @param offset - zero-based page offset.
   * @param limit - page size.
   * @returns collection names, documents and the next offset when more documents exist.
   */
  @Remote
  list(collectionId?: CollectionId | null, offset?: number, limit?: number): KnowledgeListing {
    this.owner()
    return this.store.list(collectionFilter(collectionId), bounded(offset ?? 0, 0, 1000), bounded(limit ?? 20, 1, 50))
  }

  /**
   * Retrieve lexical evidence from indexed sources.
   * @param query - words or phrases from the user's question.
   * @param collectionId - optional collection filter.
   * @param limit - hit count.
   * @returns ranked spans with document IDs and line numbers, or an empty list.
   */
  @Remote
  search(query: string, collectionId?: CollectionId | null, limit?: number): KnowledgeHit[] {
    this.owner()
    if (!query.trim() || query.length > 512) throw new KnowledgeError('query', 'Enter a search query of at most 512 characters.')
    return this.store.search(query, collectionFilter(collectionId), bounded(limit ?? 8, 1, 20))
  }

  /**
   * Read extracted text at a cited source line.
   * @param documentId - ID from the library.
   * @param startLine - one-based start.
   * @param lineLimit - maximum number of lines.
   * @returns source text, citation and next available line.
   */
  @Remote
  documentGet(documentId: DocumentId, startLine?: number, lineLimit?: number): KnowledgeExcerpt {
    this.owner()
    return this.store.excerpt(
      brandString<DocumentId>(checkedId(documentId)), bounded(startLine ?? 1, 1, 4_000_000), bounded(lineLimit ?? 40, 1, 240),
    )
  }

  private reserveUpload(
    fileName: string,
    size: number,
    collection: CollectionId | null,
    replacement: PendingUpload['replacement'],
  ): KnowledgeUpload {
    this.expireUploads()
    if (this.pending.size >= this.config.maxPendingUploads) throw new KnowledgeError('busy', 'Finish or cancel a pending upload first.')
    const name = safeName(fileName)
    const bytes = Buffer.allocUnsafe(fileSize(size))
    const uploadId = brandString<UploadId>(randomUUID())
    this.pending.set(uploadId, {
      fileName: name, collectionId: collection, replacement, bytes, offset: 0,
      touched: Date.now(), controller: new AbortController(), finishing: false,
    })
    return { uploadId, chunkBytes: CHUNK_BYTES }
  }

  /**
   * Reserve bounded memory for one browser upload.
   * @param fileName - file base name.
   * @param size - exact byte count.
   * @param collectionId - optional destination.
   * @returns upload ID and maximum decoded bytes per chunk.
   */
  @Remote
  beginUpload(fileName: string, size: number, collectionId?: CollectionId | null): KnowledgeUpload {
    this.owner()
    return this.reserveUpload(fileName, size, collectionFilter(collectionId) ?? null, undefined)
  }

  /**
   * Reserve a corrected source for an existing document, retaining its identity and current collection.
   * @param documentId - document to update only after successful extraction.
   * @param fileName - corrected file base name.
   * @param size - exact corrected file byte count.
   * @returns upload ID for the existing append, finish and cancel methods; no stored values change yet.
   */
  @Remote
  beginSourceReplacement(documentId: DocumentId, fileName: string, size: number): KnowledgeUpload {
    this.owner()
    const id = brandString<DocumentId>(checkedId(documentId))
    return this.reserveUpload(fileName, size, null, { id, version: this.store.version(id) })
  }

  /**
   * Append one ordered, bounded browser chunk.
   * @param uploadId - ID returned by beginUpload.
   * @param offset - current byte offset.
   * @param contentBase64 - canonical base64 bytes.
   * @returns next byte offset.
   */
  @Remote
  appendUpload(uploadId: UploadId, offset: number, contentBase64: string): number {
    this.owner()
    const upload = this.upload(uploadId)
    if (offset !== upload.offset) throw new KnowledgeError('chunk-offset', 'Resume at the current offset or restart the upload.')
    const bytes = decodeChunk(contentBase64)
    if (offset + bytes.byteLength > upload.bytes.byteLength) throw new KnowledgeError('chunk-size', 'The upload exceeds its declared size.')
    bytes.copy(upload.bytes, offset)
    upload.offset += bytes.byteLength
    upload.touched = Date.now()
    return upload.offset
  }

  /**
   * Extract and commit a completed upload. Failure or cancellation before replacement commit preserves the original.
   * @param uploadId - a complete pending upload.
   * @returns stored document status and duplicate indicator.
   */
  @Remote
  finishUpload(uploadId: UploadId): Promise<KnowledgeImport> {
    const request = this.owner()
    const upload = this.upload(uploadId)
    if (upload.offset !== upload.bytes.byteLength) throw new KnowledgeError('upload-incomplete', 'Send the remaining bytes before finishing.')
    const signal = AbortSignal.any([request, upload.controller.signal])
    const operation = this.run(signal, async (work) => {
      if (upload.replacement === undefined) return this.importBytes(upload.fileName, upload.bytes, upload.collectionId, work)
      const result = await extract(extname(upload.fileName).toLowerCase(), upload.bytes, work)
      work.throwIfAborted()
      return this.store.replace(upload.replacement.id, upload.replacement.version, upload.fileName, upload.bytes, result)
    })
    upload.finishing = true
    return operation.finally(() => { this.pending.delete(uploadId) })
  }

  /**
   * Release an unfinished upload or abort extraction before publication.
   * @param uploadId - ID returned by beginUpload.
   * @returns true when an active upload was cancelled.
   */
  @Remote
  cancelUpload(uploadId: UploadId): boolean {
    this.owner()
    const upload = this.pending.get(brandString<UploadId>(checkedId(uploadId)))
    if (upload === undefined) return false
    upload.controller.abort()
    this.pending.delete(uploadId)
    return true
  }

  /**
   * Import an explicitly selected file below the active working directory and original workspace.
   * @param agent - live owner session selected through the DSH Agent scope.
   * @param path - workspace-relative regular file.
   * @param collectionId - optional destination.
   * @returns stored document status and duplicate indicator.
   */
  @Remote
  importWorkspaceFile(agent: Agent, path: string, collectionId?: CollectionId | null): Promise<KnowledgeImport> {
    const signal = this.owner()
    this.authorizeAgent(agent, signal)
    const pieces = path.split(/[/\\]/u)
    if (!path || path.length > 4096 || isAbsolute(path) || /[\\:\p{Cc}]/u.test(path)
      || pieces.some(piece => !piece || piece === '.' || piece === '..')) {
      throw new KnowledgeError('workspace-path', 'Choose a relative file path inside the active workspace.')
    }
    const fileName = safeName(basename(path))
    const collection = collectionFilter(collectionId) ?? null
    return this.run(signal, async (work) => {
      const fs = this.ctx.fs
      const cwd = await this.ctx.workingDirectory.ensure(agent, work)
      const workspace = agent.session.header.cwd
      if (!workspace) throw new KnowledgeError('workspace-path', 'Open a session with a workspace before importing.')
      const [root, current] = await Promise.all([fs.resolve(workspace, { signal: work }), fs.resolve(cwd, { signal: work })])
      if (!fs.contains(root, current)) throw new KnowledgeError('workspace-path', 'The active folder is outside this session workspace.')
      const inspect = async (): Promise<FsVersion[]> => {
        const versions: FsVersion[] = []
        for (let end = 1; end <= pieces.length; end++) {
          const info = await fs.lstat(pieces.slice(0, end).join('/'), { cwd }, work)
          if (info?.type !== (end === pieces.length ? 'file' : 'directory')) {
            throw new KnowledgeError('workspace-path', 'Choose a regular file with no symbolic-link path components.')
          }
          versions.push(info.version)
        }
        return versions
      }
      const before = await inspect()
      const source = await fs.resolve(path, { cwd, signal: work })
      if (!fs.contains(current, source)) throw new KnowledgeError('workspace-path', 'The selected file is outside the active folder.')
      let content: Uint8Array
      try {
        content = await fs.readBytes(source, work, FILE_BYTES)
      } catch (error) {
        work.throwIfAborted()
        if (error instanceof FsError && error.code === 'FS_TOO_LARGE') {
          throw new KnowledgeError('file-size', 'Choose a file no larger than 50 MiB.')
        }
        throw new KnowledgeError('workspace-read', 'The selected file could not be read. Check the file and retry.')
      }
      const [after, latest] = await Promise.all([inspect(), fs.resolve(path, { cwd, signal: work })])
      if (latest.targetKey !== source.targetKey || before.some((version, index) => version !== after[index])) {
        throw new KnowledgeError('workspace-changed', 'The selected file or folder changed while reading. Choose the file again.')
      }
      return this.importBytes(fileName, Buffer.from(content), collection, work)
    })
  }

  /**
   * Rebuild extracted text and search entries from the retained original.
   * @param documentId - ID of an existing source.
   * @returns resulting source status. A previously indexed source survives a failed rebuild.
   */
  @Remote
  reindex(documentId: DocumentId): Promise<KnowledgeDocument> {
    const signal = this.owner()
    const id = brandString<DocumentId>(checkedId(documentId))
    return this.run(signal, async (work) => {
      const source = this.store.source(id)
      const result = await extract(extname(source.fileName).toLowerCase(), Buffer.from(source.bytes), work)
      work.throwIfAborted()
      return this.store.reindex(id, result, source)
    })
  }

  /**
   * Create a named collection.
   * @param name - collection display name.
   * @returns created collection.
   */
  @Remote
  createCollection(name: string): KnowledgeCollection {
    this.owner()
    return this.store.createCollection(collectionName(name))
  }

  /**
   * Update the selected collection.
   * @param collectionId - existing collection.
   * @param name - new display name.
   * @returns renamed collection.
   */
  @Remote
  renameCollection(collectionId: CollectionId, name: string): KnowledgeCollection {
    this.owner()
    return this.store.renameCollection(brandString<CollectionId>(checkedId(collectionId)), collectionName(name))
  }

  /**
   * Update the selected collection.
   * @param collectionId - existing collection.
   * @returns true when deleted; its documents become unfiled.
   */
  @Remote
  deleteCollection(collectionId: CollectionId): boolean {
    this.owner()
    return this.store.deleteCollection(brandString<CollectionId>(checkedId(collectionId)))
  }

  /**
   * Update the selected document.
   * @param documentId - existing document.
   * @param collectionId - destination or null for unfiled.
   * @returns moved document.
   */
  @Remote
  moveDocument(documentId: DocumentId, collectionId: CollectionId | null): KnowledgeDocument {
    this.owner()
    return this.store.moveDocument(brandString<DocumentId>(checkedId(documentId)), collectionFilter(collectionId) ?? null)
  }

  /**
   * Update the selected document.
   * @param documentId - existing document.
   * @returns true when deleted from storage and search.
   */
  @Remote
  deleteDocument(documentId: DocumentId): boolean {
    this.owner()
    return this.store.deleteDocument(brandString<DocumentId>(checkedId(documentId)))
  }
}
