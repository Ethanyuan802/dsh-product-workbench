/** Knowledge imports, collections, search and cited excerpts in the Web shell. */
import { useEffect, useRef, useState } from 'react'
import { Button, IconArchiveOutlineRegular, Input, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { RemoteResult, TypertRemoteNamespaceMap } from '@deepseek-ai/dsh-typert-protocol'
import type { CollectionId, KnowledgeImport, KnowledgeCitation, KnowledgeDocument, KnowledgeExcerpt, KnowledgeHit, KnowledgeListing, UploadId } from '../types.ts'
import { en, type KnowledgeLocaleKey } from './locales.ts'
import { reconcile, requestId, waitForUpload } from './upload.ts'
import css from './KnowledgePage.module.css'

type Api = TypertRemoteNamespaceMap['productPmKnowledge']
type Locale = PropsLocale<'productPmKnowledge'>
type Confirm = { kind: 'collection'; id: CollectionId; name: string } | { kind: 'document'; document: KnowledgeDocument }
type Position = Pick<KnowledgeCitation, 'documentId' | 'startLine'> & { startOffset?: number }
type ListedDocument = KnowledgeListing['documents'][number]
type Job = { file: File; stage: 'queued' | 'transferring' | 'indexing' | 'indexed' | 'duplicate' | 'failed' | 'skipped' | 'unconfirmed'
  progress?: number; document?: KnowledgeDocument; failure?: KnowledgeLocaleKey; replacement?: ListedDocument }
type Pending = { cancel: AbortController }

function unwrap<T>(result: RemoteResult<T>): T {
  if (result.ok) return result.value
  throw result.error
}

function errorKey(error: unknown): KnowledgeLocaleKey {
  const details = typeof error === 'object' && error !== null && 'details' in error ? error.details : undefined
  const reason = details !== null && typeof details === 'object' && 'reason' in details ? details.reason : undefined
  return typeof reason === 'string' && Object.hasOwn(en, reason) ? reason as KnowledgeLocaleKey : 'failure'
}

function encode(bytes: Uint8Array): string {
  let binary = ''
  for (let start = 0; start < bytes.length; start += 16_384) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 16_384))
  }
  return btoa(binary)
}

/**
 * Render the icon inside the existing sidebar panel button.
 * @param props - icon size chosen by the sidebar.
 * @returns the standard archive icon.
 */
export function KnowledgeIcon({ size }: PropsRuntime<'sidebar.panellist'>) {
  return <IconArchiveOutlineRegular size={size} />
}

/**
 * Render the library's owner controls and source viewer.
 * @param props - localized slot properties and mounted Remote methods.
 * @returns the library panel.
 */
export function KnowledgePage({ t, api }: PropsRuntime<'main'> & Locale & InjectFace<{ api: Api }>) {
  const [listing, setListing] = useState<KnowledgeListing>()
  const [collections, setCollections] = useState<KnowledgeListing['collections']>([])
  const [queue, setQueue] = useState<Job[]>([])
  const [replacement, setReplacement] = useState<{ file: File; original: ListedDocument }>()
  const [submitted, setSubmitted] = useState('')
  const [hitOffset, setHitOffset] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [order, setOrder] = useState('rank')
  const [includeNotes, setIncludeNotes] = useState(true)
  const [relaxed, setRelaxed] = useState(true)
  const [jump, setJump] = useState('1')
  const [origin, setOrigin] = useState<Position>()
  const [filter, setFilter] = useState('')
  const [offset, setOffset] = useState(0)
  const [revision, setRevision] = useState(0)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<KnowledgeHit[]>()
  const [excerpt, setExcerpt] = useState<KnowledgeExcerpt>()
  const [collectionDialog, setCollectionDialog] = useState<'create' | 'rename'>()
  const [name, setName] = useState('')
  const [confirm, setConfirm] = useState<Confirm>()
  const [failure, setFailure] = useState<KnowledgeLocaleKey>()
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [loadFailure, setLoadFailure] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const replacementInput = useRef<HTMLInputElement>(null)
  const replacementTarget = useRef<ListedDocument>()
  const pending = useRef<Pending>()
  const collection = filter === 'unfiled' ? null : filter ? filter as CollectionId : undefined
  const selected = listing?.collections.find(item => item.collectionId === collection)

  useEffect(() => {
    let active = true
    setListing(undefined)
    setLoadFailure(false)
    void api.list(collection, offset, 20).then(unwrap).then(
      (result) => {
        if (!active) return
        setCollections(result.collections)
        if (!result.documents.length && offset > 0) setOffset(Math.max(0, offset - 20))
        else setListing(result)
      },
      () => { if (active) setLoadFailure(true) },
    )
    return () => { active = false }
  }, [api, collection, offset, revision])

  useEffect(() => () => {
    pending.current?.cancel.abort()
  }, [api])

  function refresh(): void {
    setListing(undefined)
    setRevision(value => value + 1)
    setHits(undefined)
  }

  function choose(value: string): void {
    setListing(undefined)
    setQueue([])
    setFailure(undefined)
    setConfirm(undefined)
    setReplacement(undefined)
    setFilter(value)
    setOffset(0)
    setHits(undefined)
  }

  async function act(work: () => Promise<void>): Promise<void> {
    setBusy(true)
    setFailure(undefined)
    try {
      await work()
    } catch (error) {
      setFailure(errorKey(error))
    } finally {
      setBusy(false)
    }
  }

  function cancelImport(): void {
    pending.current?.cancel.abort()
  }

  function importFiles(files: File[], replacement?: ListedDocument): void {
    if (!files.length || busy || pending.current) return
    const upload: Pending = { cancel: new AbortController() }
    const { signal } = upload.cancel
    pending.current = upload
    setUploading(true)
    const jobs: Job[] = files.map(file => ({ file, stage: 'queued' }))
    const update = (index: number, job: Partial<Job>) => {
      jobs[index] = { ...jobs[index], ...job }
      if (pending.current === upload) setQueue([...jobs])
    }
    setQueue(jobs)
    void act(async () => {
      try {
        for (const [i, file] of files.entries()) {
          if (signal.aborted) { update(i, { stage: 'skipped' }); continue }
          update(i, { stage: 'transferring', progress: 0 })
          let id = requestId() as UploadId
          let finishing = false
          let result: KnowledgeImport | undefined
          try {
            const receipt = unwrap(await waitForUpload(replacement
              ? api.beginSourceReplacement(replacement.documentId, file.name, file.size, replacement.replacementVersion, id)
              : api.beginUpload(file.name, file.size, collection, id), signal))
            id = receipt.uploadId
            for (let index = 0; index < file.size;) {
              signal.throwIfAborted()
              const chunk = file.slice(index, index + receipt.chunkBytes)
              const bytes = new Uint8Array(await waitForUpload(chunk.arrayBuffer(), signal))
              signal.throwIfAborted()
              const next = unwrap(await waitForUpload(api.appendUpload(id, index, encode(bytes)), signal))
              if (next !== index + bytes.length || next <= index) throw new Error('Invalid upload offset')
              index = next
              update(i, { progress: Math.floor(index * 100 / file.size) })
            }
            signal.throwIfAborted()
            update(i, { stage: 'indexing' })
            finishing = true
            result = unwrap(await waitForUpload(api.finishUpload(id), signal, 310_000))
          } catch (error) {
            const cancelled = await reconcile(async () => unwrap(await api.cancelUpload(id)))
            if (finishing && !cancelled) {
              result = await reconcile(async () => unwrap(await api.uploadResult(id)))
              if (!result && errorKey(error) === 'failure') {
                update(i, { stage: 'unconfirmed', replacement })
                continue
              }
            }
            if (!result) {
              update(i, { stage: signal.aborted ? 'skipped' : 'failed', failure: signal.aborted ? undefined : errorKey(error), replacement })
              continue
            }
          }
          let doc = result.document
          if (!signal.aborted && result.deduped && doc.issue) {
            try {
              doc = unwrap(await waitForUpload(api.reindex(doc.documentId), signal, 310_000))
            } catch (error) {
              update(i, { stage: 'failed', failure: signal.aborted ? doc.issue ?? undefined : errorKey(error), document: doc, replacement })
              continue
            }
          }
          update(i, { stage: doc.issue ? 'failed' : result.deduped ? 'duplicate' : 'indexed',
            document: doc, failure: doc.issue ?? undefined, replacement })
        }
      } finally {
        setUploading(false)
        pending.current = undefined
        setOffset(0)
        refresh()
      }
    })
  }

  function search(term: string, page = 0, sort = order, notes = includeNotes, loose = relaxed): void {
    if (!term.trim() || busy) return
    void act(async () => {
      const result = unwrap(await api.search(term.trim(), collection, 13, page, notes, sort, loose))
      setSubmitted(term.trim())
      setHitOffset(page)
      setHasMore(result.length > 12)
      setHits(result.slice(0, 12))
      setOrder(sort)
      setIncludeNotes(notes)
      setRelaxed(loose)
    })
  }

  function openSource(item: Position, navigate = false): void {
    void act(async () => {
      const result = unwrap(await api.documentGet(item.documentId, item.startLine, 40, item.startOffset ?? 0))
      if (!navigate) setOrigin(item)
      setJump(String(result.startLine))
      setExcerpt(result)
    })
  }

  function editCollection(kind: 'create' | 'rename'): void {
    setName(kind === 'rename' ? selected?.name ?? '' : '')
    setCollectionDialog(kind)
  }

  function saveCollection(): void {
    const value = name.trim()
    if (!value) return
    void act(async () => {
      const result = collectionDialog === 'rename' && selected !== undefined
        ? await api.renameCollection(selected.collectionId, value) : await api.createCollection(value)
      choose(unwrap(result).collectionId)
      setCollectionDialog(undefined)
      refresh()
    })
  }

  function deleteSelected(): void {
    if (confirm === undefined) return
    void act(async () => {
      if (confirm.kind === 'collection') {
        unwrap(await api.deleteCollection(confirm.id))
        choose('unfiled')
      } else {
        unwrap(await api.deleteDocument(confirm.document.documentId))
        if (listing?.documents.length === 1 && offset > 0) setOffset(Math.max(0, offset - 20))
      }
      setConfirm(undefined)
      refresh()
    })
  }

  // Never retry a replacement against a source the user has not reviewed.
  const retryable = queue.filter(job => job.stage === 'failed' &&
    !(job.replacement && (job.failure === 'source-changed' || job.failure === 'not-found')))
  const folder = (id: CollectionId | null): string => id === null ? t('unfiled') : collections.find(c => c.collectionId === id)?.name ?? t('collection')
  const lineLabel = (item: KnowledgeCitation): string => t('lines', { start: item.startLine, end: item.endLine })

  return <main className={css.page} aria-label={t('title')}>
    <div className={css.body}>
      <div className={css.controls}>
        <div>
          <h1 className={css.title}>{t('title')}</h1>
          <p className={css.secondary}>{t('description')}</p>
        </div>
        <div className={css.row}>
          <input ref={fileInput} type="file" multiple hidden accept=".txt,.md,.csv,.pdf,.docx,.xlsx,.pptx"
            aria-label={t('upload')} onChange={(event) => {
              const files = Array.from(event.currentTarget.files ?? [])
              event.currentTarget.value = ''
              importFiles(files)
            }} />
          <input ref={replacementInput} type="file" hidden accept=".txt,.md,.csv,.pdf,.docx,.xlsx,.pptx"
            aria-label={t('replaceSource')} onChange={(event) => {
              const file = event.currentTarget.files?.item(0)
              const original = replacementTarget.current
              event.currentTarget.value = ''
              replacementTarget.current = undefined
              if (file && original) setReplacement({ file, original })
            }} />
          <Button variant="primary" disabled={busy || !listing} onClick={() => { fileInput.current?.click() }}>{t('upload')}</Button>
          {uploading && <><span role="status">{t('uploading')}</span><Button onClick={cancelImport}>{t('cancel')}</Button></>}
        </div>
      </div>
      {queue.length > 0 && <section className={css.queue} aria-label={t('upload')}>
        <div className={css.controls}>
          <span role="status">{t('queueCount', { done: queue.filter(job => ['indexed', 'duplicate', 'failed', 'skipped', 'unconfirmed'].includes(job.stage)).length, total: queue.length })}</span>
          <div className={css.row}>
            {!busy && retryable.length > 0 && <Button size="sm" onClick={() => {
              if (retryable[0].replacement) setReplacement({ file: retryable[0].file, original: retryable[0].replacement })
              else importFiles(retryable.map(job => job.file))
            }}>{t('retryFailed')}</Button>}
            {!busy && <Button size="sm" onClick={() => { setQueue([]) }}>{t('close')}</Button>}
          </div>
        </div>
        <ul className={css.jobs}>{queue.map((job, i) => <li className={css.controls} key={i}>
          <span className={css.name}>{job.file.name}</span>
          <span>{t(job.stage)}{job.stage === 'transferring' ? ' ' + job.progress + '%' : ''}{job.failure && ' · ' + t(job.failure)}</span>
          {job.document && job.stage === 'duplicate' && <div className={css.row}>
            <span>{folder(job.document.collectionId)} / {job.document.fileName}</span>
            <Button size="sm" disabled={busy} onClick={() => { if (job.document) openSource({ documentId: job.document.documentId, startLine: 1 }) }}>{t('source')}</Button>
            {collection !== undefined && collection !== job.document.collectionId && <Button size="sm" disabled={busy} onClick={() => {
              void act(async () => {
                if (!job.document) return
                const moved = unwrap(await api.moveDocument(job.document.documentId, collection))
                setQueue(items => items.map(entry => entry.document?.documentId === moved.documentId ? { ...entry, document: moved } : entry))
                refresh()
              })
            }}>{t('moveHere')}</Button>}
          </div>}
        </li>)}</ul>
      </section>}
      <div className={css.controls}>
        <div className={css.row}>
          <label className={css.row}>
            {t('collection')}
            <select className={css.select} value={filter} disabled={busy} onChange={(event) => { choose(event.target.value) }}>
              <option value="">{t('all')}</option>
              <option value="unfiled">{t('unfiled')}</option>
              {collections.map(item => <option key={item.collectionId} value={item.collectionId}>{item.name}</option>)}
            </select>
          </label>
          <Button size="sm" disabled={busy} onClick={() => { editCollection('create') }}>{t('create')}</Button>
          {selected !== undefined && <>
            <Button size="sm" disabled={busy} onClick={() => { editCollection('rename') }}>{t('rename')}</Button>
            <Button size="sm" disabled={busy} onClick={() => { setConfirm({ kind: 'collection', id: selected.collectionId, name: selected.name }) }}>
              {t('deleteCollection')}
            </Button>
          </>}
        </div>
        <form className={css.search} onSubmit={(event) => {
          event.preventDefault()
          search(query)
        }}>
          <Input aria-label={t('query')} placeholder={t('query')} value={query} maxLength={512} onChange={(event) => { setQuery(event.target.value) }} />
          <Button type="submit" variant="outline" disabled={busy || !listing || !query.trim()}>{t('search')}</Button>
          {hits !== undefined && <Button type="button" disabled={busy} onClick={() => { setHits(undefined); setQuery('') }}>{t('clear')}</Button>}
        </form>
      </div>
      <div className={css.row}>
        <label><input type="checkbox" checked={includeNotes} disabled={busy} onChange={event => {
          if (hits) search(submitted, 0, order, event.target.checked)
          else setIncludeNotes(event.target.checked)
        }} /> {t('includeNotes')}</label>
        <label><input type="checkbox" checked={relaxed} disabled={busy} onChange={event => {
          if (hits) search(submitted, 0, order, includeNotes, event.target.checked)
          else setRelaxed(event.target.checked)
        }} /> {t('relax')}</label>
        <select className={css.select} aria-label={t('sort')} value={order} disabled={busy} onChange={event => {
          if (hits) search(submitted, 0, event.target.value)
          else setOrder(event.target.value)
        }}>
          <option value="rank">{t('rank')}</option>
          <option value="name">{t('byName')}</option>
        </select>
      </div>
      {hits !== undefined && <div className={css.row} role="status">
        <strong>{t('resultsFor', { term: submitted })}</strong>
        {query.trim() !== submitted && <span>{t('queryChanged')}</span>}
        {hits.length > 0 && <span>{t('range', { start: hitOffset + 1, end: hitOffset + hits.length })}</span>}
        {hasMore && <span>{t('more')}</span>}
      </div>}

      {(failure || loadFailure) && <div className={css.row} role="alert">
        {t(failure ?? 'failure')}{loadFailure && <Button onClick={refresh}>{t('retry')}</Button>}
      </div>}
      {hits !== undefined ? (hits.length > 0
        ? <ul className={css.list}>{hits.map((item, index) => <li className={css.item} key={`${item.documentId}:${item.startLine}:${index}`}>
          <span className={css.name}>{item.fileName} · {item.sourceKind === 'filename' ? t('filenameMatch') : lineLabel(item)}{item.sourceKind === 'notes' && ' · ' + t('notes')}</span>
          {item.matchKind !== 'exact' && <span className={css.secondary}>{t('matched', { terms: item.matchedTerms })}{item.omittedTerms && ' · ' + t('omitted', { terms: item.omittedTerms })}</span>}
          <p className={css.snippet}>{item.snippet}</p>
          <div><Button size="sm" variant="outline" disabled={busy} onClick={() => { openSource(item) }}>{t('source')}</Button></div>
        </li>)}</ul> : <p className={css.secondary}>{t('noHits')}</p>)
        : listing === undefined ? (!loadFailure && <p role="status">{t('loading')}</p>)
          : listing.documents.length === 0 ? <p className={css.secondary}>{t('empty')}</p>
            : <ul className={css.list}>{listing.documents.map(item => <li className={css.item} key={item.documentId}>
              <span className={css.name}>{item.fileName}</span>
              <span className={css.secondary}>{t(item.status)}{item.issue === null ? '' : ' · ' + t(item.issue)}</span>
              <div className={css.row}>
                <Button size="sm" variant="outline" disabled={busy || item.status !== 'indexed'}
                  onClick={() => { openSource({ documentId: item.documentId, startLine: 1 }) }}>{t('source')}</Button>
                <Button size="sm" disabled={busy} onClick={() => {
                  void act(async () => { unwrap(await api.reindex(item.documentId)); refresh() })
                }}>{t('reindex')}</Button>
                <Button size="sm" disabled={busy} onClick={() => {
                  replacementTarget.current = item
                  replacementInput.current?.click()
                }}>{t('replaceSource')}</Button>
                <select className={css.select} aria-label={t('move')} value={item.collectionId ?? ''} disabled={busy}
                  onChange={(event) => {
                    const value = event.target.value
                    void act(async () => {
                      unwrap(await api.moveDocument(item.documentId, value ? value as CollectionId : null))
                      refresh()
                    })
                  }}>
                  <option value="">{t('unfiled')}</option>
                  {collections.map(group => <option value={group.collectionId} key={group.collectionId}>{group.name}</option>)}
                </select>
                <Button size="sm" disabled={busy} onClick={() => { setConfirm({ kind: 'document', document: item }) }}>{t('delete')}</Button>
              </div>
            </li>)}</ul>}
      {hits !== undefined && (hitOffset > 0 || hasMore) && <div className={css.row}>
        <Button size="sm" disabled={busy || hitOffset === 0} onClick={() => { search(submitted, Math.max(0, hitOffset - 12)) }}>{t('previous')}</Button>
        <Button size="sm" disabled={busy || !hasMore} onClick={() => { search(submitted, hitOffset + 12) }}>{t('next')}</Button>
      </div>}
      {hits === undefined && listing !== undefined && (offset > 0 || listing.nextOffset !== null) && <div className={css.row}>
        <Button size="sm" disabled={offset === 0 || busy} onClick={() => { setOffset(Math.max(0, offset - 20)) }}>{t('previous')}</Button>
        <Button size="sm" disabled={listing.nextOffset === null || busy} onClick={() => { setOffset(listing.nextOffset ?? offset) }}>{t('next')}</Button>
      </div>}
    </div>
    <Modal open={collectionDialog !== undefined} onClose={() => { if (!busy) setCollectionDialog(undefined) }}
      title={t(collectionDialog === 'rename' ? 'rename' : 'create')} closeLabel={t('close')}>
      <form className={css.row} onSubmit={(event) => { event.preventDefault(); saveCollection() }}>
        <Input aria-label={t('collectionName')} data-modal-autofocus value={name} maxLength={80} onChange={(event) => { setName(event.target.value) }} />
        <Button type="submit" variant="primary" disabled={busy || !name.trim()}>{t(collectionDialog === 'rename' ? 'rename' : 'create')}</Button>
      </form>
      {failure && <p role="alert">{t(failure)}</p>}
    </Modal>
    <Modal open={confirm !== undefined} onClose={() => { if (!busy) setConfirm(undefined) }} tone="warning"
      title={t(confirm?.kind === 'collection' ? 'deleteCollection' : 'deleteDocument')} closeLabel={t('close')}
      description={t(confirm?.kind === 'collection' ? 'deleteCollectionDetail' : 'deleteDocumentDetail')}
      footer={<Button variant="outline" disabled={busy} onClick={deleteSelected}>{t('delete')}</Button>}>
      <p>{confirm?.kind === 'collection' ? confirm.name : confirm?.document.fileName}</p>
      {failure && <p role="alert">{t(failure)}</p>}
    </Modal>
    <Modal open={replacement !== undefined} onClose={() => { setReplacement(undefined) }} title={t('confirmReplace')}
      tone="warning" closeLabel={t('cancel')} footer={<div className={css.row}>
        <Button onClick={() => { setReplacement(undefined) }}>{t('cancel')}</Button>
        <Button variant="outline" disabled={busy} onClick={() => {
          if (!replacement) return
          setReplacement(undefined)
          importFiles([replacement.file], replacement.original)
        }}>{t('confirmReplace')}</Button>
      </div>}>
      {replacement && <div className={css.compare}>
        <div><strong>{t('currentFile')}</strong><p>{replacement.original.fileName}</p><p>{replacement.original.size} B</p><p>{folder(replacement.original.collectionId)}</p></div>
        <div><strong>{t('newFile')}</strong><p>{replacement.file.name}</p><p>{replacement.file.size} B</p><p>{folder(replacement.original.collectionId)}</p></div>
      </div>}
      <p>{t('replacementWarning')}</p>
    </Modal>
    <Modal open={excerpt !== undefined} onClose={() => { if (!busy) setExcerpt(undefined) }} title={excerpt?.fileName ?? t('source')} closeLabel={t('close')}>
      {excerpt !== undefined && <>
        <p className={css.secondary}>{lineLabel(excerpt)}{excerpt.startOffset > 0 && ' · ' + t('charOffset', { offset: excerpt.startOffset + 1 })}</p>
        <ol key={excerpt.startLine + ':' + excerpt.startOffset} className={css.source} start={excerpt.startLine}>
          {excerpt.lines.map((line, index) => <li key={excerpt.startLine + index}>{line}</li>)}
        </ol>
        {excerpt.truncated && <p className={css.secondary}>{t('truncated')}</p>}
        {failure && <p role="alert">{t(failure)}</p>}
        <form className={css.row} onSubmit={event => {
          event.preventDefault()
          if (!busy && Number.isInteger(Number(jump)) && Number(jump) >= 1 && Number(jump) <= excerpt.lineCount)
            openSource({ documentId: excerpt.documentId, startLine: Number(jump) }, true)
        }}>
          <Button type="button" size="sm" disabled={busy || (excerpt.startLine === 1 && !excerpt.startOffset)} onClick={() => {
            openSource({ documentId: excerpt.documentId, startLine: excerpt.startOffset ? excerpt.startLine : Math.max(1, excerpt.startLine - 40),
              startOffset: Math.max(0, excerpt.startOffset - 11999) }, true)
          }}>{t('previousLines')}</Button>
          <Button type="button" size="sm" disabled={busy || excerpt.nextLine === null} onClick={() => {
            if (excerpt.nextLine !== null) openSource({ documentId: excerpt.documentId, startLine: excerpt.nextLine, startOffset: excerpt.nextOffset }, true)
          }}>{t('nextLines')}</Button>
          <Button type="button" size="sm" disabled={busy || !origin} onClick={() => { if (origin) openSource(origin, true) }}>{t('returnHit')}</Button>
          <input type="number" required className={css.select} aria-label={t('lineNumber')} min={1} max={excerpt.lineCount} value={jump} onChange={e => { setJump(e.target.value) }} />
          <Button size="sm" type="submit" disabled={busy}>{t('jump')}</Button>
        </form>
      </>}
    </Modal>
  </main>
}
